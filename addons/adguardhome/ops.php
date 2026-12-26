<?php
declare(strict_types=1);

use PenguLab\OpsClient;
use PenguLab\OpsTools;

$top = static function (mixed $rows, int $n = 10): array {
    $out = [];
    foreach (array_slice(is_array($rows) ? $rows : [], 0, $n) as $row) foreach (is_array($row) ? $row : [] as $key => $value) $out[] = "$key: $value";
    return $out;
};
return [
    'prompt' => "Prüfe bei „eine Seite geht nicht“ zuerst, ob AdGuard Home die Domain blockiert, und nenne Domain, Gerät und Filterregel.\nBei „langsam“ zählen die mittlere Verarbeitungszeit und die Antwortzeit der Upstream-Server: unter 50 ms ist normal, über 150 ms spürbar.\nEin hoher Blockieranteil ist kein Fehler.",
    'questions' => ['Warum funktioniert eine Webseite nicht?', 'Welche Domains werden am häufigsten blockiert?', 'Ist DNS gerade langsam?'],
    'keywords' => ['dns', 'adguard', 'webseite', 'seite', 'blockiert', 'werbung', 'domain', 'langsam', 'netzwerk', 'internet', 'website'],
    'client' => static fn(array $i): array => ($i['username'] ?? '') !== '' || ($i['_secrets']['password'] ?? '') !== '' ? ['basic' => $i['username'] . ':' . ($i['_secrets']['password'] ?? '')] : [],
    'metrics' => static fn(array $s): array => [
        'blocked' => ['label' => 'Blockiert', 'value' => $s['blocked_percent'] ?? null, 'unit' => '%', 'watch' => false, 'main' => true],
        'processing' => ['label' => 'DNS-Verarbeitung', 'value' => $s['avg_processing_ms'] ?? null, 'unit' => 'ms', 'main' => true],
        'queries' => ['label' => 'Anfragen im Statistikzeitraum', 'value' => $s['queries'] ?? null],
    ],
    'findings' => static fn(array $s): array => [
        empty($s['protection']) ? ['key' => 'protection', 'severity' => 'warning', 'message' => 'Der Schutz ist ausgeschaltet oder pausiert'] : null,
        ($s['status'] ?? '') === 'offline' ? ['key' => 'dns', 'severity' => 'critical', 'message' => 'Der DNS-Server von AdGuard Home läuft nicht'] : null,
    ],
    'prefetch' => static fn(string $q): array => preg_match('/(?:https?:\/\/)?((?:[a-z0-9-]+\.)+[a-z]{2,})/i', $q, $m) ? [['pruefen', ['domain' => $m[1]]], ['uebersicht', []]] : [['uebersicht', []]],
    'tools' => [
        'uebersicht' => [
            'label' => 'DNS-Übersicht',
            'description' => 'Aktivste Geräte, meistgefragte und meistblockierte Domains sowie Antwortzeiten der Upstream-Server.',
            'run' => static function (OpsClient $api) use ($top): array {
                $s = $api->json('/control/stats');
                $ms = static fn(array $lines): array => array_map(static fn($l): string => preg_replace_callback('/: ([\d.e-]+)$/i', static fn($m): string => ': ' . round((float)$m[1] * 1000, 1) . ' ms', $l), $lines);
                return ['Anfragen' => $s['num_dns_queries'] ?? 0, 'Blockiert' => $s['num_blocked_filtering'] ?? 0, 'Verarbeitung im Mittel' => round((float)($s['avg_processing_time'] ?? 0) * 1000, 1) . ' ms', 'Upstream-Antwortzeiten' => $ms($top($s['top_upstreams_avg_time'] ?? [], 6)), 'Aktivste Geräte' => $top($s['top_clients'] ?? []), 'Meistgefragt' => $top($s['top_queried_domains'] ?? []), 'Meistblockiert' => $top($s['top_blocked_domains'] ?? [])];
            },
        ],
        'pruefen' => [
            'label' => 'Domain prüfen',
            'description' => 'Prüft, ob eine Domain gefiltert wird und durch welche Regel, und zeigt die letzten Anfragen dazu.',
            'params' => ['domain' => ['type' => 'string', 'description' => 'Domain']], 'required' => ['domain'],
            'run' => static function (OpsClient $api, array $a, array $env): array {
                $domain = trim((string)$a['domain']);
                $check = $api->json('/control/filtering/check_host', ['name' => $domain]);
                $log = $api->optional('/control/querylog', ['search' => $domain, 'limit' => 25]) ?? [];
                return ['Ergebnis' => $check['reason'] ?? 'unbekannt', 'Regeln' => array_column($check['rules'] ?? [], 'text'), 'Letzte Anfragen' => array_map(static fn($r): string => OpsTools::when($r['time'] ?? 0, $env) . ' ' . ($r['question']['name'] ?? $r['question']['host'] ?? '') . ' von ' . ($r['client_info']['name'] ?? '' ?: ($r['client'] ?? '')) . ': ' . ($r['reason'] ?? '') . ', ' . ($r['elapsedMs'] ?? '?') . ' ms', array_slice($log['data'] ?? [], 0, 25))];
            },
        ],
    ],
];
