<?php
declare(strict_types=1);

namespace PenguLab;

use RuntimeException;

/** What the dashboard knows about the services beyond a single tile: problems, history and the tiles made from several sources. */
final class Dashboard
{
    /** Tiles that belong to exactly one integration. */
    public const SINGLE = ['integration-summary', 'homeassistant-entities', 'automation-entities', 'value', 'calendar', 'weather', 'camera'];
    public const RANGES = ['3h' => 10800, '24h' => 86400, '7d' => 604800, '30d' => 2592000];
    private const MAX_CAMERA = 12582912;

    /** Integrations a tile shows. The rights of a tile follow from them. */
    public static function integrationsOf(array $widget): array
    {
        $config = is_array($widget['config'] ?? null) ? $widget['config'] : [];
        if (in_array($widget['type'] ?? '', self::SINGLE, true)) return [(string)($config['integration_id'] ?? '')];
        if (($widget['type'] ?? '') === 'compare') return self::strings($config['integration_ids'] ?? [], 12);
        return [];
    }

    /** A comparison stays visible as long as one of its services may be seen. */
    public static function allowed(object $auth, array $widget): bool
    {
        if (($widget['type'] ?? '') === 'ipmanager-summary') return $auth->canIpManager();
        $ids = self::integrationsOf($widget);
        if ($ids === []) return true;
        foreach ($ids as $id) if ($auth->canIntegration($id)) return true;
        return false;
    }

    /** Checks the settings of the newer tiles before they are stored. */
    public static function clean(array $ctx, string $type, array $config): array
    {
        $need = static function (string $service) use ($ctx, $config): string {
            $id = trim((string)($config['integration_id'] ?? ''));
            foreach ($ctx['integrations']->list() as $i) if ($i['id'] === $id && ($service === '' || $i['type'] === $service)) return $id;
            throw new RuntimeException('Integration nicht gefunden.');
        };
        $keep = array_intersect_key($config, array_flip(['mobile_order', 'mobile_size', 'font_scale', 'layout_engine']));
        $entities = static function (string $domain, int $limit) use ($config): array {
            $ids = array_values(array_filter(self::strings($config['entity_ids'] ?? [], $limit), static fn($e): bool => preg_match('/^' . $domain . '\.[a-z0-9_]+$/', $e) === 1));
            if (!$ids) throw new RuntimeException('Bitte mindestens einen Eintrag auswählen.');
            return $ids;
        };
        $one = static fn(string $key, array $values, mixed $default): mixed => in_array($config[$key] ?? null, $values, true) ? $config[$key] : $default;
        switch ($type) {
            case 'value':
                $key = mb_substr(trim((string)($config['key'] ?? '')), 0, 200);
                if ($key === '') throw new RuntimeException('Bitte einen Wert auswählen.');
                return $keep + ['integration_id' => $need(''), 'key' => $key, 'label' => mb_substr(trim(strip_tags((string)($config['label'] ?? ''))), 0, 100), 'show_graph' => !array_key_exists('show_graph', $config) || (bool)$config['show_graph']];
            case 'compare':
                $known = array_column($ctx['integrations']->list(), 'id');
                $ids = array_values(array_intersect(self::strings($config['integration_ids'] ?? [], 12), $known));
                if (count($ids) < 2) throw new RuntimeException('Bitte mindestens zwei Dienste auswählen.');
                return $keep + ['integration_ids' => $ids, 'show_total' => !array_key_exists('show_total', $config) || (bool)$config['show_total']];
            case 'calendar':
                return $keep + ['integration_id' => $need('homeassistant'), 'entity_ids' => $entities('calendar', 10), 'days' => $one('days', [1, 3, 7, 14, 30], 7)];
            case 'weather':
                return $keep + ['integration_id' => $need('homeassistant'), 'entity_ids' => array_slice($entities('weather', 1), 0, 1), 'forecast' => $one('forecast', ['daily', 'hourly'], 'daily')];
            case 'camera':
                return $keep + ['integration_id' => $need('homeassistant'), 'entity_ids' => array_slice($entities('camera', 1), 0, 1), 'refresh' => $one('refresh', [2, 5, 10, 30, 60, 300], 10), 'fit' => $one('fit', ['cover', 'contain'], 'cover')];
        }
        return $config;
    }

