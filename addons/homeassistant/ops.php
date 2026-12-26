<?php
declare(strict_types=1);

use PenguLab\OpsClient;
use PenguLab\OpsTools;
use PenguLab\WebSocketClient;

/** Runs commands over Home Assistant's WebSocket API. Traces exist only there. */
$ws = static function (OpsClient $api, array $commands): array {
    $socket = new WebSocketClient($api->base() . '/api/websocket', $api->verifyTls(), 15);
    try {
        $socket->receive();
        $socket->send(json_encode(['type' => 'auth', 'access_token' => $api->secret('access_token')]));
        $auth = json_decode($socket->receive(), true);
        if (($auth['type'] ?? '') !== 'auth_ok') throw new RuntimeException('Home Assistant lehnt den Token ab.');
        $out = [];
        foreach (array_values($commands) as $i => $command) {
            $socket->send(json_encode(['id' => $i + 1] + $command));
            do { $reply = json_decode($socket->receive(), true); } while (($reply['id'] ?? 0) !== $i + 1 || ($reply['type'] ?? '') !== 'result');
            if (empty($reply['success'])) throw new RuntimeException(($reply['error']['code'] ?? '') === 'unauthorized' ? 'Dafür braucht der Token einen Home-Assistant-Benutzer mit Administratorrechten.' : 'Home Assistant: ' . ($reply['error']['message'] ?? 'Fehler'));
            $out[] = $reply['result'];
        }
        return $out;
    } finally { $socket->close(); }
};

$words = static function (string $text): array {
    $text = strtr(mb_strtolower($text), ['ä' => 'ae', 'ö' => 'oe', 'ü' => 'ue', 'ß' => 'ss']);
    $stop = array_flip(explode(' ', 'warum wieso weshalb wurde wurden wird ist sind war hat habe haben die der das den dem des ein eine einen einer und oder nicht ausgefuehrt ausgeloest automation automatisierung automationen gelaufen gestartet heute gestern nacht frueh abend morgen mittag uhr um von vom im in am an aus auf zu bei mit fuer home assistant homeassistant why was the did run automation triggered is on off turn turned last night licht angegangen ausgegangen geschaltet eingeschaltet ausgeschaltet gegangen gerade eben welche welcher was wann wer'));
    return array_values(array_filter(preg_split('/[^a-z0-9]+/', $text), static fn($w): bool => strlen($w) >= 3 && !isset($stop[$w])));
};

/** Best matches for free text; an exact entity_id always wins. */
$find = static function (array $states, string $text, ?string $domain = null, int $limit = 5) use ($words): array {
    if (preg_match('/\b([a-z_]+\.[a-z0-9_]+)\b/', $text, $m)) {
        foreach ($states as $s) if (($s['entity_id'] ?? '') === $m[1]) return [$s];
    }
    $wanted = $words($text);
    if (preg_match('/\blicht(er)?\b|\blampe/iu', $text)) $wanted[] = 'licht';
    $scored = [];
    foreach ($states as $s) {
        $id = (string)($s['entity_id'] ?? '');
        if ($domain !== null && !str_starts_with($id, $domain . '.')) continue;
        $name = implode(' ', $words((string)($s['attributes']['friendly_name'] ?? '')));
        $hay = $name . ' ' . str_replace(['.', '_'], ' ', $id);
        $score = 0;
        foreach ($wanted as $w) {
            if (preg_match('/\b' . preg_quote($w, '/') . '\b/', $hay)) $score += 3 + strlen($w) / 10;
            elseif (str_contains($hay, $w)) $score += 1.5;
            elseif (strlen($w) > 5 && str_contains($hay, substr($w, 0, -2))) $score += 1;
        }
        if ($score > 0) $scored[] = [$score - strlen($hay) / 400, $s];
    }
    usort($scored, static fn($a, $b) => $b[0] <=> $a[0]);
    return array_column(array_slice($scored, 0, $limit), 1);
};

$name = static fn(array $s): string => (string)($s['attributes']['friendly_name'] ?? $s['entity_id']);
$value = static fn(array $s): string => trim((string)($s['state'] ?? '') . ' ' . (string)($s['attributes']['unit_of_measurement'] ?? ''));
$iso = static fn(int $t): string => gmdate('Y-m-d\TH:i:s\Z', $t);

