<?php
declare(strict_types=1);

namespace PenguLab;

use RuntimeException;

/**
 * Read-only questions PenguOps can ask the services. The definitions live in
 * addons/<type>/ops.php; this class offers them, runs them and cleans the result.
 */
final class OpsTools
{
    private const SECRET_KEY = '/pass(word|wort|wd)?$|passphrase|token|secret|api_?key|authorization|cookie|webhook|psk|private_?key|credential|entity_picture|latitude|longitude|^pin$|code_?arm/i';

    /** @return array{tz:\DateTimeZone,now:int} */
    public static function env(array $ctx): array
    {
        return ['tz' => OpsStore::timezone($ctx['db']->pdo()), 'now' => time()];
    }

    // ---- Helpers for the definitions -------------------------------------------------

    /** Local time of a Unix timestamp or ISO string. */
    public static function when(mixed $value, array $env): string
    {
        if ($value === null || $value === '' || $value === 0 || $value === '0') return '—';
        $stamp = is_numeric($value) ? (int)$value : strtotime((string)$value);
        if (!$stamp || $stamp < 0) return '—';
        return (new \DateTimeImmutable('@' . $stamp))->setTimezone($env['tz'])->format('Y-m-d H:i:s');
    }

    /** Reads a time the model or a person wrote, meant as local time. */
    public static function time(string $text, array $env): ?int
    {
        $text = trim($text);
        if ($text === '') return null;
        try { return (new \DateTimeImmutable($text, $env['tz']))->getTimestamp(); } catch (\Throwable) { return null; }
    }

    /** Condenses a time series so that its shape survives in a few lines. @param list<array{0:int,1:float}> $points */
    public static function series(array $points, array $env, int $buckets = 24): array
    {
        if (!$points) return ['Hinweis' => 'keine Werte in diesem Zeitraum'];
        $values = array_column($points, 1);
        $round = static fn(float $v): float => round($v, abs($v) >= 100 ? 1 : 2);
        if (count($values) > 1 && max($values) === min($values)) return ['Aktuell' => $round((float)end($values)), 'Hinweis' => 'im ganzen Zeitraum unverändert'];
        $max = $points[(int)array_search(max($values), $values, true)];
        $min = $points[(int)array_search(min($values), $values, true)];
        $out = ['Aktuell' => $round((float)end($values)), 'Mittel' => $round(array_sum($values) / count($values)), 'Höchstwert' => $round((float)$max[1]) . ' um ' . self::when($max[0], $env), 'Tiefstwert' => $round((float)$min[1]) . ' um ' . self::when($min[0], $env)];
        $from = $points[0][0];
        $width = max(60, (int)ceil((end($points)[0] - $from + 1) / $buckets));
        $groups = [];
        foreach ($points as [$t, $v]) $groups[intdiv($t - $from, $width)][] = $v;
        foreach ($groups as $i => $group) $out['Verlauf (Mittel je Abschnitt)'][] = substr(self::when($from + $i * $width, $env), 5, 11) . ' ' . $round(array_sum($group) / count($group));
        return $out;
    }

    /** Container logs arrive as frames with an 8-byte header unless the container has a terminal. */
    public static function dockerLog(string $body): array
    {
        if (preg_match('/^[\x00-\x02]\x00\x00\x00/', $body)) {
            $text = '';
            for ($i = 0, $n = strlen($body); $i + 8 <= $n;) {
                $size = unpack('N', substr($body, $i + 4, 4))[1];
                $text .= substr($body, $i + 8, $size);
                $i += 8 + $size;
            }
            $body = $text;
        }
        $body = (string)preg_replace('/\x1b\[[0-9;]*[A-Za-z]/', '', mb_convert_encoding($body, 'UTF-8', 'UTF-8'));
        return array_map(static fn(string $l): string => mb_substr(rtrim($l), 0, 400), array_values(array_filter(explode("\n", $body), static fn($l): bool => trim($l) !== '')));
    }

    // ---- Catalogue -------------------------------------------------------------------

