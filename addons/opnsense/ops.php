<?php
declare(strict_types=1);

use PenguLab\OpsClient;
use PenguLab\OpsTools;

$num = static function (mixed $v): ?float {
    $v = trim(str_replace(['%', 'ms', '~', ' '], '', str_replace(',', '.', (string)$v)));
    return is_numeric($v) ? (float)$v : null;
};
$mbit = static fn(float $bits): string => str_replace('.', ',', (string)round($bits / 1e6, $bits < 1e7 ? 2 : 1)) . ' Mbit/s';
/** IP address => name, from the ARP table. */
$names = static function (OpsClient $api): array {
    $rows = $api->optional('/api/diagnostics/interface/get_arp') ?? [];
    $out = [];
    foreach ($rows['rows'] ?? $rows as $r) if (is_array($r) && !empty($r['ip'])) $out[$r['ip']] = trim((string)($r['hostname'] ?? '')) ?: trim((string)($r['manufacturer'] ?? ''));
    return $out;
};
$throughput = static function (OpsClient $api, array $a = [], array $env = []) use ($mbit): array {
    $first = $api->json('/api/diagnostics/traffic/interface');
    $t = microtime(true);
    usleep(2000000);
    $second = $api->json('/api/diagnostics/traffic/interface');
    $seconds = microtime(true) - $t;
    $rows = [];
    foreach ($second['interfaces'] ?? [] as $key => $i) {
        $old = $first['interfaces'][$key] ?? null;
        if (!$old) continue;
        $rate = static fn(string $k): float => max(0, ((float)($i[$k] ?? 0) - (float)($old[$k] ?? 0)) * 8 / $seconds);
        $rows[] = [$rate('bytes received') + $rate('bytes transmitted'), ($i['name'] ?? $key) . " ($key): ↓ " . $mbit($rate('bytes received')) . ', ↑ ' . $mbit($rate('bytes transmitted'))];
    }
    usort($rows, static fn($x, $y) => $y[0] <=> $x[0]);
    return ['Messdauer' => '2 Sekunden', 'Durchsatz jetzt' => array_column($rows, 1), 'Hinweis' => '↓ ist empfangen aus Sicht der Firewall. Am WAN ist das der Download, an lokalen Netzen das, was die Geräte dort senden.'];
};
$top = static function (OpsClient $api, array $a, array $env) use ($mbit, $names): array {
    $all = array_keys($api->json('/api/diagnostics/traffic/interface')['interfaces'] ?? []);
    $wanted = strtolower(trim((string)($a['schnittstelle'] ?? '')));
    // The WAN side only shows the firewall's own address; local interfaces name the device.
    $pick = in_array($wanted, $all, true) ? [$wanted] : (array_values(array_filter($all, static fn($i): bool => !preg_match('/^(wan|lo0|pf|enc|wireguard)/', $i))) ?: $all);
    $data = $api->json('/api/diagnostics/traffic/top/' . implode(',', array_map('rawurlencode', array_slice($pick, 0, 8))), [], 25);
    $arp = $names($api);
    $out = [];
    foreach ($data as $if => $content) {
        $lines = [];
        foreach (array_slice($content['records'] ?? [], 0, 12) as $r) {
            if ((float)($r['rate_bits'] ?? 0) < 20000) continue;
            $peers = array_map(static fn($d): string => $d['address'] ?? '', array_slice($r['details'] ?? [], 0, 3));
            $lines[] = ($r['address'] ?? '') . (!empty($arp[$r['address'] ?? '']) ? ' „' . $arp[$r['address']] . '“' : '') . ': ↓ ' . $mbit((float)($r['rate_bits_in'] ?? 0)) . ', ↑ ' . $mbit((float)($r['rate_bits_out'] ?? 0)) . ($peers ? ' mit ' . implode(', ', array_filter($peers)) : '');
        }
        $out[$if] = $lines ?: ['kein nennenswerter Verkehr'];
    }
    return ['Größte Verbraucher je Schnittstelle' => $out];
};