/** One line per logbook entry, including who or what caused it. */
$logbook = static function (OpsClient $api, int $from, int $to, string $entity, array $env, array $users = []) use ($iso): array {
    $rows = $api->json('/api/logbook/' . rawurlencode($iso($from)), array_filter(['end_time' => $iso($to), 'entity' => $entity]), 20);
    $out = [];
    foreach ($rows as $r) {
        $line = OpsTools::when($r['when'] ?? 0, $env) . ' ' . ($r['name'] ?? $r['entity_id'] ?? '');
        if (isset($r['state'])) $line .= ' → ' . $r['state'];
        if (!empty($r['message'])) $line .= ' ' . $r['message'];
        $cause = [];
        if (!empty($r['source'])) $cause[] = 'ausgelöst durch ' . $r['source'];
        if (!empty($r['context_name'])) $cause[] = trim(($r['context_domain'] ?? '') . ' „' . $r['context_name'] . '“' . (!empty($r['context_source']) ? ' (Auslöser: ' . $r['context_source'] . ')' : (!empty($r['context_message']) ? ' ' . $r['context_message'] : '')));
        elseif (!empty($r['context_entity_id_name'])) $cause[] = $r['context_entity_id_name'];
        elseif (!empty($r['context_service'])) $cause[] = 'Aktion ' . ($r['context_domain'] ?? '') . '.' . $r['context_service'];
        if (!empty($r['context_user_id'])) $cause[] = 'Benutzer ' . ($users[$r['context_user_id']] ?? 'ohne zugeordnete Person');
        if ($cause) $line .= ' | Ursache: ' . implode(', ', array_unique($cause));
        $out[] = ['t' => strtotime((string)($r['when'] ?? '')), 'entity' => (string)($r['entity_id'] ?? ''), 'context' => (string)($r['context_entity_id'] ?? ''), 'line' => $line];
    }
    return $out;
};
$users = static function (array $states): array {
    $out = [];
    foreach ($states as $s) if (str_starts_with((string)$s['entity_id'], 'person.') && !empty($s['attributes']['user_id'])) $out[$s['attributes']['user_id']] = (string)($s['attributes']['friendly_name'] ?? $s['entity_id']);
    return $out;
};

