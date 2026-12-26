<?php
declare(strict_types=1);

namespace PenguLab;

use RuntimeException;

final class IntegrationManager
{
    private HttpClient $http;
    private ?array $types = null;

    public function __construct(
        private Database $db,
        private AddonManager $addons,
        private Secrets $secrets,
    ) {
        $this->http = new HttpClient();
    }

    public function list(): array
    {
        $rows = $this->db->pdo()->query('SELECT * FROM integrations WHERE enabled = 1 ORDER BY name COLLATE NOCASE ASC')->fetchAll();
        foreach ($rows as &$row) {
            $row = $this->publicRow($row);
        }
        unset($row);
        return $rows;
    }

    public function save(array $input): array
    {
        $id = trim((string)($input['id'] ?? '')) ?: Database::uuid('integration');
        $type = trim((string)($input['type'] ?? ''));
        $typeInfo = $this->typeInfo($type);
        if (!$typeInfo) throw new RuntimeException('Integration package is not installed.');

        $name = mb_substr(trim((string)($input['name'] ?? '')), 0, 100);
        if ($name === '') throw new RuntimeException('Integration name is required.');
        $baseUrl = trim((string)($input['base_url'] ?? ''));
        $username = mb_substr(trim((string)($input['username'] ?? '')), 0, 180);
        $verifyTls = array_key_exists('verify_tls', $input) ? (bool)$input['verify_tls'] : false;

        $existing = $this->full($id);
        $secretPayload = $existing['_secrets'] ?? [];
        $config = is_array($input['config'] ?? null) ? $input['config'] : [];

        foreach (($typeInfo['fields'] ?? []) as $field) {
            if (!is_array($field)) continue;
            $key = (string)($field['key'] ?? '');
            if ($key === '') continue;
            if (!empty($field['secret'])) {
                $value = (string)($input['secrets'][$key] ?? '');
                if ($value !== '') $secretPayload[$key] = $value;
            } elseif (!in_array($key, ['base_url', 'username', 'name', 'verify_tls'], true) && array_key_exists($key, $input)) {
                $config[$key] = $input[$key];
            }
        }

        foreach (($typeInfo['fields'] ?? []) as $field) {
            if (!is_array($field) || empty($field['required'])) continue;
            $key = (string)($field['key'] ?? '');
            $value = match ($key) {
                'name' => $name,
                'base_url' => $baseUrl,
                'username' => $username,
                'verify_tls' => true,
                default => !empty($field['secret'])
                    ? (string)($secretPayload[$key] ?? '')
                    : (string)($config[$key] ?? $input[$key] ?? ''),
            };
            if ($value === '') {
                $label = trim((string)($field['label'] ?? $key));
                throw new RuntimeException(($label !== '' ? $label : $key) . ' is required.');
            }
        }

        if ($baseUrl !== '') {
            $parts = parse_url($baseUrl);
            if (!$parts || !in_array(strtolower((string)($parts['scheme'] ?? '')), ['http', 'https'], true)) {
                throw new RuntimeException('Integration URL must use HTTP or HTTPS.');
            }
            $baseUrl = rtrim($baseUrl, '/');
        }

        if ($type === 'generic-api') $config = JsonFields::clean($config);

        $now = gmdate(DATE_ATOM);
        $stmt = $this->db->pdo()->prepare(
            'INSERT INTO integrations(id,type,name,base_url,username,secret_enc,verify_tls,config_json,enabled,last_status,last_error,last_checked_at,created_at,updated_at) '
            . 'VALUES(:id,:type,:name,:base_url,:username,:secret_enc,:verify_tls,:config_json,1,\'unknown\',\'\',NULL,:created,:updated) '
            . 'ON CONFLICT(id) DO UPDATE SET type=excluded.type,name=excluded.name,base_url=excluded.base_url,username=excluded.username,secret_enc=excluded.secret_enc,verify_tls=excluded.verify_tls,config_json=excluded.config_json,enabled=1,last_status=\'unknown\',last_error=\'\',updated_at=excluded.updated_at'
        );
        $stmt->execute([
            'id' => $id,
            'type' => $type,
            'name' => $name,
            'base_url' => $baseUrl,
            'username' => $username,
            'secret_enc' => $this->secrets->encrypt($secretPayload),
            'verify_tls' => $verifyTls ? 1 : 0,
            'config_json' => json_encode($config, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),
            'created' => $existing['created_at'] ?? $now,
            'updated' => $now,
        ]);

        // A traffic graph is tied to the selected OPNsense interface. When that selection
        // changes, discard the old counter series instead of mixing two interfaces.
        if ($type === 'opnsense' && $existing) {
            $oldTraffic = (string)(($existing['config']['traffic_interface'] ?? 'auto'));
            $newTraffic = (string)(($config['traffic_interface'] ?? 'auto'));
            if ($oldTraffic !== $newTraffic || (string)($existing['base_url'] ?? '') !== $baseUrl) {
                $this->db->pdo()->prepare('DELETE FROM integration_metric_samples WHERE integration_id=:id AND metric=:metric')
                    ->execute(['id'=>$id,'metric'=>'traffic']);
                $this->db->pdo()->prepare('DELETE FROM integration_widget_cache WHERE integration_id=:id')->execute(['id'=>$id]);
            }
        }

        $this->db->pdo()->prepare('DELETE FROM integration_widget_cache WHERE integration_id=?')->execute([$id]);
        return $this->publicRow($this->row($id));
    }

