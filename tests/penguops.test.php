<?php
declare(strict_types=1);
/* Rules, findings, permissions, settings, metrics and AI profiles, without network. See penguops.live.test.cjs for the rest. */
if (PHP_SAPI !== 'cli') { http_response_code(404); exit; }
$dir = sys_get_temp_dir() . '/ops-test-' . bin2hex(random_bytes(5));
putenv('PENGULAB_DATA_DIR=' . $dir);
$ctx = require dirname(__DIR__) . '/bootstrap.php';

use PenguLab\{AiHub, OpsChat, OpsDefinitions, OpsMetrics, OpsNotify, OpsStore, OpsTools};

function check(bool $ok, string $label): void { if (!$ok) throw new RuntimeException($label); }
function rejects(callable $fn, string $part = ''): void
{
    try { $fn(); } catch (RuntimeException $e) { check($part === '' || str_contains($e->getMessage(), $part), 'rejected for another reason: ' . $e->getMessage()); return; }
    throw new RuntimeException("Expected rejection: $part");
}
unset($ctx['auth']);
$p = $ctx['db']->pdo();
foreach (['penguops', 'proxmox', 'homeassistant'] as $id) $ctx['addons']->install($id);

// --- Data of an installation from 2.11/2.12 is taken over -------------------------------
foreach ($p->query("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'ops_%'")->fetchAll() as $t) $p->exec('DROP TABLE ' . $t['name']);
$p->exec("CREATE TABLE ops_snapshots (integration_id TEXT PRIMARY KEY, observed_at INTEGER NOT NULL, ok INTEGER NOT NULL, data_json TEXT NOT NULL);
CREATE TABLE ops_rules (integration_id TEXT PRIMARY KEY, config_json TEXT NOT NULL);
CREATE TABLE ops_incidents (id TEXT PRIMARY KEY, integration_id TEXT NOT NULL, rule_key TEXT NOT NULL, severity TEXT NOT NULL, message TEXT NOT NULL, first_seen INTEGER NOT NULL, last_seen INTEGER NOT NULL, resolved_at INTEGER);
CREATE TABLE ops_ai_profiles (id TEXT PRIMARY KEY, name TEXT NOT NULL, provider TEXT NOT NULL, base_url TEXT NOT NULL, model TEXT NOT NULL, secret_enc TEXT NOT NULL, max_tokens INTEGER NOT NULL, timeout INTEGER NOT NULL);
CREATE TABLE ops_ai_jobs (id TEXT PRIMARY KEY, profile_id TEXT NOT NULL, status TEXT NOT NULL, created_at INTEGER NOT NULL, started_at INTEGER, finished_at INTEGER, context_json TEXT NOT NULL, result TEXT NOT NULL DEFAULT '', usage_json TEXT NOT NULL DEFAULT '{}');
CREATE TABLE ops_meta (key TEXT PRIMARY KEY, value TEXT NOT NULL);
INSERT INTO ops_ai_profiles VALUES('old','Alt','ollama','http://192.168.1.5:11434','m','',2048,300);
INSERT INTO ops_incidents VALUES('i1','x','api','critical','Alt',1,2,3);");
$p->prepare('INSERT INTO ops_rules VALUES(?,?)')->execute(['x', json_encode(['warning' => 70, 'critical' => 90, 'required' => ['100'], 'entities' => [], 'entity_grace' => 10, 'maintenance_until' => 0, 'enabled' => true])]);
OpsStore::ensure($p);
OpsStore::ensure($p);
$r = OpsStore::rules($p, 'x');
check($r['warning'] === 70 && $r['required'] === ['100'] && $r['interval'] === 60 && $r['ai'] === true && $r['ai_logs'] === false, 'old rules keep their values and get new defaults');
check(count(AiHub::profiles($ctx)) === 1 && AiHub::profiles($ctx)[0]['live_ok'], 'old local profile stays usable');
check($p->query('SELECT notified_at FROM ops_incidents')->fetch()['notified_at'] === null, 'old findings are kept');
$p->exec("DELETE FROM ops_rules; DELETE FROM ops_ai_profiles; DELETE FROM ops_incidents;");

// --- Rules --------------------------------------------------------------------------------
$save = static fn(string $type, string $name, string $url): string => $ctx['integrations']->save(['type' => $type, 'name' => $name, 'base_url' => $url, 'username' => 'pengu@pve!lab', 'secrets' => ['token_secret' => 'GEHEIM', 'access_token' => 'GEHEIM']])['id'];
$id = $save('proxmox', 'Sichtbar', 'https://pve.test');
$hidden = $save('proxmox', 'Verborgen', 'https://privat.test');
$now = time();
$r = OpsStore::rules($p, $id);
$evaluate = static fn(string $type, array $s, array $rules = []): array => OpsStore::evaluate($type, $s, $rules + $r, $now)['issues'];
$sample = ['cpu_percent' => 20, 'memory_percent' => 87, 'storage_percent' => 96, 'ops_guests' => [['id' => '100', 'state' => 'stopped']]];
$issues = $evaluate('proxmox', $sample, ['required' => ['100']]);
check(array_column($issues, 'severity') === ['warning', 'critical', 'critical'], 'limits and required guests');
check(count($evaluate('docker', ['containers' => [['name' => 'optional', 'state' => 'exited']]])) === 0, 'a stopped container is no problem by itself');
check(count($evaluate('docker', ['containers' => [['name' => 'a', 'state' => 'running', 'status' => 'Up (unhealthy)'], ['name' => 'b', 'state' => 'restarting', 'status' => '']]])) === 2, 'unhealthy and restarting');
$entity = static fn(int $ago): array => ['ops_entities' => [['entity_id' => 'sensor.a', 'state' => 'unavailable', 'last_changed' => gmdate(DATE_ATOM, $now - $ago)]]];
check(count($evaluate('homeassistant', $entity(400))) === 1 && !$evaluate('homeassistant', $entity(10)), 'grace period');

OpsStore::record($p, $id, $issues, $now - 100);
OpsStore::record($p, $id, $issues, $now - 50);
check((int)$p->query('SELECT COUNT(*) FROM ops_incidents')->fetchColumn() === 3, 'no duplicates');
OpsStore::record($p, $id, [['key' => 'api', 'severity' => 'critical', 'message' => 'weg']], $now, true);
check((int)$p->query("SELECT last_seen FROM ops_incidents WHERE rule_key='memory_percent'")->fetchColumn() === $now - 50, 'an outage does not confirm other findings');
OpsStore::record($p, $id, [], $now);
check((int)$p->query('SELECT COUNT(*) FROM ops_incidents WHERE resolved_at IS NULL')->fetchColumn() === 0, 'recovery');

// --- Report respects permissions and age -----------------------------------------------------
$snapshot = $p->prepare('INSERT OR REPLACE INTO ops_snapshots VALUES(?,?,1,?)');
$snapshot->execute([$id, $now, json_encode(['_issues' => array_slice($issues, 0, 2), '_values' => ['cpu' => ['id' => 1, 'label' => 'CPU', 'value' => 20, 'unit' => '%', 'main' => true]]])]);
$snapshot->execute([$hidden, $now, json_encode(['memory_percent' => 99])]);
$limited = ['auth' => new class($id) { public function __construct(private string $id) {} public function canIntegration(string $id): bool { return $id === $this->id; } }] + $ctx;
$report = OpsStore::report($limited);
check($report['total'] === 1 && $report['score'] === 80 && $report['level'] === 'critical' && $report['headline'] === 'Sichtbar braucht Aufmerksamkeit', 'score, level and headline');
check(!str_contains(json_encode($report), 'Verborgen') && !str_contains(json_encode($report), $hidden), 'hidden integration does not leak');
$snapshot->execute([$id, $now - 301, json_encode($sample)]);
$report = OpsStore::report($limited);
check($report['score'] === null && $report['unknown'] === 1, 'old data never counts as healthy');
OpsStore::saveRules($p, $id, ['interval' => 3600] + $r);
check(OpsStore::report($limited)['unknown'] === 0, 'the age limit follows the interval');

// --- Metrics ------------------------------------------------------------------------------------
$t = intdiv($now, 60) * 60 - 600;
$counter = static fn(float $v): array => ['rx' => ['label' => 'Download', 'value' => $v, 'unit' => 'Mbit/s', 'kind' => 'counter', 'factor' => 8e-6]];
check(OpsMetrics::store($p, $id, $counter(1e9), $t) === [], 'first counter reading has no rate');
check(OpsMetrics::store($p, $id, $counter(1e9 + 75e6), $t + 60)['rx']['value'] === 10.0, '75 MB in a minute are 10 Mbit/s');
check(OpsMetrics::store($p, $id, $counter(1e9 + 75e6), $t + 60)['rx']['value'] === 10.0, 'the same reading again changes nothing');
check(OpsMetrics::store($p, $id, $counter(5), $t + 120) === [], 'restart of the device is no spike');
check(OpsMetrics::store($p, $id, $counter(75e6 + 5), $t + 180)['rx']['value'] === 10.0, 'continues after a restart');
check(OpsMetrics::store($p, $id, ['x' => ['label' => 'X', 'value' => 'abc'], 'y' => ['label' => 'Y', 'value' => NAN], 'z' => ['label' => 'Z', 'value' => '4.5']], $t) !== [] && count(OpsMetrics::store($p, $id, ['x' => ['label' => 'X', 'value' => null]], $t)) === 0, 'only numbers are stored');
OpsMetrics::clear($p);
check(OpsMetrics::size($p)['bytes'] === 0, 'history can be cleared');

// --- Settings --------------------------------------------------------------------------------------
$set = static fn(array $in) => OpsStore::saveSettings($p, $ctx['secrets'], $in);
$set(['timezone' => 'Europe/Berlin', 'max_rounds' => 99, 'history_mb' => 1, 'notify' => ['channel' => 'ntfy', 'ntfy_url' => 'https://ntfy.sh/a', 'ntfy_token' => 'tk_1', 'quiet_from' => '25:00', 'quiet_to' => '06:30']]);
$s = OpsStore::settings($p);
check($s['max_rounds'] === 12 && $s['history_mb'] === 20 && $s['notify']['quiet_from'] === '' && $s['notify']['quiet_to'] === '06:30', 'limits of settings');
check($s['notify']['ntfy_token'] !== '' && $s['notify']['ntfy_token'] !== 'tk_1', 'token is encrypted');
$set(['notify' => ['ntfy_url' => 'https://ntfy.sh/b']]);
check(OpsStore::settings($p)['notify']['ntfy_token'] !== '', 'token stays for the same server');
$set(['notify' => ['ntfy_url' => 'https://fremd.test/b']]);
check(OpsStore::settings($p)['notify']['ntfy_token'] === '', 'token does not travel to another server');
rejects(static fn() => $set(['timezone' => 'Mond/Krater']), 'Zeitzone');
rejects(static fn() => $set(['notify' => ['ntfy_url' => 'https://ntfy.sh']]), 'Thema');
check(OpsStore::timezone($p)->getName() === 'Europe/Berlin', 'time zone');
$env = OpsTools::env($ctx);
check(OpsTools::when('2026-07-01T10:00:00Z', $env) === '2026-07-01 12:00:00' && OpsTools::time('2026-07-01 12:00', $env) === strtotime('2026-07-01T10:00:00Z') && OpsTools::time('gestern irgendwann', $env) === null, 'local times');

// --- Secrets never reach the AI ----------------------------------------------------------------------
$dirty = ['token' => 'abc', 'access_token' => 'abc', 'Passwort' => 'abc', 'latitude' => 48.1, 'name' => 'sensor.shelly_plus_1pm_a8032ab12345_switch_0_power_consumption_total', 'log' => ['Authorization: Bearer abcdefghijklmnop', 'https://user:pass@nas.lan/x', 'api_key=xyz123', 'key ' . str_repeat('0123456789abcdef', 2) . '01', 'ey' . 'JhbGciOiJIUzI1NiJ9.ey' . 'JzdWIiOiIxMjM0In0.abcdefghijk']];
$clean = OpsTools::text(OpsTools::scrub($dirty));
foreach (['abc', '48.1', 'user:pass', 'xyz123', '0123456789abcdef0', 'eyJ'] as $secret) check(!str_contains(str_replace('a8032ab12345', '', $clean), $secret), "scrubbed: $secret\n$clean");
check(str_contains($clean, 'power_consumption_total') && str_contains($clean, 'nas.lan'), 'names stay readable');
check(str_ends_with(OpsTools::text(array_fill(0, 500, 'zeile'), 200), 'erneut abfragen') && mb_strlen(OpsTools::text(array_fill(0, 500, 'zeile'), 200)) < 300, 'long results are cut');

// --- Every package definition is complete ---------------------------------------------------------------
foreach (glob(dirname(__DIR__) . '/addons/*/ops.php') as $file) {
    $type = basename(dirname($file));
    $ctx['addons']->install($type);
    $d = OpsDefinitions::for($ctx, $type);
    check(mb_strlen($d['prompt']) > 80 && count($d['questions']) >= 2 && count($d['keywords']) >= 5 && count($d['tools']) >= 2, "$type: prompt, questions, keywords, tools");
    foreach ($d['tools'] as $key => $tool) {
        check(preg_match('/^[a-z_]+$/', $key) === 1 && $tool['label'] !== '' && $tool['description'] !== '' && is_callable($tool['run']), "$type.$key");
        foreach ($tool['required'] ?? [] as $name) check(isset($tool['params'][$name]), "$type.$key: required $name");
        foreach ($tool['params'] ?? [] as $name => $param) check(in_array($param['type'], ['string', 'integer', 'boolean'], true) && $param['description'] !== '', "$type.$key: $name");
    }
    foreach ($d['questions'] as $question) foreach (isset($d['prefetch']) ? ($d['prefetch'])($question) : [] as [$tool, $args]) {
        check(isset($d['tools'][$tool]), "$type: prefetch $tool");
        check(!array_diff(array_keys($args), array_keys($d['tools'][$tool]['params'] ?? [])), "$type: arguments of $tool");
    }
}

// --- AI profiles ------------------------------------------------------------------------------------------
foreach (AiHub::BASES as $provider => $base) {
    AiHub::save($ctx, ['name' => $provider, 'provider' => $provider, 'base_url' => $base, 'model' => 'm', 'api_key' => 'key-geheim']);
    $spec = AiHub::specification(['provider' => $provider, 'base_url' => $base, 'model' => 'm', 'api_key' => 'k', 'max_tokens' => 900], 'SYSTEM', [['user' => 'Frage']]);
    check($spec['body']['model'] === 'm' && !isset($spec['body']['tools']), "$provider: request without tools");
}
$profiles = array_column(AiHub::profiles($ctx), null, 'provider');
check(!str_contains(json_encode($profiles), 'key-geheim'), 'keys are not returned');
check($profiles['ollama']['live_ok'] === true && $profiles['openai']['live_ok'] === false, 'only local models work without permission');
foreach (['http://192.168.1.5:11434' => true, 'http://ollama:11434' => true, 'http://ki.fritz.box:11434' => true, 'http://100.80.1.1:11434' => true, 'https://ollama.com' => false, 'http://8.8.8.8:11434' => false, 'http://100.200.1.1' => false] as $url => $local) check(AiHub::isLocal(['provider' => 'ollama', 'base_url' => $url]) === $local, "local: $url");
rejects(static fn() => OpsChat::ask($ctx, 'Hallo', $profiles['openai']['id']), 'Freigabe');
$p->exec("UPDATE ops_ai_profiles SET live_ok=1");
$openai = ['id' => $profiles['openai']['id'], 'name' => 'x', 'provider' => 'openai', 'model' => 'm'];
rejects(static fn() => AiHub::save($ctx, $openai + ['base_url' => 'https://andere.test/v1']), 'API-Key');
rejects(static fn() => AiHub::save($ctx, ['name' => 'x', 'provider' => 'openai', 'base_url' => 'http://unsicher.test', 'api_key' => 'a']), 'HTTPS');
AiHub::save($ctx, $openai + ['base_url' => 'https://andere.test/v1', 'api_key' => 'neu']);
check(!array_column(AiHub::profiles($ctx), null, 'provider')['openai']['live_ok'], 'a new address needs a new permission');
$asked = OpsChat::ask($ctx, 'Hallo?', $profiles['ollama']['id']);
rejects(static fn() => OpsChat::ask($ctx, 'Noch eine', $profiles['ollama']['id'], $asked['chat']), 'vorige Frage');
rejects(static fn() => AiHub::delete($ctx, $profiles['ollama']['id']), 'läuft gerade');
OpsChat::cancel($p, $asked['chat']);
AiHub::delete($ctx, $profiles['ollama']['id']);
rejects(static fn() => OpsChat::ask($ctx, ' ', 'x'), 'Frage eingeben');
check(AiHub::parse('openai', ['choices' => [['message' => ['content' => "Gedanken</think>\nAntwort"], 'finish_reason' => 'length']]])['text'] === 'Antwort', 'reasoning without opening tag');
check(AiHub::parse('ollama', ['message' => ['content' => '<think>nie fertig']])['text'] === '', 'unfinished reasoning is no answer');
check(OpsNotify::summary($ctx) !== '', 'report without AI');

foreach (new RecursiveIteratorIterator(new RecursiveDirectoryIterator($dir, FilesystemIterator::SKIP_DOTS), RecursiveIteratorIterator::CHILD_FIRST) as $f) $f->isDir() ? @rmdir((string)$f) : @unlink((string)$f);
@rmdir($dir);
echo "PenguOps: upgrade, rules, findings, permissions, metrics, settings, scrubbing, " . count(glob(dirname(__DIR__) . '/addons/*/ops.php')) . " package definitions and AI profiles passed.\n";