/** Turns a trace into what a person wants to know: trigger, conditions, steps, result. */
$explain = static function (array $trace, array $env): array {
    $out = ['Beginn' => OpsTools::when($trace['timestamp']['start'] ?? 0, $env)];
    $results = ['finished' => 'vollständig ausgeführt', 'failed_conditions' => 'nicht ausgeführt, Bedingung nicht erfüllt', 'failed_single' => 'nicht ausgeführt, lief bereits', 'failed_max_runs' => 'nicht ausgeführt, zu viele parallele Läufe', 'aborted' => 'durch einen Stopp-Schritt beendet', 'error' => 'mit Fehler abgebrochen', 'cancelled' => 'abgebrochen'];
    $code = (string)($trace['script_execution'] ?? '');
    $out['Ergebnis'] = !empty($trace['not_triggered']) ? 'Auslöser wurde geprüft, hat aber nicht ausgelöst' : ($results[$code] ?? ($code ?: (string)($trace['state'] ?? '')));
    if (!empty($trace['error'])) $out['Fehler'] = (string)$trace['error'];
    if (!empty($trace['context']['user_id'])) $out['Hinweis'] = 'Von einem Benutzer gestartet.';
    elseif (!empty($trace['context']['parent_id'])) $out['Hinweis'] = 'Folge eines anderen Ereignisses oder einer anderen Automation.';
    $config = is_array($trace['config'] ?? null) ? $trace['config'] : [];
    $at = static function (string $path) use ($config): mixed {
        $node = $config;
        foreach (explode('/', $path) as $i => $part) {
            if ($i === 0) $part = isset($config[$part . 's']) ? $part . 's' : $part;
            if (!is_array($node)) return null;
            if (is_numeric($part) && !array_is_list($node)) { if ((int)$part === 0) continue; return null; }
            if (!array_key_exists($part, $node)) return null;
            $node = $node[$part];
        }
        return $node;
    };
    foreach (is_array($trace['trace'] ?? null) ? $trace['trace'] : [] as $path => $elements) {
        foreach (array_slice(is_array($elements) ? $elements : [], 0, 3) as $element) {
            $time = OpsTools::when($element['timestamp'] ?? 0, $env);
            if (str_starts_with($path, 'trigger')) {
                $t = $element['changed_variables']['trigger'] ?? [];
                $line = ['Art' => $t['platform'] ?? '', 'Beschreibung' => $t['description'] ?? '', 'Entität' => $t['entity_id'] ?? '', 'Kennung' => $t['id'] ?? ''];
                foreach (['from_state' => 'vorher', 'to_state' => 'nachher'] as $key => $label) if (isset($t[$key]['state'])) $line[$label] = $t[$key]['state'] . ' (seit ' . OpsTools::when($t[$key]['last_changed'] ?? 0, $env) . ')';
                if (isset($t['above'])) $line['über'] = $t['above'];
                if (isset($t['below'])) $line['unter'] = $t['below'];
                if (isset($t['event']['event_type'])) $line['Ereignis'] = $t['event']['event_type'];
                $out['Auslöser'][] = array_filter($line, static fn($v): bool => $v !== '' && $v !== null);
            } elseif (str_starts_with($path, 'condition')) {
                $result = $element['result']['result'] ?? null;
                $out['Bedingungen'][] = array_filter(['Pfad' => $path, 'erfüllt' => $result === null ? 'unbekannt' : ($result ? 'ja' : 'NEIN'), 'Bedingung' => substr_count($path, '/') === 1 ? $at($path) : null, 'Details' => array_diff_key($element['result'] ?? [], ['result' => 1])], static fn($v): bool => $v !== null && $v !== []);
            } else {
                $r = $element['result'] ?? [];
                $step = ['Zeit' => $time, 'Pfad' => $path];
                if (isset($r['params'])) $step['Aktion'] = trim(($r['params']['domain'] ?? '') . '.' . ($r['params']['service'] ?? ''), '.') . ' ' . json_encode($r['params']['target'] ?? $r['params']['service_data'] ?? [], JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES);
                elseif ($r) $step['Ergebnis'] = $r;
                if (!empty($element['error'])) $step['Fehler'] = $element['error'];
                $out['Schritte'][] = $step;
            }
        }
    }
    foreach (['Schritte', 'Bedingungen'] as $key) if (isset($out[$key])) $out[$key] = array_slice($out[$key], 0, 25);
    return $out;
};

