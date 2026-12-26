<?php
declare(strict_types=1);

use PenguLab\OpsClient;
use PenguLab\OpsTools;

$stores = static fn(OpsClient $api): array => $api->optional('/api2/json/status/datastore-usage')['data'] ?? [];
return [
    'prompt' => "Ein Backup zählt nur, wenn es erfolgreich war. Nenne bei Fehlern die VMID, den Zeitpunkt und den Fehlertext und sag, ob es danach wieder ein erfolgreiches Backup derselben Maschine gab.\nWird ein Datastore voll, prüfe, ob Prune und Garbage Collection gelaufen sind. Ohne Garbage Collection wird kein Platz frei.",
    'questions' => ['Sind alle Backups in Ordnung?', 'Welches Backup ist fehlgeschlagen und warum?', 'Wie lange reicht der Speicherplatz noch?'],
    'keywords' => ['backup', 'sicherung', 'pbs', 'datastore', 'prune', 'garbage', 'wiederherstellen', 'verify', 'gesichert'],
    'client' => static fn(array $i): array => ['headers' => ['Authorization' => 'PBSAPIToken ' . trim((string)$i['username']) . ':' . trim((string)($i['_secrets']['token_secret'] ?? ''))]],
    'collect' => static function (OpsClient $api) use ($stores): array {
        $tasks = $api->optional('/api2/json/nodes/localhost/tasks', ['since' => time() - 172800, 'limit' => 1000])['data'] ?? [];
        $last = [];
        foreach ($tasks as $t) {
            if (($t['worker_type'] ?? '') !== 'backup' || !isset($t['endtime'], $t['status'])) continue;
            $id = (string)($t['worker_id'] ?? '');
            if (!isset($last[$id]) || (int)$t['endtime'] > $last[$id]['t']) $last[$id] = ['t' => (int)$t['endtime'], 'ok' => (string)$t['status'] === 'OK' || str_contains(strtolower((string)$t['status']), 'warn')];
        }
        return ['_stores' => $stores($api), '_last' => $last];
    },
    'metrics' => static function (array $s): array {
        $out = ['failed' => ['label' => 'Fehlgeschlagene Backups (48 h)', 'value' => count(array_filter($s['_last'] ?? [], static fn($l): bool => !$l['ok'])), 'main' => true]];
        foreach ($s['_stores'] ?? [] as $d) if (!empty($d['total'])) $out['store.' . $d['store']] = ['label' => 'Datastore ' . $d['store'], 'value' => round((float)$d['used'] / (float)$d['total'] * 100, 1), 'unit' => '%', 'forecast' => true, 'main' => true];
        return $out;
    },
    'findings' => static function (array $s, array $r): array {
        $out = [];
        // Only machines whose latest backup failed: a repeated, successful run settles it.
        foreach ($s['_last'] ?? [] as $id => $l) $out[] = $l['ok'] ? null : ['key' => 'backup:' . $id, 'severity' => 'warning', 'message' => 'Letztes Backup von ' . preg_replace('~^.*:~', '', (string)$id) . ' ist fehlgeschlagen'];
        foreach ($s['_stores'] ?? [] as $d) {
            $v = !empty($d['total']) ? round((float)$d['used'] / (float)$d['total'] * 100, 1) : 0;
            $out[] = $v >= $r['warning'] ? ['key' => 'store:' . $d['store'], 'severity' => $v >= $r['critical'] ? 'critical' : 'warning', 'message' => "Datastore {$d['store']}: " . str_replace('.', ',', (string)$v) . ' % belegt'] : null;
        }
        return $out;
    },
    'prefetch' => static fn(string $q): array => [['aufgaben', ['tage' => 3]], ['datastores', []]],
    'tools' => [
        'aufgaben' => [
            'label' => 'Backup-Aufgaben',
            'description' => 'Backups, Prune, Garbage Collection und Verify mit Ergebnis und Fehlertext.',
            'params' => ['tage' => ['type' => 'integer', 'description' => 'Zeitraum in Tagen'], 'nur_fehler' => ['type' => 'boolean', 'description' => 'Nur fehlgeschlagene']],
            'run' => static function (OpsClient $api, array $a, array $env): array {
                $days = max(1, min(60, (int)($a['tage'] ?? 3)));
                $rows = $api->json('/api2/json/nodes/localhost/tasks', ['since' => time() - $days * 86400, 'limit' => 1000], 15)['data'] ?? [];
                $bad = static fn($t): bool => isset($t['endtime']) && ($t['status'] ?? '') !== 'OK';
                $count = [];
                foreach ($rows as $t) { $k = (string)($t['worker_type'] ?? ''); $count[$k] = ($count[$k] ?? [0, 0]); $count[$k][$bad($t) ? 1 : 0]++; }
                $line = static fn($t): string => OpsTools::when($t['starttime'] ?? 0, $env) . ' ' . ($t['worker_type'] ?? '') . ' ' . ($t['worker_id'] ?? '') . ': ' . ($t['status'] ?? 'läuft') . (isset($t['endtime']) ? ', ' . ((int)$t['endtime'] - (int)$t['starttime']) . ' s' : '');
                usort($rows, static fn($x, $y) => (int)($y['starttime'] ?? 0) <=> (int)($x['starttime'] ?? 0));
                return ['Zeitraum' => "$days Tage", 'Anzahl' => array_map(static fn($k, $c): string => "$k: {$c[0]} erfolgreich, {$c[1]} mit Fehler oder Warnung", array_keys($count), $count), 'Fehler' => array_map($line, array_slice(array_values(array_filter($rows, $bad)), 0, 20)) ?: ['keine']] + (empty($a['nur_fehler']) ? ['Letzte Aufgaben' => array_map($line, array_slice($rows, 0, 25))] : []);
            },
        ],
        'datastores' => [
            'label' => 'Datastores',
            'description' => 'Belegung der Datastores und voraussichtlicher Zeitpunkt, an dem sie voll sind.',
            'run' => static fn(OpsClient $api, array $a, array $env): array => ['Datastores' => array_map(static fn($d): string => "{$d['store']}: " . (!empty($d['total']) ? round((float)$d['used'] / (float)$d['total'] * 100, 1) . ' % von ' . round((float)$d['total'] / 1099511627776, 2) . ' TB' : 'keine Angabe') . (!empty($d['estimated-full-date']) && $d['estimated-full-date'] > time() ? ', laut PBS voll am ' . OpsTools::when($d['estimated-full-date'], $env) : ''), $stores($api)) ?: ['Keine Angaben, der Token braucht Audit-Rechte auf die Datastores.']],
        ],
    ],
];