    // ---- Problems ------------------------------------------------------------------------

    /**
     * Open findings of all services the user may see. PenguOps delivers them if it is
     * installed; otherwise the same rules are applied to the last values of the dashboard.
     */
    public static function status(array $ctx, bool $sparks = false): array
    {
        $p = $ctx['db']->pdo();
        $now = time();
        $ops = self::ops($ctx);
        $report = [];
        if ($ops) foreach (OpsStore::report($ctx, false)['services'] as $s) $report[$s['id']] = $s;
        $out = [];
        foreach (OpsStore::sources($ctx) as $i) {
            $id = (string)$i['id'];
            if (!$ctx['auth']->canIntegration($id)) continue;
            $known = $report[$id] ?? null;
            if ($known && $known['status'] !== 'unknown') {
                $row = ['status' => $known['status'], 'issues' => $known['issues'], 'caused_by' => $known['caused_by']];
            } else {
                $issues = self::basicIssues($ctx, $i, $now);
                $worst = array_column($issues ?? [], 'severity');
                $row = ['status' => $issues === null ? 'unknown' : (in_array('critical', $worst, true) ? 'critical' : (in_array('warning', $worst, true) ? 'warning' : 'healthy')), 'issues' => $issues ?? [], 'caused_by' => ''];
            }
            $row['issues'] = array_values(array_filter($row['issues'], static fn(array $x): bool => $x['severity'] !== 'info'));
            if ($sparks && $ops && $known) $row['sparks'] = self::sparks($p, $known['values'] ?? [], $now);
            $out[] = ['id' => $id, 'name' => (string)$i['name'], 'type' => (string)$i['type']] + $row;
        }
        return ['services' => $out, 'ops' => $ops];
    }

    public static function ops(array $ctx): bool
    {
        if (!$ctx['addons']->enabled('penguops')) return false;
        OpsStore::ensure($ctx['db']->pdo());
        return true;
    }

    /** null = nothing known. */
    private static function basicIssues(array $ctx, array $integration, int $now): ?array
    {
        $p = $ctx['db']->pdo();
        if ($integration['type'] === 'apps') $summary = AppMonitor::summary($p);
        else {
            $checked = strtotime((string)($integration['last_checked_at'] ?? '')) ?: 0;
            if (($integration['last_status'] ?? '') === 'offline' && $now - $checked < 900) return [['key' => 'api', 'severity' => 'critical', 'message' => 'Nicht erreichbar: ' . mb_substr((string)($integration['last_error'] ?? ''), 0, 200), 'since' => null]];
            $summary = self::cached($p, (string)$integration['id'], 900);
            if ($summary === null) return null;
        }
        try {
            $issues = OpsStore::evaluate((string)$integration['type'], $summary, OpsStore::RULES, $now, OpsDefinitions::for($ctx, (string)$integration['type']))['issues'];
        } catch (\Throwable $e) {
            error_log('PenguLab: ' . $e->getMessage()); // an uploaded package must not take the dashboard down
            return null;
        }
        return array_map(static fn(array $x): array => $x + ['since' => null], $issues);
    }

    private static function cached(\PDO $p, string $id, int $maxAge): ?array
    {
        $q = $p->prepare('SELECT summary_json FROM integration_widget_cache WHERE integration_id=? AND fetched_at>?');
        $q->execute([$id, time() - $maxAge]);
        $data = json_decode((string)$q->fetchColumn(), true);
        return is_array($data) && $data ? $data : null;
    }

    private static function sparks(\PDO $p, array $values, int $now): array
    {
        $out = [];
        foreach (array_slice(array_values(array_filter($values, static fn(array $v): bool => !empty($v['main']))), 0, 2) as $v) {
            $points = array_map(static fn(array $r): array => [$r[0], $r[1]], OpsMetrics::points($p, (int)$v['id'], $now - 86400, $now, 48));
            if (count($points) > 3) $out[] = ['label' => $v['label'], 'unit' => $v['unit'], 'value' => $v['value'], 'points' => $points];
        }
        return $out;
    }