    /** Services the AI may use, with rules and definition. */
    public static function services(array $ctx): array
    {
        $out = [];
        foreach ($ctx['integrations']->list() as $integration) {
            if (empty($integration['enabled'] ?? true)) continue;
            $r = OpsStore::rules($ctx['db']->pdo(), $integration['id']);
            if (!$r['enabled'] || !$r['ai']) continue;
            $definition = OpsDefinitions::for($ctx, $integration['type']);
            $out[$integration['id']] = ['id' => $integration['id'], 'name' => $integration['name'], 'type' => $integration['type'], 'rules' => $r, 'definition' => $definition, 'prompt' => trim((string)$r['prompt']) !== '' ? (string)$r['prompt'] : $definition['prompt']];
        }
        return $out;
    }

    /**
     * Tools for the given services in a provider-neutral form.
     * @return array<string,array{name:string,description:string,schema:array}>
     */
    public static function catalog(array $ctx, array $services): array
    {
        $out = [];
        $byType = [];
        foreach ($services as $service) $byType[$service['type']][] = $service;
        foreach ($byType as $type => $list) {
            $definition = $list[0]['definition'];
            foreach ($definition['tools'] as $key => $tool) {
                // The raw status is only useful where nothing better exists.
                if ($key === 'status' && count($definition['tools']) > 1) continue;
                $usable = array_values(array_filter($list, static fn($s): bool => empty($tool['logs']) || $s['rules']['ai_logs']));
                if (!$usable) continue;
                $params = $tool['params'] ?? [];
                $required = $tool['required'] ?? [];
                if (count($usable) > 1) $params = ['dienst' => ['type' => 'string', 'enum' => array_column($usable, 'name'), 'description' => 'Welcher Dienst. Ohne Angabe alle.']] + $params;
                $name = self::name($type, $key);
                $out[$name] = ['name' => $name, 'description' => "{$definition['name']}: {$tool['description']}", 'schema' => self::schema($params, $required)];
            }
        }
        foreach (self::general() as $name => $tool) $out[$name] = ['name' => $name, 'description' => $tool['description'], 'schema' => self::schema($tool['params'] ?? [], $tool['required'] ?? [])];
        return $out;
    }

    public static function name(string $type, string $key): string
    {
        return substr((string)preg_replace('/[^a-z0-9_]/', '_', strtolower($type . '_' . $key)), 0, 64);
    }

    private static function schema(array $params, array $required): array
    {
        $schema = ['type' => 'object', 'properties' => $params ?: new \stdClass()];
        if ($required) $schema['required'] = array_values($required);
        return $schema;
    }

    // ---- Execution -------------------------------------------------------------------

    /** @return array{tool:string,label:string,service:string,args:array,ok:bool,ms:int,text:string} */
    public static function call(array $ctx, string $name, array $args, int $limit = 9000, ?array $services = null): array
    {
        $started = microtime(true);
        $services ??= self::services($ctx);
        $env = self::env($ctx);
        $step = ['tool' => $name, 'label' => $name, 'service' => '', 'args' => [], 'ok' => false, 'ms' => 0, 'text' => ''];
        try {
            $general = self::general();
            if (isset($general[$name])) {
                $step['label'] = $general[$name]['label'];
                $step['args'] = $clean = self::args($args, $general[$name]['params'] ?? [], $general[$name]['required'] ?? []);
                $result = ($general[$name]['run'])($ctx, $clean, $env, $services);
            } else {
                [$tool, $targets] = self::resolve($name, $args, $services);
                $step['label'] = $tool['label'];
                $step['service'] = implode(', ', array_column($targets, 'name'));
                $step['args'] = $clean = self::args($args, $tool['params'] ?? [], $tool['required'] ?? []);
                $results = [];
                foreach ($targets as $service) {
                    try { $results[$service['name']] = ($tool['run'])(OpsDefinitions::client($ctx, $service['id']), $clean, $env); }
                    catch (\Throwable $e) { if (count($targets) === 1) throw $e; $results[$service['name']] = ['Fehler' => $e->getMessage()]; }
                }
                $result = count($results) === 1 ? reset($results) : $results;
            }
            $step['ok'] = true;
            $step['text'] = self::text(self::scrub($result), $limit);
        } catch (\Throwable $e) {
            $step['text'] = 'Fehler: ' . self::scrub(mb_substr($e->getMessage(), 0, 300));
        }
        $step['ms'] = (int)round((microtime(true) - $started) * 1000);
        return $step;
    }

