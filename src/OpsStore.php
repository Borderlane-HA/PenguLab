<?php
declare(strict_types=1);

namespace PenguLab;

use PDO;

/** Rules, findings and settings of PenguOps. */
final class OpsStore
{
    private const SCHEMA = '3';
    public const RULES = [
        'enabled' => true, 'interval' => 60, 'history' => true, 'notify' => true, 'ai' => true, 'ai_logs' => false,
        'prompt' => '', 'depends_on' => '', 'warning' => 85, 'critical' => 95, 'required' => [], 'entities' => [],
        'entity_grace' => 300, 'maintenance_until' => 0,
    ];
    public const INTERVALS = [15, 30, 60, 120, 300, 900, 3600];
    public const SETTINGS = [
        'timezone' => '', 'knowledge' => '', 'history_mb' => 200, 'default_profile' => '', 'max_rounds' => 6,
        'notify' => [
            'channel' => '', 'ha_integration' => '', 'ha_service' => '', 'ntfy_url' => '', 'ntfy_token' => '',
            'min_severity' => 'critical', 'delay' => 120, 'recovery' => true,
            'quiet_from' => '', 'quiet_to' => '', 'quiet_critical' => true, 'report_time' => '', 'report_ai' => false,
        ],
    ];

    public static function install(PDO $p): void
    {
        $p->exec("CREATE TABLE IF NOT EXISTS ops_snapshots (integration_id TEXT PRIMARY KEY, observed_at INTEGER NOT NULL, ok INTEGER NOT NULL, data_json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ops_rules (integration_id TEXT PRIMARY KEY, config_json TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS ops_incidents (id TEXT PRIMARY KEY, integration_id TEXT NOT NULL, rule_key TEXT NOT NULL, severity TEXT NOT NULL, message TEXT NOT NULL, first_seen INTEGER NOT NULL, last_seen INTEGER NOT NULL, resolved_at INTEGER);
CREATE INDEX IF NOT EXISTS ops_incident_lookup ON ops_incidents(integration_id,rule_key,resolved_at);
CREATE TABLE IF NOT EXISTS ops_ai_profiles (id TEXT PRIMARY KEY, name TEXT NOT NULL, provider TEXT NOT NULL, base_url TEXT NOT NULL, model TEXT NOT NULL, secret_enc TEXT NOT NULL, max_tokens INTEGER NOT NULL, timeout INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS ops_chats (id TEXT PRIMARY KEY, title TEXT NOT NULL, profile_id TEXT NOT NULL, kind TEXT NOT NULL DEFAULT 'chat', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS ops_messages (id INTEGER PRIMARY KEY AUTOINCREMENT, chat_id TEXT NOT NULL, role TEXT NOT NULL, content TEXT NOT NULL DEFAULT '', status TEXT NOT NULL DEFAULT 'done', scope_json TEXT NOT NULL DEFAULT '[]', steps_json TEXT NOT NULL DEFAULT '[]', usage_json TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL, finished_at INTEGER);
CREATE INDEX IF NOT EXISTS ops_message_chat ON ops_messages(chat_id,id);
CREATE TABLE IF NOT EXISTS ops_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);");
        OpsMetrics::install($p);
        self::column($p, 'ops_incidents', 'notified_at', 'INTEGER');
        self::column($p, 'ops_incidents', 'recovery_sent', 'INTEGER');
        self::column($p, 'ops_ai_profiles', 'live_ok', 'INTEGER NOT NULL DEFAULT 0');
        self::setMeta($p, 'schema', self::SCHEMA);
    }

    /** Existing installations get the new tables with the first request after an update. */
    public static function ensure(PDO $p): void
    {
        try { if (self::meta($p, 'schema') === self::SCHEMA) return; } catch (\Throwable) { /* not installed yet */ }
        self::install($p);
    }

    private static function column(PDO $p, string $table, string $name, string $type): void
    {
        foreach ($p->query("PRAGMA table_info($table)")->fetchAll() as $column) if ($column['name'] === $name) return;
        $p->exec("ALTER TABLE $table ADD COLUMN $name $type");
    }

    public static function meta(PDO $p, string $key, string $default = ''): string
    {
        $q = $p->prepare('SELECT value FROM ops_meta WHERE key=?');
        $q->execute([$key]);
        $value = $q->fetchColumn();
        return $value === false ? $default : (string)$value;
    }

    public static function setMeta(PDO $p, string $key, string $value): void
    {
        $p->prepare('INSERT INTO ops_meta VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value')->execute([$key, $value]);
    }

    public static function settings(PDO $p): array
    {
        $saved = json_decode(self::meta($p, 'settings', '{}'), true) ?: [];
        $settings = array_intersect_key($saved, self::SETTINGS) + self::SETTINGS;
        $settings['notify'] = array_intersect_key(is_array($settings['notify']) ? $settings['notify'] : [], self::SETTINGS['notify']) + self::SETTINGS['notify'];
        return $settings;
    }

    /** Accepts any part of the settings; unknown keys are ignored. */
    public static function saveSettings(PDO $p, Secrets $secrets, array $in): void
    {
        $s = self::settings($p);
        if (isset($in['timezone'])) { try { $s['timezone'] = $in['timezone'] === '' ? '' : (new \DateTimeZone((string)$in['timezone']))->getName(); } catch (\Throwable) { throw new \RuntimeException('Unbekannte Zeitzone.'); } }
        if (isset($in['knowledge'])) $s['knowledge'] = mb_substr(trim((string)$in['knowledge']), 0, 6000);
        if (isset($in['history_mb'])) $s['history_mb'] = max(20, min(5000, (int)$in['history_mb']));
        if (isset($in['default_profile'])) $s['default_profile'] = (string)$in['default_profile'];
        if (isset($in['max_rounds'])) $s['max_rounds'] = max(1, min(12, (int)$in['max_rounds']));
        if (is_array($in['notify'] ?? null)) {
            $n = $in['notify'];
            $old = $s['notify'];
            $time = static fn(mixed $v): string => preg_match('/^([01]\d|2[0-3]):[0-5]\d$/', (string)$v) ? (string)$v : '';
            $url = trim((string)($n['ntfy_url'] ?? $old['ntfy_url']));
            if ($url !== '' && !preg_match('~^https?://[^\s/@]+/[^\s]+$~i', $url)) throw new \RuntimeException('Die ntfy-Adresse braucht ein Thema, zum Beispiel https://ntfy.sh/mein-thema.');
            $token = trim((string)($n['ntfy_token'] ?? ''));
            // A token must not travel to another server because only the address was changed.
            $keep = parse_url($url, PHP_URL_HOST) === parse_url($old['ntfy_url'], PHP_URL_HOST) ? $old['ntfy_token'] : '';
            $s['notify'] = [
                'channel' => in_array($n['channel'] ?? $old['channel'], ['', 'homeassistant', 'ntfy'], true) ? ($n['channel'] ?? $old['channel']) : '',
                'ha_integration' => (string)($n['ha_integration'] ?? $old['ha_integration']),
                'ha_service' => preg_replace('/[^a-z0-9_]/', '', (string)($n['ha_service'] ?? $old['ha_service'])),
                'ntfy_url' => $url,
                'ntfy_token' => $token !== '' ? $secrets->encrypt(['token' => $token]) : (!empty($n['clear_token']) ? '' : $keep),
                'min_severity' => in_array($n['min_severity'] ?? '', ['info', 'warning', 'critical'], true) ? $n['min_severity'] : $old['min_severity'],
                'delay' => max(0, min(3600, (int)($n['delay'] ?? $old['delay']))),
                'recovery' => (bool)($n['recovery'] ?? $old['recovery']),
                'quiet_from' => $time($n['quiet_from'] ?? $old['quiet_from']),
                'quiet_to' => $time($n['quiet_to'] ?? $old['quiet_to']),
                'quiet_critical' => (bool)($n['quiet_critical'] ?? $old['quiet_critical']),
                'report_time' => $time($n['report_time'] ?? $old['report_time']),
                'report_ai' => (bool)($n['report_ai'] ?? $old['report_ai']),
            ];
        }
        self::setMeta($p, 'settings', json_encode($s, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE));
        // A report time that has already passed today starts tomorrow.
        $local = (new \DateTimeImmutable('now'))->setTimezone(self::timezone($p));
        if ($s['notify']['report_time'] !== '' && $s['notify']['report_time'] !== ($old['report_time'] ?? $s['notify']['report_time']) && $local->format('H:i') >= $s['notify']['report_time']) self::setMeta($p, 'report_day', $local->format('Y-m-d'));
        self::setMeta($p, 'notify_retry', '0');
    }

    public static function saveRules(PDO $p, string $id, array $rules): void
    {
        $p->prepare('INSERT INTO ops_rules VALUES(?,?) ON CONFLICT(integration_id) DO UPDATE SET config_json=excluded.config_json')->execute([$id, json_encode($rules, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE)]);
    }

    /** All services PenguOps watches: the integrations and, as one entry, the app tiles. */
    public static function sources(array $ctx): array
    {
        $out = $ctx['integrations']->list();
        if (AppMonitor::active($ctx['db']->pdo())) $out[] = ['id' => 'apps', 'type' => 'apps', 'name' => 'Apps', 'enabled' => true];
        return $out;
    }

    public static function timezone(PDO $p): \DateTimeZone
    {
        foreach ([self::settings($p)['timezone'], (string)getenv('TZ'), date_default_timezone_get()] as $name) {
            if ($name === '') continue;
            try { return new \DateTimeZone($name); } catch (\Throwable) { continue; }
        }
        return new \DateTimeZone('UTC');
    }

    public static function rules(PDO $p, string $id): array
    {
        $q = $p->prepare('SELECT config_json FROM ops_rules WHERE integration_id=?');
        $q->execute([$id]);
        return array_intersect_key(json_decode((string)$q->fetchColumn(), true) ?: [], self::RULES) + self::RULES;
    }

    /** Checks that apply to several services, plus those of the package itself. */
    public static function evaluate(string $type, array $s, array $r, int $now, array $definition = []): array
    {
        $issues = [];
        $checks = 1;
        if (!in_array($type, ['proxmox', 'docker', 'portainer'], true)) $r['required'] = [];
        $add = static function (string $key, string $severity, string $message) use (&$issues): void { $issues[] = ['key' => $key, 'severity' => $severity, 'message' => $message]; };
        $number = static fn(float $v): string => str_replace('.', ',', (string)round($v, 1));
        foreach (['cpu_percent' => 'CPU', 'memory_percent' => 'RAM', 'storage_percent' => 'Speicher', 'disk_percent' => 'Festplatte'] as $k => $label) {
            if (!isset($s[$k]) || !is_numeric($s[$k])) continue;
            $checks++;
            $v = (float)$s[$k];
            if ($v >= $r['warning']) $add($k, $v >= $r['critical'] ? 'critical' : 'warning', "$label: {$number($v)} % belegt" . ($k === 'cpu_percent' ? ' (Mittel über 5 Minuten)' : '') . ", Grenze {$r['warning']} %");
        }
        foreach (($s['ops_resources'] ?? []) as $resource) {
            if (!isset($resource['used_percent']) || !is_numeric($resource['used_percent'])) continue;
            $checks++;
            $v = (float)$resource['used_percent'];
            if ($v >= $r['warning']) $add('storage:' . $resource['id'], $v >= $r['critical'] ? 'critical' : 'warning', 'Speicher ' . preg_replace('~^storage/~', '', (string)$resource['id']) . ": {$number($v)} % belegt");
        }
        if (isset($s['nodes_total'], $s['nodes_online'])) {
            $checks++;
            if ($s['nodes_online'] < $s['nodes_total']) $add('nodes', 'critical', ($s['nodes_total'] - $s['nodes_online']) . ' von ' . $s['nodes_total'] . ' Proxmox-Nodes offline');
        }
        $items = $s['containers'] ?? $s['ops_guests'] ?? [];
        foreach ($items as $item) {
            $id = (string)($item['id'] ?? $item['name'] ?? '');
            $name = (string)($item['name'] ?? $id);
            $state = strtolower((string)($item['state'] ?? ''));
            $status = strtolower((string)($item['status'] ?? ''));
            $checks++;
            if (str_contains($status, '(unhealthy)')) $add('unhealthy:' . $id, 'critical', "Container $name meldet „unhealthy“");
            if ($state === 'restarting') $add('restarting:' . $id, 'warning', "Container $name startet immer wieder neu");
            if (in_array($id, $r['required'], true) && $state !== 'running') $add('required:' . $id, 'critical', "$name läuft nicht, ist aber als Pflicht markiert (Zustand: $state)");
        }
        foreach ($r['required'] as $id) {
            if (!array_filter($items, static fn($x) => (string)($x['id'] ?? $x['name'] ?? '') === $id)) $add('missing:' . $id, 'warning', "Pflicht-Ressource $id fehlt in den gelieferten Daten");
        }
        foreach (($s['ops_entities'] ?? []) as $entity) {
            $checks++;
            $id = (string)$entity['entity_id'];
            $name = (string)($entity['name'] ?? $id);
            if (!empty($entity['error'])) { $add('entity-read:' . $id, 'warning', "$name konnte nicht gelesen werden"); continue; }
            $changed = strtotime((string)($entity['last_changed'] ?? ''));
            if (in_array($entity['state'] ?? '', ['unavailable', 'unknown'], true) && $changed !== false && $now - $changed >= $r['entity_grace']) $add('entity:' . $id, 'warning', "$name ist nicht verfügbar");
        }
        if (isset($s['ops_partial']) && $s['ops_partial']) $add('partial', 'warning', 'Ein Teil der Daten konnte nicht abgefragt werden');
        if (isset($definition['findings'])) {
            foreach (($definition['findings'])($s, $r) as $issue) {
                $checks++;
                if ($issue === null) continue;
                $add((string)$issue['key'], (string)$issue['severity'], (string)$issue['message']);
                // Some services know themselves since when a problem exists.
                if (!empty($issue['since'])) $issues[count($issues) - 1]['since'] = (int)$issue['since'];
            }
        }
        return ['issues' => $issues, 'checks' => $checks];
    }

    public static function record(PDO $p, string $id, array $issues, int $now, bool $preserveMissing = false): void
    {
        $p->exec('BEGIN IMMEDIATE');
        try {
            $q = $p->prepare('SELECT * FROM ops_incidents WHERE integration_id=? AND resolved_at IS NULL');
            $q->execute([$id]);
            $open = array_column($q->fetchAll(), null, 'rule_key');
            foreach ($issues as $issue) {
                if (isset($open[$issue['key']])) {
                    $p->prepare('UPDATE ops_incidents SET last_seen=?,severity=?,message=? WHERE id=?')->execute([$now, $issue['severity'], $issue['message'], $open[$issue['key']]['id']]);
                    unset($open[$issue['key']]);
                } else {
                    $p->prepare('INSERT INTO ops_incidents(id,integration_id,rule_key,severity,message,first_seen,last_seen) VALUES(?,?,?,?,?,?,?)')->execute([Database::uuid('incident'), $id, $issue['key'], $issue['severity'], $issue['message'], $now, $now]);
                }
            }
            if (!$preserveMissing) foreach ($open as $row) $p->prepare('UPDATE ops_incidents SET resolved_at=? WHERE id=?')->execute([$now, $row['id']]);
            $p->exec('COMMIT');
        } catch (\Throwable $e) { $p->exec('ROLLBACK'); throw $e; }
    }

    /** Current situation of all services the user may see. */
    public static function report(array $ctx, bool $incidents = true): array
    {
        $p = $ctx['db']->pdo();
        $now = time();
        $services = [];
        $history = [];
        $count = ['critical' => 0, 'warning' => 0, 'info' => 0, 'unknown' => 0, 'maintenance' => 0];
        foreach (self::sources($ctx) as $integration) {
            $id = $integration['id'];
            if (isset($ctx['auth']) && !$ctx['auth']->canIntegration($id)) continue;
            $r = self::rules($p, $id);
            if (!$r['enabled']) continue;
            $q = $p->prepare('SELECT * FROM ops_snapshots WHERE integration_id=?');
            $q->execute([$id]);
            $row = $q->fetch();
            $data = $row ? (json_decode($row['data_json'], true) ?: []) : [];
            $age = $row ? $now - (int)$row['observed_at'] : null;
            $issues = [];
            if ($r['maintenance_until'] > $now) { $status = 'maintenance'; $count['maintenance']++; }
            elseif (!$row || $age > max(300, $r['interval'] * 3)) { $status = 'unknown'; $count['unknown']++; }
            else {
                $issues = $data['_issues'] ?? self::evaluate($integration['type'], $data, $r, $now)['issues'];
                $status = 'healthy';
                foreach ($issues as $issue) {
                    $count[$issue['severity']]++;
                    if ($issue['severity'] === 'critical') $status = 'critical';
                    elseif ($issue['severity'] === 'warning' && $status !== 'critical') $status = 'warning';
                }
                if (!$row['ok']) { $status = 'offline'; }
            }
            $q = $p->prepare('SELECT * FROM ops_incidents WHERE integration_id=? ORDER BY resolved_at IS NULL DESC,last_seen DESC LIMIT 60');
            $q->execute([$id]);
            $rows = $q->fetchAll();
            $since = [];
            foreach ($rows as $incident) if ($incident['resolved_at'] === null) $since[$incident['rule_key']] = (int)$incident['first_seen'];
            foreach ($issues as &$issue) $issue['since'] ??= $since[$issue['key']] ?? $now;
            unset($issue);
            if ($incidents) $history = array_merge($history, $rows);
            $services[$id] = [
                'id' => $id, 'name' => $integration['name'], 'type' => $integration['type'], 'status' => $status, 'age' => $age,
                'observed_at' => $row ? (int)$row['observed_at'] : null, 'interval' => $r['interval'], 'depends_on' => $r['depends_on'],
                'checks' => (int)($data['_checks'] ?? 0), 'issues' => $issues, 'values' => array_values($data['_values'] ?? []), 'caused_by' => '',
            ];
        }
        // A service that depends on one that is down is a consequence, not a second problem.
        foreach ($services as &$service) {
            $parent = $services[$service['depends_on']] ?? null;
            if ($parent && $parent['id'] !== $service['id'] && in_array($parent['status'], ['offline', 'critical'], true) && $service['status'] === 'offline') $service['caused_by'] = $parent['name'];
        }
        unset($service);
        $score = max(0, 100 - $count['critical'] * 15 - $count['warning'] * 5);
        $assessed = count($services) - $count['unknown'] - $count['maintenance'];
        usort($history, static fn($a, $b) => $b['last_seen'] <=> $a['last_seen']);
        return [
            'score' => $assessed > 0 ? $score : null, 'headline' => self::headline($count, $services, $assessed),
            'level' => $count['critical'] ? 'critical' : ($count['warning'] ? 'warning' : ($assessed > 0 ? 'healthy' : 'unknown')),
        ] + $count + [
            'assessed' => $assessed, 'total' => count($services), 'services' => array_values($services),
            'incidents' => array_slice($history, 0, 300), 'generated_at' => $now, 'worker_at' => (int)self::meta($p, 'collector_at', '0'),
        ];
    }

    private static function headline(array $count, array $services, int $assessed): string
    {
        if (!$services) return 'Noch keine Dienste angebunden';
        if ($assessed === 0) return $count['maintenance'] === count($services) ? 'Alle Dienste sind in Wartung' : (array_filter(array_column($services, 'observed_at')) ? 'Zurzeit kommen keine Messwerte an' : 'Warte auf die ersten Messwerte');
        $causes = array_filter($services, static fn($s) => $s['caused_by'] === '' && in_array($s['status'], ['critical', 'offline'], true));
        if (count($causes) === 1) {
            $cause = end($causes);
            $affected = count(array_filter($services, static fn($s) => $s['caused_by'] === $cause['name']));
            return $affected ? "{$cause['name']} ist gestört, " . ($affected === 1 ? 'ein weiterer Dienst hängt daran' : "$affected weitere Dienste hängen daran") : ($cause['status'] === 'offline' ? "{$cause['name']} ist nicht erreichbar" : "{$cause['name']} braucht Aufmerksamkeit");
        }
        if (count($causes) > 1) return count($causes) . ' Dienste sind gestört';
        if ($count['warning']) return $count['warning'] === 1 ? 'Ein Hinweis, sonst alles in Ordnung' : $count['warning'] . ' Hinweise, nichts Kritisches';
        return $count['unknown'] ? 'Keine Auffälligkeiten, einige Dienste liefern keine Daten' : 'Alles in Ordnung';
    }
}
