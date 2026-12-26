<?php
declare(strict_types=1);
/* Command line access to a test installation: php ops.php <command> <json>. PENGULAB_DATA_DIR must be set. */
if (PHP_SAPI !== 'cli' || !getenv('PENGULAB_DATA_DIR')) exit(1);
$ctx = require dirname(__DIR__, 2) . '/bootstrap.php';
unset($ctx['auth']);
use PenguLab\{AiHub, OpsChat, OpsMetrics, OpsNotify, OpsStore, OpsTools};

$p = $ctx['db']->pdo();
$in = json_decode($argv[2] ?? '{}', true) ?: [];
$out = null;
switch ($argv[1] ?? '') {
    case 'seed':
        foreach (['homeassistant', 'opnsense', 'proxmox', 'pbs', 'docker', 'pihole', 'adguardhome', 'zabbix', 'portainer', 'penguops'] as $id) $ctx['addons']->install($id);
        $save = static fn(string $type, string $name, string $path, array $secrets = [], array $more = []): string => $ctx['integrations']->save(['type' => $type, 'name' => $name, 'base_url' => $in['base'] . '/' . $path, 'secrets' => $secrets] + $more)['id'];
        $out = [
            'ha' => $save('homeassistant', 'Home Assistant', 'ha', ['access_token' => 'ha-token']),
            'opn' => $save('opnsense', 'OPNsense', 'opn', ['api_key' => 'k', 'api_secret' => 's']),
            'pve' => $save('proxmox', 'Proxmox', 'pve', ['token_secret' => 'x'], ['username' => 'pengu@pve!lab']),
            'pbs' => $save('pbs', 'Backup Server', 'pbs', ['token_secret' => 'x'], ['username' => 'pengu@pbs!lab']),
            'docker' => $save('docker', 'Docker', 'docker'),
            'pi1' => $save('pihole', 'PiHole01', 'pihole1', ['password' => 'x']),
            'pi2' => $save('pihole', 'PiHole02', 'pihole2', ['password' => 'x']),
            'zbx' => $save('zabbix', 'Zabbix', 'zabbix', ['api_token' => 'tok']),
            'ptr' => $save('portainer', 'Portainer', 'portainer', ['api_key' => 'ptr']),
            'ad' => $save('adguardhome', 'AdGuard', 'adguard1'),
        ];
        break;
    case 'profile': // Cloud providers require HTTPS; the stand-ins speak HTTP.
        $id = 'ai-' . $in['provider'];
        $p->prepare('INSERT OR REPLACE INTO ops_ai_profiles(id,name,provider,base_url,model,secret_enc,max_tokens,timeout,live_ok) VALUES(?,?,?,?,?,?,?,?,?)')
            ->execute([$id, $in['provider'], $in['provider'], $in['base'], $in['model'] ?? 'modell', $ctx['secrets']->encrypt(['api_key' => 'key-geheim']), 1024, $in['timeout'] ?? 30, $in['ok'] ?? 1]);
        $out = $id;
        break;
    case 'ask': $out = OpsChat::ask($ctx, $in['question'], $in['profile'], $in['chat'] ?? '', $in['scope'] ?? []); break;
    case 'chat': $out = OpsChat::chat($p, $in['id']); break;
    case 'call': $out = OpsTools::call($ctx, $in['tool'], $in['args'] ?? []); break;
    case 'catalog': $out = array_values(OpsTools::catalog($ctx, OpsTools::services($ctx))); break;
    case 'route': $s = OpsTools::services($ctx); $out = array_map(static fn($id) => $s[$id]['name'], OpsTools::route($s, $in['question'])); break;
    case 'rules': OpsStore::saveRules($p, $in['id'], $in['rules'] + OpsStore::rules($p, $in['id'])); break;
    case 'settings': OpsStore::saveSettings($p, $ctx['secrets'], $in); $out = OpsStore::settings($p); break;
    case 'report': $out = OpsStore::report($ctx); break;
    case 'summary': $out = OpsNotify::summary($ctx); break;
    case 'maintain': $out = OpsMetrics::maintain($p, $in['now'] ?? time(), $in['limit'] ?? 200); break;
    case 'forecast': $out = OpsMetrics::forecast($p, $in['series'], time()); break;
    case 'anomaly': $out = OpsMetrics::anomaly($p, $in['series'], $in['unit'], time()); break;
    case 'points': $out = OpsMetrics::points($p, $in['series'], $in['from'], $in['to'], $in['limit'] ?? 300); break;
    case 'sql': $q = $p->prepare($in['sql']); $q->execute($in['args'] ?? []); $out = $q->fetchAll(); break;
    default: fwrite(STDERR, "unknown command\n"); exit(1);
}
echo json_encode($out, JSON_THROW_ON_ERROR | JSON_UNESCAPED_UNICODE);