$why = static function (OpsClient $api, array $args, array $env) use ($ws, $find, $name, $explain, $logbook, $users): array {
    $states = $api->json('/api/states', [], 20);
    $automations = array_values(array_filter($states, static fn($s): bool => str_starts_with((string)$s['entity_id'], 'automation.')));
    if (!$automations) return ['Hinweis' => 'Home Assistant meldet keine Automationen.'];
    $time = OpsTools::time((string)($args['zeitpunkt'] ?? ''), $env);
    $matches = $find($automations, (string)($args['name'] ?? ''), 'automation', 5);
    usort($automations, static fn($a, $b) => strcmp((string)($b['attributes']['last_triggered'] ?? ''), (string)($a['attributes']['last_triggered'] ?? '')));
    $recent = array_map(static fn($s): string => $name($s) . ': zuletzt ' . OpsTools::when($s['attributes']['last_triggered'] ?? 0, $env), array_slice(array_filter($automations, static fn($s): bool => !empty($s['attributes']['last_triggered'])), 0, 8));
    $out = [];
    if (!$matches) {
        if (!$recent) return ['Hinweis' => 'Keine passende Automation gefunden, und bisher ist keine gelaufen.'];
        $out['Hinweis'] = 'Kein Name erkannt. Gezeigt wird die zuletzt ausgeführte Automation.';
        $matches = [$automations[0]];
    }
    $a = $matches[0];
    $id = (string)($a['attributes']['id'] ?? '');
    $out += ['Automation' => $name($a), 'Entität' => $a['entity_id'], 'Aktiv' => $a['state'] === 'on' ? 'ja' : 'nein, deaktiviert', 'Zuletzt ausgelöst' => OpsTools::when($a['attributes']['last_triggered'] ?? 0, $env)];
    if (count($matches) > 1) $out['Ähnliche Automationen'] = array_map($name, array_slice($matches, 1));
    try {
        if ($id === '') throw new RuntimeException('Diese Automation hat keine ID, deshalb speichert Home Assistant keine Ablaufprotokolle.');
        [$list] = $ws($api, [['type' => 'trace/list', 'domain' => 'automation', 'item_id' => $id]]);
        $list = array_values(array_filter($list, 'is_array'));
        usort($list, static fn($x, $y) => strcmp((string)($y['timestamp']['start'] ?? ''), (string)($x['timestamp']['start'] ?? '')));
        if (!$list) throw new RuntimeException('Für diese Automation ist kein Ablaufprotokoll gespeichert.');
        $out['Gespeicherte Läufe'] = array_map(static fn($t): string => OpsTools::when($t['timestamp']['start'] ?? 0, $env) . ': ' . (!empty($t['not_triggered']) ? 'geprüft, nicht ausgelöst' : ($t['trigger'] ?? '') . ' → ' . ($t['script_execution'] ?? $t['state'] ?? '')), array_slice($list, 0, 10));
        $runs = array_values(array_filter($list, static fn($t): bool => empty($t['not_triggered']))) ?: $list;
        if ($time) usort($runs, static fn($x, $y) => abs(strtotime((string)$x['timestamp']['start']) - $time) <=> abs(strtotime((string)$y['timestamp']['start']) - $time));
        [$trace] = $ws($api, [['type' => 'trace/get', 'domain' => 'automation', 'item_id' => $id, 'run_id' => $runs[0]['run_id']]]);
        $out['Betrachteter Lauf'] = $explain($trace, $env);
        $config = is_array($trace['config'] ?? null) ? $trace['config'] : [];
        $out['Konfiguration'] = array_filter(['Auslöser' => $config['triggers'] ?? $config['trigger'] ?? null, 'Bedingungen' => $config['conditions'] ?? $config['condition'] ?? null, 'Modus' => $config['mode'] ?? null, 'Beschreibung' => $config['description'] ?? null]);
        $start = strtotime((string)$runs[0]['timestamp']['start']);
        $entity = $trace['trace'] ? (array_values(array_filter(array_map(static fn($k, $v) => str_starts_with($k, 'trigger') ? ($v[0]['changed_variables']['trigger']['entity_id'] ?? null) : null, array_keys($trace['trace']), $trace['trace'])))[0] ?? '') : '';
        if (is_string($entity) && $entity !== '') {
            try { $out['Auslösende Entität kurz davor und danach'] = array_column(array_slice($logbook($api, $start - 900, $start + 300, $entity, $env, $users($states)), -15), 'line'); } catch (Throwable) { /* recorder may exclude it */ }
        }
    } catch (Throwable $e) {
        // Without administrator rights the logbook still names the trigger.
        $out['Ablaufprotokoll'] = $e->getMessage();
        $end = $time ? $time + 1800 : time();
        $out['Logbuch'] = array_column(array_slice($logbook($api, $end - ($time ? 3600 : 86400), $end, (string)$a['entity_id'], $env, $users($states)), -20), 'line');
    }
    if ($recent) $out['Zuletzt gelaufene Automationen'] = $recent;
    return $out;
};

