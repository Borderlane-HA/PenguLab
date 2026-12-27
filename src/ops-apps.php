<?php
declare(strict_types=1);

use PenguLab\OpsClient;
use PenguLab\OpsTools;

/* What PenguOps knows about the app tiles. They have no connector, only a reachability check. */
return [
    'name' => 'Apps',
    'prompt' => "Hier steht nur, ob die Startseite einer App antwortet, nicht ob sie richtig arbeitet.\nSind mehrere Apps gleichzeitig nicht erreichbar, suche die gemeinsame Ursache: derselbe Host, der Reverse Proxy, DNS oder das Netzwerk. Vergleiche dafür Hostname und Zeitpunkt.",
    'questions' => ['Welche Apps sind nicht erreichbar?', 'Welche App antwortet am langsamsten?'],
    'keywords' => ['app', 'apps', 'erreichbar', 'webseite', 'seite', 'langsam', 'offline'],
    'metrics' => static fn(array $s): array => [
        'offline' => ['label' => 'Nicht erreichbare Apps', 'value' => count(array_filter($s['apps'] ?? [], static fn($a): bool => $a['ok'] === false)), 'main' => true],
        'total' => ['label' => 'Geprüfte Apps', 'value' => count($s['apps'] ?? []), 'main' => true],
    ],
    'findings' => static fn(array $s): array => array_map(static fn($a): ?array => $a['ok'] === false ? ['key' => 'app:' . $a['id'], 'severity' => 'warning', 'message' => $a['name'] . ' ist nicht erreichbar (' . $a['error'] . ')', 'since' => $a['since']] : null, $s['apps'] ?? []),
    'prefetch' => static fn(string $q): array => [['uebersicht', []]],
    'tools' => ['uebersicht' => [
        'label' => 'Erreichbarkeit der Apps',
        'description' => 'Alle geprüften Apps mit Adresse, Zustand und Antwortzeit.',
        'run' => static fn(OpsClient $api, array $a, array $env): array => ['Apps' => array_map(static fn($x): string => $x['name'] . ' (' . (parse_url($x['url'], PHP_URL_HOST) ?: '') . '): ' . ($x['ok'] === null ? 'noch nicht geprüft' : ($x['ok'] ? 'erreichbar, ' . $x['ms'] . ' ms' : 'NICHT erreichbar seit ' . OpsTools::when($x['since'], $env) . ', ' . $x['error'])), $api->summary()['apps'] ?? [])],
    ]],
];