    // ---- Details -------------------------------------------------------------------------

    public static function detail(array $ctx, string $id, string $range): array
    {
        $p = $ctx['db']->pdo();
        $integration = self::source($ctx, $id);
        $seconds = self::RANGES[$range] ?? 86400;
        $now = time();
        foreach (self::status($ctx)['services'] as $s) if ($s['id'] === $id) $state = $s;
        $out = [
            'id' => $id, 'name' => $integration['name'], 'type' => $integration['type'],
            'kind' => OpsDefinitions::for($ctx, (string)$integration['type'])['name'],
            'url' => self::link($integration), 'status' => $state['status'] ?? 'unknown', 'issues' => $state['issues'] ?? [], 'caused_by' => $state['caused_by'] ?? '',
            'from' => $now - $seconds, 'to' => $now, 'series' => [], 'ops' => self::ops($ctx), 'ranges' => ['3h', '24h'],
        ];
        if ($id === 'apps') {
            // Addresses are visible on the app tiles already.
            $out['apps'] = AppMonitor::summary($p)['apps'];
            $out['ranges'] = [];
            return $out;
        }
        $values = self::values($ctx, $integration);
        if ($out['ops']) $out['ranges'] = array_keys(self::RANGES);
        usort($values, static fn(array $a, array $b): int => (int)!empty($b['main']) <=> (int)!empty($a['main']));
        foreach (array_slice($values, 0, 40) as $n => $v) {
            $v['points'] = $n < 6 ? self::points($p, $id, $v, $now - $seconds, $now) : [];
            unset($v['id']);
            $out['series'][] = $v;
        }
        if (in_array($integration['type'], ['pihole', 'adguardhome'], true)) $out += self::recentBlocked($ctx, $id);
        if ($integration['type'] === 'zabbix') $out['problems'] = array_slice(self::cached($p, $id, 900)['recent_problems'] ?? [], 0, 12);
        return $out;
    }

    /** The integration itself, or the app tiles as one entry. */
    private static function source(array $ctx, string $id): array
    {
        foreach (OpsStore::sources($ctx) as $i) if ($i['id'] === $id) return $i;
        throw new RuntimeException('Integration nicht gefunden.');
    }

    /** Where a click on "open" leads: the page meant for people, not the API. */
    private static function link(array $integration): string
    {
        $config = $integration['config'] ?? [];
        $url = (string)($config['json_link'] ?? '') ?: (string)($integration['base_url'] ?? '');
        if (in_array($integration['type'], ['docker', 'iobroker', 'generic-api'], true) && empty($config['json_link'])) return '';
        if ($integration['type'] === 'nodered') $url = (string)preg_replace('~/pengulab/?$~', '', $url);
        if ($integration['type'] === 'pihole' && $url !== '' && !str_ends_with($url, '/admin')) $url .= '/admin';
        return preg_match('~^https?://~i', $url) ? $url : '';
    }

    /**
     * Numbers of a service that can be shown on their own.
     * @return list<array{key:string,label:string,value:?float,unit:string,main:bool,id?:int,at:int}>
     */
    public static function values(array $ctx, array $integration): array
    {
        $p = $ctx['db']->pdo();
        $id = (string)$integration['id'];
        $out = [];
        if (self::ops($ctx)) {
            $main = [];
            $q = $p->prepare('SELECT data_json FROM ops_snapshots WHERE integration_id=?');
            $q->execute([$id]);
            foreach ((json_decode((string)$q->fetchColumn(), true) ?: [])['_values'] ?? [] as $v) $main[(int)$v['id']] = !empty($v['main']);
            $q = $p->prepare('SELECT id,key,label,unit,last_value,last_at FROM ops_series WHERE integration_id=? AND last_at>? ORDER BY id');
            $q->execute([$id, time() - 86400]);
            foreach ($q->fetchAll() as $s) $out[$s['key']] = ['key' => (string)$s['key'], 'label' => (string)$s['label'], 'value' => $s['last_value'] === null ? null : (float)$s['last_value'], 'unit' => (string)$s['unit'], 'main' => $main[(int)$s['id']] ?? false, 'id' => (int)$s['id'], 'at' => (int)$s['last_at']];
        }
        $summary = self::cached($p, $id, 86400);
        if ($summary) {
            $definition = OpsDefinitions::for($ctx, (string)$integration['type']);
            try { $metrics = isset($definition['metrics']) ? ($definition['metrics'])($summary) : OpsCollector::generic($summary); } catch (\Throwable) { $metrics = []; }
            foreach ($metrics as $key => $m) {
                // Counters only make sense as a rate, which needs the recording of PenguOps.
                if (isset($out[$key]) || ($m['kind'] ?? '') === 'counter' || !is_numeric($m['value'] ?? null)) continue;
                $out[$key] = ['key' => (string)$key, 'label' => (string)$m['label'], 'value' => (float)$m['value'], 'unit' => (string)($m['unit'] ?? ''), 'main' => !empty($m['main']), 'at' => time()];
            }
        }
        return array_values($out);
    }