$cause = static function (OpsClient $api, array $args, array $env) use ($find, $name, $value, $logbook, $users, $why): array {
    $states = $api->json('/api/states', [], 20);
    $matches = array_values(array_filter($find($states, (string)($args['name'] ?? ''), null, 12), static fn($s): bool => !str_starts_with((string)$s['entity_id'], 'automation.')));
    if (!$matches) return ['Hinweis' => 'Keine passende Entität gefunden. Mit „suche“ andere Begriffe probieren.'];
    // Things that switch are more likely meant than their sensors.
    $rank = static fn($s): int => match (strtok((string)$s['entity_id'], '.')) { 'light', 'switch', 'cover', 'climate', 'lock', 'fan', 'media_player', 'siren', 'valve' => 0, 'binary_sensor', 'person', 'alarm_control_panel' => 1, default => 2 };
    if (!preg_match('/\b[a-z_]+\.[a-z0-9_]+\b/', (string)($args['name'] ?? ''))) usort($matches, static fn($x, $y) => $rank($x) <=> $rank($y));
    $s = $matches[0];
    $time = OpsTools::time((string)($args['zeitpunkt'] ?? ''), $env);
    $hours = max(1, min(168, (int)($args['stunden'] ?? 24)));
    $to = $time ? $time + 1800 : time();
    $rows = $logbook($api, $time ? $time - 1800 : $to - $hours * 3600, $to, (string)$s['entity_id'], $env, $users($states));
    $out = ['Entität' => $name($s) . ' (' . $s['entity_id'] . ')', 'Jetzt' => $value($s) . ' seit ' . OpsTools::when($s['last_changed'] ?? 0, $env), 'Änderungen' => array_column(array_slice($rows, -25), 'line') ?: ["Keine Änderung in den letzten $hours Stunden."]];
    if (count($matches) > 1) $out['Ähnliche Entitäten'] = array_map(static fn($m): string => $name($m) . ' (' . $m['entity_id'] . ')', array_slice($matches, 1, 5));
    $last = array_values(array_filter($rows, static fn($r): bool => str_starts_with($r['context'], 'automation.')));
    if ($last) {
        $r = end($last);
        $out['Auslösende Automation'] = $why($api, ['name' => $r['context'], 'zeitpunkt' => date('c', (int)$r['t'])], $env);
        unset($out['Auslösende Automation']['Zuletzt gelaufene Automationen']);
    }
    return $out;
};

$text = static fn(string $d): array => ['type' => 'string', 'description' => $d];
$hours = ['type' => 'integer', 'description' => 'Zeitraum in Stunden bis jetzt'];

