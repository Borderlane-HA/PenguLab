<?php
declare(strict_types=1);

use PenguLab\OpsClient;
use PenguLab\OpsTools;

$gb = static fn(mixed $b): string => str_replace('.', ',', (string)round((float)$b / 1073741824, 1)) . ' GB';
$pct = static fn(mixed $a, mixed $b): float => (float)$b > 0 ? round((float)$a / (float)$b * 100, 1) : 0.0;
$guest = static function (OpsClient $api, string $query): ?array {
    $rows = array_values(array_filter($api->json('/api2/json/cluster/resources')['data'] ?? [], static fn($r): bool => in_array($r['type'] ?? '', ['qemu', 'lxc'], true)));
    $q = mb_strtolower(trim($query));
    foreach ($rows as $r) if ((string)$r['vmid'] === $q || mb_strtolower((string)($r['name'] ?? '')) === $q) return $r;
    foreach ($rows as $r) if ($q !== '' && (preg_match('/\b' . preg_quote((string)$r['vmid'], '/') . '\b/', $q) || (strlen((string)($r['name'] ?? '')) > 2 && str_contains($q, mb_strtolower((string)$r['name']))))) return $r;
    foreach ($rows as $r) if ($q !== '' && str_contains(mb_strtolower((string)($r['name'] ?? '')), $q)) return $r;
    return null;
};
$tasks = static function (OpsClient $api, array $a, array $env): array {
    $hours = max(1, min(336, (int)($a['stunden'] ?? 24)));
    $rows = array_filter($api->json('/api2/json/cluster/tasks')['data'] ?? [], static fn($t): bool => (int)($t['starttime'] ?? 0) > time() - $hours * 3600 && (empty($a['nur_fehler']) || !in_array($t['status'] ?? 'running', ['OK', 'running', ''], true)));
    usort($rows, static fn($x, $y) => (int)$y['starttime'] <=> (int)$x['starttime']);
    return ['Zeitraum' => "$hours Stunden", 'Aufgaben' => array_map(static fn($t): string => OpsTools::when($t['starttime'], $env) . " {$t['node']} {$t['type']} " . ($t['id'] ?? '') . ' von ' . ($t['user'] ?? '') . ': ' . ($t['status'] ?? 'läuft') . (isset($t['endtime']) ? ', ' . ((int)$t['endtime'] - (int)$t['starttime']) . ' s' : ''), array_slice($rows, 0, 40)) ?: ['keine']];
};
return [
    'prompt' => "Trenne Host und Gast: Ist ein Node ausgelastet, nenne die Gäste, die die Last verursachen. Ist nur ein Gast betroffen, bleib bei diesem Gast.\nRAM über 90 % auf einem Node ist kritisch, bei einem LXC oft nur Dateicache. CPU ist erst bei anhaltend hoher Last ein Problem. Hohe IO-Wartezeit deutet auf langsamen Speicher oder laufende Backups hin, prüfe dann die Aufgaben.\nIst ein Gast gestoppt, sieh in den Aufgaben nach, wer oder was ihn gestoppt hat.",
    'questions' => ['Welche VM oder welcher Container braucht gerade am meisten?', 'Warum ist ein Server so ausgelastet?', 'Welche Aufgaben sind in den letzten 24 Stunden fehlgeschlagen?'],
    'keywords' => ['proxmox', 'pve', 'server', 'node', 'vm', 'lxc', 'container', 'virtuell', 'ram', 'cpu', 'last', 'auslastung', 'speicherplatz', 'storage', 'gestoppt', 'neustart', 'host', 'langsam'],
    'client' => static fn(array $i): array => ['headers' => ['Authorization' => 'PVEAPIToken=' . trim((string)$i['username']) . '=' . trim((string)($i['_secrets']['token_secret'] ?? ''))]],
    'collect' => static function (OpsClient $api): array {
        return ['_resources' => $api->json('/api2/json/cluster/resources')['data'] ?? []];
    },
    'metrics' => static function (array $s) use ($pct): array {
        $out = ['cpu' => ['label' => 'CPU', 'value' => $s['cpu_percent'] ?? null, 'unit' => '%', 'main' => true], 'memory' => ['label' => 'RAM', 'value' => $s['memory_percent'] ?? null, 'unit' => '%', 'main' => true]];
        $nodes = array_filter($s['_resources'] ?? [], static fn($r): bool => ($r['type'] ?? '') === 'node');
        foreach ($s['_resources'] ?? [] as $r) {
            $type = $r['type'] ?? '';
            if ($type === 'node' && count($nodes) > 1) {
                $out['cpu.' . $r['node']] = ['label' => 'CPU ' . $r['node'], 'value' => isset($r['cpu']) ? round($r['cpu'] * 100, 1) : null, 'unit' => '%'];
                $out['memory.' . $r['node']] = ['label' => 'RAM ' . $r['node'], 'value' => isset($r['mem']) ? $pct($r['mem'], $r['maxmem'] ?? 0) : null, 'unit' => '%'];
            } elseif ($type === 'storage' && !empty($r['maxdisk'])) {
                $out['storage.' . $r['id']] = ['label' => 'Speicher ' . preg_replace('~^storage/~', '', (string)$r['id']), 'value' => $pct($r['disk'] ?? 0, $r['maxdisk']), 'unit' => '%', 'forecast' => true];
            } elseif (in_array($type, ['qemu', 'lxc'], true) && ($r['status'] ?? '') === 'running') {
                $name = $r['name'] ?? $r['vmid'];
                $out['gcpu.' . $r['vmid']] = ['label' => "CPU $name", 'value' => isset($r['cpu']) ? round($r['cpu'] * 100, 1) : null, 'unit' => '%'];
                $out['gmem.' . $r['vmid']] = ['label' => "RAM $name", 'value' => isset($r['mem']) ? $pct($r['mem'], $r['maxmem'] ?? 0) : null, 'unit' => '%'];
            }
        }
        return $out;
    },
    'prefetch' => static fn(string $q): array => preg_match('/aufgabe|task|fehlgeschlagen|gestoppt|neu ?gestartet|backup/iu', $q) ? [['uebersicht', []], ['aufgaben', ['stunden' => 48]]] : [['uebersicht', []], ['gast', ['name' => $q]]],
    'tools' => [
        'uebersicht' => [
            'label' => 'Server und Gäste',
            'description' => 'Nodes, Speicher und die Gäste mit der höchsten Last, live.',
            'run' => static function (OpsClient $api) use ($gb, $pct): array {
                $rows = $api->json('/api2/json/cluster/resources')['data'] ?? [];
                $by = static fn(string $t): array => array_values(array_filter($rows, static fn($r): bool => ($r['type'] ?? '') === $t));
                $guests = array_merge($by('qemu'), $by('lxc'));
                usort($guests, static fn($x, $y) => (float)($y['cpu'] ?? 0) * (float)($y['maxcpu'] ?? 1) <=> (float)($x['cpu'] ?? 0) * (float)($x['maxcpu'] ?? 1));
                $line = static fn($g): string => "{$g['type']}/{$g['vmid']} „" . ($g['name'] ?? '') . "“ auf {$g['node']}: CPU " . round((float)($g['cpu'] ?? 0) * 100, 1) . ' % von ' . ($g['maxcpu'] ?? '?') . ' Kernen, RAM ' . $gb($g['mem'] ?? 0) . ' von ' . $gb($g['maxmem'] ?? 0);
                $running = array_values(array_filter($guests, static fn($g): bool => ($g['status'] ?? '') === 'running'));
                $status = [];
                foreach (array_slice($by('node'), 0, 6) as $n) {
                    $d = ($n['status'] ?? '') === 'online' ? ($api->optional('/api2/json/nodes/' . rawurlencode((string)$n['node']) . '/status')['data'] ?? []) : [];
                    $status[] = "{$n['node']}: {$n['status']}, CPU " . round((float)($n['cpu'] ?? 0) * 100, 1) . ' %, RAM ' . $pct($n['mem'] ?? 0, $n['maxmem'] ?? 0) . ' %, Laufzeit ' . round((float)($n['uptime'] ?? 0) / 86400, 1) . ' Tage' . (isset($d['wait']) ? ', IO-Wartezeit ' . round((float)$d['wait'] * 100, 1) . ' %' : '') . (isset($d['loadavg']) ? ', Load ' . implode(' ', $d['loadavg']) : '');
                }
                return ['Nodes' => $status, 'Speicher' => array_map(static fn($x): string => preg_replace('~^storage/~', '', (string)$x['id']) . ': ' . $pct($x['disk'] ?? 0, $x['maxdisk'] ?? 0) . ' % von ' . $gb($x['maxdisk'] ?? 0), array_filter($by('storage'), static fn($x): bool => !empty($x['maxdisk']))), 'Höchste Last' => array_map($line, array_slice($running, 0, 12)), 'Gestoppt' => array_map(static fn($g): string => "{$g['vmid']} " . ($g['name'] ?? ''), array_values(array_filter($guests, static fn($g): bool => ($g['status'] ?? '') !== 'running')))];
            },
        ],
        'gast' => [
            'label' => 'VM oder Container',
            'description' => 'Zustand und Verlauf der letzten Stunden einer VM oder eines Containers.',
            'params' => ['name' => ['type' => 'string', 'description' => 'Name oder VMID'], 'zeitraum' => ['type' => 'string', 'enum' => ['hour', 'day', 'week'], 'description' => 'Zeitraum für den Verlauf']], 'required' => ['name'],
            'run' => static function (OpsClient $api, array $a, array $env) use ($guest, $gb, $pct, $tasks): array {
                $g = $guest($api, (string)$a['name']);
                if (!$g) return ['Hinweis' => 'Keine VM und kein Container mit diesem Namen.'];
                $path = '/api2/json/nodes/' . rawurlencode($g['node']) . "/{$g['type']}/{$g['vmid']}";
                $frame = in_array($a['zeitraum'] ?? '', ['hour', 'day', 'week'], true) ? $a['zeitraum'] : 'day';
                $rrd = $api->optional("$path/rrddata", ['timeframe' => $frame, 'cf' => 'AVERAGE'])['data'] ?? [];
                $cpu = $mem = [];
                foreach ($rrd as $r) { if (isset($r['cpu'])) $cpu[] = [(int)$r['time'], round((float)$r['cpu'] * 100, 1)]; if (isset($r['mem'], $r['maxmem'])) $mem[] = [(int)$r['time'], $pct($r['mem'], $r['maxmem'])]; }
                $own = array_values(array_filter($tasks($api, ['stunden' => 168], $env)['Aufgaben'], static fn($l): bool => str_contains($l, ' ' . $g['vmid'] . ' ')));
                return ['Gast' => "{$g['type']}/{$g['vmid']} " . ($g['name'] ?? ''), 'Node' => $g['node'], 'Zustand' => $g['status'], 'Laufzeit' => round((float)($g['uptime'] ?? 0) / 3600, 1) . ' Stunden', 'RAM' => $gb($g['mem'] ?? 0) . ' von ' . $gb($g['maxmem'] ?? 0), 'Festplatte' => $gb($g['disk'] ?? 0) . ' von ' . $gb($g['maxdisk'] ?? 0), 'CPU-Verlauf %' => OpsTools::series($cpu, $env), 'RAM-Verlauf %' => OpsTools::series($mem, $env), 'Letzte Aufgaben' => array_slice($own, 0, 8)];
            },
        ],
        'aufgaben' => [
            'label' => 'Aufgabenprotokoll',
            'description' => 'Aufgaben wie Starts, Stopps, Backups und Migrationen mit Ergebnis.',
            'params' => ['stunden' => ['type' => 'integer', 'description' => 'Zeitraum in Stunden'], 'nur_fehler' => ['type' => 'boolean', 'description' => 'Nur fehlgeschlagene']],
            'run' => $tasks,
        ],
    ],
];