    /** @return list<array{0:int,1:float,2:float,3:float}> */
    private static function points(\PDO $p, string $integrationId, array $value, int $from, int $to): array
    {
        if (isset($value['id'])) return OpsMetrics::points($p, (int)$value['id'], $from, $to, 200);
        $q = $p->prepare('SELECT sampled_at,value_a FROM integration_metric_samples WHERE integration_id=? AND metric=? AND sampled_at>=? ORDER BY sampled_at');
        $q->execute([$integrationId, 'v:' . $value['key'], $from]);
        return array_map(static fn(array $r): array => [(int)$r['sampled_at'], (float)$r['value_a'], (float)$r['value_a'], (float)$r['value_a']], $q->fetchAll());
    }

    /** Without PenguOps a value tile records its own last day: at most one sample every five minutes. */
    private static function sample(\PDO $p, string $integrationId, string $key, float $value): void
    {
        $metric = 'v:' . $key;
        $now = time();
        $q = $p->prepare('SELECT MAX(sampled_at) FROM integration_metric_samples WHERE integration_id=? AND metric=?');
        $q->execute([$integrationId, $metric]);
        if ($now - (int)$q->fetchColumn() < 290) return;
        $p->prepare('INSERT INTO integration_metric_samples(integration_id,metric,sampled_at,value_a,value_b) VALUES(?,?,?,?,0)')->execute([$integrationId, $metric, $now, $value]);
        $p->prepare('DELETE FROM integration_metric_samples WHERE integration_id=? AND metric=? AND sampled_at<?')->execute([$integrationId, $metric, $now - 90000]);
    }

    public static function recentBlocked(array $ctx, string $id): array
    {
        $integration = $ctx['integrations']->full($id);
        if (!$integration || !in_array($integration['type'], ['pihole', 'adguardhome'], true)) throw new RuntimeException('Integration nicht gefunden.');
        try { $data = $ctx['integrations']->collect($id, ['show_recent_blocked' => true, 'recent_blocked_count' => 10]); }
        catch (\Throwable $e) { return ['blocked' => [], 'blocked_error' => $e->getMessage()]; }
        return ['blocked' => array_map(static fn(array $r): array => ['domain' => (string)($r['domain'] ?? ''), 'client' => (string)($r['client'] ?? ''), 'time' => $r['time'] ?? ''], $data['recent_blocked'] ?? []), 'blocked_error' => (string)($data['recent_blocked_error'] ?? '')];
    }

    // ---- Tiles ---------------------------------------------------------------------------