return [
    'prompt' => "Erkläre Automationen immer aus dem Ablaufprotokoll: erst den tatsächlichen Auslöser mit Uhrzeit und Zustandswechsel, dann welche Bedingungen erfüllt waren, dann was geschaltet wurde.\nUnterscheide klar zwischen Automation, Benutzer, Gerät und Integration als Ursache.\nWar etwas nicht verfügbar oder flatterte ein Sensor, sag das ausdrücklich, das ist eine häufige Ursache für unerwartete Auslösungen.\nNenne Entitäten mit ihrem Namen, die entity_id nur in Klammern. Schlage Änderungen an der Automation konkret vor, zum Beispiel eine Wartezeit („für“) oder eine zusätzliche Bedingung.",
    'questions' => ['Warum wurde die letzte Automation ausgeführt?', 'Welche Entitäten sind nicht verfügbar?', 'Was hat Home Assistant in den letzten 2 Stunden geschaltet?', 'Gibt es Fehler im Home-Assistant-Protokoll?'],
    'keywords' => ['home assistant', 'homeassistant', 'automation', 'automatisierung', 'licht', 'lampe', 'schalter', 'sensor', 'heizung', 'rollo', 'rollladen', 'jalousie', 'garage', 'tor', 'tür', 'fenster', 'steckdose', 'temperatur', 'pv', 'batterie', 'akku', 'speicher', 'szene', 'skript', 'smart home', 'klingel', 'thermostat', 'pumpe', 'aquarium', 'light', 'switch', 'heating', 'door'],
    'client' => static fn(array $i): array => ['headers' => ['Authorization' => 'Bearer ' . trim((string)($i['_secrets']['access_token'] ?? ''))]],
    'collect' => static function (OpsClient $api, array $s, array $r): array {
        $out = ['ops_entities' => []];
        foreach (array_slice($r['entities'], 0, 20) as $id) {
            $res = $api->raw('GET', '/api/states/' . rawurlencode($id));
            if ($res['status'] === 404) { $out['ops_entities'][] = ['entity_id' => $id, 'name' => $id, 'state' => '', 'error' => 'HTTP 404']; continue; }
            if ($res['status'] !== 200 || !is_array($res['json'])) throw new RuntimeException('Home Assistant returned HTTP ' . $res['status'] . '.');
            $a = $res['json']['attributes'] ?? [];
            $out['ops_entities'][] = ['entity_id' => $id, 'name' => (string)($a['friendly_name'] ?? $id), 'state' => (string)($res['json']['state'] ?? ''), 'unit' => (string)($a['unit_of_measurement'] ?? ''), 'last_changed' => (string)($res['json']['last_changed'] ?? '')];
        }
        try {
            $res = $api->raw('POST', '/api/template', ['json' => ['template' => "{{ states | selectattr('state','eq','unavailable') | list | count }}"]]);
            if ($res['status'] === 200 && is_numeric(trim($res['body']))) $out['unavailable'] = (int)trim($res['body']);
        } catch (Throwable) { /* needs administrator rights */ }
        return $out;
    },
    'metrics' => static function (array $s): array {
        $out = [];
        if (isset($s['unavailable'])) $out['unavailable'] = ['label' => 'Nicht verfügbare Entitäten', 'value' => $s['unavailable'], 'main' => true];
        foreach ($s['ops_entities'] ?? [] as $e) if (is_numeric($e['state'])) $out['entity.' . $e['entity_id']] = ['label' => $e['name'], 'value' => $e['state'], 'unit' => $e['unit'], 'main' => true];
        return $out;
    },
    'prefetch' => static function (string $q): array {
        if (preg_match('/automat/iu', $q)) return [['automation_warum', ['name' => $q]]];
        if (preg_match('/verfügbar|unavailable|ausgefallen/iu', $q)) return [['nicht_verfuegbar', []]];
        if (preg_match('/fehler|protokoll|log\b|error/iu', $q)) return [['fehlerprotokoll', []]];
        if (preg_match('/was (hat|wurde|ist)|passiert|geschaltet|logbuch/iu', $q) && !preg_match('/warum|wieso|weshalb|wer /iu', $q)) return [['logbuch', ['stunden' => 2]]];
        if (preg_match('/warum|wieso|weshalb|why|wer hat/iu', $q)) return [['ursache', ['name' => $q]]];
        return [['suche', ['text' => $q]]];
    },
    'tools' => [
        'automation_warum' => [
            'label' => 'Ablaufprotokoll einer Automation',
            'description' => 'Erklärt, warum eine Automation (nicht) gelaufen ist: tatsächlicher Auslöser, Bedingungen, Schritte und Fehler aus dem Ablaufprotokoll von Home Assistant.',
            'params' => ['name' => $text('Name oder entity_id der Automation, leer = zuletzt gelaufene'), 'zeitpunkt' => $text('Optional: ungefährer Zeitpunkt, YYYY-MM-DD HH:MM')],
            'run' => $why,
        ],
        'ursache' => [
            'label' => 'Wer hat geschaltet?',
            'description' => 'Zeigt, wann ein Gerät oder eine Entität geschaltet wurde und wodurch: Automation, Benutzer oder Gerät.',
            'params' => ['name' => $text('Name oder entity_id'), 'stunden' => $hours, 'zeitpunkt' => $text('Optional: ungefährer Zeitpunkt, YYYY-MM-DD HH:MM')],
            'required' => ['name'], 'run' => $cause,
        ],
        'suche' => [
            'label' => 'Entitäten suchen',
            'description' => 'Sucht Entitäten nach Namen und liefert ihren aktuellen Zustand.',
            'params' => ['text' => $text('Suchbegriffe')], 'required' => ['text'],
            'run' => static fn(OpsClient $api, array $a, array $env): array => ['Treffer' => array_map(static fn($s): string => $name($s) . ' (' . $s['entity_id'] . '): ' . $value($s) . ', seit ' . OpsTools::when($s['last_changed'] ?? 0, $env), $find($api->json('/api/states', [], 20), (string)$a['text'], null, 25))],
        ],
        'verlauf' => [
            'label' => 'Verlauf einer Entität',
            'description' => 'Verlauf einer Entität aus dem Recorder, Zahlen mit Minimum, Maximum und Mittel.',
            'params' => ['entity_id' => $text('entity_id'), 'stunden' => $hours], 'required' => ['entity_id'],
            'run' => static function (OpsClient $api, array $a, array $env) use ($iso): array {
                $h = max(1, min(240, (int)($a['stunden'] ?? 24)));
                $rows = $api->json('/api/history/period/' . rawurlencode($iso(time() - $h * 3600)), ['filter_entity_id' => (string)$a['entity_id'], 'end_time' => $iso(time()), 'minimal_response' => '', 'no_attributes' => ''], 25)[0] ?? [];
                $points = [];
                foreach ($rows as $r) $points[] = [strtotime((string)($r['last_changed'] ?? $r['last_updated'] ?? '')), (string)($r['state'] ?? '')];
                $numbers = array_values(array_filter($points, static fn($p): bool => is_numeric($p[1])));
                if (count($numbers) > 5) return ['Zeitraum' => "$h Stunden"] + OpsTools::series(array_map(static fn($p): array => [$p[0], (float)$p[1]], $numbers), $env);
                return ['Zeitraum' => "$h Stunden", 'Wechsel' => array_map(static fn($p): string => OpsTools::when($p[0], $env) . ' ' . $p[1], array_slice($points, -60))];
            },
        ],
        'logbuch' => [
            'label' => 'Logbuch',
            'description' => 'Was wann geschaltet hat, mit Ursache. Ohne entity_id für das ganze Haus.',
            'params' => ['stunden' => $hours, 'entity_id' => $text('Optional: nur diese Entität')],
            'run' => static function (OpsClient $api, array $a, array $env) use ($logbook, $users): array {
                $h = max(1, min(72, (int)($a['stunden'] ?? 2)));
                $rows = $logbook($api, time() - $h * 3600, time(), (string)($a['entity_id'] ?? ''), $env, $users($api->json('/api/states', [], 20)));
                // Sensors that change every few seconds would hide what matters.
                $busy = array_count_values(array_column($rows, 'entity'));
                $shown = array_values(array_filter($rows, static fn($r): bool => !empty($a['entity_id']) || ($busy[$r['entity']] ?? 0) <= 12));
                return ['Zeitraum' => "$h Stunden", 'Einträge' => array_column(array_slice($shown, -70), 'line'), 'Sehr häufig (ausgeblendet)' => array_keys(array_filter($busy, static fn($n): bool => $n > 12))];
            },
        ],
        'nicht_verfuegbar' => [
            'label' => 'Nicht verfügbare Entitäten',
            'description' => 'Alle Entitäten, die gerade nicht verfügbar sind, und seit wann.',
            'run' => static function (OpsClient $api, array $a, array $env) use ($name): array {
                $rows = array_values(array_filter($api->json('/api/states', [], 20), static fn($s): bool => ($s['state'] ?? '') === 'unavailable'));
                usort($rows, static fn($x, $y) => strcmp((string)$y['last_changed'], (string)$x['last_changed']));
                return ['Anzahl' => count($rows), 'Zuletzt ausgefallen' => array_map(static fn($s): string => $name($s) . ' (' . $s['entity_id'] . ') seit ' . OpsTools::when($s['last_changed'], $env), array_slice($rows, 0, 40))];
            },
        ],
        'fehlerprotokoll' => [
            'label' => 'Fehlerprotokoll',
            'description' => 'Warnungen und Fehler aus dem Systemprotokoll von Home Assistant.',
            'run' => static function (OpsClient $api, array $a, array $env) use ($ws): array {
                [$rows] = $ws($api, [['type' => 'system_log/list']]);
                return ['Einträge' => array_map(static fn($r): string => OpsTools::when($r['timestamp'] ?? 0, $env) . ' ' . ($r['level'] ?? '') . ' ' . ($r['name'] ?? '') . ' (' . ($r['count'] ?? 1) . '×): ' . mb_substr(implode(' ', (array)($r['message'] ?? [])), 0, 300), array_slice($rows, 0, 25))];
            },
        ],
    ],
];
