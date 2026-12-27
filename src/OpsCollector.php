<?php
declare(strict_types=1);

namespace PenguLab;

/** Fetches every service at its own interval, stores values and evaluates them. */
final class OpsCollector
{
    /** @return int number of services that were due */
    public static function run(array $ctx, bool $all = false): int
    {
        $p = $ctx['db']->pdo();
        $settings = OpsStore::settings($p);
        $integrations = OpsStore::sources($ctx);
        $due = 0;
        $space = @disk_free_space($ctx['dataDir'] ?? dirname(__DIR__));
        $full = $space !== false && $space < 314572800;
        OpsStore::setMeta($p, 'disk_low', $full ? '1' : '0');
        foreach ($integrations as $integration) {
            $id = $integration['id'];
            $r = OpsStore::rules($p, $id);
            if (!$r['enabled'] || $r['maintenance_until'] > time()) continue;
            $q = $p->prepare('SELECT observed_at FROM ops_snapshots WHERE integration_id=?');
            $q->execute([$id]);
            if (!$all && time() - (int)$q->fetchColumn() < $r['interval'] - 2) continue;
            $due++;
            self::one($ctx, $integration, $r, !$full);
            OpsStore::setMeta($p, 'collector_at', (string)time());
        }
        $now = time();
        OpsStore::setMeta($p, 'collector_at', (string)$now);
        if ($now - (int)OpsStore::meta($p, 'rolled_at', '0') >= 900) {
            OpsMetrics::maintain($p, $now, (int)$settings['history_mb']);
            $p->prepare('DELETE FROM ops_incidents WHERE resolved_at IS NOT NULL AND resolved_at<?')->execute([$now - 90 * 86400]);
            $p->prepare('DELETE FROM ops_chats WHERE updated_at<?')->execute([$now - 30 * 86400]);
            $p->exec('DELETE FROM ops_messages WHERE chat_id NOT IN (SELECT id FROM ops_chats)');
            foreach (['ops_snapshots', 'ops_rules', 'ops_incidents', 'ops_series'] as $table) $p->exec("DELETE FROM $table WHERE integration_id<>'apps' AND integration_id NOT IN (SELECT id FROM integrations)");
        }
        return $due;
    }

    public static function one(array $ctx, array $integration, array $r, bool $history = true): void
    {
        $p = $ctx['db']->pdo();
        $id = $integration['id'];
        $type = $integration['type'];
        $definition = OpsDefinitions::for($ctx, $type);
        $started = microtime(true);
        $now = time();
        try {
            if ($type === 'apps') { $s = AppMonitor::summary($p); $fetched = $now; }
            else $s = $ctx['integrations']->collect($id, $definition['options'], $r['interval'] - 2, $fetched);
            $ms = (int)round((microtime(true) - $started) * 1000);
            if (isset($definition['collect'])) $s = ($definition['collect'])(OpsDefinitions::client($ctx, $id), $s, $r) + $s;
            $now = max($now, $fetched);
            $metrics = isset($definition['metrics']) ? ($definition['metrics'])($s) : self::generic($s);
            // Values shared with the dashboard keep their time, otherwise counters would seem to stand still.
            if ($type !== 'apps' && $fetched >= (int)$started) $metrics['ops.response'] = ['label' => 'Antwortzeit', 'value' => $ms, 'unit' => 'ms'];
            $values = OpsMetrics::store($p, $id, $metrics, $fetched, $history && $r['history']);
            // One busy second is no finding.
            foreach (['cpu_percent' => 'cpu'] as $field => $key) {
                if (!isset($s[$field])) continue;
                $average = OpsMetrics::average($p, $id, $key, 300, $now);
                if ($average !== null) $s[$field] = $average;
            }
            $result = OpsStore::evaluate($type, $s, $r, $now, $definition);
            $issues = $result['issues'];
            foreach ($values as $key => $value) {
                $label = $value['label'];
                if (!empty($metrics[$key]['forecast']) && ($f = OpsMetrics::forecast($p, $value['id'], $now)) && $f['days'] <= 45) {
                    $issues[] = ['key' => 'forecast:' . $key, 'severity' => $f['days'] <= 7 ? 'warning' : 'info', 'message' => "$label ist in etwa {$f['days']} Tagen voll (jetzt " . str_replace('.', ',', (string)$f['current']) . ' %, +' . str_replace('.', ',', (string)$f['per_day']) . ' % pro Tag)'];
                }
                if (in_array($value['unit'], ['%', 'ms', '°C'], true) && empty($metrics[$key]['forecast']) && ($metrics[$key]['watch'] ?? true) && ($a = OpsMetrics::anomaly($p, $value['id'], $value['unit'], $now))) {
                    $issues[] = ['key' => 'anomaly:' . $key, 'severity' => 'info', 'message' => "$label ist ungewöhnlich hoch: " . str_replace('.', ',', "{$a['value']} {$value['unit']}, sonst um {$a['usual']} {$value['unit']}")];
                }
            }
            $ok = true;
            OpsStore::record($p, $id, $issues, $now);
            $data = ['_issues' => $issues, '_checks' => $result['checks'], '_values' => $values];
        } catch (\Throwable $e) {
            // Missing data must not close findings that were open before.
            $ok = false;
            $issues = [['key' => 'api', 'severity' => 'critical', 'message' => 'Nicht erreichbar: ' . mb_substr($e->getMessage(), 0, 200)]];
            OpsStore::record($p, $id, $issues, $now, true);
            $data = ['_issues' => $issues, '_checks' => 1, '_values' => []];
        }
        $p->prepare('INSERT INTO ops_snapshots VALUES(?,?,?,?) ON CONFLICT(integration_id) DO UPDATE SET observed_at=excluded.observed_at,ok=excluded.ok,data_json=excluded.data_json')
            ->execute([$id, $now, $ok ? 1 : 0, json_encode($data, JSON_INVALID_UTF8_SUBSTITUTE | JSON_UNESCAPED_UNICODE | JSON_PARTIAL_OUTPUT_ON_ERROR)]);
    }

    /** Packages without ops.php: use percentages and mapped JSON fields. */
    private static function generic(array $s): array
    {
        $out = [];
        foreach ($s as $key => $value) if (is_string($key) && str_ends_with($key, '_percent') && is_numeric($value)) $out[$key] = ['label' => ucfirst(str_replace('_', ' ', substr($key, 0, -8))), 'value' => $value, 'unit' => '%'];
        foreach (is_array($s['fields'] ?? null) ? $s['fields'] : [] as $field) if (!empty($field['known']) && is_numeric($field['value'])) $out['field.' . $field['label']] = ['label' => $field['label'], 'value' => $field['value'], 'unit' => $field['unit'] ?? '', 'main' => true];
        return $out;
    }
}