    public static function label(string $name, array $services): string
    {
        $general = self::general();
        if (isset($general[$name])) return $general[$name]['label'];
        try { return self::resolve($name, [], $services)[0]['label']; } catch (RuntimeException) { return $name; }
    }

    /** @return array{0:array,1:list<array>} */
    private static function resolve(string $name, array $args, array $services): array
    {
        $tool = null;
        $targets = [];
        foreach ($services as $service) {
            foreach ($service['definition']['tools'] as $key => $candidate) {
                if (self::name($service['type'], $key) !== $name) continue;
                if (!empty($candidate['logs']) && !$service['rules']['ai_logs']) continue;
                $tool = $candidate;
                $targets[] = $service;
            }
        }
        if (!$tool) throw new RuntimeException("Unbekanntes oder nicht freigegebenes Werkzeug „{$name}“.");
        $wanted = trim((string)(is_scalar($args['dienst'] ?? '') ? $args['dienst'] ?? '' : ''));
        if ($wanted !== '') {
            $match = array_values(array_filter($targets, static fn($s): bool => $s['id'] === $wanted || mb_strtolower($s['name']) === mb_strtolower($wanted)));
            if ($match) $targets = $match;
        }
        return [$tool, array_slice($targets, 0, 4)];
    }

    /** Models get arguments wrong now and then: convert what is clear, refuse the rest. */
    private static function args(array $args, array $params, array $required): array
    {
        $out = [];
        foreach ($params as $key => $schema) {
            $value = $args[$key] ?? null;
            if ($value === null || $value === '') {
                if (in_array($key, $required, true)) throw new RuntimeException("Angabe „{$key}“ fehlt.");
                continue;
            }
            if (is_array($value)) $value = implode(' ', array_filter($value, 'is_scalar'));
            $value = match ($schema['type'] ?? 'string') {
                'integer' => is_numeric($value) ? (int)$value : throw new RuntimeException("Angabe „{$key}“ muss eine Zahl sein."),
                'boolean' => filter_var($value, FILTER_VALIDATE_BOOLEAN),
                default => mb_substr(trim((string)$value), 0, 500),
            };
            if (isset($schema['enum']) && !in_array($value, $schema['enum'], true)) continue;
            $out[$key] = $value;
        }
        return $out;
    }

    /** Access data has no place in an answer, no matter where a service puts it. */
    public static function scrub(mixed $value, string $key = ''): mixed
    {
        if (is_array($value)) {
            $out = [];
            foreach ($value as $k => $v) $out[$k] = is_string($k) && preg_match(self::SECRET_KEY, $k) && $v !== null && $v !== '' ? '[entfernt]' : self::scrub($v, (string)$k);
            return $out;
        }
        if (is_object($value)) return self::scrub((array)$value, $key);
        if (!is_string($value)) return $value;
        return (string)preg_replace([
            '~\b(Bearer|Basic|Token)\s+[A-Za-z0-9._\-+/=]{12,}~i',
            '~(://)[^/\s:@]+:[^/\s@]+@~',
            '~\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}(\.[A-Za-z0-9_-]*)?~',
            '~((?:pass(?:word|wort|wd)?|token|secret|api[_-]?key|authorization)["\']?\s*[=:]\s*["\']?)[^\s"\',;&]{3,}~i',
            // Entity names are long too, but contain underscores.
            '~\b(?=[A-Za-z0-9+]*\d)(?=[A-Za-z0-9+]*[A-Za-z])[A-Za-z0-9+]{32,}={0,2}~',
        ], ['$1 [entfernt]', '$1[entfernt]@', '[entfernt]', '$1[entfernt]', '[entfernt]'], $value);
    }

