<?php
declare(strict_types=1);

use PenguLab\HttpClient;

return static function(array $integration, HttpClient $http, string $mode='summary'): array {
    $base = rtrim((string)$integration['base_url'], '/');
    $token = trim((string)($integration['_secrets']['access_token'] ?? ''));
    if ($token === '') throw new RuntimeException('Home Assistant access token is missing.');
    $verify = (bool)$integration['verify_tls'];
    $headers = ['Authorization' => 'Bearer ' . $token];

    $requestJson = static function(string $method, string $path, array $options = []) use ($http, $base, $verify, $headers): array {
        $opts = ['verify_tls' => $verify, 'headers' => $headers] + $options;
        $res = $http->request($method, $base . $path, $opts);
        if ($res['status'] < 200 || $res['status'] >= 300) {
            if ($res['status'] === 401) throw new RuntimeException('Home Assistant authentication failed. Check the Long-Lived Access Token.');
            throw new RuntimeException('Home Assistant returned HTTP ' . $res['status'] . '.');
        }
        if (!is_array($res['json'])) throw new RuntimeException('Home Assistant returned invalid JSON.');
        return $res['json'];
    };

    $publicEntity = static function(array $state): array {
        $attributes = is_array($state['attributes'] ?? null) ? $state['attributes'] : [];
        $entityId = (string)($state['entity_id'] ?? '');
        $domain = strtolower((string)strtok($entityId, '.'));
        $out = [
            'entity_id' => $entityId,
            'domain' => $domain,
            'name' => (string)($attributes['friendly_name'] ?? $entityId),
            'state' => (string)($state['state'] ?? 'unknown'),
            'unit' => (string)($attributes['unit_of_measurement'] ?? ''),
            'icon' => (string)($attributes['icon'] ?? ''),
            'device_class' => (string)($attributes['device_class'] ?? ''),
            'last_changed' => (string)($state['last_changed'] ?? ''),
            'last_updated' => (string)($state['last_updated'] ?? ''),
        ];
        if (array_key_exists('brightness', $attributes)) $out['brightness'] = is_numeric($attributes['brightness']) ? (int)$attributes['brightness'] : null;
        if (array_key_exists('current_position', $attributes)) $out['current_position'] = is_numeric($attributes['current_position']) ? (int)$attributes['current_position'] : null;
        if (array_key_exists('supported_features', $attributes)) $out['supported_features'] = is_numeric($attributes['supported_features']) ? (int)$attributes['supported_features'] : 0;
        return $out;
    };

    if ($mode === 'summary') {
        $config = $requestJson('GET', '/api/config');
        return [
            'service' => 'Home Assistant',
            'status' => 'online',
            'version' => (string)($config['version'] ?? ''),
            'location_name' => (string)($config['location_name'] ?? ''),
        ];
    }

    if ($mode === 'entities') {
        $states = $requestJson('GET', '/api/states');
        $allowed = ['sensor', 'switch', 'light', 'cover'];
        $entities = [];
        foreach ($states as $state) {
            if (!is_array($state)) continue;
            $entityId = (string)($state['entity_id'] ?? '');
            $domain = strtolower((string)strtok($entityId, '.'));
            if (!in_array($domain, $allowed, true)) continue;
            $entities[] = $publicEntity($state);
        }
        usort($entities, static fn(array $a, array $b): int => strnatcasecmp($a['name'] . ' ' . $a['entity_id'], $b['name'] . ' ' . $b['entity_id']));
        return ['service' => 'Home Assistant', 'entities' => $entities];
    }

    if (str_starts_with($mode, 'states:')) {
        $encoded = substr($mode, 7);
        $decoded = base64_decode($encoded, true);
        $ids = $decoded !== false ? json_decode($decoded, true) : null;
        if (!is_array($ids)) throw new RuntimeException('Invalid Home Assistant entity selection.');
        $ids = array_values(array_slice(array_unique(array_filter(array_map('strval', $ids))), 0, 8));
        $entities = [];
        foreach ($ids as $entityId) {
            if (!preg_match('/^(sensor|switch|light|cover)\.[a-zA-Z0-9_]+$/', $entityId)) continue;
            try {
                $state = $requestJson('GET', '/api/states/' . rawurlencode($entityId));
                $entities[] = $publicEntity($state);
            } catch (RuntimeException $e) {
                // Only a missing entity is a matter of this entity. Anything else affects the whole
                // service and is reported as such instead of eight "unavailable" tiles.
                if ($e->getMessage() !== 'Home Assistant returned HTTP 404.') throw $e;
                $entities[] = [
                    'entity_id' => $entityId,
                    'domain' => (string)strtok($entityId, '.'),
                    'name' => $entityId,
                    'state' => 'unavailable',
                    'unit' => '',
                    'icon' => '',
                    'device_class' => '',
                    'error' => $e->getMessage(),
                ];
            }
        }
        return ['service' => 'Home Assistant', 'entities' => $entities];
    }

    if (str_starts_with($mode, 'action:')) {
        $encoded = substr($mode, 7);
        $decoded = base64_decode($encoded, true);
        $payload = $decoded !== false ? json_decode($decoded, true) : null;
        if (!is_array($payload)) throw new RuntimeException('Invalid Home Assistant action.');
        $entityId = trim((string)($payload['entity_id'] ?? ''));
        if (!preg_match('/^(switch|light|cover)\.[a-zA-Z0-9_]+$/', $entityId)) throw new RuntimeException('Unsupported Home Assistant entity.');
        $domain = (string)strtok($entityId, '.');
        $action = (string)($payload['action'] ?? '');
        $service = match ([$domain, $action]) {
            ['switch', 'toggle'], ['light', 'toggle'] => 'toggle',
            ['switch', 'turn_on'], ['light', 'turn_on'] => 'turn_on',
            ['switch', 'turn_off'], ['light', 'turn_off'] => 'turn_off',
            ['cover', 'open'] => 'open_cover',
            ['cover', 'close'] => 'close_cover',
            ['cover', 'stop'] => 'stop_cover',
            ['cover', 'position'] => 'set_cover_position',
            default => throw new RuntimeException('Unsupported Home Assistant action.'),
        };
        $serviceData = ['entity_id' => $entityId];
        if ($domain === 'cover' && $action === 'position') {
            $serviceData['position'] = max(0, min(100, (int)($payload['position'] ?? 0)));
        }
        $requestJson('POST', '/api/services/' . $domain . '/' . $service, ['json' => $serviceData]);
        return ['service' => 'Home Assistant', 'entity_id' => $entityId, 'action' => $action, 'ok' => true];
    }

    // ---- Tiles for calendar, weather, cameras and history ----
    // "problem" in the answer concerns one entity; an exception means Home Assistant itself does not work.
    [$command, $encoded] = explode(':', $mode . ':', 2);
    $payload = json_decode((string)base64_decode(rtrim($encoded, ':'), true), true);
    if (!is_array($payload)) throw new RuntimeException('Unsupported Home Assistant connector mode.');
    $raw = static function(string $method, string $path, array $options = []) use ($http, $base, $verify, $headers): array {
        $res = $http->request($method, $base . $path, ['verify_tls' => $verify, 'headers' => $headers] + $options);
        if ($res['status'] === 401) throw new RuntimeException('Home Assistant authentication failed. Check the Long-Lived Access Token.');
        return $res;
    };
    $entityOf = static function(string $domains) use ($payload): string {
        $entity = (string)($payload['entity'] ?? '');
        if (!preg_match('/^(' . $domains . ')\.[a-z0-9_]+$/i', $entity)) throw new RuntimeException('Unsupported Home Assistant entity.');
        return $entity;
    };

    if ($command === 'list') {
        $domain = (string)($payload['domain'] ?? '');
        if (!in_array($domain, ['calendar', 'weather', 'camera'], true)) throw new RuntimeException('Unsupported Home Assistant entity.');
        $entities = [];
        foreach ($requestJson('GET', '/api/states') as $state) {
            if (!is_array($state) || !str_starts_with((string)($state['entity_id'] ?? ''), $domain . '.')) continue;
            $entities[] = ['id' => (string)$state['entity_id'], 'name' => (string)($state['attributes']['friendly_name'] ?? $state['entity_id']), 'state' => (string)($state['state'] ?? '')];
        }
        usort($entities, static fn(array $a, array $b): int => strnatcasecmp($a['name'], $b['name']));
        return ['entities' => $entities];
    }

    if ($command === 'history') {
        $entity = $entityOf('sensor|switch|light|cover');
        $iso = static fn(int $t): string => rawurlencode(gmdate('Y-m-d\TH:i:s+00:00', $t));
        $res = $raw('GET', '/api/history/period/' . $iso((int)$payload['from']) . '?filter_entity_id=' . rawurlencode($entity) . '&end_time=' . $iso((int)$payload['to']) . '&minimal_response&no_attributes', ['timeout' => 15]);
        if ($res['status'] !== 200 || !is_array($res['json'])) return ['problem' => 'Home Assistant liefert für diese Entität keinen Verlauf.'];
        $points = [];
        foreach ($res['json'][0] ?? [] as $row) {
            $state = (string)($row['state'] ?? '');
            $time = strtotime((string)($row['last_changed'] ?? $row['last_updated'] ?? ''));
            if ($time === false) continue;
            // Switches and covers become 0 and 1; gaps stay gaps.
            $points[] = [$time, is_numeric($state) ? (float)$state : (['on' => 1.0, 'open' => 1.0, 'off' => 0.0, 'closed' => 0.0][$state] ?? null)];
        }
        return ['points' => $points];
    }

    if ($command === 'calendar') {
        // Home Assistant knows where it lives, the container usually runs on UTC.
        $timezone = (string)($requestJson('GET', '/api/config')['time_zone'] ?? 'UTC');
        try { $tz = new DateTimeZone($timezone); } catch (Throwable) { $tz = new DateTimeZone('UTC'); $timezone = 'UTC'; }
        $start = new DateTimeImmutable('today', $tz);
        $end = $start->modify('+' . max(1, min(60, (int)($payload['days'] ?? 7))) . ' days');
        $events = [];
        $failed = 0;
        $entities = array_slice(is_array($payload['entities'] ?? null) ? $payload['entities'] : [], 0, 10);
        foreach ($entities as $n => $entity) {
            if (!preg_match('/^calendar\.[a-z0-9_]+$/', (string)$entity)) continue;
            $res = $raw('GET', '/api/calendars/' . $entity . '?start=' . rawurlencode($start->format(DATE_ATOM)) . '&end=' . rawurlencode($end->format(DATE_ATOM)), ['timeout' => 12]);
            if ($res['status'] !== 200 || !is_array($res['json'])) { $failed++; continue; }
            foreach (array_slice($res['json'], 0, 200) as $e) {
                $allDay = isset($e['start']['date']);
                $from = (string)($e['start']['date'] ?? $e['start']['dateTime'] ?? '');
                $to = (string)($e['end']['date'] ?? $e['end']['dateTime'] ?? $from);
                if ($from === '' || strtotime($from) === false || strtotime($to) === false) continue;
                // Local time, so that the days are those on the wall clock.
                if (!$allDay) { $from = (new DateTimeImmutable($from))->setTimezone($tz)->format(DATE_ATOM); $to = (new DateTimeImmutable($to))->setTimezone($tz)->format(DATE_ATOM); }
                $events[] = ['title' => mb_substr((string)($e['summary'] ?? ''), 0, 200), 'start' => $from, 'end' => $to, 'all_day' => $allDay, 'location' => mb_substr((string)($e['location'] ?? ''), 0, 120), 'calendar' => $n];
            }
        }
        if ($entities && $failed === count($entities)) return ['problem' => 'Dieser Kalender ist in Home Assistant nicht mehr vorhanden.'];
        return ['events' => $events, 'timezone' => $timezone];
    }

    if ($command === 'weather') {
        $entity = $entityOf('weather');
        $res = $raw('GET', '/api/states/' . $entity);
        if ($res['status'] === 404 || !is_array($res['json'])) return ['problem' => 'Dieser Wetterdienst ist in Home Assistant nicht mehr vorhanden.'];
        $a = $res['json']['attributes'] ?? [];
        $features = (int)($a['supported_features'] ?? 0);
        $wanted = ($payload['forecast'] ?? '') === 'hourly' ? ['hourly' => 2, 'daily' => 1, 'twice_daily' => 4] : ['daily' => 1, 'twice_daily' => 4, 'hourly' => 2];
        $type = '';
        foreach ($wanted as $name => $bit) if ($features & $bit) { $type = $name; break; }
        // Before 2024 the forecast was an attribute of the entity.
        $rows = is_array($a['forecast'] ?? null) ? $a['forecast'] : [];
        if ($type !== '') {
            $f = $raw('POST', '/api/services/weather/get_forecasts?return_response', ['json' => ['entity_id' => $entity, 'type' => $type], 'timeout' => 12]);
            $rows = $f['json']['service_response'][$entity]['forecast'] ?? $rows;
        }
        $number = static fn(mixed $v): ?float => is_numeric($v) ? round((float)$v, 1) : null;
        return [
            'name' => (string)($a['friendly_name'] ?? $entity), 'condition' => (string)($res['json']['state'] ?? ''), 'temperature' => $number($a['temperature'] ?? null), 'unit' => (string)($a['temperature_unit'] ?? '°C'),
            'humidity' => $number($a['humidity'] ?? null), 'wind' => $number($a['wind_speed'] ?? null), 'wind_unit' => (string)($a['wind_speed_unit'] ?? 'km/h'), 'mode' => $type === 'hourly' ? 'hourly' : 'daily',
            'forecast' => array_map(static fn(array $r): array => ['time' => strtotime((string)($r['datetime'] ?? '')) ?: 0, 'condition' => (string)($r['condition'] ?? ''), 'high' => $number($r['temperature'] ?? null), 'low' => $number($r['templow'] ?? null), 'rain' => $number($r['precipitation_probability'] ?? null), 'night' => ($r['is_daytime'] ?? true) === false], array_slice(array_values(array_filter($rows, 'is_array')), 0, 24)),
        ];
    }

    if ($command === 'camera') {
        $entity = $entityOf('camera');
        $res = $raw('GET', '/api/camera_proxy/' . $entity, ['timeout' => 12]);
        if ($res['status'] !== 200 || $res['body'] === '') return ['problem' => $res['status'] === 404 ? 'Diese Kamera ist in Home Assistant nicht mehr vorhanden.' : 'Die Kamera liefert gerade kein Bild.'];
        return ['body' => $res['body']];
    }

    throw new RuntimeException('Unsupported Home Assistant connector mode.');
};