    public static function value(array $ctx, array $config): array
    {
        $p = $ctx['db']->pdo();
        $id = (string)($config['integration_id'] ?? '');
        $key = (string)($config['key'] ?? '');
        $integration = self::source($ctx, $id);
        $now = time();
        $base = ['kind' => 'value', 'service' => $integration['name'], 'key' => $key];
        if (in_array($integration['type'], ['homeassistant', 'iobroker', 'nodered'], true)) {
            // Entities are read directly, so the number is as fresh as in Home Assistant itself.
            $entity = $ctx['integrations']->execute($id, 'states:' . base64_encode((string)json_encode([$key], JSON_UNESCAPED_SLASHES)))['entities'][0] ?? null;
            if (!$entity) throw new RuntimeException('Dieser Wert ist nicht mehr vorhanden.');
            $number = is_numeric($entity['state'] ?? null) ? (float)$entity['state'] : null;
            $points = [];
            if (!empty($config['show_graph'])) {
                if ($integration['type'] === 'homeassistant') { try { $points = self::entityHistory($ctx, $id, $key, 86400, 300); } catch (\Throwable) { /* the value itself matters more */ } }
                elseif ($number !== null) { self::sample($p, $id, $key, $number); $points = self::points($p, $id, ['key' => $key], $now - 86400, $now); }
            }
            return $base + ['label' => (string)($entity['name'] ?? $key), 'value' => $number, 'text' => (string)($entity['state'] ?? ''), 'unit' => (string)($entity['unit'] ?? ''), 'points' => $points, 'at' => $now];
        }
        // Keeps the values current while the dashboard is open, with or without PenguOps.
        $error = null;
        try { $ctx['integrations']->snapshot($id); } catch (\Throwable $e) { $error = $e; }
        foreach (self::values($ctx, $integration) as $v) {
            if ($v['key'] !== $key) continue;
            if (!isset($v['id']) && $v['value'] !== null && !$error) self::sample($p, $id, $key, $v['value']);
            $stale = $error !== null || $now - $v['at'] > 7200;
            return $base + ['label' => $v['label'], 'value' => $v['value'], 'text' => '', 'unit' => $v['unit'], 'points' => empty($config['show_graph']) ? [] : self::points($p, $id, $v, $now - 86400, $now), 'at' => $v['at']] + ($stale ? ['stale' => true, 'error' => $error?->getMessage() ?? 'Seit längerer Zeit kein neuer Wert.'] : []);
        }
        throw $error ?? new RuntimeException('Dieser Wert ist nicht mehr vorhanden.');
    }

    /** History of one Home Assistant entity, evenly spaced: mean, lowest and highest value of each step. */
    public static function entityHistory(array $ctx, string $id, string $entity, int $seconds, int $cache = 60): array
    {
        $p = $ctx['db']->pdo();
        $now = time();
        $slot = sha1("$id|$entity|$seconds");
        $q = $p->prepare('SELECT data_json FROM history_cache WHERE slot=? AND fetched_at>?');
        $q->execute([$slot, $now - $cache]);
        $hit = json_decode((string)$q->fetchColumn(), true);
        if (is_array($hit)) return $hit;
        $rows = self::ask($ctx, $id, 'history', ['entity' => $entity, 'from' => $now - $seconds, 'to' => $now])['points'];
        $points = self::steps($rows, $now - $seconds, $now, 160);
        $p->prepare('INSERT INTO history_cache(slot,data_json,fetched_at) VALUES(?,?,?) ON CONFLICT(slot) DO UPDATE SET data_json=excluded.data_json,fetched_at=excluded.fetched_at')->execute([$slot, json_encode($points), $now]);
        $p->prepare("DELETE FROM history_cache WHERE fetched_at<?")->execute([$now - 86400]);
        return $points;
    }

    /** A state holds until the next one arrives, so quiet phases must be filled. @param list<array{0:int,1:float}> $rows */
    public static function steps(array $rows, int $from, int $to, int $count): array
    {
        if (!$rows) return [];
        $width = max(60, (int)ceil(($to - $from) / $count));
        $out = [];
        $last = null;
        $i = 0;
        for ($t = $from; $t < $to; $t += $width) {
            $end = min($to, $t + $width);
            $sum = 0.0; $time = 0; $lo = INF; $hi = -INF;
            $at = $t;
            while ($i < count($rows) && $rows[$i][0] < $end) {
                [$when, $value] = $rows[$i++];
                $when = max($t, $when);
                if ($last !== null && $when > $at) { $sum += $last * ($when - $at); $time += $when - $at; $lo = min($lo, $last); $hi = max($hi, $last); }
                $at = $when;
                $last = $value;
                if ($value !== null) { $lo = min($lo, $value); $hi = max($hi, $value); }
            }
            if ($last !== null && $end > $at) { $sum += $last * ($end - $at); $time += $end - $at; $lo = min($lo, $last); $hi = max($hi, $last); }
            if ($time > 0) $out[] = [$t, round($sum / $time, 3), round($lo, 3), round($hi, 3)];
        }
        return $out;
    }

