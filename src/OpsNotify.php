<?php
declare(strict_types=1);

namespace PenguLab;

use PDO;
use RuntimeException;

/** Sends findings and the daily report to a phone, through Home Assistant or ntfy. */
final class OpsNotify
{
    private const LEVEL = ['info' => 0, 'warning' => 1, 'critical' => 2];
    private const COOLDOWN = 1800;

    public static function run(array $ctx): void
    {
        $p = $ctx['db']->pdo();
        $n = OpsStore::settings($p)['notify'];
        if ($n['channel'] === '' || time() < (int)OpsStore::meta($p, 'notify_retry', '0')) return;
        try {
            self::findings($ctx, $n);
            self::report($ctx, $n);
            if (OpsStore::meta($p, 'notify_error') !== '') OpsStore::setMeta($p, 'notify_error', '');
        } catch (\Throwable $e) {
            OpsStore::setMeta($p, 'notify_error', mb_substr($e->getMessage(), 0, 300));
            OpsStore::setMeta($p, 'notify_retry', (string)(time() + 60));
        }
    }

    private static function findings(array $ctx, array $n): void
    {
        $p = $ctx['db']->pdo();
        $now = time();
        $integrations = array_column($ctx['integrations']->list(), null, 'id');
        $quiet = self::quiet($p, $n, $now);
        $rules = [];
        foreach ($integrations as $id => $i) $rules[$id] = OpsStore::rules($p, $id);
        $down = array_flip(array_column($p->query('SELECT integration_id FROM ops_snapshots WHERE ok=0')->fetchAll(), 'integration_id'));
        $rows = $p->query("SELECT * FROM ops_incidents WHERE (notified_at IS NULL AND resolved_at IS NULL) OR (notified_at IS NOT NULL AND recovery_sent IS NULL AND resolved_at IS NOT NULL) ORDER BY first_seen")->fetchAll();
        $new = $over = [];
        foreach ($rows as $row) {
            $r = $rules[$row['integration_id']] ?? null;
            if (!$r || !$r['enabled'] || !$r['notify'] || $r['maintenance_until'] > $now) continue;
            if ($row['resolved_at'] !== null) { $over[] = $row; continue; }
            if (self::LEVEL[$row['severity']] < (self::LEVEL[$n['min_severity']] ?? 2) || (int)$row['first_seen'] > $now - (int)$n['delay']) continue;
            if ($quiet && !($n['quiet_critical'] && $row['severity'] === 'critical')) continue;
            // The cause has its own message; what depends on it stays silent.
            if (isset($down[$row['integration_id']], $down[$r['depends_on']]) && $r['depends_on'] !== $row['integration_id']) continue;
            // Something that keeps coming and going reports at most every half hour.
            $q = $p->prepare('SELECT MAX(notified_at) FROM ops_incidents WHERE integration_id=? AND rule_key=?');
            $q->execute([$row['integration_id'], $row['rule_key']]);
            if ((int)$q->fetchColumn() > $now - self::COOLDOWN) continue;
            $new[] = $row;
        }
        $lines = static fn(array $list): string => implode("\n", array_map(static fn($r): string => ($integrations[$r['integration_id']]['name'] ?? '') . ': ' . $r['message'], array_slice($list, 0, 8))) . (count($list) > 8 ? "\n… und " . (count($list) - 8) . ' weitere' : '');
        if ($new) {
            $critical = count(array_filter($new, static fn($r): bool => $r['severity'] === 'critical'));
            self::send($ctx, $n, count($new) === 1 ? ($critical ? 'Störung' : 'Hinweis') : count($new) . ' neue Befunde', $lines($new), $critical > 0);
            self::mark($p, $new, 'notified_at', $now);
        }
        if ($over) {
            if ($n['recovery'] && !$quiet) self::send($ctx, $n, 'Wieder in Ordnung', $lines($over), false);
            if (!$quiet || !$n['recovery']) self::mark($p, $over, 'recovery_sent', $now);
        }
    }

    private static function mark(PDO $p, array $rows, string $column, int $now): void
    {
        foreach ($rows as $row) $p->prepare("UPDATE ops_incidents SET $column=? WHERE id=?")->execute([$now, $row['id']]);
    }

    private static function quiet(PDO $p, array $n, int $now): bool
    {
        if ($n['quiet_from'] === '' || $n['quiet_to'] === '' || $n['quiet_from'] === $n['quiet_to']) return false;
        $time = (new \DateTimeImmutable('@' . $now))->setTimezone(OpsStore::timezone($p))->format('H:i');
        return $n['quiet_from'] < $n['quiet_to'] ? $time >= $n['quiet_from'] && $time < $n['quiet_to'] : $time >= $n['quiet_from'] || $time < $n['quiet_to'];
    }