    public function delete(string $id): void
    {
        $this->db->pdo()->prepare('DELETE FROM integrations WHERE id = :id')->execute(['id' => $id]);
    }

    public function test(string $id): array
    {
        $result = $this->executeUncached($id, 'summary');
        $this->updateStatus($id, 'online', '');
        return $result;
    }

    public function action(string $id, string $action): array
    {
        $allowed = ['protection_enable', 'protection_disable', 'protection_pause_300'];
        if (!in_array($action, $allowed, true)) {
            throw new RuntimeException('Unsupported integration action.');
        }
        $integration = $this->full($id);
        if (!$integration || !in_array((string)$integration['type'], ['pihole', 'adguardhome'], true)) {
            throw new RuntimeException('This integration does not expose protection controls.');
        }
        $result=$this->execute($id, 'action:' . $action);
        $this->db->pdo()->prepare('DELETE FROM integration_widget_cache WHERE integration_id=?')->execute([$id]);
        return $result;
    }

    public function execute(string $id, string $mode = 'summary'): array
    {
        return $mode === 'summary' ? $this->snapshot($id)['data'] : $this->executeUncached($id, $mode);
    }

    /**
     * Shared short-lived summary, so that several browsers and the PenguOps
     * collector do not query the same service twice.
     *
     * It expires shortly before the widget's own refresh interval. Only a real
     * fetch moves fetched_at: reading the snapshot must never prolong it.
     *
     * @return array{data:array,fetched_at:int,fresh:bool}
     */
    public function snapshot(string $id, int $maxAge = 30): array
    {
        $lockDir = (getenv('PENGULAB_DATA_DIR') ?: dirname(__DIR__) . '/data') . '/locks';
        if (!is_dir($lockDir)) @mkdir($lockDir, 0770, true);
        $lock = fopen($lockDir . '/summary-' . hash('sha256', $id) . '.lock', 'c+');
        if (!$lock) throw new RuntimeException('Cannot create integration lock.');
        try {
            if (!flock($lock, LOCK_EX)) throw new RuntimeException('Cannot lock integration snapshot.');
            $integration = $this->row($id);
            if (!$integration || !$integration['enabled'] || !$this->manifestForType((string)$integration['type'])) throw new RuntimeException('Integration unavailable.');
            $ttl = max(3, min($maxAge, 30, $this->refreshSeconds($integration) - 2));

            $q = $this->db->pdo()->prepare('SELECT summary_json,fetched_at FROM integration_widget_cache WHERE integration_id=?');
            $q->execute([$id]);
            $row = $q->fetch();
            $age = $row ? time() - (int)$row['fetched_at'] : PHP_INT_MAX;
            if ($age >= 0 && $age < $ttl) {
                $cached = json_decode((string)$row['summary_json'], true);
                if (is_array($cached)) return ['data' => $cached, 'fetched_at' => (int)$row['fetched_at'], 'fresh' => false];
            }

            // A service that is down costs a full timeout. Let concurrent requests share that result too.
            $failure = json_decode((string)stream_get_contents($lock, null, 0), true);
            if (is_array($failure) && ($failure['revision'] ?? '') === $integration['updated_at'] && time() - (int)($failure['at'] ?? 0) < $ttl) {
                throw new RuntimeException((string)$failure['error']);
            }
            try {
                $data = $this->executeUncached($id, 'summary');
            } catch (\Throwable $e) {
                ftruncate($lock, 0); rewind($lock);
                fwrite($lock, (string)json_encode(['at' => time(), 'revision' => $integration['updated_at'], 'error' => mb_substr($e->getMessage(), 0, 500)], JSON_INVALID_UTF8_SUBSTITUTE));
                fflush($lock);
                throw $e;
            }
            ftruncate($lock, 0);
            $now = time();
            $this->db->pdo()->prepare('INSERT INTO integration_widget_cache(integration_id,summary_json,fetched_at) VALUES(?,?,?) ON CONFLICT(integration_id) DO UPDATE SET summary_json=excluded.summary_json,fetched_at=excluded.fetched_at')
                ->execute([$id, json_encode($data, JSON_THROW_ON_ERROR | JSON_INVALID_UTF8_SUBSTITUTE | JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES), $now]);
            return ['data' => $data, 'fetched_at' => $now, 'fresh' => true];
        } finally {
            flock($lock, LOCK_UN);
            fclose($lock);
        }
    }

