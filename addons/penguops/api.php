<?php
declare(strict_types=1);

use PenguLab\AiHub;
use PenguLab\OpsChat;
use PenguLab\OpsCollector;
use PenguLab\OpsDefinitions;
use PenguLab\OpsMetrics;
use PenguLab\OpsNotify;
use PenguLab\OpsStore;
use PenguLab\OpsTools;

$p = $penguLab['db']->pdo();
$auth = $penguLab['auth'];
OpsStore::ensure($p);

$spans = ['3h' => 10800, '24h' => 86400, '7d' => 604800, '30d' => 2592000, '1y' => 31536000];

// ---- For everyone who may use PenguOps; limited to the released integrations ------------
switch ($addonAction) {
    case 'report':
        require_method('GET');
        $report = OpsStore::report($penguLab);
        if (!empty($_GET['sparks'])) {
            $now = time();
            foreach ($report['services'] as &$service) {
                $main = array_slice(array_values(array_filter($service['values'], static fn($v): bool => !empty($v['main']))), 0, 4);
                foreach ($main as $value) $service['sparks'][$value['id']] = array_map(static fn($r): array => [$r[0], $r[1]], OpsMetrics::points($p, (int)$value['id'], $now - 86400, $now, 48));
            }
            unset($service);
        }
        json_response(['ok' => true, 'report' => $report]);
    case 'series':
        require_method('GET');
        $out = [];
        foreach ($p->query('SELECT id,integration_id,key,label,unit,kind,last_value,last_at FROM ops_series ORDER BY id')->fetchAll() as $s) if ($auth->canIntegration($s['integration_id'])) $out[] = $s;
        json_response(['ok' => true, 'series' => $out]);
    case 'points':
        require_method('GET');
        $span = $spans[$_GET['range'] ?? '24h'] ?? 86400;
        $now = time();
        $out = [];
        foreach (array_slice(array_unique(array_map('intval', explode(',', (string)($_GET['s'] ?? '')))), 0, 24) as $id) {
            $q = $p->prepare('SELECT integration_id FROM ops_series WHERE id=?');
            $q->execute([$id]);
            $owner = $q->fetchColumn();
            if ($owner !== false && $auth->canIntegration((string)$owner)) $out[$id] = OpsMetrics::points($p, $id, $now - $span, $now, 240);
        }
        json_response(['ok' => true, 'from' => $now - $span, 'to' => $now, 'points' => (object)$out]);
}

// ---- Administrators ----------------------------------------------------------------------
require_admin($auth);
$integration = static function (string $id) use ($penguLab): array {
    foreach ($penguLab['integrations']->list() as $i) if ($i['id'] === $id) return $i;
    throw new RuntimeException('Integration nicht gefunden.');
};

switch ($addonAction) {
    case 'settings':
        require_method('GET');
        $rows = [];
        foreach ($penguLab['integrations']->list() as $i) {
            $definition = OpsDefinitions::for($penguLab, $i['type']);
            $tools = [];
            foreach ($definition['tools'] as $key => $tool) {
                if ($key === 'status' && count($definition['tools']) > 1) continue;
                $tools[] = ['name' => OpsTools::name($i['type'], $key), 'label' => $tool['label'], 'logs' => !empty($tool['logs']), 'params' => $tool['params'] ?? (object)[], 'required' => $tool['required'] ?? []];
            }
            $rows[] = ['id' => $i['id'], 'name' => $i['name'], 'type' => $i['type'], 'kind' => $definition['name'], 'rules' => OpsStore::rules($p, $i['id']), 'prompt' => $definition['prompt'], 'tools' => $tools];
        }
        $settings = OpsStore::settings($p);
        $settings['notify']['has_token'] = $settings['notify']['ntfy_token'] !== '';
        unset($settings['notify']['ntfy_token']);
        json_response(['ok' => true, 'services' => $rows, 'profiles' => AiHub::profiles($penguLab), 'bases' => AiHub::BASES, 'intervals' => OpsStore::INTERVALS, 'settings' => $settings, 'history_bytes' => OpsMetrics::size($p)['bytes'], 'disk_low' => OpsStore::meta($p, 'disk_low') === '1', 'notify_error' => OpsStore::meta($p, 'notify_error')]);
    case 'chats':
        require_method('GET');
        json_response(['ok' => true, 'chats' => OpsChat::chats($p), 'suggestions' => OpsChat::suggestions($penguLab, OpsStore::report($penguLab, false))]);
    case 'chat':
        require_method('GET');
        $chat = OpsChat::chat($p, (string)($_GET['id'] ?? ''));
        if (!$chat) json_response(['ok' => false, 'error' => 'Gespräch nicht gefunden.'], 404);
        json_response(['ok' => true, 'chat' => $chat]);
    case 'entities':
        require_method('GET');
        $id = (string)($_GET['id'] ?? '');
        if ($integration($id)['type'] !== 'homeassistant') throw new RuntimeException('Nur für Home Assistant.');
        $q = mb_strtolower(trim((string)($_GET['q'] ?? '')));
        $out = [];
        foreach (OpsDefinitions::client($penguLab, $id)->json('/api/states', [], 15) as $s) {
            $name = (string)($s['attributes']['friendly_name'] ?? $s['entity_id']);
            if ($q !== '' && !str_contains(mb_strtolower($name . ' ' . $s['entity_id']), $q)) continue;
            $out[] = ['id' => $s['entity_id'], 'name' => $name, 'state' => mb_substr((string)$s['state'], 0, 40), 'unit' => (string)($s['attributes']['unit_of_measurement'] ?? '')];
            if (count($out) >= 30) break;
        }
        json_response(['ok' => true, 'entities' => $out]);
}

