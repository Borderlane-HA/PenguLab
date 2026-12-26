<?php
declare(strict_types=1);

use PenguLab\OpsClient;
use PenguLab\OpsTools;

$list = static fn(OpsClient $api): array => $api->json('/containers/json?all=true');
$name = static fn(array $c): string => ltrim((string)($c['Names'][0] ?? substr((string)($c['Id'] ?? ''), 0, 12)), '/');
$find = static function (OpsClient $api, string $q) use ($list, $name): ?array {
    $rows = $list($api);
    $q = mb_strtolower(trim($q));
    foreach ($rows as $c) if (mb_strtolower($name($c)) === $q) return $c;
    foreach ($rows as $c) if ($q !== '' && strlen($name($c)) > 2 && (str_contains($q, mb_strtolower($name($c))) || str_contains(mb_strtolower($name($c)), $q))) return $c;
    return null;
};
return [
    'prompt' => "Startet ein Container immer wieder neu, nenne Exit-Code, Anzahl der Neustarts und den letzten Zeitpunkt. Exit-Code 137 bedeutet meist zu wenig Speicher oder ein erzwungenes Ende, 1 einen Fehler der Anwendung, 0 ein normales Ende.\nEin gestoppter Container ist nur dann ein Problem, wenn er laufen soll.",
    'questions' => ['Welche Container laufen nicht?', 'Warum startet ein Container immer wieder neu?', 'Welche Container sind neu gestartet worden?'],
    'keywords' => ['docker', 'container', 'image', 'neustart', 'startet', 'unhealthy', 'dienst'],
    'client' => static fn(array $i): array => ($i['username'] ?? '') !== '' ? ['basic' => $i['username'] . ':' . ($i['_secrets']['password'] ?? '')] : [],
    'metrics' => static fn(array $s): array => ['running' => ['label' => 'Laufende Container', 'value' => $s['containers_running'] ?? null, 'main' => true], 'stopped' => ['label' => 'Gestoppte Container', 'value' => $s['containers_stopped'] ?? null, 'main' => true]],
    'prefetch' => static fn(string $q): array => [['container', []], ['details', ['name' => $q]]],
    'tools' => [
        'container' => ['label' => 'Alle Container', 'description' => 'Alle Container mit Zustand und Laufzeit.', 'run' => static fn(OpsClient $api): array => ['Container' => array_map(static fn($c): string => $name($c) . ': ' . ($c['State'] ?? '') . ', ' . ($c['Status'] ?? '') . ', ' . ($c['Image'] ?? ''), $list($api))]],
        'details' => [
            'label' => 'Container im Detail',
            'description' => 'Neustarts, Exit-Code, Healthcheck und Speicherlimit eines Containers.',
            'params' => ['name' => ['type' => 'string', 'description' => 'Containername']], 'required' => ['name'],
            'run' => static function (OpsClient $api, array $a, array $env) use ($find, $name): array {
                $c = $find($api, (string)$a['name']);
                if (!$c) return ['Hinweis' => 'Kein Container mit diesem Namen.'];
                $d = $api->json('/containers/' . rawurlencode((string)$c['Id']) . '/json');
                return array_filter(['Container' => $name($c), 'Zustand' => $d['State']['Status'] ?? '', 'Exit-Code' => $d['State']['ExitCode'] ?? null, 'Speicher erschöpft' => !empty($d['State']['OOMKilled']) ? 'ja' : 'nein', 'Fehler' => $d['State']['Error'] ?? '', 'Gestartet' => OpsTools::when($d['State']['StartedAt'] ?? 0, $env), 'Beendet' => str_starts_with((string)($d['State']['FinishedAt'] ?? '0001'), '0001') ? '' : OpsTools::when($d['State']['FinishedAt'], $env), 'Neustarts' => $d['RestartCount'] ?? 0, 'Neustart-Regel' => $d['HostConfig']['RestartPolicy']['Name'] ?? '', 'Healthcheck' => $d['State']['Health']['Status'] ?? '', 'Letzte Healthchecks' => array_map(static fn($h): string => ($h['ExitCode'] ?? '') . ': ' . mb_substr((string)($h['Output'] ?? ''), 0, 200), array_slice($d['State']['Health']['Log'] ?? [], -3)), 'Image' => $d['Config']['Image'] ?? ''], static fn($v): bool => $v !== null && $v !== '' && $v !== []);
            },
        ],
        'protokoll' => [
            'label' => 'Containerprotokoll', 'logs' => true,
            'description' => 'Die letzten Zeilen aus dem Protokoll eines Containers.',
            'params' => ['name' => ['type' => 'string', 'description' => 'Containername'], 'zeilen' => ['type' => 'integer', 'description' => 'Anzahl, höchstens 120']], 'required' => ['name'],
            'run' => static function (OpsClient $api, array $a) use ($find, $name): array {
                $c = $find($api, (string)$a['name']);
                if (!$c) return ['Hinweis' => 'Kein Container mit diesem Namen.'];
                $res = $api->raw('GET', '/containers/' . rawurlencode((string)$c['Id']) . '/logs?stdout=1&stderr=1&timestamps=1&tail=' . max(10, min(120, (int)($a['zeilen'] ?? 60))), ['timeout' => 15]);
                if ($res['status'] !== 200) throw new RuntimeException('Protokoll nicht lesbar (HTTP ' . $res['status'] . ').');
                return ['Container' => $name($c), 'Protokoll' => OpsTools::dockerLog($res['body'])];
            },
        ],
    ],
];