    /** Refresh interval of an integration: saved value, else the default of its package. */
    public function refreshSeconds(array $integration): int
    {
        $config = is_array($integration['config'] ?? null) ? $integration['config'] : (json_decode((string)($integration['config_json'] ?? '{}'), true) ?: []);
        $value = $config['refresh_interval'] ?? null;
        if (!is_numeric($value)) {
            foreach (($this->typeInfo((string)$integration['type'])['widget_options'] ?? []) as $option) {
                if (($option['key'] ?? '') === 'refresh_interval') $value = $option['default'] ?? null;
            }
        }
        return max(5, min(300, is_numeric($value) ? (int)$value : 30));
    }

    /** Reads the JSON structure behind unsaved form values for the field mapping dialog. */
    public function previewJson(array $input): array
    {
        $manifest = $this->manifestForType('generic-api');
        if (!$manifest) throw new RuntimeException('Required PenguHub package is not installed.');
        $url = trim((string)($input['base_url'] ?? ''));
        $secrets = array_filter(is_array($input['secrets'] ?? null) ? array_map('strval', $input['secrets']) : [], static fn($v): bool => $v !== '');
        $stored = $this->full(trim((string)($input['id'] ?? '')));
        // Stored credentials are only reused for the host they were entered for.
        $origin = static fn(string $u): string => strtolower((string)parse_url($u, PHP_URL_SCHEME) . '://' . (string)parse_url($u, PHP_URL_HOST) . ':' . (string)parse_url($u, PHP_URL_PORT));
        if ($stored && $stored['type'] === 'generic-api' && $origin((string)$stored['base_url']) === $origin($url)) $secrets += $stored['_secrets'];
        $connector = require $manifest['_path'] . '/connector.php';
        return $connector(['base_url' => $url, 'username' => trim((string)($input['username'] ?? '')), 'verify_tls' => (bool)($input['verify_tls'] ?? false), '_secrets' => $secrets, 'config' => []], $this->http, 'preview');
    }