require_method('POST');
$in = json_body();
$id = (string)($in['id'] ?? '');
switch ($addonAction) {
    case 'rules':
        $type = $integration($id)['type'];
        $r = is_array($in['rules'] ?? null) ? $in['rules'] + OpsStore::rules($p, $id) : throw new RuntimeException('Ungültige Einstellungen.');
        $warning = (int)$r['warning'];
        $critical = (int)$r['critical'];
        if ($warning < 1 || $critical > 100 || $critical <= $warning) throw new RuntimeException('Die Grenzen müssen zwischen 1 und 100 liegen, „kritisch“ über „Hinweis“.');
        $clean = static function (mixed $values, int $limit): array {
            if (!is_array($values)) throw new RuntimeException('Liste erwartet.');
            $out = [];
            foreach ($values as $v) {
                if (!is_string($v) || mb_strlen($v) > 200) throw new RuntimeException('Ungültiger Eintrag in der Liste.');
                if (trim($v) !== '') $out[] = trim($v);
            }
            if (count($out) > $limit) throw new RuntimeException("Zu viele Einträge (höchstens $limit).");
            return array_values(array_unique($out));
        };
        $entities = $clean($r['entities'], 20);
        foreach ($entities as $entity) if (!preg_match('/^[a-z_]+\.[a-z0-9_]+$/', $entity)) throw new RuntimeException("„{$entity}“ ist keine gültige Entität.");
        $parent = (string)$r['depends_on'];
        if ($parent !== '' && ($parent === $id || !in_array($parent, array_column($penguLab['integrations']->list(), 'id'), true))) $parent = '';
        $interval = in_array((int)$r['interval'], OpsStore::INTERVALS, true) ? (int)$r['interval'] : 60;
        $prompt = mb_substr(trim((string)$r['prompt']), 0, 4000);
        // An unchanged default is not stored, so later improvements of it arrive.
        if ($prompt === trim(OpsDefinitions::for($penguLab, $type)['prompt'])) $prompt = '';
        OpsStore::saveRules($p, $id, [
            'enabled' => (bool)$r['enabled'], 'interval' => $interval, 'history' => (bool)$r['history'], 'notify' => (bool)$r['notify'], 'ai' => (bool)$r['ai'], 'ai_logs' => (bool)$r['ai_logs'],
            'prompt' => $prompt, 'depends_on' => $parent, 'warning' => $warning, 'critical' => $critical, 'required' => $clean($r['required'], 100), 'entities' => $entities,
            'entity_grace' => max(0, min(86400, (int)$r['entity_grace'])), 'maintenance_until' => max(0, min(time() + 30 * 86400, (int)$r['maintenance_until'])),
        ]);
        break;
    case 'collect':
        $target = $integration($id);
        OpsCollector::one($penguLab, $target, OpsStore::rules($p, $id));
        break;
    case 'settings-save':
        OpsStore::saveSettings($p, $penguLab['secrets'], $in);
        break;
    case 'history-clear':
        OpsMetrics::clear($p);
        break;
    case 'notify-targets':
        json_response(['ok' => true, 'targets' => OpsNotify::targets($penguLab, $integration($id)['id'])]);
    case 'notify-test':
        OpsNotify::send($penguLab, OpsStore::settings($p)['notify'], 'Test', 'Meldungen von PenguOps kommen an.', false);
        OpsStore::setMeta($p, 'notify_error', '');
        break;
    case 'tool-test':
        $target = $integration($id);
        $rules = OpsStore::rules($p, $id);
        $service = ['id' => $id, 'name' => $target['name'], 'type' => $target['type'], 'rules' => $rules, 'definition' => OpsDefinitions::for($penguLab, $target['type'])];
        json_response(['ok' => true, 'result' => OpsTools::call($penguLab, (string)($in['tool'] ?? ''), is_array($in['args'] ?? null) ? $in['args'] : [], 9000, [$id => $service])]);
    case 'profile-save':
        $saved = AiHub::save($penguLab, $in);
        if (OpsStore::settings($p)['default_profile'] === '') OpsStore::saveSettings($p, $penguLab['secrets'], ['default_profile' => $saved]);
        json_response(['ok' => true, 'id' => $saved]);
    case 'profile-delete':
        AiHub::delete($penguLab, $id);
        if (OpsStore::settings($p)['default_profile'] === $id) OpsStore::saveSettings($p, $penguLab['secrets'], ['default_profile' => AiHub::profiles($penguLab)[0]['id'] ?? '']);
        break;
    case 'profile-consent':
        $p->prepare('UPDATE ops_ai_profiles SET live_ok=? WHERE id=?')->execute([empty($in['ok']) ? 0 : 1, $id]);
        break;
    case 'models':
        json_response(['ok' => true, 'models' => AiHub::models($penguLab, $id)]);
    case 'ask':
        json_response(['ok' => true] + OpsChat::ask($penguLab, (string)($in['question'] ?? ''), (string)($in['profile'] ?? ''), (string)($in['chat'] ?? ''), is_array($in['scope'] ?? null) ? $in['scope'] : []));
    case 'cancel':
        OpsChat::cancel($p, $id);
        break;
    case 'chat-delete':
        OpsChat::delete($p, $id);
        break;
    default:
        json_response(['ok' => false, 'error' => 'Unbekannte PenguOps-Aktion.'], 404);
}
json_response(['ok' => true]);
