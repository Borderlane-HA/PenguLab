<?php
declare(strict_types=1);

use PenguLab\OpsClient;
use PenguLab\OpsTools;

$rpc = static function (OpsClient $api, string $method, array $params): array {
    $base = (string)preg_replace('~/api_jsonrpc\.php$~i', '', $api->base());
    $res = (new PenguLab\OpsClient(['base_url' => $base] + $api->integration, new PenguLab\HttpClient(), ['headers' => ['Authorization' => 'Bearer ' . $api->secret('api_token')]]))->post('/api_jsonrpc.php', ['jsonrpc' => '2.0', 'method' => $method, 'params' => $params, 'id' => 1], 15);
    if (isset($res['error'])) throw new RuntimeException('Zabbix: ' . ($res['error']['data'] ?? $res['error']['message'] ?? 'Fehler'));
    return is_array($res['result'] ?? null) ? $res['result'] : [];
};
$levels = ['Nicht klassifiziert', 'Information', 'Warnung', 'Durchschnitt', 'Hoch', 'Katastrophe'];
$host = static function (OpsClient $api, string $q) use ($rpc): ?array {
    $rows = $rpc($api, 'host.get', ['output' => ['hostid', 'name', 'host', 'status'], 'monitored_hosts' => true]);
    $q = mb_strtolower(trim($q));
    foreach ($rows as $r) if (mb_strtolower($r['name']) === $q || mb_strtolower($r['host']) === $q) return $r;
    foreach ($rows as $r) if ($q !== '' && strlen($r['name']) > 2 && (str_contains($q, mb_strtolower($r['name'])) || str_contains(mb_strtolower($r['name'] . ' ' . $r['host']), $q))) return $r;
    return null;
};
$problems = static function (OpsClient $api, array $a, array $env) use ($levels): array {
    $s = $api->summary();
    return ['Offen' => $s['problems_total'] ?? 0, 'Nicht erreichbare Hosts' => $s['unreachable_hosts'] ?? [], 'Probleme' => array_map(static fn($p): string => OpsTools::when($p['clock'], $env) . " [{$levels[$p['severity']]}] {$p['host']}: {$p['name']}" . ($p['acknowledged'] ? ' (bestätigt)' : ''), $s['recent_problems'] ?? []) ?: ['keine']];
};
return [
    'prompt' => "Fasse Probleme zusammen, die dieselbe Ursache haben: Ist ein Host nicht erreichbar, sind seine übrigen Probleme meist nur Folgen.\nOrdne nach Schweregrad und Alter. Seit Wochen offene Probleme sind eher Aufräumarbeit als ein akuter Fall, sag das so.\nHole dir für die Ursache die aktuellen Werte und den Verlauf des betroffenen Hosts.",
    'questions' => ['Welche Probleme sind gerade am wichtigsten?', 'Was ist in den letzten 24 Stunden neu dazugekommen?', 'Welche alten Probleme kann ich aufräumen?'],
    'keywords' => ['zabbix', 'problem', 'probleme', 'trigger', 'überwachung', 'monitoring', 'host', 'alarm', 'server', 'erreichbar'],
    'options' => ['recent_problem_limit' => '20', 'min_severity' => '0', 'show_acknowledged' => true, 'show_suppressed' => false, 'problem_sort' => 'severity'],
    'metrics' => static fn(array $s): array => [
        'problems' => ['label' => 'Offene Probleme', 'value' => $s['problems_total'] ?? null, 'main' => true],
        'high' => ['label' => 'Ab Hoch', 'value' => $s['problems_high'] ?? null, 'main' => true],
        'unreachable' => ['label' => 'Nicht erreichbare Hosts', 'value' => $s['hosts_unreachable'] ?? null],
    ],
    'findings' => static function (array $s): array {
        $out = [];
        // Severity "High" and above count as findings of their own; the rest stays in Zabbix.
        foreach ($s['recent_problems'] ?? [] as $p) if ($p['severity'] >= 4 && !$p['acknowledged']) $out[] = ['key' => 'zbx:' . md5($p['host'] . '|' . $p['name']), 'severity' => $p['severity'] === 5 ? 'critical' : 'warning', 'message' => ($p['host'] !== '' ? $p['host'] . ': ' : '') . $p['name'], 'since' => $p['clock']];
        return $out ?: [null];
    },
    'prefetch' => static fn(string $q): array => preg_match('/neu|gestern|letzten|seit wann|passiert/iu', $q) ? [['probleme', []], ['ereignisse', ['stunden' => 24]]] : [['probleme', []]],
    'tools' => [
        'probleme' => ['label' => 'Offene Probleme', 'description' => 'Offene Probleme nach Schweregrad mit Host und Beginn, dazu nicht erreichbare Hosts.', 'run' => $problems],
        'ereignisse' => [
            'label' => 'Problemverlauf',
            'description' => 'Probleme, die im Zeitraum begonnen haben, auch bereits behobene.',
            'params' => ['stunden' => ['type' => 'integer', 'description' => 'Zeitraum in Stunden'], 'host' => ['type' => 'string', 'description' => 'Optional: Hostname']],
            'run' => static function (OpsClient $api, array $a, array $env) use ($rpc, $host, $levels): array {
                $h = max(1, min(720, (int)($a['stunden'] ?? 24)));
                $params = ['output' => ['eventid', 'name', 'clock', 'severity', 'r_eventid'], 'selectHosts' => ['name'], 'source' => 0, 'object' => 0, 'value' => 1, 'time_from' => time() - $h * 3600, 'sortfield' => ['clock'], 'sortorder' => 'DESC', 'limit' => 80];
                if (!empty($a['host']) && ($found = $host($api, (string)$a['host']))) $params['hostids'] = [$found['hostid']];
                return ['Zeitraum' => "$h Stunden", 'Ereignisse' => array_map(static fn($e): string => OpsTools::when($e['clock'], $env) . " [{$levels[(int)$e['severity']]}] " . implode(', ', array_column($e['hosts'] ?? [], 'name')) . ": {$e['name']}" . ((int)$e['r_eventid'] ? ' (behoben)' : ' (offen)'), $rpc($api, 'event.get', $params)) ?: ['keine']];
            },
        ],
        'host_werte' => [
            'label' => 'Messwerte eines Hosts',
            'description' => 'Aktuelle Messwerte eines Hosts, gefiltert nach Suchbegriff wie cpu, memory, disk oder ping.',
            'params' => ['host' => ['type' => 'string', 'description' => 'Hostname'], 'suche' => ['type' => 'string', 'description' => 'Teil des Item-Namens']], 'required' => ['host'],
            'run' => static function (OpsClient $api, array $a, array $env) use ($rpc, $host): array {
                $h = $host($api, (string)$a['host']);
                if (!$h) return ['Hinweis' => 'Kein überwachter Host mit diesem Namen.'];
                $params = ['output' => ['itemid', 'name', 'lastvalue', 'units', 'lastclock', 'value_type'], 'hostids' => [$h['hostid']], 'monitored' => true, 'sortfield' => 'name', 'limit' => 60];
                if (!empty($a['suche'])) $params['search'] = ['name' => (string)$a['suche']];
                return ['Host' => $h['name'], 'Werte' => array_map(static fn($i): string => "[{$i['itemid']}] {$i['name']}: " . mb_substr((string)$i['lastvalue'], 0, 60) . " {$i['units']} (" . OpsTools::when($i['lastclock'], $env) . ')', array_filter($rpc($api, 'item.get', $params), static fn($i): bool => (int)$i['lastclock'] > 0)) ?: ['nichts gefunden']];
            },
        ],
        'verlauf' => [
            'label' => 'Verlauf eines Messwerts',
            'description' => 'Verlauf eines Zahlenwerts. Die itemid liefert host_werte.',
            'params' => ['itemid' => ['type' => 'string', 'description' => 'itemid'], 'stunden' => ['type' => 'integer', 'description' => 'Zeitraum in Stunden']], 'required' => ['itemid'],
            'run' => static function (OpsClient $api, array $a, array $env) use ($rpc): array {
                $h = max(1, min(720, (int)($a['stunden'] ?? 24)));
                $item = $rpc($api, 'item.get', ['output' => ['name', 'units', 'value_type'], 'itemids' => [(string)$a['itemid']]])[0] ?? null;
                if (!$item || !in_array((string)$item['value_type'], ['0', '3'], true)) return ['Hinweis' => 'Kein Zahlenwert mit dieser itemid.'];
                $rows = $h <= 24
                    ? array_map(static fn($r): array => [(int)$r['clock'], (float)$r['value']], $rpc($api, 'history.get', ['output' => 'extend', 'history' => (int)$item['value_type'], 'itemids' => [(string)$a['itemid']], 'time_from' => time() - $h * 3600, 'sortfield' => 'clock', 'limit' => 5000]))
                    : array_map(static fn($r): array => [(int)$r['clock'], (float)$r['value_avg']], $rpc($api, 'trend.get', ['output' => ['clock', 'value_avg'], 'itemids' => [(string)$a['itemid']], 'time_from' => time() - $h * 3600, 'limit' => 2000]));
                return ['Messwert' => $item['name'] . ' ' . $item['units'], 'Zeitraum' => "$h Stunden"] + OpsTools::series($rows, $env);
            },
        ],
    ],
];