return [
    'prompt' => "Bei „langsam“ gehst du der Reihe nach vor: 1. Gateway (Latenz, Paketverlust), 2. Auslastung der Leitung und größte Verbraucher, 3. Fehler und Drops an den Schnittstellen, 4. Last der Firewall (CPU, RAM, States), 5. DNS.\nRichtwerte: Paketverlust über 1 % oder Latenz deutlich über dem üblichen Wert ist auffällig. Ist alles davon unauffällig, liegt die Ursache eher hinter der Firewall, im WLAN oder beim Ziel, und genau das sagst du dann.\nNenne Geräte mit Namen und IP. Ändere keine Regeln, sondern beschreibe, wo man in OPNsense nachsieht.",
    'questions' => ['Warum ist das Netzwerk so langsam?', 'Welches Gerät verbraucht gerade am meisten Bandbreite?', 'Wie stabil war die Internetverbindung in den letzten 24 Stunden?', 'Was blockiert die Firewall gerade?'],
    'keywords' => ['netzwerk', 'internet', 'langsam', 'firewall', 'opnsense', 'wan', 'gateway', 'bandbreite', 'download', 'upload', 'leitung', 'latenz', 'ping', 'paketverlust', 'vpn', 'wireguard', 'verbindung', 'streaming', 'ruckelt', 'network', 'slow', 'blockiert', 'vlan', 'traffic', 'wlan'],
    'options' => ['show_uptime' => true, 'show_memory' => true, 'show_disk' => true, 'show_temperature' => true, 'show_firewall_states' => true, 'show_services' => true, 'show_carp' => true, 'show_gateway' => true, 'show_wireguard' => true, 'show_cpu' => true],
    'client' => static fn(array $i): array => ['basic' => ($i['_secrets']['api_key'] ?? '') . ':' . ($i['_secrets']['api_secret'] ?? '')],
    'metrics' => static function (array $s) use ($num): array {
        $out = [
            'cpu' => ['label' => 'CPU', 'value' => $s['cpu_percent'] ?? null, 'unit' => '%', 'main' => true],
            'memory' => ['label' => 'RAM', 'value' => $s['memory_percent'] ?? null, 'unit' => '%'],
            'disk' => ['label' => 'Festplatte', 'value' => $s['disk_percent'] ?? null, 'unit' => '%', 'forecast' => true],
            'temperature' => ['label' => 'Temperatur', 'value' => $s['temperature']['value'] ?? null, 'unit' => '°C'],
            'states' => ['label' => 'Firewall-States', 'value' => $s['firewall_states']['current'] ?? null],
        ];
        foreach ($s['gateways'] ?? [] as $g) {
            $out['delay.' . $g['name']] = ['label' => 'Latenz ' . $g['name'], 'value' => $num($g['delay']), 'unit' => 'ms', 'main' => !empty($g['default'])];
            $out['loss.' . $g['name']] = ['label' => 'Paketverlust ' . $g['name'], 'value' => $num($g['loss']), 'unit' => '%'];
        }
        if (!empty($s['traffic'])) {
            $label = $s['traffic']['label'] ?: 'WAN';
            $out['rx'] = ['label' => "Download $label", 'value' => $s['traffic']['rx_bytes'], 'unit' => 'Mbit/s', 'kind' => 'counter', 'factor' => 8e-6, 'main' => true];
            $out['tx'] = ['label' => "Upload $label", 'value' => $s['traffic']['tx_bytes'], 'unit' => 'Mbit/s', 'kind' => 'counter', 'factor' => 8e-6];
            $out['errors'] = ['label' => "Fehler und Drops $label", 'value' => (float)$s['traffic']['rx_errors'] + (float)$s['traffic']['tx_errors'] + (float)$s['traffic']['drops'], 'unit' => '/s', 'kind' => 'counter'];
        }
        return $out;
    },
    'findings' => static function (array $s, array $r) use ($num): array {
        $out = [];
        foreach ($s['gateways'] ?? [] as $g) {
            $loss = $num($g['loss']);
            $status = strtolower((string)$g['status']);
            $issue = null;
            if (preg_match('/^(offline|down|force_down)|^offline/', $status)) $issue = ['key' => 'gateway:' . $g['name'], 'severity' => 'critical', 'message' => "Gateway {$g['name']} ist offline"];
            elseif ($loss !== null && $loss >= 2) $issue = ['key' => 'gateway:' . $g['name'], 'severity' => $loss >= 20 ? 'critical' : 'warning', 'message' => "Gateway {$g['name']}: " . str_replace('.', ',', (string)$loss) . ' % Paketverlust'];
            $out[] = $issue;
        }
        if (isset($s['firewall_states']['percent'])) $out[] = $s['firewall_states']['percent'] >= 80 ? ['key' => 'states', 'severity' => 'warning', 'message' => 'Firewall-States zu ' . round($s['firewall_states']['percent']) . ' % belegt'] : null;
        return $out;
    },
    'prefetch' => static function (string $q): array {
        if (preg_match('/blockier|regel|gesperrt|blocked/iu', $q)) return [['firewall_blockiert', []], ['uebersicht', []]];
        if (preg_match('/verbrauch|bandbreite|wer |welches gerät/iu', $q)) return [['top_verbraucher', []], ['durchsatz', []]];
        return [['uebersicht', []], ['durchsatz', []], ['top_verbraucher', []]];
    },
    'tools' => [
        'uebersicht' => [
            'label' => 'Zustand der Firewall',
            'description' => 'Gateways mit Latenz und Paketverlust, CPU, RAM, States, Schnittstellenfehler, gestoppte Dienste und WireGuard, live.',
            'run' => static function (OpsClient $api): array {
                $s = $api->summary();
                return array_filter([
                    'Gateways' => array_map(static fn($g): string => "{$g['name']}: {$g['status']}, Latenz {$g['delay']}, Schwankung {$g['stddev']}, Verlust {$g['loss']}" . (!empty($g['default']) ? ' (Standard)' : ''), $s['gateways'] ?? []),
                    'CPU %' => $s['cpu_percent'] ?? null, 'RAM %' => $s['memory_percent'] ?? null, 'Festplatte %' => $s['disk_percent'] ?? null,
                    'Temperatur' => isset($s['temperature']['value']) ? $s['temperature']['value'] . ' °C' : null,
                    'Laufzeit' => $s['uptime'] ?? '', 'Load' => $s['loadavg'] ?? '',
                    'Firewall-States' => isset($s['firewall_states']['current']) ? $s['firewall_states']['current'] . ' von ' . $s['firewall_states']['limit'] : null,
                    'WAN-Zähler seit Start' => isset($s['traffic']) ? array_intersect_key($s['traffic'], array_flip(['label', 'rx_errors', 'tx_errors', 'drops', 'collisions'])) : null,
                    'Gestoppte Dienste' => array_column(array_filter($s['services'] ?? [], static fn($x): bool => !$x['running']), 'name'),
                    'WireGuard' => array_map(static fn($p): string => $p['name'] . ': ' . $p['status'], array_slice($s['wireguard']['peers'] ?? [], 0, 20)),
                ], static fn($v): bool => $v !== null && $v !== '' && $v !== []);
            },
        ],
        'durchsatz' => ['label' => 'Durchsatz messen', 'description' => 'Misst den aktuellen Durchsatz aller Schnittstellen über 2 Sekunden.', 'run' => $throughput],
        'top_verbraucher' => [
            'label' => 'Größte Verbraucher',
            'description' => 'Welche Geräte gerade die meiste Bandbreite nutzen, je Schnittstelle.',
            'params' => ['schnittstelle' => ['type' => 'string', 'description' => 'Optional: Kürzel wie lan, opt1. Leer = alle lokalen Netze']],
            'run' => $top,
        ],
        'firewall_blockiert' => [
            'label' => 'Blockierte Verbindungen',
            'description' => 'Zuletzt blockierte Verbindungen aus dem Firewall-Protokoll, zusammengefasst. Mit ip nur zu einem Gerät.',
            'params' => ['ip' => ['type' => 'string', 'description' => 'Optional: IP-Adresse eines Geräts']],
            'run' => static function (OpsClient $api, array $a, array $env) use ($names): array {
                $rows = $api->json('/api/diagnostics/firewall/log', ['limit' => 2000], 20);
                $ip = trim((string)($a['ip'] ?? ''));
                $groups = [];
                foreach ($rows as $r) {
                    if (!is_array($r) || strtolower((string)($r['action'] ?? '')) !== 'block') continue;
                    if ($ip !== '' && ($r['src'] ?? '') !== $ip && ($r['dst'] ?? '') !== $ip) continue;
                    $key = implode('|', [$r['interface'] ?? '', $r['src'] ?? '', $r['dst'] ?? '', $r['dstport'] ?? '', $r['protoname'] ?? $r['proto'] ?? '', $r['label'] ?? '']);
                    $groups[$key] = [($groups[$key][0] ?? 0) + 1, $r];
                }
                uasort($groups, static fn($x, $y) => $y[0] <=> $x[0]);
                $arp = $names($api);
                $who = static fn(string $x): string => $x . (!empty($arp[$x]) ? ' „' . $arp[$x] . '“' : '');
                return ['Ausgewertete Einträge' => count($rows), 'Blockiert' => array_values(array_map(static fn($g): string => "{$g[0]}× " . $who((string)($g[1]['src'] ?? '')) . ' → ' . $who((string)($g[1]['dst'] ?? '')) . ':' . ($g[1]['dstport'] ?? '-') . ' ' . ($g[1]['protoname'] ?? '') . ' an ' . ($g[1]['interface'] ?? '') . ', Regel: ' . ($g[1]['label'] ?? ''), array_slice($groups, 0, 25))) ?: ['nichts Passendes']];
            },
        ],
        'geraet' => [
            'label' => 'Gerät im Netz suchen',
            'description' => 'Sucht ein Gerät nach Name, IP oder MAC in der ARP-Tabelle.',
            'params' => ['suche' => ['type' => 'string', 'description' => 'Name, IP oder MAC']], 'required' => ['suche'],
            'run' => static function (OpsClient $api, array $a): array {
                $rows = $api->json('/api/diagnostics/interface/get_arp');
                $q = mb_strtolower(trim((string)$a['suche']));
                $hits = array_filter($rows['rows'] ?? $rows, static fn($r): bool => is_array($r) && $q !== '' && str_contains(mb_strtolower(implode(' ', array_filter($r, 'is_scalar'))), $q));
                return ['Treffer' => array_map(static fn($r): string => ($r['ip'] ?? '') . ' ' . ($r['mac'] ?? '') . ' ' . ($r['hostname'] ?? '') . ' ' . ($r['manufacturer'] ?? '') . ' an ' . ($r['intf_description'] ?? $r['intf'] ?? ''), array_slice(array_values($hits), 0, 20)) ?: ['nicht in der ARP-Tabelle, also in den letzten Minuten nicht aktiv']];
            },
        ],
    ],
];