    /** Plain indented text costs fewer tokens than JSON and is easier for small models. */
    public static function text(mixed $value, int $limit = 9000): string
    {
        $lines = [];
        $walk = static function (mixed $v, string $indent) use (&$walk, &$lines): void {
            foreach ((array)$v as $k => $item) {
                $label = is_int($k) ? '- ' : $k . ': ';
                if (is_array($item)) {
                    if (!$item) { if (!is_int($k)) $lines[] = $indent . $k . ': keine'; continue; }
                    if (is_int($k) && !array_is_list($item) && !array_filter($item, 'is_array')) { $lines[] = $indent . '- ' . implode(', ', array_map(static fn($a, $b): string => "$a: " . self::scalar($b), array_keys($item), $item)); continue; }
                    $lines[] = $indent . (is_int($k) ? '-' : $k . ':');
                    $walk($item, $indent . '  ');
                } else $lines[] = $indent . $label . self::scalar($item);
            }
        };
        $walk($value, '');
        $text = implode("\n", $lines);
        if (mb_strlen($text) > $limit) $text = mb_substr($text, 0, $limit) . "\n… gekürzt, bei Bedarf mit engerer Suche erneut abfragen";
        return $text !== '' ? $text : 'keine Daten';
    }

    private static function scalar(mixed $v): string
    {
        if (is_bool($v)) return $v ? 'ja' : 'nein';
        return $v === null ? 'unbekannt' : str_replace(["\r", "\n"], ' ', (string)$v);
    }

    // ---- Questions that span all services ---------------------------------------------

