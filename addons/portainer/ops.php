<?php
declare(strict_types=1);

use PenguLab\OpsClient;
use PenguLab\OpsTools;

$find = static function (OpsClient $api, string $q): ?array {
    $q = mb_strtolower(trim($q));
    $rows = $api->summary()['containers'] ?? [];
    foreach ($rows as $c) if (mb_strtolower($c['name']) === $q || mb_strtolower($c['id']) === $q) return $c;
    foreach ($rows as $c) if ($q !== '' && strlen($c['name']) > 2 && (str_contains($q, mb_strtolower($c['name'])) || str_contains(mb_strtolower($c['name']), $q))) return $c;
    return null;
};
$path = static fn(array $c): string => '/api/endpoints/' . (int)$c['id'] . '/docker/containers/' . rawurlencode($c['name']);
return [
    'prompt' => "Nenne zu jedem Container die Umgebung, auf der er läuft. Ist eine Umgebung offline, sind ihre Container eine Folge davon.\nStartet ein Container immer wieder neu, nenne Exit-Code und Anzahl der Neustarts. Exit-Code 137 bedeutet meist zu wenig Speicher.",
    'questions' => ['Welche Container laufen nicht?', 'Ist eine Umgebung offline?', 'Warum startet ein Container immer wieder neu?'],
    'keywords' => ['portainer', 'docker', 'container', 'stack', 'umgebung', 'neustart', 'unhealthy', 'dienst'],
    'client' => static fn(array $i): array => ['headers' => ['X-API-Key' => trim((string)($i['_secrets']['api_key'] ?? ''))]],
    'metrics' => static fn(array $s): array => ['running' => ['label' => 'Laufende Container', 'value' => $s['containers_running'] ?? null, 'main' => true], 'stopped' => ['label' => 'Gestoppte Container', 'value' => isset($s['containers_total']) ? $s['containers_total'] - $s['containers_running'] : null, 'main' => true]],
    'findings' => static fn(array $s): array => array_map(static fn($e): ?array => $e['online'] ? null : ['key' => 'env:' . $e['id'], 'severity' => 'critical', 'message' => "Umgebung {$e['name']} ist offline"], $s['environments'] ?? []),
    'prefetch' => static fn(string $q): array => [['container', []], ['details', ['name' => $q]]],
    'tools' => [
        'container' => ['label' => 'Alle Container', 'description' => 'Umgebungen und Container mit Zustand.', 'run' => static function (OpsClient $api): array {
            $s = $api->summary();
            return ['Umgebungen' => array_map(static fn($e): string => "{$e['id']} {$e['name']}: " . ($e['online'] ? 'online' : 'OFFLINE'), $s['environments'] ?? []), 'Container (Umgebung:Name)' => array_map(static fn($c): string => $c['id'] . ': ' . $c['state'] . ', ' . $c['status'], $s['containers'] ?? [])];
        }],
        'details' => [
            'label' => 'Container im Detail', 'description' => 'Neustarts, Exit-Code und Healthcheck eines Containers.',
            'params' => ['name' => ['type' => 'string', 'description' => 'Containername']], 'required' => ['name'],
            'run' => static function (OpsClient $api, array $a, array $env) use ($find, $path): array {
                $c = $find($api, (string)$a['name']);
                if (!$c) return ['Hinweis' => 'Kein Container mit diesem Namen.'];
                $d = $api->json($path($c) . '/json');
                return array_filter(['Container' => $c['name'], 'Zustand' => $d['State']['Status'] ?? '', 'Exit-Code' => $d['State']['ExitCode'] ?? null, 'Speicher erschöpft' => !empty($d['State']['OOMKilled']) ? 'ja' : 'nein', 'Fehler' => $d['State']['Error'] ?? '', 'Gestartet' => OpsTools::when($d['State']['StartedAt'] ?? 0, $env), 'Neustarts' => $d['RestartCount'] ?? 0, 'Healthcheck' => $d['State']['Health']['Status'] ?? '', 'Image' => $d['Config']['Image'] ?? ''], static fn($v): bool => $v !== null && $v !== '');
            },
        ],
        'protokoll' => [
            'label' => 'Containerprotokoll', 'logs' => true, 'description' => 'Die letzten Zeilen aus dem Protokoll eines Containers.',
            'params' => ['name' => ['type' => 'string', 'description' => 'Containername'], 'zeilen' => ['type' => 'integer', 'description' => 'Anzahl, höchstens 120']], 'required' => ['name'],
            'run' => static function (OpsClient $api, array $a) use ($find, $path): array {
                $c = $find($api, (string)$a['name']);
                if (!$c) return ['Hinweis' => 'Kein Container mit diesem Namen.'];
                $res = $api->raw('GET', $path($c) . '/logs?stdout=1&stderr=1&timestamps=1&tail=' . max(10, min(120, (int)($a['zeilen'] ?? 60))), ['timeout' => 15]);
                if ($res['status'] !== 200) throw new RuntimeException('Protokoll nicht lesbar (HTTP ' . $res['status'] . ').');
                return ['Container' => $c['name'], 'Protokoll' => OpsTools::dockerLog($res['body'])];
            },
        ],
    ],
];