    public static function compare(array $ctx, array $config, bool $cachedOnly): array
    {
        $byId = array_column($ctx['integrations']->list(), null, 'id');
        $rows = [];
        $started = microtime(true);
        foreach (self::strings($config['integration_ids'] ?? [], 12) as $id) {
            $i = $byId[$id] ?? null;
            if (!$i || !$ctx['auth']->canIntegration($id)) continue;
            $row = ['id' => $id, 'name' => $i['name'], 'type' => $i['type'], 'summary' => null, 'ok' => true, 'error' => ''];
            // Services that are down cost a timeout each. The tile must not wait for all of them.
            if ($cachedOnly || microtime(true) - $started > 6) $row['summary'] = self::cached($ctx['db']->pdo(), $id, 86400);
            else {
                try { $row['summary'] = $ctx['integrations']->snapshot($id)['data']; }
                catch (\Throwable $e) { $row['ok'] = false; $row['error'] = $e->getMessage(); $row['summary'] = self::cached($ctx['db']->pdo(), $id, 86400); }
            }
            $summary = $row['summary'] ?? [];
            unset($row['summary']);
            $row['cells'] = $summary ? self::cells($ctx, $i, $summary) : [];
            if (isset($summary['queries'], $summary['blocked'])) $row += ['queries' => (int)$summary['queries'], 'blocked' => (int)$summary['blocked'], 'paused' => ($summary['protection'] ?? true) === false];
            $rows[] = $row;
        }
        return ['kind' => 'compare', 'rows' => $rows, 'total' => !array_key_exists('show_total', $config) || (bool)$config['show_total']];
    }

    /** The few numbers that tell services of one kind apart. @return list<array{label:string,value:float,unit:string,bad?:bool}> */
    private static function cells(array $ctx, array $integration, array $s): array
    {
        $cell = static fn(string $label, mixed $value, string $unit = '', bool $bad = false): ?array => is_numeric($value) ? ['label' => $label, 'value' => (float)$value, 'unit' => $unit] + ($bad && $value > 0 ? ['bad' => true] : []) : null;
        $tasks = is_array($s['task_summary'] ?? null) ? $s['task_summary'] : [];
        $cells = match ($integration['type']) {
            'pihole', 'adguardhome' => [$cell('Anfragen', $s['queries'] ?? null), $cell('Blockiert', $s['blocked_percent'] ?? null, '%')],
            'zabbix' => [$cell('Hosts', $s['hosts_monitored'] ?? null), $cell('Probleme', $s['problems_total'] ?? null), $cell('Ab Hoch', $s['problems_high'] ?? null, '', true)],
            'pbs' => [$cell('Erfolgreich', array_sum(array_column($tasks, 'ok'))), $cell('Warnungen', array_sum(array_column($tasks, 'warning'))), $cell('Fehler', array_sum(array_column($tasks, 'error')), '', true)],
            default => array_map(static fn(array $v): ?array => $cell($v['label'], $v['value'], $v['unit']), array_slice(array_values(array_filter(self::values($ctx, $integration), static fn(array $v): bool => $v['main'])), 0, 4)),
        };
        return array_values(array_filter($cells));
    }

    public static function calendar(array $ctx, array $config): array
    {
        $result = self::ask($ctx, (string)$config['integration_id'], 'calendar', ['entities' => $config['entity_ids'] ?? [], 'days' => max(1, (int)($config['days'] ?? 7))]);
        $tz = new \DateTimeZone($result['timezone']);
        $now = time();
        // What is over disappears, also in the course of the day.
        $events = array_values(array_filter($result['events'], static function (array $e) use ($now, $tz): bool {
            $until = $e['all_day'] ? (new \DateTimeImmutable($e['end'], $tz))->getTimestamp() : (strtotime($e['end']) ?: 0);
            return $until > $now;
        }));
        usort($events, static fn(array $a, array $b): int => [substr($a['start'], 0, 10), !$a['all_day'], $a['start'], $a['title']] <=> [substr($b['start'], 0, 10), !$b['all_day'], $b['start'], $b['title']]);
        return ['kind' => 'calendar', 'events' => array_slice($events, 0, 80), 'days' => (int)($config['days'] ?? 7), 'today' => (new \DateTimeImmutable('now', $tz))->format('Y-m-d'), 'timezone' => $result['timezone'], 'calendars' => count($config['entity_ids'] ?? [])];
    }

