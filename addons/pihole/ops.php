<?php
declare(strict_types=1);

use PenguLab\HttpClient;
use PenguLab\OpsClient;
use PenguLab\OpsTools;

/** Pi-hole v6 sessions are limited: open one per question and close it again. */
$session = static function (OpsClient $api, callable $use): array {
    $password = $api->secret('password');
    $headers = [];
    if ($password !== '') {
        $res = $api->raw('POST', '/api/auth', ['json' => ['password' => $password]]);
        $sid = (string)($res['json']['session']['sid'] ?? '');
        if ($res['status'] !== 200 || $sid === '') throw new RuntimeException('Pi-hole lehnt die Anmeldung ab.');
        $headers = ['X-FTL-SID' => $sid];
    }
    $get = static function (string $path, array $query = []) use ($api, $headers): array {
        $res = $api->raw('GET', $path . ($query ? '?' . http_build_query($query, '', '&', PHP_QUERY_RFC3986) : ''), ['headers' => $headers]);
        return $res['status'] === 200 && is_array($res['json']) ? $res['json'] : [];
    };
    try { return $use($get); }
    finally { if ($headers) { try { $api->raw('DELETE', '/api/auth', ['headers' => $headers, 'timeout' => 4]); } catch (Throwable) {} } }
};

return [
    'prompt' => "Prüfe bei „eine Seite geht nicht“ zuerst, ob Pi-hole die Domain blockiert hat, und nenne Domain, Gerät und Liste.\nBei „langsam“ zählt die Antwortzeit der Upstream-Server: unter 50 ms ist normal, über 150 ms spürbar.\nEin hoher Blockieranteil ist kein Fehler. Ein einzelnes Gerät mit sehr vielen Anfragen dagegen ist einen Hinweis wert.",
    'questions' => ['Warum funktioniert eine Webseite nicht?', 'Welches Gerät stellt die meisten DNS-Anfragen?', 'Ist DNS gerade langsam?'],
    'keywords' => ['dns', 'pihole', 'pi-hole', 'webseite', 'seite', 'blockiert', 'werbung', 'domain', 'langsam', 'netzwerk', 'internet', 'website'],
    'metrics' => static fn(array $s): array => [
        'queries' => ['label' => 'DNS-Anfragen', 'value' => $s['queries'] ?? null, 'unit' => '/min', 'kind' => 'counter', 'factor' => 60, 'main' => true],
        'blocked' => ['label' => 'Blockiert', 'value' => $s['blocked_percent'] ?? null, 'unit' => '%', 'watch' => false, 'main' => true],
        'clients' => ['label' => 'Aktive Clients', 'value' => $s['clients'] ?? null],
    ],
    'findings' => static fn(array $s): array => [empty($s['protection']) ? ['key' => 'protection', 'severity' => 'warning', 'message' => 'Der Werbeschutz ist ausgeschaltet oder pausiert'] : null],
    'prefetch' => static fn(string $q): array => preg_match('/(?:https?:\/\/)?((?:[a-z0-9-]+\.)+[a-z]{2,})/i', $q, $m) ? [['suche', ['domain' => $m[1]]], ['uebersicht', []]] : [['uebersicht', []]],
    'tools' => [
        'uebersicht' => [
            'label' => 'DNS-Übersicht',
            'description' => 'Aktivste Geräte, meistgefragte und meistblockierte Domains sowie Antwortzeiten der Upstream-Server.',
            'run' => static fn(OpsClient $api, array $a, array $env): array => $session($api, static function (callable $get) use ($api, $env): array {
                $s = $get('/api/stats/summary');
                return array_filter([
                    'Heute' => ['Anfragen' => $s['queries']['total'] ?? null, 'blockiert %' => round((float)($s['queries']['percent_blocked'] ?? 0), 1), 'aktive Geräte' => $s['clients']['active'] ?? null],
                    'Schutz' => $get('/api/dns/blocking')['blocking'] ?? null,
                    'Upstream-Server' => array_map(static fn($u): string => ($u['name'] ?? $u['ip'] ?? '') . ': ' . ($u['count'] ?? 0) . ' Anfragen, Antwort im Mittel ' . round((float)($u['statistics']['response'] ?? 0) * 1000, 1) . ' ms', array_slice(array_filter($get('/api/stats/upstreams')['upstreams'] ?? [], static fn($u): bool => !in_array($u['ip'] ?? '', ['blocklist', 'cache'], true)), 0, 6)),
                    'Aktivste Geräte' => array_map(static fn($c): string => trim(($c['name'] ?? '') . ' ' . ($c['ip'] ?? '')) . ': ' . $c['count'], $get('/api/stats/top_clients', ['count' => 10])['clients'] ?? []),
                    'Meistgefragt' => array_map(static fn($d): string => $d['domain'] . ': ' . $d['count'], $get('/api/stats/top_domains', ['count' => 10])['domains'] ?? []),
                    'Meistblockiert' => array_map(static fn($d): string => $d['domain'] . ': ' . $d['count'], $get('/api/stats/top_domains', ['count' => 10, 'blocked' => 'true'])['domains'] ?? []),
                    'Meldungen von Pi-hole' => array_map(static fn($m): string => (string)($m['plain'] ?? $m['type'] ?? ''), array_slice($get('/api/info/messages')['messages'] ?? [], 0, 8)),
                ]);
            }),
        ],
        'suche' => [
            'label' => 'DNS-Anfragen suchen',
            'description' => 'Sucht im Protokoll nach einer Domain oder einem Gerät und zeigt, ob blockiert wurde.',
            'params' => ['domain' => ['type' => 'string', 'description' => 'Domain oder Teil davon'], 'geraet_ip' => ['type' => 'string', 'description' => 'Optional: IP des Geräts']],
            'run' => static fn(OpsClient $api, array $a, array $env): array => $session($api, static function (callable $get) use ($a, $env): array {
                $query = ['length' => 60];
                if (!empty($a['domain'])) $query['domain'] = '*' . trim((string)$a['domain'], '*') . '*';
                if (!empty($a['geraet_ip'])) $query['client_ip'] = (string)$a['geraet_ip'];
                $rows = $get('/api/queries', $query)['queries'] ?? [];
                return ['Treffer' => array_map(static fn($r): string => OpsTools::when($r['time'] ?? 0, $env) . ' ' . ($r['domain'] ?? '') . ' von ' . ($r['client']['name'] ?? $r['client']['ip'] ?? '') . ': ' . ($r['status'] ?? '') . (isset($r['reply']['time']) ? ', ' . round((float)$r['reply']['time'] * 1000, 1) . ' ms' : ''), array_slice($rows, 0, 40)) ?: ['keine Anfrage gefunden']];
            }),
        ],
    ],
];
