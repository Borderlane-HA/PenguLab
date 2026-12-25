<?php
declare(strict_types=1);

use PenguLab\HttpClient;

/**
 * Counts problems the way Monitoring > Problems does.
 *
 * problem.get alone also returns problems of disabled triggers, items and hosts,
 * suppressed problems and symptoms. The frontend removes those with
 * trigger.get(monitored, skipDependent) - see CScreenProblem.php - and so do we.
 */
return static function(array $integration, HttpClient $http, string $mode='summary'): array {
    $base = (string)preg_replace('~/api_jsonrpc\.php$~i', '', rtrim((string)$integration['base_url'], '/'));
    $endpoint = $base . '/api_jsonrpc.php';
    $token = trim((string)($integration['_secrets']['api_token'] ?? ''));
    $verify = (bool)$integration['verify_tls'];
    $config = is_array($integration['config'] ?? null) ? $integration['config'] : [];
    $recentLimit = max(1, min(20, (int)($config['recent_problem_limit'] ?? 5)));
    $minSeverity = max(0, min(5, (int)($config['min_severity'] ?? 0)));
    $showSuppressed = (bool)($config['show_suppressed'] ?? false);
    $showAcknowledged = (bool)($config['show_acknowledged'] ?? true);
    $sort = (string)($config['problem_sort'] ?? 'severity');
    if ($token === '') throw new RuntimeException('Zabbix API token is missing.');
    if ($mode !== 'summary') throw new RuntimeException('Unsupported Zabbix connector mode.');

    $rpcId = 0;
    $version = '';
    $rpc = static function(string $method, array $params = [], bool $auth = true) use ($http, $endpoint, $token, $verify, &$rpcId, &$version): mixed {
        $headers = ['Content-Type' => 'application/json-rpc'];
        $payload = ['jsonrpc'=>'2.0','method'=>$method,'params'=>$params ?: new stdClass(),'id'=>++$rpcId];
        if ($auth) {
            // The Authorization header exists since 6.4; 7.2 removed the "auth" member.
            if ($version !== '' && version_compare($version, '6.4', '<')) $payload['auth'] = $token;
            else $headers['Authorization'] = 'Bearer ' . $token;
        }
        $res = $http->request('POST', $endpoint, [
            'verify_tls' => $verify,
            'headers' => $headers,
            'body' => json_encode($payload, JSON_UNESCAPED_SLASHES),
            'timeout' => 10,
        ]);
        if ($res['status'] === 401) throw new RuntimeException('Zabbix authentication failed. Check the API token.');
        if ($res['status'] < 200 || $res['status'] >= 300) throw new RuntimeException('Zabbix returned HTTP ' . $res['status'] . '.');
        if (!is_array($res['json'])) throw new RuntimeException('Zabbix returned invalid JSON. Check the URL.');
        if (isset($res['json']['error'])) {
            $error = $res['json']['error'];
            $msg = is_array($error) ? (string)($error['data'] ?? $error['message'] ?? 'API error') : 'API error';
            if (preg_match('/not authori[sz]ed|token expired|session terminated/i', $msg)) $msg = 'Zabbix authentication failed. Check the API token.';
            else $msg = 'Zabbix: ' . $msg;
            throw new RuntimeException($msg);
        }
        return $res['json']['result'] ?? null;
    };

    $version = (string)$rpc('apiinfo.version', [], false);
    $since = static fn(string $wanted): bool => version_compare($version, $wanted, '>=');

    // --- Hosts -------------------------------------------------------------
    $hostFields = ['hostid','name','status','maintenance_status'];
    if ($since('7.0')) $hostFields[] = 'active_available';
    $hosts = $rpc('host.get', ['output' => $hostFields, 'selectInterfaces' => ['available']]);
    $hosts = is_array($hosts) ? $hosts : [];
    $enabled = array_filter($hosts, static fn($h): bool => (string)($h['status'] ?? '1') === '0');
    $maintenance = count(array_filter($enabled, static fn($h): bool => (string)($h['maintenance_status'] ?? '0') === '1'));
    // 2 = not available; 0 = unknown, which is normal for hosts without a checked interface.
    $unreachable = [];
    foreach ($enabled as $host) {
        $states = array_map(static fn($i): string => (string)($i['available'] ?? '0'), is_array($host['interfaces'] ?? null) ? $host['interfaces'] : []);
        $states[] = (string)($host['active_available'] ?? '0');
        if (in_array('2', $states, true)) $unreachable[] = (string)($host['name'] ?? $host['hostid']);
    }

    // --- Problems ----------------------------------------------------------
    $max = 5000;
    $params = [
        'output' => ['eventid','objectid','name','severity','clock','acknowledged','suppressed'],
        'source' => 0,
        'object' => 0,
        'recent' => false,
        'sortfield' => ['eventid'],
        'sortorder' => 'DESC',
        'limit' => $max,
    ];
    if ($since('6.4')) $params['symptom'] = false;
    $raw = $rpc('problem.get', $params);
    $raw = is_array($raw) ? $raw : [];
    $truncated = count($raw) >= $max;

    $triggers = [];
    $filtered = true;
    $ids = array_values(array_unique(array_filter(array_map(static fn($p): string => (string)($p['objectid'] ?? ''), $raw))));
    foreach (array_chunk($ids, 1000) as $chunk) {
        try {
            $rows = $rpc('trigger.get', [
                'output' => ['triggerid'],
                'selectHosts' => ['name'],
                'triggerids' => $chunk,
                'monitored' => true,
                'skipDependent' => true,
            ]);
        } catch (RuntimeException $e) {
            // Token roles may allow problem.get but not trigger.get. Show the raw list and say so.
            if (!str_contains($e->getMessage(), 'trigger.get')) throw $e;
            $filtered = false;
            break;
        }
        foreach (is_array($rows) ? $rows : [] as $row) $triggers[(string)$row['triggerid']] = array_column($row['hosts'] ?? [], 'name');
    }

    $problems = [];
    $suppressed = 0;
    $seen = [];
    foreach ($raw as $p) {
        $eventId = (string)($p['eventid'] ?? '');
        $triggerId = (string)($p['objectid'] ?? '');
        if (isset($seen[$eventId]) || ($filtered && !isset($triggers[$triggerId]))) continue;
        $seen[$eventId] = true;
        $severity = max(0, min(5, (int)($p['severity'] ?? 0)));
        if ($severity < $minSeverity) continue;
        $isSuppressed = (string)($p['suppressed'] ?? '0') === '1';
        if ($isSuppressed && !$showSuppressed) { $suppressed++; continue; }
        $problems[] = [
            'name' => (string)($p['name'] ?? 'Problem'),
            'host' => implode(', ', $triggers[$triggerId] ?? []),
            'severity' => $severity,
            'clock' => (int)($p['clock'] ?? 0),
            'acknowledged' => (string)($p['acknowledged'] ?? '0') === '1',
            'suppressed' => $isSuppressed,
            'url' => $base . '/zabbix.php?action=problem.view&filter_set=1&triggerids%5B%5D=' . rawurlencode($triggerId),
        ];
    }
    $acknowledged = count(array_filter($problems, static fn($p): bool => $p['acknowledged']));
    if (!$showAcknowledged) $problems = array_values(array_filter($problems, static fn($p): bool => !$p['acknowledged']));

    $bySeverity = array_fill(0, 6, 0);
    foreach ($problems as $p) $bySeverity[$p['severity']]++;
    if ($sort === 'severity') {
        usort($problems, static fn($a, $b): int => [$b['severity'], $b['clock']] <=> [$a['severity'], $a['clock']]);
    }

    return [
        'service' => 'Zabbix',
        'version' => $version,
        'url' => $base . '/zabbix.php?action=problem.view&filter_set=1',
        'hosts_total' => count($hosts),
        'hosts_monitored' => count($enabled),
        'hosts_disabled' => count($hosts) - count($enabled),
        'hosts_maintenance' => $maintenance,
        'hosts_unreachable' => count($unreachable),
        'unreachable_hosts' => array_slice($unreachable, 0, 20),
        'problems_total' => count($problems),
        'problems_high' => $bySeverity[4] + $bySeverity[5],
        'problems_by_severity' => $bySeverity,
        'problems_acknowledged' => $acknowledged,
        'problems_suppressed' => $suppressed,
        'problems_truncated' => $truncated,
        'problems_filtered' => $filtered,
        'recent_problems' => array_slice($problems, 0, $recentLimit),
    ];
};