    private static function general(): array
    {
        $hours = ['type' => 'integer', 'description' => 'Zeitraum in Stunden bis jetzt'];
        return [
            'lage' => [
                'label' => 'Gesamtlage',
                'description' => 'Zustand aller Dienste mit offenen Befunden, seit wann, und wichtigsten Werten.',
                'run' => static fn(array $ctx, array $a, array $env, array $services): array => self::situation($ctx, $env, $services),
            ],
            'was_hat_sich_geaendert' => [
                'label' => 'Was hat sich geändert?',
                'description' => 'Neue und erledigte Befunde sowie Messwerte, die sich gegenüber dem Zeitraum davor deutlich verändert haben. Guter Einstieg bei „seit wann“ und „warum ist es langsam“.',
                'params' => ['stunden' => $hours],
                'run' => static function (array $ctx, array $a, array $env, array $services): array {
                    $h = max(1, min(168, (int)($a['stunden'] ?? 6)));
                    return ['Zeitraum' => "letzte $h Stunden, verglichen mit bis zu 7 Tagen davor", 'Befunde' => self::incidents($ctx, $env, $services, $h), 'Veränderte Messwerte' => self::changes($ctx, $services, $h) ?: ['keine deutlichen Veränderungen oder noch zu wenig Verlauf']];
                },
            ],
            'ereignisse' => [
                'label' => 'Befundverlauf',
                'description' => 'Befunde von PenguOps im Zeitraum, mit Beginn und Ende.',
                'params' => ['stunden' => $hours],
                'run' => static fn(array $ctx, array $a, array $env, array $services): array => ['Befunde' => self::incidents($ctx, $env, $services, max(1, min(2160, (int)($a['stunden'] ?? 24))))],
            ],
            'messwert_verlauf' => [
                'label' => 'Verlauf eines Messwerts',
                'description' => 'Von PenguOps aufgezeichneter Verlauf, zum Beispiel CPU, RAM, Latenz, Paketverlust, Download oder Speicher. Ohne Treffer kommt die Liste der vorhandenen Messwerte.',
                'params' => ['messwert' => ['type' => 'string', 'description' => 'Name oder Teil des Namens, auch mit Dienst, zum Beispiel „Latenz“ oder „Proxmox CPU“'], 'stunden' => $hours],
                'required' => ['messwert'],
                'run' => static function (array $ctx, array $a, array $env, array $services): array {
                    $p = $ctx['db']->pdo();
                    $h = max(1, min(8760, (int)($a['stunden'] ?? 24)));
                    $all = self::allSeries($p, $services);
                    $wanted = array_filter(preg_split('/\s+/', mb_strtolower((string)$a['messwert'])));
                    $hits = array_values(array_filter($all, static function ($s) use ($wanted): bool { $hay = mb_strtolower($s['service'] . ' ' . $s['label']); foreach ($wanted as $w) if (!str_contains($hay, $w)) return false; return true; }));
                    if (!$hits) return ['Hinweis' => 'Kein passender Messwert.', 'Vorhanden' => array_slice(array_map(static fn($s): string => "{$s['service']}: {$s['label']}", $all), 0, 120)];
                    $out = ['Zeitraum' => "$h Stunden"];
                    foreach (array_slice($hits, 0, 4) as $s) $out["{$s['service']}: {$s['label']} {$s['unit']}"] = self::series(array_map(static fn($r): array => [$r[0], $r[1]], OpsMetrics::points($p, (int)$s['id'], time() - $h * 3600, time())), $env, 16);
                    if (count($hits) > 4) $out['Weitere Treffer'] = array_map(static fn($s): string => "{$s['service']}: {$s['label']}", array_slice($hits, 4, 20));
                    return $out;
                },
            ],
            'antwortzeiten' => [
                'label' => 'Antwortzeiten der Dienste',
                'description' => 'Wie schnell jeder Dienst antwortet, jetzt gegenüber den letzten 24 Stunden. Zeigt, ob alles langsam ist oder nur ein Dienst.',
                'run' => static function (array $ctx, array $a, array $env, array $services): array {
                    $p = $ctx['db']->pdo();
                    $out = [];
                    foreach (self::allSeries($p, $services) as $s) {
                        if ($s['key'] !== 'ops.response') continue;
                        $q = $p->prepare('SELECT AVG(v) FROM ops_raw WHERE s=? AND t>?');
                        $q->execute([$s['id'], time() - 86400]);
                        $out[] = "{$s['service']}: " . round((float)$s['last_value']) . ' ms, Mittel 24 h ' . round((float)$q->fetchColumn()) . ' ms (' . self::when($s['last_at'], $env) . ')';
                    }
                    return ['Antwortzeiten' => $out ?: ['noch keine Messung']];
                },
            ],
        ];
    }

    public static function situation(array $ctx, array $env, array $services): array
    {
        $report = OpsStore::report($ctx, false);
        $names = ['healthy' => 'in Ordnung', 'warning' => 'Warnung', 'critical' => 'kritisch', 'offline' => 'nicht erreichbar', 'unknown' => 'keine aktuellen Daten', 'maintenance' => 'in Wartung'];
        $out = ['Stand' => self::when($env['now'], $env)];
        foreach ($report['services'] as $s) {
            if (!isset($services[$s['id']])) continue;
            $values = array_slice(array_filter($s['values'], static fn($v): bool => !empty($v['main'])), 0, 5);
            $line = $names[$s['status']] . ($s['caused_by'] !== '' ? " (Folge von {$s['caused_by']})" : '') . ($values ? '; ' . implode(', ', array_map(static fn($v): string => "{$v['label']} " . round((float)$v['value'], 1) . ($v['unit'] !== '' ? ' ' . $v['unit'] : ''), $values)) : '');
            $out['Dienste']["{$s['name']} [{$s['type']}]"] = $s['issues'] ? ['Zustand' => $line, 'Befunde' => array_map(static fn($i): string => self::when($i['since'], $env) . " {$i['message']}", array_slice($s['issues'], 0, 8))] : $line;
        }
        return $out;
    }