    private static function report(array $ctx, array $n): void
    {
        $p = $ctx['db']->pdo();
        // An AI report was requested earlier: send it as soon as the answer is there.
        $pending = json_decode(OpsStore::meta($p, 'report_pending', ''), true);
        if (is_array($pending)) {
            $q = $p->prepare('SELECT status,content FROM ops_messages WHERE id=?');
            $q->execute([$pending['message']]);
            $row = $q->fetch();
            if ($row && in_array($row['status'], ['queued', 'running'], true) && time() - $pending['at'] < 1200) return;
            self::send($ctx, $n, 'Tagesbericht', $row && $row['status'] === 'done' ? self::plain($row['content']) : self::summary($ctx), false);
            OpsStore::setMeta($p, 'report_pending', '');
            return;
        }
        if ($n['report_time'] === '') return;
        $local = (new \DateTimeImmutable('now'))->setTimezone(OpsStore::timezone($p));
        $day = $local->format('Y-m-d');
        if ($local->format('H:i') < $n['report_time'] || OpsStore::meta($p, 'report_day') === $day) return;
        $profile = OpsStore::settings($p)['default_profile'];
        if ($n['report_ai'] && $profile !== '') {
            try {
                $asked = OpsChat::ask($ctx, 'Fasse die letzten 24 Stunden zusammen: Was war auffällig, was ist jetzt offen, was hat sich verändert, und was sollte ich heute tun?', $profile, '', [], 'report');
                OpsStore::setMeta($p, 'report_pending', (string)json_encode(['message' => $asked['message'], 'at' => time()]));
                OpsStore::setMeta($p, 'report_day', $day);
                return;
            } catch (RuntimeException) { /* fall back to the plain report */ }
        }
        self::send($ctx, $n, 'Tagesbericht', self::summary($ctx), false);
        OpsStore::setMeta($p, 'report_day', $day);
    }

    /** Report without AI. */
    public static function summary(array $ctx): string
    {
        $p = $ctx['db']->pdo();
        $report = OpsStore::report($ctx, false);
        $out = [$report['headline'] . '.'];
        foreach ($report['services'] as $s) foreach ($s['issues'] as $i) if ($i['severity'] !== 'info') $out[] = "• {$s['name']}: {$i['message']}";
        $q = $p->prepare('SELECT COUNT(*) FROM ops_incidents WHERE resolved_at>?');
        $q->execute([time() - 86400]);
        $done = (int)$q->fetchColumn();
        if ($done) $out[] = $done === 1 ? 'In den letzten 24 Stunden hat sich 1 Befund erledigt.' : "In den letzten 24 Stunden haben sich $done Befunde erledigt.";
        $services = OpsTools::services($ctx);
        foreach (array_slice(OpsTools::changes($ctx, $services, 24), 0, 3) as $line) $out[] = '• ' . $line;
        return implode("\n", array_slice($out, 0, 16));
    }

    private static function plain(string $markdown): string
    {
        return mb_substr(trim((string)preg_replace(['/^#{1,6}\s*/m', '/\*\*(.+?)\*\*/s', '/`([^`]*)`/', '/^\s*[-*]\s+/m'], ['', '$1', '$1', '• '], $markdown)), 0, 1500);
    }

    /** Services of the notify domain that Home Assistant offers. */
    public static function targets(array $ctx, string $integrationId): array
    {
        $out = [];
        foreach (OpsDefinitions::client($ctx, $integrationId)->json('/api/services') as $domain) {
            if (($domain['domain'] ?? '') !== 'notify') continue;
            foreach ($domain['services'] ?? [] as $key => $service) if ($key !== 'send_message' && $key !== 'persistent_notification') $out[] = ['id' => $key, 'name' => (string)($service['name'] ?? $key)];
        }
        usort($out, static fn($a, $b) => [!str_starts_with($a['id'], 'mobile_app_'), $a['id']] <=> [!str_starts_with($b['id'], 'mobile_app_'), $b['id']]);
        return $out;
    }

    public static function send(array $ctx, array $n, string $title, string $message, bool $urgent): void
    {
        $title = 'PenguOps: ' . $title;
        if ($n['channel'] === 'homeassistant') {
            if (!preg_match('/^[a-z0-9_]+$/', (string)$n['ha_service']) || $n['ha_integration'] === '') throw new RuntimeException('Für Meldungen über Home Assistant fehlt das Gerät.');
            $res = OpsDefinitions::client($ctx, $n['ha_integration'])->raw('POST', '/api/services/notify/' . $n['ha_service'], ['json' => ['title' => $title, 'message' => $message, 'data' => $urgent ? ['priority' => 'high', 'ttl' => 0, 'channel' => 'PenguOps'] : ['channel' => 'PenguOps']]]);
            if ($res['status'] !== 200) throw new RuntimeException('Home Assistant nimmt die Meldung nicht an (HTTP ' . $res['status'] . ').');
            return;
        }
        if ($n['channel'] === 'ntfy') {
            $url = rtrim((string)$n['ntfy_url'], '/');
            $topic = basename((string)parse_url($url, PHP_URL_PATH));
            if ($topic === '' || !preg_match('~^https?://~', $url)) throw new RuntimeException('Die ntfy-Adresse braucht ein Thema, zum Beispiel https://ntfy.sh/mein-thema.');
            $token = $n['ntfy_token'] !== '' ? ($ctx['secrets']->decrypt($n['ntfy_token'])['token'] ?? '') : '';
            $res = $ctx['integrations']->http()->request('POST', substr($url, 0, -strlen($topic) - 1), ['verify_tls' => true, 'headers' => $token !== '' ? ['Authorization' => 'Bearer ' . $token] : [], 'json' => ['topic' => $topic, 'title' => $title, 'message' => $message, 'priority' => $urgent ? 5 : 3, 'tags' => [$urgent ? 'rotating_light' : 'penguin']]]);
            if ($res['status'] !== 200) throw new RuntimeException('ntfy nimmt die Meldung nicht an (HTTP ' . $res['status'] . ').');
            return;
        }
        throw new RuntimeException('Kein Weg für Meldungen eingerichtet.');
    }
}