    public static function weather(array $ctx, array $config): array
    {
        return ['kind' => 'weather'] + self::ask($ctx, (string)$config['integration_id'], 'weather', ['entity' => (string)($config['entity_ids'][0] ?? ''), 'forecast' => $config['forecast'] ?? 'daily']);
    }

    /** Sends the current picture of a camera tile. */
    public static function camera(array $ctx, array $config): never
    {
        $body = (string)self::ask($ctx, (string)($config['integration_id'] ?? ''), 'camera', ['entity' => (string)($config['entity_ids'][0] ?? '')])['body'];
        // The type is taken from the data: a page or script must never arrive as a picture.
        $type = match (true) {
            str_starts_with($body, "\xFF\xD8\xFF") => 'image/jpeg', str_starts_with($body, "\x89PNG\r\n") => 'image/png',
            str_starts_with($body, 'RIFF') && substr($body, 8, 4) === 'WEBP' => 'image/webp', str_starts_with($body, 'GIF8') => 'image/gif', default => '',
        };
        if ($type === '' || strlen($body) > self::MAX_CAMERA) throw new RuntimeException('Die Kamera liefert gerade kein Bild.');
        header('Content-Type: ' . $type);
        header('Content-Length: ' . strlen($body));
        header('X-Content-Type-Options: nosniff');
        header('Cache-Control: no-store');
        echo $body;
        exit;
    }

    /** What can be selected for a tile, straight from Home Assistant. */
    public static function choices(array $ctx, string $id, string $kind): array
    {
        $integration = self::source($ctx, $id);
        if ($kind === 'value' && !in_array($integration['type'], ['homeassistant', 'iobroker', 'nodered'], true)) {
            try { $ctx['integrations']->snapshot($id); } catch (\Throwable) { /* older values may exist */ }
            return array_map(static fn(array $v): array => ['id' => $v['key'], 'name' => $v['label'], 'value' => $v['value'], 'unit' => $v['unit'], 'main' => $v['main']], self::values($ctx, $integration));
        }
        if ($kind === 'value') {
            $all = $ctx['integrations']->execute($id, 'entities')['entities'] ?? [];
            return array_values(array_map(static fn(array $e): array => ['id' => $e['entity_id'], 'name' => $e['name'], 'value' => (float)$e['state'], 'unit' => (string)($e['unit'] ?? ''), 'main' => false], array_filter($all, static fn(array $e): bool => is_numeric($e['state'] ?? null))));
        }
        if (!in_array($kind, ['calendar', 'weather', 'camera'], true) || $integration['type'] !== 'homeassistant') throw new RuntimeException('Unbekannte Auswahl.');
        return self::ask($ctx, $id, 'list', ['domain' => $kind])['entities'];
    }

    /** A missing entity or camera is a matter of this tile. Only a failing connection counts against the service itself. */
    private static function ask(array $ctx, string $id, string $mode, array $payload): array
    {
        try { $result = $ctx['integrations']->execute($id, $mode . ':' . base64_encode((string)json_encode($payload, JSON_UNESCAPED_SLASHES))); }
        // The original text names internal addresses. It stays with the integration, where administrators see it.
        catch (\Throwable $e) { throw str_contains($e->getMessage(), 'authentication') ? $e : new RuntimeException('Home Assistant ist gerade nicht erreichbar.'); }
        if (isset($result['problem'])) throw new RuntimeException((string)$result['problem']);
        return $result;
    }

    /** @return list<string> */
    private static function strings(mixed $values, int $limit): array
    {
        return is_array($values) ? array_slice(array_values(array_unique(array_filter(array_map(static fn($v): string => is_scalar($v) ? trim((string)$v) : '', $values)))), 0, $limit) : [];
    }
}