    /**
     * Summary with display options switched on that the dashboard may have hidden.
     * Without additional options it shares the dashboard's snapshot.
     */
    public function collect(string $id, array $options = [], int $maxAge = 30, ?int &$fetchedAt = null): array
    {
        if ($options) { $fetchedAt = time(); return $this->executeUncached($id, 'summary', $options); }
        $snapshot = $this->snapshot($id, $maxAge);
        $fetchedAt = $snapshot['fetched_at'];
        return $snapshot['data'];
    }

    public function http(): HttpClient { return $this->http; }

    private function executeUncached(string $id, string $mode = 'summary', array $options = []): array
    {
        $integration = $this->full($id);
        if ($integration && $options) $integration['config'] = $options + $integration['config'];
        if (!$integration) throw new RuntimeException('Integration not found.');
        if (empty($integration['enabled'])) throw new RuntimeException('Integration is disabled.');
        $manifest = $this->manifestForType((string)$integration['type']);
        if (!$manifest) throw new RuntimeException('Required PenguHub package is not installed.');
        $connectorName = trim((string)($manifest['connector'] ?? ''));
        if ($connectorName === '') throw new RuntimeException('This integration has no connector.');
        $file = $manifest['_path'] . '/' . ltrim($connectorName, '/');
        if (!is_file($file)) throw new RuntimeException('Integration connector is missing.');
        $connector = require $file;
        if (!is_callable($connector)) throw new RuntimeException('Invalid integration connector.');
        try {
            $result = $connector($integration, $this->http, $mode);
            if (!is_array($result)) $result = ['value' => $result];
            $this->updateStatus($id, 'online', '');
            return $result;
        } catch (\Throwable $e) {
            $this->updateStatus($id, 'offline', $e->getMessage());
            throw $e;
        }
    }

    public function full(string $id): ?array
    {
        $row = $this->row($id);
        if (!$row) return null;
        $row['config'] = json_decode((string)$row['config_json'], true) ?: [];
        $row['_secrets'] = $this->secrets->decrypt((string)$row['secret_enc']);
        $row['verify_tls'] = (bool)$row['verify_tls'];
        return $row;
    }

    private function row(string $id): ?array
    {
        $stmt = $this->db->pdo()->prepare('SELECT * FROM integrations WHERE id = :id');
        $stmt->execute(['id' => $id]);
        $row = $stmt->fetch();
        return is_array($row) ? $row : null;
    }

    private function publicRow(array $row): array
    {
        $secrets = $this->secrets->decrypt((string)($row['secret_enc'] ?? ''));
        $row['config'] = json_decode((string)($row['config_json'] ?? '{}'), true) ?: [];
        $row['has_secrets'] = array_map(static fn($v): bool => $v !== '', $secrets);
        $row['refresh_seconds'] = $this->refreshSeconds($row);
        $row['verify_tls'] = (bool)$row['verify_tls'];
        $row['enabled'] = (bool)$row['enabled'];
        unset($row['secret_enc'], $row['config_json']);
        return $row;
    }

    private function typeInfo(string $type): ?array
    {
        // Asked for every listed integration; reading all manifests each time would add up.
        if (!isset($this->types[$type])) $this->types = array_column($this->addons->integrationTypes(), null, 'type');
        return $this->types[$type] ?? null;
    }

    private function manifestForType(string $type): ?array
    {
        foreach ($this->addons->enabledManifests() as $manifest) {
            if (($manifest['integration']['type'] ?? '') === $type) return $manifest;
        }
        return null;
    }

    private function updateStatus(string $id, string $status, string $error): void
    {
        $stmt = $this->db->pdo()->prepare('UPDATE integrations SET last_status=:status,last_error=:error,last_checked_at=:checked WHERE id=:id');
        $stmt->execute([
            'status' => $status,
            'error' => mb_substr($error, 0, 500),
            'checked' => gmdate(DATE_ATOM),
            'id' => $id,
        ]);
    }
}