    private static function incidents(array $ctx, array $env, array $services, int $hours): array
    {
        $q = $ctx['db']->pdo()->prepare('SELECT * FROM ops_incidents WHERE first_seen>? OR resolved_at>? OR resolved_at IS NULL ORDER BY first_seen DESC LIMIT 80');
        $q->execute([time() - $hours * 3600, time() - $hours * 3600]);
        $out = [];
        foreach ($q->fetchAll() as $i) if (isset($services[$i['integration_id']])) $out[] = self::when($i['first_seen'], $env) . ' bis ' . ($i['resolved_at'] ? self::when($i['resolved_at'], $env) : 'jetzt') . " {$services[$i['integration_id']]['name']}: {$i['message']}";
        return $out ?: ['keine'];
    }

    public static function allSeries(\PDO $p, array $services): array
    {
        $out = [];
        foreach ($p->query('SELECT * FROM ops_series ORDER BY integration_id,id')->fetchAll() as $s) if (isset($services[$s['integration_id']])) $out[] = $s + ['service' => $services[$s['integration_id']]['name']];
        return $out;
    }

    /** Values whose recent mean clearly left their earlier range. */
    public static function changes(array $ctx, array $services, int $hours): array
    {
        $p = $ctx['db']->pdo();
        $from = time() - $hours * 3600;
        $means = static function (string $sql, array $args) use ($p): array { $q = $p->prepare($sql); $q->execute($args); return array_column($q->fetchAll(), null, 's'); };
        $recent = $means('SELECT s,AVG(v) a,COUNT(*) n FROM ops_raw WHERE t>=? GROUP BY s', [$from]);
        $before = $means('SELECT s,AVG(a) a,AVG(a*a) sq,COUNT(*) n FROM ops_quarter WHERE t<? AND t>? GROUP BY s', [$from, $from - 7 * 86400]);
        $out = [];
        foreach (self::allSeries($p, $services) as $s) {
            $a = $recent[$s['id']] ?? null; $b = $before[$s['id']] ?? null;
            if (!$a || !$b || (int)$b['n'] < 8) continue;
            $delta = (float)$a['a'] - (float)$b['a'];
            $deviation = sqrt(max(0.0, (float)$b['sq'] - (float)$b['a'] ** 2));
            $floor = match ($s['unit']) { '%' => 5.0, 'ms' => 10.0, '°C' => 3.0, default => 0.0 };
            if (abs($delta) < max($floor, 2 * $deviation, abs((float)$b['a']) * 0.3) || abs($delta) < 0.01) continue;
            $out[] = [abs($delta) / max(0.1, $deviation, abs((float)$b['a']) * 0.1), "{$s['service']}: {$s['label']} jetzt im Mittel " . round((float)$a['a'], 1) . " {$s['unit']}, vorher " . round((float)$b['a'], 1) . " {$s['unit']}"];
        }
        usort($out, static fn($x, $y) => $y[0] <=> $x[0]);
        return array_column(array_slice($out, 0, 20), 1);
    }

    // ---- Which services does a question concern? ---------------------------------------

    /** @return list<string> integration ids, best match first */
    public static function route(array $services, string $question, array $status = []): array
    {
        $q = mb_strtolower($question);
        $scores = [];
        foreach ($services as $id => $s) {
            $score = 0.0;
            $name = mb_strtolower($s['name']);
            if (mb_strlen($name) > 2 && str_contains($q, $name)) $score += 10;
            if (str_contains($q, mb_strtolower($s['definition']['name'])) || str_contains($q, str_replace('-', ' ', $s['type']))) $score += 8;
            foreach ($s['definition']['keywords'] as $position => $word) {
                // Long words may start or end differently ("Automationen", "Wohnzimmerlicht").
                if (mb_strlen($word) >= 5 ? str_contains($q, $word) : preg_match('/\b' . preg_quote($word, '/') . '\b/u', $q)) $score += 1 + mb_strlen($word) / 20 + 1 / (1 + $position / 4); // the most typical words come first in the list
            }
            if ($score > 0 && in_array($status[$id] ?? '', ['critical', 'offline', 'warning'], true)) $score += 0.5;
            if ($score > 0) $scores[$id] = $score;
        }
        arsort($scores);
        return array_map('strval', array_keys($scores));
    }
}
