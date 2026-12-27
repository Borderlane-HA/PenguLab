<?php
declare(strict_types=1);

use PenguLab\Database;
use PenguLab\FeedReader;
use PenguLab\Favicon;
use PenguLab\HttpClient;
use PenguLab\IntegrationManager;

try {
    /** @var array $ctx */
    $ctx = require __DIR__ . '/bootstrap.php';
    $db = $ctx['db'];
    $addons = $ctx['addons'];
    $integrations = $ctx['integrations'];
    $auth = $ctx['auth'];
} catch (\Throwable $e) {
    json_response(['ok' => false, 'error' => $e->getMessage()], 500);
}

$route = trim((string)($_GET['route'] ?? 'bootstrap'), '/');
$method = strtoupper((string)($_SERVER['REQUEST_METHOD'] ?? 'GET'));

if (!$auth->check()) {
    json_response(['ok'=>false,'error'=>'Authentication required.'], 401);
}

if ($method !== 'GET') {
    $csrf = (string)($_SERVER['HTTP_X_PENGULAB_CSRF'] ?? '');
    if ($csrf === '' || !hash_equals((string)$ctx['csrf'], $csrf)) {
        json_response(['ok' => false, 'error' => 'Invalid CSRF token.'], 403);
    }
}

if (session_status()===PHP_SESSION_ACTIVE) session_write_close();

try {
    switch ($route) {
        case 'bootstrap':
            require_method('GET');
            json_response(['ok' => true] + bootstrap_payload($ctx));

        case 'background':
            require_method('GET');
            \PenguLab\Themes::send($db, $auth, $ctx['dataDir']);

        case 'look/save':
            require_method('POST');
            json_response(['ok' => true, 'look' => \PenguLab\Themes::save($db, $auth, json_body())]);

        case 'look/background':
            require_method('POST');
            if (!isset($_FILES['image'])) json_response(['ok' => true, 'look' => \PenguLab\Themes::removeBackground($db, $auth, $ctx['dataDir'])]);
            if (!is_array($_FILES['image']) || (int)$_FILES['image']['error'] !== UPLOAD_ERR_OK || !is_uploaded_file((string)$_FILES['image']['tmp_name'])) throw new RuntimeException('Das Bild ist nicht angekommen. Höchstens 6 MB sind möglich.');
            json_response(['ok' => true, 'look' => \PenguLab\Themes::upload($db, $auth, $ctx['dataDir'], (string)$_FILES['image']['tmp_name'])]);

        case 'look/share':
            require_method('POST');
            require_admin($auth);
            \PenguLab\Themes::share($db, $auth, $ctx['dataDir']);
            json_response(['ok' => true]);

        case 'dashboards/save':
            require_method('POST');
            require_admin($auth);
            $id = save_dashboard($ctx, json_body());
            json_response(['ok' => true, 'id' => $id, 'dashboards' => $db->dashboards(), 'widgets' => $db->widgets()]);

        case 'dashboards/delete':
            require_method('POST');
            require_admin($auth);
            delete_dashboard($db, (string)(json_body()['id'] ?? ''));
            json_response(['ok' => true, 'dashboards' => $db->dashboards(), 'widgets' => $db->widgets()]);

        case 'widgets/move':
            require_method('POST');
            require_admin($auth);
            $body = json_body();
            move_widget($db, (string)($body['id'] ?? ''), (string)($body['dashboard'] ?? ''));
            json_response(['ok' => true, 'widgets' => $db->widgets()]);

        case 'apps/status':
            require_method('GET');
            json_response(['ok' => true, 'status' => (object)\PenguLab\AppMonitor::status($db->pdo())]);

        case 'dashboard/status':
            // One request for everything that marks problems: app tiles, services, the pill in the header.
            require_method('GET');
            session_write_close();
            json_response(['ok' => true, 'apps' => (object)\PenguLab\AppMonitor::status($db->pdo())] + \PenguLab\Dashboard::status($ctx, !empty($_GET['sparks'])));

        case 'integrations/detail':
            require_method('GET');
            $id = trim((string)($_GET['id'] ?? ''));
            if (!$auth->canIntegration($id)) json_response(['ok'=>false,'error'=>'No permission for this integration.'],403);
            session_write_close();
            json_response(['ok' => true, 'detail' => \PenguLab\Dashboard::detail($ctx, $id, (string)($_GET['range'] ?? '24h'))]);

        case 'integrations/blocked':
            require_method('GET');
            $id = trim((string)($_GET['id'] ?? ''));
            if (!$auth->canIntegration($id)) json_response(['ok'=>false,'error'=>'No permission for this integration.'],403);
            session_write_close();
            json_response(['ok' => true] + \PenguLab\Dashboard::recentBlocked($ctx, $id));

        case 'integrations/choices':
            require_method('GET');
            require_admin($auth);
            session_write_close();
            json_response(['ok' => true, 'choices' => \PenguLab\Dashboard::choices($ctx, trim((string)($_GET['id'] ?? '')), (string)($_GET['kind'] ?? ''))]);

        case 'homeassistant/history':
            require_method('GET');
            $id = trim((string)($_GET['id'] ?? ''));
            $entity = trim((string)($_GET['entity'] ?? ''));
            if (!$auth->canIntegration($id) || !homeassistant_entity_is_exposed($db, $auth, $id, $entity, true)) json_response(['ok'=>false,'error'=>'This Home Assistant entity is not exposed by a dashboard widget.'],403);
            session_write_close();
            $seconds = \PenguLab\Dashboard::RANGES[(string)($_GET['range'] ?? '24h')] ?? 86400;
            json_response(['ok' => true, 'from' => time() - $seconds, 'to' => time(), 'points' => \PenguLab\Dashboard::entityHistory($ctx, $id, $entity, $seconds)]);

        case 'widgets/camera':
            require_method('GET');
            $id = trim((string)($_GET['id'] ?? ''));
            require_widget_access($db, $auth, $id);
            session_write_close();
            $widget = widget_by_id($db, $id);
            if (!$widget || $widget['type'] !== 'camera') throw new RuntimeException('Widget not found.');
            \PenguLab\Dashboard::camera($ctx, $widget['config']);

        case 'widgets/duplicate':
            require_method('POST');
            require_admin($auth);
            $created = duplicate_widgets($ctx, json_body());
            json_response(['ok' => true, 'created' => $created, 'widgets' => $db->widgets()]);

        case 'apps/list':
            require_method('GET');
            json_response(['ok' => true, 'apps' => $db->apps()]);

        case 'apps/save':
            require_method('POST');
            require_admin($auth);
            $input = json_body();
            $app = save_app($db, $input);
            json_response(['ok' => true, 'app' => $app, 'apps' => $db->apps(), 'widgets' => $db->widgets()]);

        case 'apps/favicon':
            require_method('POST');
            require_admin($auth);
            $input = json_body();
            $url = clean_url((string)($input['url'] ?? ''));
            $verifyTls = !array_key_exists('verify_tls', $input) || (bool)$input['verify_tls'];
            $image = Favicon::detect($url, $verifyTls);
            json_response(['ok' => true, 'image' => $image]);

        case 'apps/delete':
            require_method('POST');
            require_admin($auth);
            delete_app($db, (string)(json_body()['id'] ?? ''));
            json_response(['ok' => true, 'apps' => $db->apps(), 'widgets' => $db->widgets()]);

        case 'settings/save':
            require_method('POST');
            require_admin($auth);
            $input = json_body();
            foreach (['language', 'dashboard_title'] as $key) {
                if (array_key_exists($key, $input)) {
                    $value = $input[$key];
                    if ($key === 'language' && !in_array($value, ['de', 'en'], true)) continue;
                    $db->setSetting($key, $value);
                }
            }
            json_response(['ok' => true, 'settings' => settings_payload($db)]);

        case 'widgets/create':
            require_method('POST');
            require_admin($auth);
            $widget = create_widget($ctx, json_body());
            json_response(['ok' => true, 'widget' => $widget, 'widgets' => $db->widgets()]);

        case 'widgets/update':
            require_method('POST');
            require_admin($auth);
            update_widget($ctx, json_body());
            json_response(['ok' => true, 'widgets' => $db->widgets()]);

        case 'widgets/delete':
            require_method('POST');
            require_admin($auth);
            $id = trim((string)(json_body()['id'] ?? ''));
            $db->pdo()->prepare('DELETE FROM widgets WHERE id = :id')->execute(['id' => $id]);
            json_response(['ok' => true, 'widgets' => $db->widgets()]);

        case 'widgets/group':
            require_method('POST');
            require_admin($auth);
            $result = manage_app_group($db, json_body());
            json_response(['ok' => true] + $result + ['widgets' => $db->widgets()]);

        case 'widgets/layout':
            require_method('POST');
            require_admin($auth);
            $body=json_body();
            save_layout($db, $body['widgets'] ?? [], (string)($body['engine'] ?? ''));
            if (isset($body['cols'], $body['dashboard'])) $db->pdo()->prepare('UPDATE dashboards SET cols=?,compact=? WHERE id=?')->execute([clean_cols($body['cols']), empty($body['compact']) ? 0 : 1, (string)$body['dashboard']]);
            json_response(['ok' => true, 'widgets' => $db->widgets(), 'dashboards' => $db->dashboards(), 'settings'=>settings_payload($db)]);

        case 'widgets/data':
            require_method('GET');
            $id = trim((string)($_GET['id'] ?? ''));
            require_widget_access($db, $auth, $id);
            session_write_close(); // Slow integrations must not block layout saves in the same session.
            $cachedOnly = !empty($_GET['cached']);
            json_response(['ok' => true, 'data' => widget_data($ctx, $id, $cachedOnly)]);

        case 'addons/upload':
            require_method('POST');
            require_admin($auth);
            $file = $_FILES['package'] ?? null;
            if (!is_array($file) || (int)($file['error'] ?? UPLOAD_ERR_NO_FILE) !== UPLOAD_ERR_OK) {
                throw new RuntimeException('No valid PenguHub ZIP package was uploaded.');
            }
            $originalName = (string)($file['name'] ?? 'package.zip');
            if (strtolower(pathinfo($originalName, PATHINFO_EXTENSION)) !== 'zip') {
                throw new RuntimeException('PenguHub packages must be uploaded as ZIP files.');
            }
            $tmpName = (string)($file['tmp_name'] ?? '');
            if ($tmpName === '' || !is_file($tmpName)) throw new RuntimeException('Uploaded package could not be read.');
            $manifest = $addons->uploadPackage($tmpName, $originalName);
            if (is_array($manifest['integration'] ?? null)) {
                $type = (string)($manifest['integration']['type'] ?? '');
                if ($type !== '') $db->pdo()->prepare('UPDATE integrations SET enabled=1 WHERE type=:type')->execute(['type'=>$type]);
            }
            json_response(['ok'=>true,'package'=>$manifest] + bootstrap_payload($ctx));

        case 'addons/delete-uploaded':
            require_method('POST');
            require_admin($auth);
            $id = trim((string)(json_body()['id'] ?? ''));
            $manifest = $addons->manifest($id);
            if (!$manifest) throw new RuntimeException('PenguHub package not found.');
            $type = is_array($manifest['integration'] ?? null) ? (string)($manifest['integration']['type'] ?? '') : '';
            $addons->deleteUploadedPackage($id);
            if ($type !== '') $db->pdo()->prepare('UPDATE integrations SET enabled=0 WHERE type=:type')->execute(['type'=>$type]);
            json_response(['ok'=>true] + bootstrap_payload($ctx));

        case 'addons/install':
            require_method('POST');
            require_admin($auth);
            $id = trim((string)(json_body()['id'] ?? ''));
            $manifest = $addons->manifest($id);
            $addons->install($id);
            if (is_array($manifest['integration'] ?? null)) {
                $type = (string)($manifest['integration']['type'] ?? '');
                if ($type !== '') {
                    $db->pdo()->prepare('UPDATE integrations SET enabled=1 WHERE type=:type')->execute(['type' => $type]);
                }
            }
            json_response(['ok' => true] + bootstrap_payload($ctx));

        case 'addons/uninstall':
            require_method('POST');
            require_admin($auth);
            $id = trim((string)(json_body()['id'] ?? ''));
            $manifest = $addons->manifest($id);
            $addons->uninstall($id);
            if (is_array($manifest['integration'] ?? null)) {
                $type = (string)($manifest['integration']['type'] ?? '');
                if ($type !== '') {
                    $db->pdo()->prepare('UPDATE integrations SET enabled=0 WHERE type=:type')->execute(['type' => $type]);
                }
            }
            json_response(['ok' => true] + bootstrap_payload($ctx));

        case 'integrations/save':
            require_method('POST');
            require_admin($auth);
            $saved = $integrations->save(json_body());
            json_response(['ok' => true, 'integration' => $saved, 'integrations' => $integrations->list()]);

        case 'integrations/delete':
            require_method('POST');
            require_admin($auth);
            $integrations->delete(trim((string)(json_body()['id'] ?? '')));
            json_response(['ok' => true, 'integrations' => $integrations->list()]);

        case 'integrations/test':
            require_method('POST');
            require_admin($auth);
            $id = trim((string)(json_body()['id'] ?? ''));
            $result = $integrations->test($id);
            json_response(['ok' => true, 'data' => $result, 'integrations' => $integrations->list()]);

        case 'integrations/interfaces':
            require_method('POST');
            require_admin($auth);
            $id = trim((string)(json_body()['id'] ?? ''));
            $integration = $integrations->full($id);
            if (!$integration || (string)($integration['type'] ?? '') !== 'opnsense') {
                throw new RuntimeException('OPNsense integration not found.');
            }
            $result = $integrations->execute($id, 'summary');
            json_response(['ok'=>true,'interfaces'=>is_array($result['interfaces'] ?? null) ? $result['interfaces'] : [],'gateways'=>is_array($result['gateways'] ?? null) ? $result['gateways'] : []]);

        case 'integrations/json-preview':
            require_method('POST');
            require_admin($auth);
            json_response(['ok'=>true] + $integrations->previewJson(json_body()));

        case 'npmplus/hosts':
            require_method('POST');
            require_admin($auth);
            $id = trim((string)(json_body()['id'] ?? ''));
            $integration = $integrations->full($id);
            if (!$integration || (string)($integration['type'] ?? '') !== 'npmplus') {
                throw new RuntimeException('NPMplus integration not found.');
            }
            $result = $integrations->execute($id, 'proxy_hosts');
            $hosts = annotate_npmplus_hosts($db, $integration, is_array($result['hosts'] ?? null) ? $result['hosts'] : []);
            json_response(['ok'=>true,'hosts'=>$hosts,'integrations'=>$integrations->list()]);

        case 'npmplus/import':
            require_method('POST');
            require_admin($auth);
            $input = json_body();
            $result = import_npmplus_apps($db, $integrations, $input);
            json_response(['ok'=>true] + $result + ['apps'=>$db->apps(),'widgets'=>$db->widgets(),'integrations'=>$integrations->list()]);

        case 'automation/entities':
            require_method('POST');
            require_admin($auth);
            $id=trim((string)(json_body()['id']??''));
            $integration=$integrations->full($id);
            if(!$integration||!in_array($integration['type'],['iobroker','nodered'],true))throw new RuntimeException('Automation integration not found.');
            session_write_close();
            $result=$integrations->execute($id,'entities');
            json_response(['ok'=>true,'entities'=>$result['entities']??[]]);

        case 'automation/action':
            require_method('POST');
            $input=json_body();$id=trim((string)($input['id']??''));
            if(!$auth->canIntegration($id))json_response(['ok'=>false,'error'=>'No permission for this integration.'],403);
            $integration=$integrations->full($id);
            if(!$integration||!in_array($integration['type'],['iobroker','nodered'],true))throw new RuntimeException('Automation integration not found.');
            $entityId=(string)($input['entity_id']??'');$exposed=false;
            foreach(reachable_widgets($db,$auth) as $w){$c=$w['config']??[];
                if($w['type']==='automation-entities'&&($c['integration_id']??'')===$id&&($c['show_controls']??true)&&in_array($entityId,$c['entity_ids']??[],true)){$exposed=true;break;}
            }
            if(!$exposed)json_response(['ok'=>false,'error'=>'This data point is not exposed for control.'],403);
            $payload=['entity_id'=>$entityId,'action'=>(string)($input['action']??'')];
            if(array_key_exists('value',$input))$payload['value']=$input['value'];
            session_write_close();
            $result=$integrations->execute($id,'action:'.base64_encode(json_encode($payload,JSON_UNESCAPED_SLASHES)));
            json_response(['ok'=>true,'data'=>$result]);

        case 'homeassistant/entities':
            require_method('POST');
            require_admin($auth);
            $input = json_body();
            $id = trim((string)($input['id'] ?? ''));
            $integration = $integrations->full($id);
            if (!$integration || (string)($integration['type'] ?? '') !== 'homeassistant') {
                throw new RuntimeException('Home Assistant integration not found.');
            }
            $result = $integrations->execute($id, 'entities');
            json_response(['ok'=>true,'entities'=>$result['entities'] ?? []]);

        case 'homeassistant/action':
            require_method('POST');
            $input = json_body();
            $id = trim((string)($input['id'] ?? ''));
            if (!$auth->canIntegration($id)) json_response(['ok'=>false,'error'=>'No permission for this integration.'],403);
            $integration = $integrations->full($id);
            if (!$integration || (string)($integration['type'] ?? '') !== 'homeassistant') {
                throw new RuntimeException('Home Assistant integration not found.');
            }
            $payload = [
                'entity_id' => trim((string)($input['entity_id'] ?? '')),
                'action' => trim((string)($input['action'] ?? '')),
            ];
            if (!homeassistant_entity_is_exposed($db, $auth, $id, $payload['entity_id'])) {
                json_response(['ok'=>false,'error'=>'This Home Assistant entity is not exposed by a dashboard widget.'],403);
            }
            if (array_key_exists('position', $input)) $payload['position'] = (int)$input['position'];
            $mode = 'action:' . base64_encode(json_encode($payload, JSON_UNESCAPED_SLASHES));
            $result = $integrations->execute($id, $mode);
            json_response(['ok'=>true,'data'=>$result]);

        case 'integrations/action':
            require_method('POST');
            $input = json_body();
            $id = trim((string)($input['id'] ?? ''));
            $action = trim((string)($input['action'] ?? ''));
            if (!$auth->canIntegration($id)) json_response(['ok'=>false,'error'=>'No permission for this integration.'],403);
            $result = $integrations->action($id, $action);
            usleep(250000);
            $snapshot = $integrations->snapshot($id);
            $summary = $snapshot['data'];
            $integration = null;
            foreach ($integrations->list() as $entry) if ($entry['id'] === $id) $integration = $entry;
            if (!$integration) throw new RuntimeException('Integration not found after action.');
            $history = $snapshot['fresh'] ? persist_integration_widget_data($db, $integration, $summary, $snapshot['fetched_at']) : integration_metric_history($db, $id, (string)$integration['type']);
            $expected = $action === 'protection_enable';
            if ((bool)($summary['protection'] ?? !$expected) !== $expected) {
                throw new RuntimeException('The service accepted the request, but the protection state did not change. Check API permissions and the integration log.');
            }
            json_response(['ok'=>true,'data'=>$result,'summary'=>$summary,'history'=>$history,'integration'=>$integration,'integrations'=>visible_integrations($ctx)]);

        case 'users/preference':
            require_method('POST');
            $input=json_body(); $key=(string)($input['key']??'');
            $value=match($key){
                'sidebar_collapsed'=>(bool)($input['value']??false),
                'font_scale'=>round(max(0.9,min(1.5,is_numeric($input['value']??null)?(float)$input['value']:1.0)),2),
                default=>throw new RuntimeException('Unsupported preference.'),
            };
            $auth->setPreference($key,$value);
            json_response(['ok'=>true,'user'=>$auth->user()]);

        case 'users/save':
            require_method('POST'); require_admin($auth);
            $auth->saveUser(json_body());
            json_response(['ok'=>true,'users'=>$auth->listUsers()]);

        case 'users/delete':
            require_method('POST'); require_admin($auth);
            $deleted=trim((string)(json_body()['id']??''));
            $auth->deleteUser($deleted);
            \PenguLab\Themes::forget($ctx['dataDir'],$deleted);
            json_response(['ok'=>true,'users'=>$auth->listUsers()]);

        case 'users/password':
            require_method('POST');
            $input=json_body(); $auth->changeOwnPassword((string)($input['current']??''),(string)($input['password']??''));
            json_response(['ok'=>true]);

        case 'search':
            require_method('GET');
            json_response(['ok' => true, 'items' => global_search($db, $addons, $integrations, $auth, (string)($_GET['q'] ?? ''))]);

        case 'export':
            require_method('GET');
            require_admin($auth);
            json_response(['ok' => true, 'data' => export_data($ctx)]);

        case 'import':
            require_method('POST');
            require_admin($auth);
            import_data($ctx, json_body()['data'] ?? []);
            json_response(['ok' => true] + bootstrap_payload($ctx));

        default:
            if (str_starts_with($route, 'addon/')) {
                $parts = explode('/', $route, 3);
                $addonId = $parts[1] ?? '';
                if ($addonId === 'ipmanager' && !$auth->canIpManager()) json_response(['ok'=>false,'error'=>'No permission for IP Manager.'],403);
                $action = $parts[2] ?? 'get';
                $apiFile = $addons->apiFile($addonId);
                if (!$apiFile) json_response(['ok' => false, 'error' => 'Addon API unavailable.'], 404);
                $addonAction = $action;
                $penguLab = $ctx;
                require $apiFile;
                exit;
            }
            json_response(['ok' => false, 'error' => 'Unknown API route.'], 404);
    }
} catch (\Throwable $e) {
    json_response(['ok' => false, 'error' => $e->getMessage()], 422);
}

function json_response(array $payload, int $status = 200): never
{
    http_response_code($status);
    header('Content-Type: application/json; charset=utf-8');
    header('Cache-Control: no-store');
    echo json_encode($payload, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES | JSON_INVALID_UTF8_SUBSTITUTE);
    exit;
}

function require_method(string $expected): void
{
    $method = strtoupper((string)($_SERVER['REQUEST_METHOD'] ?? 'GET'));
    if ($method !== $expected) json_response(['ok' => false, 'error' => 'Method not allowed.'], 405);
}

function json_body(): array
{
    $raw = file_get_contents('php://input') ?: '';
    $decoded = json_decode($raw, true);
    return is_array($decoded) ? $decoded : [];
}


function require_admin($auth): void
{
    if (!$auth->isAdmin()) json_response(['ok'=>false,'error'=>'Administrator permission required.'],403);
}

function visible_integrations(array $ctx): array
{
    $all=$ctx['integrations']->list(); $auth=$ctx['auth'];
    if($auth->isAdmin()) return $all;
    return array_values(array_filter($all,fn($i)=>$auth->canIntegration((string)$i['id'])));
}

function visible_widgets(array $ctx): array
{
    $widgets=$ctx['db']->widgets(); $auth=$ctx['auth'];
    if($auth->isAdmin()) return $widgets;
    $pages=array_column(visible_dashboards($ctx['db'],$auth),'id');
    return array_values(array_filter($widgets,function($w)use($auth,$pages){
        if(!in_array($w['dashboard_id'],$pages,true)) return false;
        return \PenguLab\Dashboard::allowed($auth,$w);
    }));
}

/** Pages can be reserved for administrators. */
function visible_dashboards(Database $db, $auth): array
{
    return array_values(array_filter($db->dashboards(),fn($d)=>$auth->isAdmin()||!$d['admin_only']));
}

/** Widgets of the pages the user may open; what they show also decides what may be switched. */
function reachable_widgets(Database $db, $auth): array
{
    $pages=array_column(visible_dashboards($db,$auth),'id');
    return array_values(array_filter($db->widgets(),fn($w)=>in_array($w['dashboard_id'],$pages,true)));
}

function save_dashboard(array $ctx, array $input): string
{
    $db=$ctx['db'];$pdo=$db->pdo();$pages=$db->dashboards();
    if (is_array($input['order'] ?? null)) {
        $order=array_values(array_unique(array_filter(array_map('strval',$input['order']))));
        $known=array_column($pages,'id');
        if (count($order)!==count($known) || array_diff($known,$order)) throw new RuntimeException('Die Reihenfolge der Seiten passt nicht mehr. Bitte neu laden.');
        $db->transaction(function($pdo) use($order): void {
            $q=$pdo->prepare('UPDATE dashboards SET position=?,is_default=? WHERE id=?');
            foreach($order as $i=>$id)$q->execute([$i,$i===0?1:0,$id]);
        });
        return $order[0];
    }
    $id=trim((string)($input['id'] ?? ''));
    $name=mb_substr(trim(strip_tags((string)($input['name'] ?? ''))),0,40);
    if ($name==='') throw new RuntimeException('Bitte einen Namen für die Seite eingeben.');
    $restricted=!empty($input['admin_only'])?1:0;
    if ($id!=='') {
        if (!in_array($id,array_column($pages,'id'),true)) throw new RuntimeException('Seite nicht gefunden.');
        if ($restricted && !array_filter($pages,fn($d)=>$d['id']!==$id&&!$d['admin_only'])) throw new RuntimeException('Mindestens eine Seite muss für alle sichtbar bleiben.');
        $pdo->prepare('UPDATE dashboards SET name=?,admin_only=? WHERE id=?')->execute([$name,$restricted,$id]);
        return $id;
    }
    if (count($pages)>=20) throw new RuntimeException('Mehr als 20 Seiten sind nicht möglich.');
    if ($db->setting('layout_engine','legacy24')!=='canvas8') throw new RuntimeException('Bitte zuerst am Computer „Layout bearbeiten“ öffnen und speichern, danach lassen sich Seiten anlegen.');
    $id=Database::uuid('dash');
    $position=(int)$pdo->query('SELECT COALESCE(MAX(position),0)+1 FROM dashboards')->fetchColumn();
    $pdo->prepare('INSERT INTO dashboards(id,name,is_default,created_at,position,admin_only) VALUES(?,?,0,?,?,?)')->execute([$id,$name,gmdate(DATE_ATOM),$position,$restricted]);
    // A template or the copy of another page. A tile that does not work any more must not stop the rest.
    try {
        foreach (array_slice(is_array($input['widgets'] ?? null) ? $input['widgets'] : [],0,120) as $widget) {
            if (!is_array($widget)) continue;
            try { create_widget($ctx,['dashboard'=>$id]+$widget); } catch (RuntimeException) { continue; }
        }
        $pdo->prepare('UPDATE dashboards SET cols=?,compact=? WHERE id=?')->execute([clean_cols($input['cols'] ?? 0),empty($input['compact']) ? 0 : 1,$id]);
    } catch (\Throwable $e) { delete_dashboard($db,$id); throw $e; }
    return $id;
}

/** Width of a page in 8 px steps: that many columns fill the window. 0 = follow the tiles. */
function clean_cols(mixed $cols): int
{
    $cols=(int)$cols;
    return $cols>0 ? max(60,min(512,$cols)) : 0;
}

/** Copies tiles within their page. The browser places them next to the original. */
function duplicate_widgets(array $ctx, array $input): array
{
    $db=$ctx['db'];$created=[];
    foreach (array_slice(array_unique(array_map('strval',is_array($input['ids'] ?? null) ? $input['ids'] : [])),0,60) as $id) {
        $w=widget_by_id($db,$id);
        // An app can be in one group only.
        if (!$w || $w['type']==='app-group') continue;
        $config=$w['config'];unset($config['mobile_order']);
        $created[$id]=create_widget($ctx,['type'=>$w['type'],'title'=>$w['title'],'config'=>$config,'dashboard'=>$w['dashboard_id'],'w'=>$w['w'],'h'=>$w['h']])['id'];
    }
    if (!$created) throw new RuntimeException('Diese Kachel lässt sich nicht duplizieren.');
    return $created;
}

function delete_dashboard(Database $db, string $id): void
{
    $pages=$db->dashboards();$rest=array_values(array_filter($pages,fn($d)=>$d['id']!==$id));
    if (count($rest)===count($pages)) throw new RuntimeException('Seite nicht gefunden.');
    if (!$rest) throw new RuntimeException('Die letzte Seite lässt sich nicht löschen.');
    if (!array_filter($rest,fn($d)=>!$d['admin_only'])) throw new RuntimeException('Mindestens eine Seite muss für alle sichtbar bleiben.');
    $db->transaction(function($pdo) use($id,$rest): void {
        $pdo->prepare('DELETE FROM widgets WHERE dashboard_id=?')->execute([$id]);
        $pdo->prepare('DELETE FROM dashboards WHERE id=?')->execute([$id]);
        $pdo->exec('UPDATE dashboards SET is_default=0');
        $pdo->prepare('UPDATE dashboards SET is_default=1 WHERE id=?')->execute([$rest[0]['id']]);
    });
}

/** Puts the tile into the first gap on the other page. */
function move_widget(Database $db, string $id, string $dashboard): void
{
    if (!in_array($dashboard,array_column($db->dashboards(),'id'),true)) throw new RuntimeException('Seite nicht gefunden.');
    $widget=widget_by_id($db,$id);
    if (!$widget) throw new RuntimeException('Widget not found.');
    if ($widget['dashboard_id']===$dashboard) return;
    $config=$widget['config'];unset($config['mobile_order']);
    [$x,$y]=first_gap($db,$dashboard,$widget['type'],(int)$widget['w'],(int)$widget['h']);
    $db->pdo()->prepare('UPDATE widgets SET dashboard_id=?,x=?,y=?,config_json=?,updated_at=? WHERE id=?')
        ->execute([$dashboard,$x,$y,json_encode($config,JSON_UNESCAPED_UNICODE|JSON_UNESCAPED_SLASHES),gmdate(DATE_ATOM),$id]);
}

function next_free_row(Database $db, string $dashboard): int
{
    $q=$db->pdo()->prepare('SELECT COALESCE(MAX(y+h),0) FROM widgets WHERE dashboard_id=?');$q->execute([$dashboard]);
    $bottom=(int)$q->fetchColumn();
    return $bottom>0 && $db->setting('layout_engine','legacy24')==='canvas8' ? $bottom+2 : $bottom;
}

/**
 * The first place from the top where a new tile fits without touching the others.
 * Headings start a new section and therefore always go to the end.
 * @return array{0:int,1:int}
 */
function first_gap(Database $db, string $dashboard, string $type, int $w, int $h): array
{
    $below=[0,next_free_row($db,$dashboard)];
    if ($type==='heading' || $db->setting('layout_engine','legacy24')!=='canvas8') return $below;
    $q=$db->pdo()->prepare('SELECT type,x,y,w,h FROM widgets WHERE dashboard_id=?');$q->execute([$dashboard]);
    $tiles=array_map(static fn(array $t): array => ['type'=>(string)$t['type']]+array_map('intval',$t),$q->fetchAll());
    if (!$tiles) return [0,0];
    $q=$db->pdo()->prepare('SELECT cols FROM dashboards WHERE id=?');$q->execute([$dashboard]);
    $cols=max((int)$q->fetchColumn() ?: 120,...array_map(static fn(array $t): int => $t['x']+$t['w'],$tiles));
    // The usual distance on this page, so that the new tile sits like the others.
    $count=[1=>0,2=>0,3=>0];
    foreach ($tiles as $a) foreach ($tiles as $b) {
        $dy=$b['y']-$a['y']-$a['h'];$dx=$b['x']-$a['x']-$a['w'];
        if (isset($count[$dy]) && $b['x']<$a['x']+$a['w'] && $b['x']+$b['w']>$a['x']) $count[$dy]++;
        elseif (isset($count[$dx]) && $b['y']<$a['y']+$a['h'] && $b['y']+$b['h']>$a['y']) $count[$dx]++;
    }
    $gap=max($count)>0 ? (int)array_search(max($count),$count,true) : 2;
    $end=static fn(array $t): int => $t['y']+$t['h']+($t['type']==='heading' ? 1 : $gap);
    $rows=array_values(array_unique([0,...array_map($end,$tiles)]));sort($rows);
    foreach ($rows as $y) {
        $near=array_filter($tiles,static fn(array $t): bool => $end($t)>$y && $t['y']<$y+$h+$gap);
        usort($near,static fn(array $a,array $b): int => $a['x']<=>$b['x']);
        $x=0;foreach ($near as $t) { if ($x+$w+$gap<=$t['x']) break; $x=max($x,$t['x']+$t['w']+$gap); }
        if ($x+$w<=$cols) return [$x,$y];
    }
    return $below;
}

/** Smallest size of a tile in 8 px steps; the browser uses the same numbers. */
function widget_min(string $type): array
{
    if ($type==='heading') return [11,4];
    return in_array($type,['app','app-group','homeassistant-entities','automation-entities','value'],true) ? [11,9] : [20,11];
}

function require_widget_access(Database $db, $auth, string $id): void
{
    $pages=array_column(visible_dashboards($db,$auth),'id');
    foreach($db->widgets() as $w){if($w['id']!==$id)continue;
        if(!in_array($w['dashboard_id'],$pages,true))json_response(['ok'=>false,'error'=>'No permission for this dashboard page.'],403);
        if(($w['type']??'')==='ipmanager-summary'&&!$auth->canIpManager())json_response(['ok'=>false,'error'=>'No permission for IP Manager.'],403);
        if(!\PenguLab\Dashboard::allowed($auth,$w))json_response(['ok'=>false,'error'=>'No permission for this integration.'],403);
        return;
    }
}

function settings_payload(Database $db): array
{
    return [
        'theme' => $db->setting('theme', 'system'),
        'language' => $db->setting('language', 'de'),
        'dashboard_title' => $db->setting('dashboard_title', 'My Homelab'),
        'layout_engine' => $db->setting('layout_engine', 'legacy24'),
    ];
}

function bootstrap_payload(array $ctx): array
{
    return [
        'version' => (string)($ctx['version'] ?? 'dev'),
        'csrf' => $ctx['csrf'],
        'settings' => settings_payload($ctx['db']),
        'user' => $ctx['auth']->user(),
        'defaultPassword' => $ctx['auth']->isUsingDefaultAdminPassword(),
        'users' => $ctx['auth']->isAdmin() ? $ctx['auth']->listUsers() : [],
        'apps' => $ctx['db']->apps(),
        'dashboards' => visible_dashboards($ctx['db'], $ctx['auth']),
        'widgets' => visible_widgets($ctx),
        'appStatus' => (object)\PenguLab\AppMonitor::status($ctx['db']->pdo()),
        'addons' => $ctx['auth']->isAdmin() ? $ctx['addons']->all() : [],
        'widgetCatalog' => $ctx['auth']->isAdmin() ? $ctx['addons']->widgetCatalog() : [],
        'integrationTypes' => $ctx['auth']->isAdmin() ? $ctx['addons']->integrationTypes() : [],
        'integrations' => visible_integrations($ctx),
    ];
}

function homeassistant_entity_is_exposed(Database $db, $auth, string $integrationId, string $entityId, bool $readOnly = false): bool
{
    if ($integrationId === '' || $entityId === '') return false;
    foreach (reachable_widgets($db, $auth) as $widget) {
        $config = is_array($widget['config'] ?? null) ? $widget['config'] : [];
        if ((string)($config['integration_id'] ?? '') !== $integrationId) continue;
        // Value tiles show an entity, but do not switch it.
        if ($readOnly && ($widget['type'] ?? '') === 'value' && ($config['key'] ?? '') === $entityId) return true;
        if (($widget['type'] ?? '') !== 'homeassistant-entities') continue;
        $ids = is_array($config['entity_ids'] ?? null) ? array_map('strval', $config['entity_ids']) : [];
        if (in_array($entityId, $ids, true)) return true;
    }
    return false;
}

function clean_url(string $url): string
{
    $url = trim($url);
    if ($url !== '' && !preg_match('~^https?://~i', $url)) $url = 'https://' . $url;
    $parts = parse_url($url);
    if (!$parts || !in_array(strtolower((string)($parts['scheme'] ?? '')), ['http', 'https'], true) || empty($parts['host'])) {
        throw new RuntimeException('Please enter a valid HTTP or HTTPS URL.');
    }
    return $url;
}

function clean_image(string $image): string
{
    $image = trim($image);
    if ($image === '') return '';
    if (preg_match('~^data:image/(png|jpe?g|webp|gif|svg\+xml);base64,~i', $image)) {
        if (strlen($image) > 2_500_000) throw new RuntimeException('Image is too large.');
        return $image;
    }
    $parts = parse_url($image);
    if ($parts && in_array(strtolower((string)($parts['scheme'] ?? '')), ['http', 'https'], true)) return $image;
    return '';
}

function save_app(Database $db, array $input): array
{
    $id = trim((string)($input['id'] ?? '')) ?: Database::uuid('app');
    $name = mb_substr(trim(strip_tags((string)($input['name'] ?? ''))), 0, 100);
    if ($name === '') throw new RuntimeException('App name is required.');
    $url = clean_url((string)($input['url'] ?? ''));
    $description = mb_substr(trim(strip_tags((string)($input['description'] ?? ''))), 0, 300);
    $category = mb_substr(trim(strip_tags((string)($input['category'] ?? ''))), 0, 80);
    $image = clean_image((string)($input['image'] ?? ''));
    $now = gmdate(DATE_ATOM);
    $existingStmt = $db->pdo()->prepare('SELECT id,position,created_at,image,url,monitor FROM apps WHERE id=:id');
    $existingStmt->execute(['id' => $id]);
    $existing = $existingStmt->fetch();
    $position = $existing ? (int)$existing['position'] : (int)$db->pdo()->query('SELECT COALESCE(MAX(position),-1)+1 FROM apps')->fetchColumn();
    $created = $existing['created_at'] ?? $now;

    $refreshFavicon = !empty($input['refresh_favicon']);
    if ($image === '' && (!$existing || empty($existing['image']) || $refreshFavicon)) {
        try {
            $detected = Favicon::detect($url, !array_key_exists('favicon_verify_tls', $input) || (bool)$input['favicon_verify_tls']);
            $image = $detected !== '' ? $detected : (string)($existing['image'] ?? '');
        } catch (Throwable) {
            // Favicon lookup is best-effort and must never prevent saving an app.
            $image = (string)($existing['image'] ?? '');
        }
    } elseif ($image === '' && $existing) {
        $image = (string)($existing['image'] ?? '');
    }

    $stmt = $db->pdo()->prepare(
        'INSERT INTO apps(id,name,url,description,category,image,position,monitor,created_at,updated_at) VALUES(:id,:name,:url,:description,:category,:image,:position,:monitor,:created,:updated) '
        . 'ON CONFLICT(id) DO UPDATE SET monitor=excluded.monitor,name=excluded.name,url=excluded.url,description=excluded.description,category=excluded.category,image=excluded.image,updated_at=excluded.updated_at'
    );
    $monitor = array_key_exists('monitor', $input) ? (int)(bool)$input['monitor'] : (int)($existing['monitor'] ?? 1);
    $stmt->execute(compact('id','name','url','description','category','image','position','monitor','created') + ['updated' => $now]);
    // A changed address starts with a clean slate.
    if ($existing && $existing['url'] !== $url) $db->pdo()->prepare('DELETE FROM app_status WHERE app_id=?')->execute([$id]);

    if (!$existing && !empty($input['add_to_dashboard'])) {
        create_widget(['db'=>$db,'addons'=>null], ['type' => 'app', 'dashboard' => (string)($input['dashboard'] ?? ''), 'config' => ['app_id' => $id, 'layout' => 'vertical'], 'w' => 1, 'h' => 4]);
    }

    $stmt = $db->pdo()->prepare('SELECT * FROM apps WHERE id=:id');
    $stmt->execute(['id' => $id]);
    return $stmt->fetch() ?: [];
}

function normalized_app_url(string $url): string
{
    $url = trim($url);
    if ($url === '') return '';
    $parts = parse_url($url);
    if (!$parts || empty($parts['host'])) return rtrim(strtolower($url), '/');
    $scheme = strtolower((string)($parts['scheme'] ?? 'https'));
    $host = strtolower((string)$parts['host']);
    $port = isset($parts['port']) ? ':' . (int)$parts['port'] : '';
    $path = rtrim((string)($parts['path'] ?? ''), '/');
    return $scheme . '://' . $host . $port . $path;
}

function annotate_npmplus_hosts(Database $db, array $integration, array $hosts): array
{
    $config = is_array($integration['config'] ?? null) ? $integration['config'] : [];
    $map = is_array($config['app_map'] ?? null) ? $config['app_map'] : [];
    $appsById = [];
    $appsByUrl = [];
    foreach ($db->apps() as $app) {
        $appsById[(string)$app['id']] = $app;
        $norm = normalized_app_url((string)($app['url'] ?? ''));
        if ($norm !== '' && !isset($appsByUrl[$norm])) $appsByUrl[$norm] = $app;
    }
    foreach ($hosts as &$host) {
        if (!is_array($host)) continue;
        $key = (string)($host['key'] ?? '');
        $mappedId = trim((string)($map[$key] ?? ''));
        $app = $mappedId !== '' ? ($appsById[$mappedId] ?? null) : null;
        if (!$app && !empty($host['url'])) $app = $appsByUrl[normalized_app_url((string)$host['url'])] ?? null;
        $host['imported'] = $app !== null && $mappedId !== '';
        $host['existing'] = $app !== null;
        $host['app_id'] = $app['id'] ?? '';
        $host['app_name'] = $app['name'] ?? '';
    }
    unset($host);
    return $hosts;
}

function app_has_standalone_widget(Database $db, string $appId, string $page): bool
{
    foreach ($db->widgets($page) as $widget) {
        if (($widget['type'] ?? '') === 'app' && (string)($widget['config']['app_id'] ?? '') === $appId) return true;
    }
    return false;
}

function import_npmplus_apps(Database $db, IntegrationManager $integrations, array $input): array
{
    $integrationId = trim((string)($input['id'] ?? ''));
    $integration = $integrations->full($integrationId);
    if (!$integration || (string)($integration['type'] ?? '') !== 'npmplus') throw new RuntimeException('NPMplus integration not found.');

    $selected = array_values(array_unique(array_filter(array_map('strval', is_array($input['keys'] ?? null) ? $input['keys'] : []))));
    if ($selected === []) throw new RuntimeException('Select at least one Proxy Host.');
    if (count($selected) > 250) throw new RuntimeException('Too many Proxy Hosts selected for one import.');
    $category = mb_substr(trim(strip_tags((string)($input['category'] ?? 'NPMplus'))), 0, 80);
    if ($category === '') $category = 'NPMplus';
    $page = page_id($db, $input);
    $dashboardMode = (string)($input['dashboard_mode'] ?? 'library');
    if (!in_array($dashboardMode, ['library','individual','group'], true)) $dashboardMode = 'library';
    $groupName = mb_substr(trim(strip_tags((string)($input['group_name'] ?? 'NPMplus'))), 0, 100) ?: 'NPMplus';
    $updateExisting = !array_key_exists('update_existing', $input) || (bool)$input['update_existing'];

    $remote = $integrations->execute($integrationId, 'proxy_hosts');
    $hosts = is_array($remote['hosts'] ?? null) ? $remote['hosts'] : [];
    $byKey = [];
    foreach ($hosts as $host) if (is_array($host) && isset($host['key'])) $byKey[(string)$host['key']] = $host;

    $config = is_array($integration['config'] ?? null) ? $integration['config'] : [];
    $appMap = is_array($config['app_map'] ?? null) ? $config['app_map'] : [];
    $appsById = [];
    $appsByUrl = [];
    foreach ($db->apps() as $app) {
        $appsById[(string)$app['id']] = $app;
        $norm = normalized_app_url((string)($app['url'] ?? ''));
        if ($norm !== '' && !isset($appsByUrl[$norm])) $appsByUrl[$norm] = $app;
    }

    $created = 0;
    $updated = 0;
    $reused = 0;
    $skipped = 0;
    $importedIds = [];
    foreach ($selected as $key) {
        $host = $byKey[$key] ?? null;
        if (!$host || empty($host['importable']) || empty($host['url'])) { $skipped++; continue; }
        $url = clean_url((string)$host['url']);
        $appId = trim((string)($appMap[$key] ?? ''));
        $existing = $appId !== '' ? ($appsById[$appId] ?? null) : null;
        if (!$existing) {
            $match = $appsByUrl[normalized_app_url($url)] ?? null;
            if ($match) {
                $appId = (string)$match['id'];
                $existing = $match;
                $appMap[$key] = $appId;
                $reused++;
            }
        }

        if ($existing) {
            if ($updateExisting && normalized_app_url((string)$existing['url']) !== normalized_app_url($url)) {
                $stmt = $db->pdo()->prepare('UPDATE apps SET url=:url,updated_at=:updated WHERE id=:id');
                $stmt->execute(['url'=>$url,'updated'=>gmdate(DATE_ATOM),'id'=>$appId]);
                $updated++;
            }
        } else {
            $app = save_app($db, [
                'name' => (string)($host['name'] ?? $host['domain'] ?? 'NPMplus App'),
                'url' => $url,
                'category' => $category,
                'description' => 'Imported from NPMplus · ' . (string)($host['domain'] ?? ''),
                'image' => '',
                'add_to_dashboard' => false,
                'favicon_verify_tls' => false,
            ]);
            $appId = (string)($app['id'] ?? '');
            if ($appId === '') { $skipped++; continue; }
            $appsById[$appId] = $app;
            $appsByUrl[normalized_app_url($url)] = $app;
            $appMap[$key] = $appId;
            $created++;
        }
        if ($appId !== '') $importedIds[] = $appId;
    }
    $importedIds = array_values(array_unique($importedIds));

    $groupWidgetId = trim((string)($config['dashboard_group_widget_id'] ?? ''));
    if ($dashboardMode === 'individual') {
        foreach ($importedIds as $appId) {
            if (app_group_owner($db, $appId, $page) !== null || app_has_standalone_widget($db, $appId, $page)) continue;
            create_widget(['db'=>$db,'addons'=>null], ['dashboard'=>$page,'type'=>'app','config'=>['app_id'=>$appId,'layout'=>'vertical'],'w'=>11,'h'=>9]);
        }
    } elseif ($dashboardMode === 'group' && $importedIds !== []) {
        // Group mode is an explicit request to consolidate these shortcuts. Remove only
        // their standalone dashboard widgets; the App Library entries themselves remain.
        $group = $groupWidgetId !== '' ? widget_by_id($db, $groupWidgetId) : null;
        if ($group) $page = $group['dashboard_id'];
        $standalone = array_filter($db->widgets($page), fn($w) => $w['type'] === 'app');
        $selectedApps = array_fill_keys($importedIds, true);
        $deleteStandalone = $db->pdo()->prepare('DELETE FROM widgets WHERE id=:id');
        foreach ($standalone as $row) {
            if (isset($selectedApps[(string)($row['config']['app_id'] ?? '')])) $deleteStandalone->execute(['id'=>$row['id']]);
        }
        $available = array_values(array_filter($importedIds, static function(string $appId) use ($db, $page, $groupWidgetId): bool {
            $owner = app_group_owner($db, $appId, $page, $groupWidgetId);
            return $owner === null;
        }));
        if ($group && ($group['type'] ?? '') === 'app-group') {
            $ids = is_array($group['config']['app_ids'] ?? null) ? array_map('strval', $group['config']['app_ids']) : [];
            $ids = array_values(array_unique(array_merge($ids, $available)));
            if (count($ids) >= 2) update_widget(['db'=>$db], ['id'=>$groupWidgetId,'title'=>$groupName,'config'=>group_config($ids,$group['config'] ?? [])]);
        } elseif (count($available) >= 2) {
            $newGroup = create_widget(['db'=>$db,'addons'=>null], ['dashboard'=>$page,'type'=>'app-group','title'=>$groupName,'config'=>['app_ids'=>$available],'w'=>14,'h'=>12]);
            $groupWidgetId = (string)($newGroup['id'] ?? '');
        } elseif (count($available) === 1 && !app_has_standalone_widget($db, $available[0], $page)) {
            create_widget(['db'=>$db,'addons'=>null], ['dashboard'=>$page,'type'=>'app','config'=>['app_id'=>$available[0],'layout'=>'vertical'],'w'=>11,'h'=>9]);
        }
    }

    $config['app_map'] = $appMap;
    $config['last_import_category'] = $category;
    if ($groupWidgetId !== '') $config['dashboard_group_widget_id'] = $groupWidgetId;
    $saved = $integrations->save([
        'id' => $integrationId,
        'type' => 'npmplus',
        'name' => (string)$integration['name'],
        'base_url' => (string)$integration['base_url'],
        'username' => (string)$integration['username'],
        'verify_tls' => (bool)$integration['verify_tls'],
        'config' => $config,
        'secrets' => [],
    ]);

    return [
        'created'=>$created,
        'updated'=>$updated,
        'reused'=>$reused,
        'skipped'=>$skipped,
        'imported_count'=>count($importedIds),
        'integration'=>$saved,
    ];
}

function delete_app(Database $db, string $id): void
{
    if ($id === '') return;
    $db->transaction(function($pdo) use ($id): void {
        $pdo->prepare('DELETE FROM apps WHERE id=:id')->execute(['id' => $id]);

        // Remove standalone dashboard shortcuts for the deleted app.
        $rows = $pdo->query("SELECT id, config_json FROM widgets WHERE type='app'")->fetchAll();
        $del = $pdo->prepare('DELETE FROM widgets WHERE id=:id');
        foreach ($rows as $row) {
            $config = json_decode((string)$row['config_json'], true) ?: [];
            if (($config['app_id'] ?? '') === $id) $del->execute(['id' => $row['id']]);
        }

        // Keep app folders healthy. A folder with one remaining app is converted
        // back into a normal shortcut; an empty folder disappears.
        $groups = $pdo->query("SELECT id, title, config_json FROM widgets WHERE type='app-group'")->fetchAll();
        $update = $pdo->prepare('UPDATE widgets SET type=:type,title=:title,config_json=:config,updated_at=:updated WHERE id=:id');
        foreach ($groups as $row) {
            $config = json_decode((string)$row['config_json'], true) ?: [];
            $ids = array_values(array_filter(array_map('strval', is_array($config['app_ids'] ?? null) ? $config['app_ids'] : []), fn($appId) => $appId !== $id));
            if (count($ids) === 0) {
                $del->execute(['id'=>$row['id']]);
            } elseif (count($ids) === 1) {
                $newConfig = array_intersect_key($config, array_flip(['mobile_order','mobile_size']));
                $newConfig['app_id'] = $ids[0];
                $newConfig['layout'] = 'vertical';
                $update->execute(['type'=>'app','title'=>'','config'=>json_encode($newConfig, JSON_UNESCAPED_UNICODE|JSON_UNESCAPED_SLASHES),'updated'=>gmdate(DATE_ATOM),'id'=>$row['id']]);
            } elseif (count($ids) !== count(is_array($config['app_ids'] ?? null) ? $config['app_ids'] : [])) {
                $config['app_ids'] = $ids;
                $update->execute(['type'=>'app-group','title'=>(string)($row['title'] ?? 'Apps'),'config'=>json_encode($config, JSON_UNESCAPED_UNICODE|JSON_UNESCAPED_SLASHES),'updated'=>gmdate(DATE_ATOM),'id'=>$row['id']]);
            }
        }
    });
}

function widget_by_id(Database $db, string $id): ?array
{
    foreach ($db->widgets() as $widget) if ((string)$widget['id'] === $id) return $widget;
    return null;
}

function apps_by_ids(Database $db, array $ids): array
{
    $ids = array_values(array_unique(array_filter(array_map('strval', $ids))));
    if ($ids === []) return [];
    $apps = [];
    foreach ($db->apps() as $app) $apps[(string)$app['id']] = $app;
    $out = [];
    foreach ($ids as $id) if (isset($apps[$id])) $out[] = $apps[$id];
    return $out;
}

function suggested_group_name(array $apps): string
{
    $categories = array_values(array_unique(array_filter(array_map(fn($a)=>trim((string)($a['category'] ?? '')), $apps))));
    if (count($categories) === 1) return mb_substr($categories[0], 0, 100);
    return 'Apps';
}

function group_config(array $appIds, array $base = []): array
{
    $keep = array_intersect_key($base, array_flip(['mobile_order','mobile_size','font_scale']));
    $keep['app_ids'] = array_values(array_slice(array_unique(array_filter(array_map('strval',$appIds))), 0, 64));
    return $keep;
}

/** An app may appear once per page: alone or in one group. */
function app_group_owner(Database $db, string $appId, string $dashboard, string $exceptGroupId = ''): ?string
{
    foreach ($db->widgets($dashboard) as $widget) {
        if (($widget['type'] ?? '') !== 'app-group' || (string)$widget['id'] === $exceptGroupId) continue;
        $ids = is_array($widget['config']['app_ids'] ?? null) ? array_map('strval',$widget['config']['app_ids']) : [];
        if (in_array($appId,$ids,true)) return (string)$widget['id'];
    }
    return null;
}

function manage_app_group(Database $db, array $input): array
{
    $action = trim((string)($input['action'] ?? ''));
    $now = gmdate(DATE_ATOM);

    if ($action === 'create_from_widgets') {
        $source = widget_by_id($db, trim((string)($input['source_widget_id'] ?? '')));
        $target = widget_by_id($db, trim((string)($input['target_widget_id'] ?? '')));
        if (!$source || !$target || $source['id'] === $target['id'] || $source['type'] !== 'app' || $target['type'] !== 'app') {
            throw new RuntimeException('Zum Erstellen einer Gruppe werden zwei App-Widgets benötigt.');
        }
        $sourceApp = trim((string)($source['config']['app_id'] ?? ''));
        $targetApp = trim((string)($target['config']['app_id'] ?? ''));
        if ($sourceApp === '' || $targetApp === '' || $sourceApp === $targetApp) throw new RuntimeException('Apps konnten nicht gruppiert werden.');
        $apps = apps_by_ids($db, [$targetApp,$sourceApp]);
        if (count($apps) !== 2) throw new RuntimeException('Eine der Apps wurde nicht gefunden.');
        if ($source['dashboard_id'] !== $target['dashboard_id']) throw new RuntimeException('Beide Apps müssen auf derselben Seite liegen.');
        foreach ([$targetApp,$sourceApp] as $appId) if (app_group_owner($db,$appId,$target['dashboard_id']) !== null) throw new RuntimeException('Eine der Apps ist bereits in einer anderen Gruppe.');
        $title = mb_substr(trim(strip_tags((string)($input['title'] ?? ''))),0,100) ?: suggested_group_name($apps);
        $config = group_config([$targetApp,$sourceApp], $target['config'] ?? []);
        $db->transaction(function($pdo) use($source,$target,$title,$config,$now): void {
            $pdo->prepare("UPDATE widgets SET type='app-group',title=:title,config_json=:config,updated_at=:updated WHERE id=:id")
                ->execute(['title'=>$title,'config'=>json_encode($config,JSON_UNESCAPED_UNICODE|JSON_UNESCAPED_SLASHES),'updated'=>$now,'id'=>$target['id']]);
            $pdo->prepare('DELETE FROM widgets WHERE id=:id')->execute(['id'=>$source['id']]);
        });
        return ['group_id'=>(string)$target['id']];
    }

    if ($action === 'add_widget') {
        $source = widget_by_id($db, trim((string)($input['source_widget_id'] ?? '')));
        $group = widget_by_id($db, trim((string)($input['group_widget_id'] ?? '')));
        if (!$source || !$group || $source['type'] !== 'app' || $group['type'] !== 'app-group') throw new RuntimeException('App oder Gruppe wurde nicht gefunden.');
        $appId = trim((string)($source['config']['app_id'] ?? ''));
        $ids = is_array($group['config']['app_ids'] ?? null) ? array_map('strval',$group['config']['app_ids']) : [];
        if ($appId === '' || !apps_by_ids($db,[$appId])) throw new RuntimeException('App wurde nicht gefunden.');
        $owner=app_group_owner($db,$appId,$group['dashboard_id'],(string)$group['id']);if($owner!==null)throw new RuntimeException('Diese App ist bereits in einer anderen Gruppe.');
        if (!in_array($appId,$ids,true)) $ids[]=$appId;
        $config = group_config($ids,$group['config'] ?? []);
        $db->transaction(function($pdo) use($source,$group,$config,$now): void {
            $pdo->prepare('UPDATE widgets SET config_json=:config,updated_at=:updated WHERE id=:id')->execute(['config'=>json_encode($config,JSON_UNESCAPED_UNICODE|JSON_UNESCAPED_SLASHES),'updated'=>$now,'id'=>$group['id']]);
            $pdo->prepare('DELETE FROM widgets WHERE id=:id')->execute(['id'=>$source['id']]);
        });
        return ['group_id'=>(string)$group['id']];
    }

    if ($action === 'create_from_apps') {
        $ids = array_values(array_slice(array_unique(array_filter(array_map('strval', is_array($input['app_ids'] ?? null) ? $input['app_ids'] : []))),0,64));
        $apps = apps_by_ids($db,$ids);
        if (count($apps) < 2) throw new RuntimeException('Wähle mindestens zwei Apps für eine Gruppe.');
        $ids = array_map(fn($a)=>(string)$a['id'],$apps);
        $page = page_id($db, $input);
        foreach ($ids as $appId) if (app_group_owner($db,$appId,$page) !== null) throw new RuntimeException('Eine ausgewählte App ist bereits in einer anderen Gruppe.');
        $title = mb_substr(trim(strip_tags((string)($input['title'] ?? ''))),0,100) ?: suggested_group_name($apps);
        $standalone = [];
        foreach ($db->widgets($page) as $w) if ($w['type']==='app' && in_array((string)($w['config']['app_id'] ?? ''),$ids,true)) $standalone[]=$w;
        usort($standalone,fn($a,$b)=>($a['y']<=>$b['y'])?:($a['x']<=>$b['x']));
        if ($standalone) {
            $base=$standalone[0];$config=group_config($ids,$base['config']??[]);
            $db->transaction(function($pdo) use($standalone,$base,$title,$config,$now): void {
                $pdo->prepare("UPDATE widgets SET type='app-group',title=:title,config_json=:config,updated_at=:updated WHERE id=:id")
                    ->execute(['title'=>$title,'config'=>json_encode($config,JSON_UNESCAPED_UNICODE|JSON_UNESCAPED_SLASHES),'updated'=>$now,'id'=>$base['id']]);
                $del=$pdo->prepare('DELETE FROM widgets WHERE id=:id');
                foreach(array_slice($standalone,1) as $w)$del->execute(['id'=>$w['id']]);
            });
            return ['group_id'=>(string)$base['id']];
        }
        $group=create_widget(['db'=>$db,'addons'=>null], ['type'=>'app-group','dashboard'=>$page,'title'=>$title,'config'=>group_config($ids),'w'=>18,'h'=>16]);
        return ['group_id'=>(string)($group['id'] ?? '')];
    }

    if ($action === 'add_app') {
        $group = widget_by_id($db, trim((string)($input['group_widget_id'] ?? '')));
        $appId = trim((string)($input['app_id'] ?? ''));
        if (!$group || $group['type'] !== 'app-group' || !apps_by_ids($db,[$appId])) throw new RuntimeException('App oder Gruppe wurde nicht gefunden.');
        $owner=app_group_owner($db,$appId,$group['dashboard_id'],(string)$group['id']);if($owner!==null)throw new RuntimeException('Diese App ist bereits in einer anderen Gruppe.');
        $ids=is_array($group['config']['app_ids']??null)?array_map('strval',$group['config']['app_ids']):[];
        if(!in_array($appId,$ids,true))$ids[]=$appId;
        $config=group_config($ids,$group['config']??[]);
        $db->transaction(function($pdo) use($group,$appId,$config,$now): void {
            $rows=$pdo->prepare("SELECT id,config_json FROM widgets WHERE type='app' AND dashboard_id=?");$rows->execute([$group['dashboard_id']]);$rows=$rows->fetchAll();$del=$pdo->prepare('DELETE FROM widgets WHERE id=:id');
            foreach($rows as $row){$c=json_decode((string)$row['config_json'],true)?:[];if((string)($c['app_id']??'')===$appId)$del->execute(['id'=>$row['id']]);}
            $pdo->prepare('UPDATE widgets SET config_json=:config,updated_at=:updated WHERE id=:id')->execute(['config'=>json_encode($config,JSON_UNESCAPED_UNICODE|JSON_UNESCAPED_SLASHES),'updated'=>$now,'id'=>$group['id']]);
        });
        return ['group_id'=>(string)$group['id']];
    }

    if ($action === 'extract_app') {
        $group = widget_by_id($db, trim((string)($input['group_widget_id'] ?? '')));
        $appId = trim((string)($input['app_id'] ?? ''));
        if (!$group || $group['type'] !== 'app-group') throw new RuntimeException('Gruppe wurde nicht gefunden.');
        $ids=is_array($group['config']['app_ids']??null)?array_values(array_map('strval',$group['config']['app_ids'])):[];
        if(!in_array($appId,$ids,true))throw new RuntimeException('App ist nicht in dieser Gruppe.');
        $remaining=array_values(array_filter($ids,fn($id)=>$id!==$appId));
        $db->transaction(function($pdo) use($group,$remaining,$now): void {
            if(count($remaining)>=2){$config=group_config($remaining,$group['config']??[]);$pdo->prepare('UPDATE widgets SET config_json=:config,updated_at=:updated WHERE id=:id')->execute(['config'=>json_encode($config,JSON_UNESCAPED_UNICODE|JSON_UNESCAPED_SLASHES),'updated'=>$now,'id'=>$group['id']]);}
            elseif(count($remaining)===1){$config=array_intersect_key($group['config']??[],array_flip(['mobile_order','mobile_size']));$config['app_id']=$remaining[0];$config['layout']='vertical';$pdo->prepare("UPDATE widgets SET type='app',title='',config_json=:config,updated_at=:updated WHERE id=:id")->execute(['config'=>json_encode($config,JSON_UNESCAPED_UNICODE|JSON_UNESCAPED_SLASHES),'updated'=>$now,'id'=>$group['id']]);}
            else{$pdo->prepare('DELETE FROM widgets WHERE id=:id')->execute(['id'=>$group['id']]);}
        });
        $new=create_widget(['db'=>$db,'addons'=>null], ['type'=>'app','dashboard'=>$group['dashboard_id'],'config'=>['app_id'=>$appId,'layout'=>'vertical'],'w'=>11,'h'=>9]);
        return ['widget_id'=>(string)($new['id']??'')];
    }

    if ($action === 'dissolve') {
        $group = widget_by_id($db, trim((string)($input['group_widget_id'] ?? '')));
        if (!$group || $group['type'] !== 'app-group') throw new RuntimeException('Gruppe wurde nicht gefunden.');
        $ids=array_values(array_filter(array_map('strval',is_array($group['config']['app_ids']??null)?$group['config']['app_ids']:[])));
        if(!$ids){$db->pdo()->prepare('DELETE FROM widgets WHERE id=:id')->execute(['id'=>$group['id']]);return [];}
        $first=array_shift($ids);$config=array_intersect_key($group['config']??[],array_flip(['mobile_order','mobile_size']));$config['app_id']=$first;$config['layout']='vertical';
        $db->pdo()->prepare("UPDATE widgets SET type='app',title='',config_json=:config,updated_at=:updated WHERE id=:id")->execute(['config'=>json_encode($config,JSON_UNESCAPED_UNICODE|JSON_UNESCAPED_SLASHES),'updated'=>$now,'id'=>$group['id']]);
        foreach($ids as $appId)create_widget(['db'=>$db,'addons'=>null], ['type'=>'app','dashboard'=>$group['dashboard_id'],'config'=>['app_id'=>$appId,'layout'=>'vertical'],'w'=>11,'h'=>9]);
        return [];
    }

    throw new RuntimeException('Unknown app group action.');
}

/** The page a new tile belongs to; without a valid one it is the first page. */
function page_id(Database $db, array $input): string
{
    $id = trim((string)($input['dashboard'] ?? ''));
    return in_array($id, array_column($db->dashboards(), 'id'), true) ? $id : $db->defaultDashboardId();
}

function create_widget(array $ctx, array $input): array
{
    $db = $ctx['db'];
    $addons = $ctx['addons'];
    $type = trim((string)($input['type'] ?? ''));
    $allowed = ['app', 'app-group', 'clock', 'note', 'heading', 'value', 'compare'];
    if ($addons) {
        foreach ($addons->widgetCatalog() as $item) $allowed[] = (string)($item['type'] ?? '');
    }
    if ($type === '' || !in_array($type, array_unique($allowed), true)) throw new RuntimeException('Unknown widget type.');
    $id = Database::uuid('widget');
    $dashboard = page_id($db, $input);
    $config = is_array($input['config'] ?? null) ? $input['config'] : [];
    $title = mb_substr(trim(strip_tags((string)($input['title'] ?? ''))), 0, 100);
    if ($type === 'app') {
        $appId = trim((string)($config['app_id'] ?? ''));
        if ($appId === '' || !apps_by_ids($db,[$appId])) throw new RuntimeException('App wurde nicht gefunden.');
        if (app_group_owner($db,$appId,$dashboard) !== null) throw new RuntimeException('Diese App liegt bereits in einer App-Gruppe. Löse sie dort zuerst heraus.');
    }
    if ($type === 'app-group') {
        $ids = array_values(array_slice(array_unique(array_filter(array_map('strval', is_array($config['app_ids'] ?? null) ? $config['app_ids'] : []))),0,64));
        if (count($ids) < 2 || count(apps_by_ids($db,$ids)) !== count($ids)) throw new RuntimeException('Eine App-Gruppe benötigt mindestens zwei gültige Apps.');
        foreach ($ids as $appId) if (app_group_owner($db,$appId,$dashboard) !== null) throw new RuntimeException('Eine App ist bereits in einer anderen Gruppe.');
        $config = group_config($ids,$config);
        if ($title === '') $title = suggested_group_name(apps_by_ids($db,$ids));
    }
    $config = \PenguLab\Dashboard::clean($ctx, $type, $config);
    $canvas = $db->setting('layout_engine', 'legacy24') === 'canvas8';
    if ($canvas) {
        [$minW, $minH] = widget_min($type);
        $w = max($minW, min(512, (int)($input['w'] ?? 42)));
        $h = max($minH, min(512, (int)($input['h'] ?? 26)));
        $x = max(0, min(512-$w, (int)($input['x'] ?? 0)));
    } else {
        $minW = in_array($type, ['app','app-group','homeassistant-entities','automation-entities','value'], true) ? 2 : 4;
        $w = max($minW, min(24, (int)($input['w'] ?? 6)));
        $h = max(4, min(32, (int)($input['h'] ?? 8)));
        $x = max(0, min(24-$w, (int)($input['x'] ?? 0)));
    }
    $y = max(0, (int)($input['y'] ?? next_free_row($db, $dashboard)));
    if (!isset($input['x']) && !isset($input['y'])) [$x, $y] = first_gap($db, $dashboard, $type, $w, $h);
    $now = gmdate(DATE_ATOM);
    $stmt = $db->pdo()->prepare('INSERT INTO widgets(id,dashboard_id,type,title,x,y,w,h,config_json,created_at,updated_at) VALUES(:id,:dashboard,:type,:title,:x,:y,:w,:h,:config,:created,:updated)');
    $stmt->execute([
        'id'=>$id,'dashboard'=>$dashboard,'type'=>$type,'title'=>$title,'x'=>$x,'y'=>$y,'w'=>$w,'h'=>$h,
        'config'=>json_encode($config, JSON_UNESCAPED_UNICODE | JSON_UNESCAPED_SLASHES),'created'=>$now,'updated'=>$now,
    ]);
    foreach ($db->widgets() as $widget) if ($widget['id'] === $id) return $widget;
    return [];
}

function update_widget(array $ctx, array $input): void
{
    $db = $ctx['db'];
    $id = trim((string)($input['id'] ?? ''));
    if ($id === '') throw new RuntimeException('Widget ID missing.');
    $existing = null;
    foreach ($db->widgets() as $widget) if ($widget['id'] === $id) $existing = $widget;
    if (!$existing) throw new RuntimeException('Widget not found.');
    $title = array_key_exists('title', $input) ? mb_substr(trim(strip_tags((string)$input['title'])), 0, 100) : $existing['title'];
    $config = is_array($input['config'] ?? null) ? $input['config'] : $existing['config'];
    if (($existing['type'] ?? '') === 'app-group') {
        $ids = array_values(array_slice(array_unique(array_filter(array_map('strval', is_array($config['app_ids'] ?? null) ? $config['app_ids'] : []))),0,64));
        if (count($ids) < 2 || count(apps_by_ids($db,$ids)) !== count($ids)) throw new RuntimeException('Eine App-Gruppe benötigt mindestens zwei gültige Apps.');
        foreach ($ids as $appId) if (app_group_owner($db,$appId,$existing['dashboard_id'],$id) !== null) throw new RuntimeException('Eine App ist bereits in einer anderen Gruppe.');
        $config = group_config($ids,$config);
        $title = $title !== '' ? $title : 'Apps';
    }
    if (is_array($input['config'] ?? null)) $config = \PenguLab\Dashboard::clean($ctx, (string)$existing['type'], $config);
    $stmt = $db->pdo()->prepare('UPDATE widgets SET title=:title, config_json=:config, updated_at=:updated WHERE id=:id');
    $stmt->execute(['title'=>$title,'config'=>json_encode($config, JSON_UNESCAPED_UNICODE|JSON_UNESCAPED_SLASHES),'updated'=>gmdate(DATE_ATOM),'id'=>$id]);
    $db->pdo()->prepare('DELETE FROM widget_data_cache WHERE widget_id=:id')->execute(['id'=>$id]);
}

function save_layout(Database $db, mixed $items, string $engine = ''): void
{
    if (!is_array($items)) throw new RuntimeException('Invalid dashboard layout.');

    $existing = $db->widgets();
    $byId = [];
    foreach ($existing as $widget) $byId[(string)$widget['id']] = $widget;

    // Apply the submitted draft to a complete in-memory layout first. This makes the
    // save atomic and allows us to reject overlaps instead of silently moving widgets.
    $layout = [];
    foreach ($existing as $widget) {
        $layout[(string)$widget['id']] = [
            'id'=>(string)$widget['id'],
            'type'=>(string)$widget['type'], 'page'=>(string)$widget['dashboard_id'],
            'x'=>(int)$widget['x'], 'y'=>(int)$widget['y'],
            'w'=>(int)$widget['w'], 'h'=>(int)$widget['h'],
        ];
    }

    $seen = [];
    foreach ($items as $item) {
        if (!is_array($item)) continue;
        $id = trim((string)($item['id'] ?? ''));
        if ($id === '') continue;
        if (!isset($layout[$id])) throw new RuntimeException('Dashboard contains an unknown widget.');
        if (isset($seen[$id])) throw new RuntimeException('Dashboard contains a duplicate widget.');
        $seen[$id] = true;

        $canvas = $engine === 'canvas8' || ($engine === '' && $db->setting('layout_engine', 'legacy24') === 'canvas8');
        if ($canvas) {
            [$minW, $minH] = widget_min((string)($layout[$id]['type'] ?? ''));
            $w = max($minW, min(512, (int)($item['w'] ?? $layout[$id]['w'])));
            $h = max($minH, min(512, (int)($item['h'] ?? $layout[$id]['h'])));
            $x = max(0, min(512-$w, (int)($item['x'] ?? $layout[$id]['x'])));
        } else {
            $minW = in_array(($layout[$id]['type'] ?? ''), ['app','app-group','homeassistant-entities','automation-entities','value'], true) ? 2 : 4;
            $w = max($minW, min(24, (int)($item['w'] ?? $layout[$id]['w'])));
            $h = max(4, min(32, (int)($item['h'] ?? $layout[$id]['h'])));
            $x = max(0, min(24-$w, (int)($item['x'] ?? $layout[$id]['x'])));
        }
        $y = max(0, (int)($item['y'] ?? $layout[$id]['y']));
        $layout[$id] = array_merge($layout[$id], ['x'=>$x,'y'=>$y,'w'=>$w,'h'=>$h]);
    }

    $rows = array_values($layout);
    for ($i=0, $count=count($rows); $i<$count; $i++) {
        $a = $rows[$i];
        for ($j=$i+1; $j<$count; $j++) {
            $b = $rows[$j];
            if ($a['page'] !== $b['page']) continue;
            $overlap = $a['x'] < $b['x']+$b['w'] && $a['x']+$a['w'] > $b['x']
                && $a['y'] < $b['y']+$b['h'] && $a['y']+$a['h'] > $b['y'];
            if ($overlap) throw new RuntimeException('Dashboard layout contains overlapping widgets. Move the widgets apart and save again.');
        }
    }

    // Preserve optional per-widget responsive editor settings (for example
    // smartphone order/size) together with the atomic layout snapshot.
    $submittedConfig = [];
    foreach ($items as $item) {
        if (!is_array($item)) continue;
        $id = trim((string)($item['id'] ?? ''));
        if ($id !== '' && isset($byId[$id]) && is_array($item['config'] ?? null)) {
            $submittedConfig[$id] = $item['config'];
        }
    }

    $stmt = $db->pdo()->prepare('UPDATE widgets SET x=:x,y=:y,w=:w,h=:h,config_json=:config,updated_at=:updated WHERE id=:id');
    $now = gmdate(DATE_ATOM);
    $db->transaction(function() use ($layout,$stmt,$now,$submittedConfig,$byId): void {
        foreach ($layout as $item) {
            $id=(string)$item['id'];
            $config=$submittedConfig[$id] ?? ($byId[$id]['config'] ?? []);
            $stmt->execute([
                'x'=>$item['x'],'y'=>$item['y'],'w'=>$item['w'],'h'=>$item['h'],
                'config'=>json_encode($config, JSON_UNESCAPED_UNICODE|JSON_UNESCAPED_SLASHES),
                'updated'=>$now,'id'=>$id
            ]);
        }
    });
    if ($engine === 'canvas8' || $engine === 'legacy24') $db->setSetting('layout_engine', $engine);
}

function integration_cache_payload(Database $db, string $integrationId, string $type): array
{
    $stmt = $db->pdo()->prepare('SELECT summary_json,fetched_at FROM integration_widget_cache WHERE integration_id=:id');
    $stmt->execute(['id'=>$integrationId]);
    $row = $stmt->fetch();
    $summary = [];
    $fetchedAt = 0;
    if (is_array($row)) {
        $decoded = json_decode((string)$row['summary_json'], true);
        if (is_array($decoded)) $summary = $decoded;
        $fetchedAt = (int)$row['fetched_at'];
    }
    return [
        'summary'=>$summary,
        'history'=>integration_metric_history($db, $integrationId, $type),
        'cached'=>$summary !== [],
        'fetched_at'=>$fetchedAt,
        'cache_age'=>$fetchedAt > 0 ? max(0, time()-$fetchedAt) : null,
    ];
}

function integration_metric_history(Database $db, string $integrationId, string $type): array
{
    $metric = in_array($type, ['pihole','adguardhome'], true) ? 'dns' : ($type === 'opnsense' ? 'traffic' : '');
    if ($metric === '') return ['metric'=>'','a'=>[],'b'=>[],'timestamps'=>[]];
    $stmt = $db->pdo()->prepare('SELECT sampled_at,value_a,value_b FROM integration_metric_samples WHERE integration_id=:id AND metric=:metric ORDER BY sampled_at DESC LIMIT 41');
    $stmt->execute(['id'=>$integrationId,'metric'=>$metric]);
    $rows = array_reverse($stmt->fetchAll());
    $a=[]; $b=[]; $timestamps=[]; $previous=null;
    foreach ($rows as $row) {
        $current=['t'=>(int)$row['sampled_at'],'a'=>(float)$row['value_a'],'b'=>(float)$row['value_b']];
        if ($previous !== null) {
            $seconds = max(1, $current['t']-$previous['t']);
            $deltaA = $current['a']-$previous['a'];
            $deltaB = $current['b']-$previous['b'];
            if ($deltaA >= 0 && $deltaB >= 0) {
                $factor = $metric === 'dns' ? (60/$seconds) : (1/$seconds);
                $a[] = round($deltaA*$factor, 3);
                $b[] = round($deltaB*$factor, 3);
                $timestamps[] = $current['t'];
            }
        }
        $previous=$current;
    }
    if (count($a)>30) { $a=array_slice($a,-30); $b=array_slice($b,-30); $timestamps=array_slice($timestamps,-30); }
    return ['metric'=>$metric,'a'=>$a,'b'=>$b,'timestamps'=>$timestamps];
}

/** Stores one counter sample. Call it for fresh data only: repeated samples would flatten the graph. */
function persist_integration_widget_data(Database $db, array $integration, array $summary, ?int $fetchedAt = null): array
{
    $integrationId=(string)($integration['id']??'');
    $type=(string)($integration['type']??'');
    if ($integrationId==='') return ['metric'=>'','a'=>[],'b'=>[],'timestamps'=>[]];
    $now=$fetchedAt ?? time();

    $metric=''; $a=null; $b=null;
    if (in_array($type,['pihole','adguardhome'],true)) {
        $metric='dns'; $a=(float)($summary['queries']??0); $b=(float)($summary['blocked']??0);
    } elseif ($type==='opnsense' && is_array($summary['traffic']??null)) {
        $rawA=$summary['traffic']['rx_bytes']??null; $rawB=$summary['traffic']['tx_bytes']??null;
        if ($rawA!==null && $rawB!==null && is_numeric($rawA) && is_numeric($rawB)) {
            $metric='traffic'; $a=(float)$rawA; $b=(float)$rawB;
        }
    }
    if ($metric!=='' && $a!==null && $b!==null) {
        // 2.0 could persist a false 0/0 OPNsense sample when the counter field names were
        // not recognized. Drop that legacy series as soon as real counters arrive.
        if ($metric==='traffic' && ($a>0 || $b>0)) {
            $legacy=$db->pdo()->prepare('SELECT value_a,value_b FROM integration_metric_samples WHERE integration_id=:id AND metric=:metric ORDER BY sampled_at DESC LIMIT 1');
            $legacy->execute(['id'=>$integrationId,'metric'=>$metric]);
            $legacyRow=$legacy->fetch();
            if (is_array($legacyRow) && (float)$legacyRow['value_a']===0.0 && (float)$legacyRow['value_b']===0.0) {
                $db->pdo()->prepare('DELETE FROM integration_metric_samples WHERE integration_id=:id AND metric=:metric')->execute(['id'=>$integrationId,'metric'=>$metric]);
            }
        }
        $last=$db->pdo()->prepare('SELECT sampled_at FROM integration_metric_samples WHERE integration_id=:id AND metric=:metric ORDER BY sampled_at DESC LIMIT 1');
        $last->execute(['id'=>$integrationId,'metric'=>$metric]);
        $lastAt=(int)($last->fetchColumn()?:0);
        if ($lastAt===0 || $now-$lastAt>=3) {
            $insert=$db->pdo()->prepare('INSERT INTO integration_metric_samples(integration_id,metric,sampled_at,value_a,value_b) VALUES(:id,:metric,:sampled,:a,:b)');
            $insert->execute(['id'=>$integrationId,'metric'=>$metric,'sampled'=>$now,'a'=>$a,'b'=>$b]);
            $prune=$db->pdo()->prepare('DELETE FROM integration_metric_samples WHERE integration_id=:id AND metric=:metric AND id NOT IN (SELECT id FROM integration_metric_samples WHERE integration_id=:id2 AND metric=:metric2 ORDER BY sampled_at DESC LIMIT 121)');
            $prune->execute(['id'=>$integrationId,'metric'=>$metric,'id2'=>$integrationId,'metric2'=>$metric]);
        }
    }
    return integration_metric_history($db,$integrationId,$type);
}

function widget_cache_read(Database $db, string $widgetId): array
{
    $stmt=$db->pdo()->prepare('SELECT data_json,fetched_at FROM widget_data_cache WHERE widget_id=:id');
    $stmt->execute(['id'=>$widgetId]);
    $row=$stmt->fetch();
    if(!is_array($row)) return ['cached'=>false,'fetched_at'=>0,'cache_age'=>null];
    $data=json_decode((string)$row['data_json'],true);
    if(!is_array($data)) $data=[];
    $fetched=(int)$row['fetched_at'];
    return $data + ['cached'=>true,'fetched_at'=>$fetched,'cache_age'=>$fetched>0?max(0,time()-$fetched):null];
}

/** Last known data of a widget whose service does not answer right now. */
function widget_cache_stale(Database $db, string $widgetId, \Throwable $error): array
{
    $cache=widget_cache_read($db,$widgetId);
    if(empty($cache['cached'])||empty($cache['kind'])) throw $error;
    return $cache + ['stale'=>true,'error'=>$error->getMessage()];
}

function widget_cache_write(Database $db, string $widgetId, array $data): array
{
    $now=time();
    $stmt=$db->pdo()->prepare('INSERT INTO widget_data_cache(widget_id,data_json,fetched_at) VALUES(:id,:data,:fetched) ON CONFLICT(widget_id) DO UPDATE SET data_json=excluded.data_json,fetched_at=excluded.fetched_at');
    $stmt->execute(['id'=>$widgetId,'data'=>json_encode($data,JSON_UNESCAPED_UNICODE|JSON_UNESCAPED_SLASHES),'fetched'=>$now]);
    return $data + ['cached'=>false,'fetched_at'=>$now,'cache_age'=>0];
}

function widget_data(array $ctx, string $id, bool $cachedOnly=false): array
{
    $db = $ctx['db']; $addons = $ctx['addons']; $integrations = $ctx['integrations'];
    $widget = null;
    foreach ($db->widgets() as $item) if ($item['id'] === $id) $widget = $item;
    if (!$widget) throw new RuntimeException('Widget not found.');
    $config = $widget['config'];
    switch ($widget['type']) {
        case 'app':
            $stmt = $db->pdo()->prepare('SELECT * FROM apps WHERE id=:id');
            $stmt->execute(['id' => (string)($config['app_id'] ?? '')]);
            return ['kind'=>'app','app'=>$stmt->fetch() ?: null];
        case 'app-group':
            $ids = is_array($config['app_ids'] ?? null) ? array_values(array_slice(array_unique(array_filter(array_map('strval',$config['app_ids']))),0,64)) : [];
            return ['kind'=>'app-group','apps'=>apps_by_ids($db,$ids),'title'=>(string)($widget['title'] ?: 'Apps')];
        case 'heading':
            return ['kind'=>'heading'];
        case 'clock':
            return ['kind'=>'clock','server_time'=>gmdate(DATE_ATOM)];
        case 'note':
            return ['kind'=>'note','text'=>(string)($config['text'] ?? '')];
        case 'integration-summary':
            $integrationId = (string)($config['integration_id'] ?? '');
            if ($integrationId === '') throw new RuntimeException('No integration selected.');
            $integration = null;
            foreach ($integrations->list() as $entry) if ($entry['id'] === $integrationId) $integration = $entry;
            if (!$integration) throw new RuntimeException('Integration not found.');
            if ($cachedOnly) return ['kind'=>'integration','integration'=>$integration] + integration_cache_payload($db,$integrationId,(string)$integration['type']);
            try {
                $snapshot=$integrations->snapshot($integrationId);
            } catch (\Throwable $e) {
                // Keep the last known values, but say that they are old.
                $old=integration_cache_payload($db,$integrationId,(string)$integration['type']);
                if (!$old['cached']) throw $e;
                return ['kind'=>'integration','integration'=>$integration] + $old + ['stale'=>true,'error'=>$e->getMessage()];
            }
            $history=$snapshot['fresh']
                ? persist_integration_widget_data($db,$integration,$snapshot['data'],$snapshot['fetched_at'])
                : integration_metric_history($db,$integrationId,(string)$integration['type']);
            return ['kind'=>'integration','integration'=>$integration,'summary'=>$snapshot['data'],'history'=>$history,'cached'=>false,'fetched_at'=>$snapshot['fetched_at'],'cache_age'=>max(0,time()-$snapshot['fetched_at'])];
        case 'automation-entities':
            $integrationId=trim((string)($config['integration_id']??''));
            $integration=$integrations->full($integrationId);
            if(!$integration||!in_array($integration['type'],['iobroker','nodered'],true))throw new RuntimeException('Automation integration not found.');
            if($cachedOnly)return widget_cache_read($db,$id);
            $ids=is_array($config['entity_ids']??null)?array_values(array_slice($config['entity_ids'],0,8)):[];
            if(!$ids)throw new RuntimeException('No data points selected.');
            try{$result=$integrations->execute($integrationId,'states:'.base64_encode(json_encode($ids,JSON_UNESCAPED_SLASHES)));}
            catch(\Throwable $e){return widget_cache_stale($db,$id,$e);}
            return widget_cache_write($db,$id,['kind'=>'automation','entities'=>$result['entities']??[], 'display'=>(string)($config['display']??'auto'),'show_icons'=>$config['show_icons']??true,'show_controls'=>$config['show_controls']??true]);
        case 'homeassistant-entities':
            $integrationId = trim((string)($config['integration_id'] ?? ''));
            if ($integrationId === '') throw new RuntimeException('No Home Assistant integration selected.');
            $integration = $integrations->full($integrationId);
            if (!$integration || (string)($integration['type'] ?? '') !== 'homeassistant') throw new RuntimeException('Home Assistant integration not found.');
            if ($cachedOnly) return widget_cache_read($db, $id);
            $entityIds = is_array($config['entity_ids'] ?? null) ? array_values(array_slice(array_unique(array_filter(array_map('strval',$config['entity_ids']))),0,8)) : [];
            if ($entityIds === []) throw new RuntimeException('No Home Assistant entities selected.');
            $mode='states:' . base64_encode(json_encode($entityIds,JSON_UNESCAPED_SLASHES));
            try{$result=$integrations->execute($integrationId,$mode);}
            catch(\Throwable $e){return widget_cache_stale($db,$id,$e);}
            $payload=[
                'kind'=>'homeassistant',
                'integration'=>array_diff_key($integration,['secret_enc'=>true,'_secrets'=>true,'config_json'=>true]),
                'entities'=>$result['entities'] ?? [],
                'display'=>(string)($config['display'] ?? 'tiles'),
                'show_icons'=>!array_key_exists('show_icons',$config) || (bool)$config['show_icons'],
                'show_controls'=>!array_key_exists('show_controls',$config) || (bool)$config['show_controls'],
            ];
            return widget_cache_write($db,$id,$payload);
        case 'value':
            if ($cachedOnly) return widget_cache_read($db, $id);
            try { $data = \PenguLab\Dashboard::value($ctx, $config); } catch (\Throwable $e) { return widget_cache_stale($db, $id, $e); }
            return widget_cache_write($db, $id, $data);
        case 'compare':
            // Every user gets the rows of the services that are released to them, so nothing is shared.
            return \PenguLab\Dashboard::compare($ctx, $config, $cachedOnly) + ['cached' => $cachedOnly, 'fetched_at' => time(), 'cache_age' => 0];
        case 'calendar':
        case 'weather':
            $cache = widget_cache_read($db, $id);
            if ($cachedOnly || (!empty($cache['cached']) && $cache['cache_age'] < 240)) return $cache;
            try { $data = $widget['type'] === 'calendar' ? \PenguLab\Dashboard::calendar($ctx, $config) : \PenguLab\Dashboard::weather($ctx, $config); }
            catch (\Throwable $e) { return widget_cache_stale($db, $id, $e); }
            return widget_cache_write($db, $id, $data);
        case 'camera':
            return ['kind'=>'camera'];
        case 'rss':
            if (!$addons->enabled('rss')) throw new RuntimeException('RSS package is not installed.');
            $url = clean_url((string)($config['feed_url'] ?? ''));
            $cache = widget_cache_read($db, $id);
            if ($cachedOnly || (!empty($cache['cached']) && $cache['cache_age'] < 240)) return $cache;
            try{$feed = (new FeedReader())->read($url, max(1,min(15,(int)($config['limit'] ?? 6))), (bool)($config['verify_tls'] ?? true));}
            catch(\Throwable $e){return widget_cache_stale($db,$id,$e);}
            return widget_cache_write($db, $id, ['kind'=>'rss'] + $feed);
        case 'penguops-health':
            if (!$addons->enabled('penguops')) throw new RuntimeException('PenguOps ist nicht installiert.');
            \PenguLab\OpsStore::ensure($db->pdo());
            return ['kind'=>'penguops'] + \PenguLab\OpsStore::report($ctx);
        case 'ipmanager-summary':
            if (!$addons->enabled('ipmanager')) throw new RuntimeException('IP Manager is not installed.');
            $networks = (int)$db->pdo()->query('SELECT COUNT(*) FROM ipm_networks')->fetchColumn();
            $devices = (int)$db->pdo()->query('SELECT COUNT(*) FROM ipm_devices')->fetchColumn();
            return ['kind'=>'ipmanager','networks'=>$networks,'devices'=>$devices];
        default:
            throw new RuntimeException('Widget data provider is not available.');
    }
}

function global_search(Database $db, $addons, $integrations, $auth, string $query): array
{
    $q = trim($query);
    if ($q === '') return [];
    $needle = '%' . str_replace(['%','_'], ['\\%','\\_'], $q) . '%';
    $items = [];
    $stmt = $db->pdo()->prepare("SELECT id,name,url,category,description FROM apps WHERE name LIKE :q ESCAPE '\\' OR url LIKE :q ESCAPE '\\' OR category LIKE :q ESCAPE '\\' OR description LIKE :q ESCAPE '\\' LIMIT 12");
    $stmt->execute(['q'=>$needle]);
    foreach ($stmt->fetchAll() as $row) $items[] = ['type'=>'app','title'=>$row['name'],'subtitle'=>$row['category'] ?: $row['url'],'url'=>$row['url'],'id'=>$row['id']];
    foreach ($integrations->list() as $row) {
        if (!$auth->canIntegration((string)$row['id'])) continue;
        if (stripos($row['name'].' '.$row['type'].' '.$row['base_url'], $q) !== false) $items[] = ['type'=>'integration','title'=>$row['name'],'subtitle'=>$row['type'],'id'=>$row['id']];
    }
    if ($addons->enabled('ipmanager') && $auth->canIpManager()) {
        $stmt = $db->pdo()->prepare("SELECT id,name,cidr,vlan FROM ipm_networks WHERE name LIKE :q ESCAPE '\\' OR cidr LIKE :q ESCAPE '\\' OR vlan LIKE :q ESCAPE '\\' LIMIT 8");
        $stmt->execute(['q'=>$needle]);
        foreach ($stmt->fetchAll() as $row) $items[] = ['type'=>'network','title'=>$row['name'],'subtitle'=>$row['cidr'] . ($row['vlan']!==''?' · VLAN '.$row['vlan']:''),'id'=>$row['id'],'addon'=>'ipmanager'];
        $stmt = $db->pdo()->prepare("SELECT id,hostname,ip,mac FROM ipm_devices WHERE hostname LIKE :q ESCAPE '\\' OR ip LIKE :q ESCAPE '\\' OR mac LIKE :q ESCAPE '\\' LIMIT 12");
        $stmt->execute(['q'=>$needle]);
        foreach ($stmt->fetchAll() as $row) $items[] = ['type'=>'device','title'=>$row['hostname'] ?: $row['ip'],'subtitle'=>$row['ip'] . ($row['mac']!==''?' · '.$row['mac']:''),'id'=>$row['id'],'addon'=>'ipmanager'];
    }
    return array_slice($items,0,25);
}

function export_data(array $ctx): array
{
    $db = $ctx['db'];
    $integrations = [];
    foreach ($ctx['integrations']->list() as $row) {
        unset($row['has_secrets']);
        $integrations[] = $row;
    }

    $enabledAddons = [];
    foreach ($ctx['addons']->all() as $addon) {
        if (!empty($addon['enabled'])) $enabledAddons[] = (string)$addon['id'];
    }

    $addonData = [];
    if ($ctx['addons']->enabled('ipmanager') && sqlite_table_exists($db, 'ipm_networks')) {
        $networks = $db->pdo()->query('SELECT * FROM ipm_networks ORDER BY name COLLATE NOCASE')->fetchAll();
        $devices = $db->pdo()->query('SELECT * FROM ipm_devices ORDER BY network_id, ip')->fetchAll();
        $addonData['ipmanager'] = ['networks' => $networks, 'devices' => $devices];
    }

    return [
        'format'=>'pengulab-2',
        'version'=>(string)($ctx['version'] ?? 'dev'),
        'exported_at'=>gmdate(DATE_ATOM),
        'settings'=>settings_payload($db),
        'apps'=>$db->apps(),
        'dashboards'=>$db->dashboards(),
        'widgets'=>$db->widgets(),
        'enabled_addons'=>$enabledAddons,
        'addon_data'=>$addonData,
        'integrations'=>$integrations,
        'note'=>'Credentials are intentionally excluded. Back up the complete data directory for a full restore.',
    ];
}

function import_data(array $ctx, mixed $data): void
{
    if (!is_array($data)) throw new RuntimeException('Invalid import file.');
    if (($data['format'] ?? '') !== 'pengulab-2') throw new RuntimeException('Unsupported import format.');

    $db = $ctx['db'];
    $addons = $ctx['addons'];
    $importVersion = trim((string)($data['version'] ?? ''));
    $normalizedImportVersion = preg_replace('/[^0-9.].*$/', '', $importVersion) ?: '0.0.0';
    $importGridScale = ($importVersion !== '' && version_compare($normalizedImportVersion, '2.6.0', '>=')) ? 1 : 4;
    $importColumnScale = ($importVersion !== '' && version_compare($normalizedImportVersion, '2.6.1', '>=')) ? 1 : 2;
    $importCanvasGlobal = (($data['settings']['layout_engine'] ?? '') === 'canvas8') || ($importVersion !== '' && version_compare($normalizedImportVersion, '2.7.0', '>='));

    foreach (($data['enabled_addons'] ?? []) as $addonId) {
        $addonId = trim((string)$addonId);
        if ($addonId !== '' && $addons->manifest($addonId)) {
            $addons->install($addonId);
        }
    }
    if (is_array($data['addon_data']['ipmanager'] ?? null) && $addons->manifest('ipmanager')) {
        $addons->install('ipmanager');
    }

    $db->transaction(function($pdo) use ($data,$db,$importGridScale,$importColumnScale,$importVersion,$normalizedImportVersion,$importCanvasGlobal): void {
        if (is_array($data['settings'] ?? null)) {
            if (is_string($data['settings']['theme'] ?? null)) $db->setSetting('theme', \PenguLab\Themes::clean(['theme' => $data['settings']['theme']])['theme']);
            foreach (['language','sidebar_compact','dashboard_title','layout_engine'] as $key) {
                if (array_key_exists($key, $data['settings'])) $db->setSetting($key, $data['settings'][$key]);
            }
        }
        $db->setSetting('layout_engine', $importCanvasGlobal ? 'canvas8' : 'legacy24');

        if (is_array($data['apps'] ?? null)) {
            $pdo->exec('DELETE FROM apps');
            foreach ($data['apps'] as $app) if (is_array($app)) save_app($db,$app);
        }

        if (is_array($data['widgets'] ?? null)) {
            $pdo->exec('DELETE FROM widgets');
            // Exports before 2.14 know only one page.
            $pages = [];
            if (is_array($data['dashboards'] ?? null)) foreach (array_slice($data['dashboards'], 0, 20) as $page) {
                $pageId = (string)($page['id'] ?? ''); $pageName = mb_substr(trim(strip_tags((string)($page['name'] ?? ''))), 0, 40);
                if (preg_match('/^[A-Za-z0-9-]{1,60}$/', $pageId) && $pageName !== '' && !isset($pages[$pageId])) $pages[$pageId] = [$pageName, !empty($page['admin_only']) ? 1 : 0, clean_cols($page['cols'] ?? 0), empty($page['compact']) ? 0 : 1];
            }
            if ($pages) {
                $pdo->exec('DELETE FROM dashboards');
                $insert = $pdo->prepare('INSERT INTO dashboards(id,name,is_default,created_at,position,admin_only,cols,compact) VALUES(?,?,?,?,?,?,?,?)');
                foreach (array_keys($pages) as $i => $pageId) $insert->execute([$pageId, $pages[$pageId][0], $i === 0 ? 1 : 0, gmdate(DATE_ATOM), $i, $pages[$pageId][1], $pages[$pageId][2], $pages[$pageId][3]]);
            }
            foreach ($data['widgets'] as $widget) {
                if (!is_array($widget)) continue;
                $id = trim((string)($widget['id'] ?? '')) ?: Database::uuid('widget');
                $now=gmdate(DATE_ATOM);
                $type=(string)($widget['type']??'');
                $importCanvas = $importCanvasGlobal;
                $rawW=(int)($widget['w']??($importCanvas?42:($importColumnScale===2?3:6)));
                $rawX=(int)($widget['x']??0);
                $rawH=(int)($widget['h']??($importCanvas?26:($importGridScale===4?2:8)));
                $rawY=(int)($widget['y']??0);
                if ($importCanvas) {
                    [$minW,$minH]=widget_min($type);
                    $w=max($minW,min(512,$rawW));$h=max($minH,min(512,$rawH));$x=max(0,min(512-$w,$rawX));$y=max(0,$rawY);
                } else {
                    $minW=in_array($type,['app','app-group','homeassistant-entities','automation-entities'],true)?2:4;
                    $w=max($minW,min(24,$rawW*$importColumnScale));$h=max(4,min(32,$rawH*$importGridScale));$x=max(0,min(24-$w,$rawX*$importColumnScale));$y=max(0,$rawY*$importGridScale);
                }
                $title=mb_substr(trim(strip_tags((string)($widget['title']??''))),0,100);
                $config=is_array($widget['config']??null)?$widget['config']:[];
                $stmt=$pdo->prepare('INSERT INTO widgets(id,dashboard_id,type,title,x,y,w,h,config_json,created_at,updated_at) VALUES(:id,:dashboard,:type,:title,:x,:y,:w,:h,:config,:created,:updated)');
                $stmt->execute(['id'=>$id,'dashboard'=>page_id($db,['dashboard'=>$widget['dashboard_id']??'']),'type'=>(string)($widget['type']??'note'),'title'=>$title,'x'=>$x,'y'=>$y,'w'=>$w,'h'=>$h,'config'=>json_encode($config,JSON_UNESCAPED_UNICODE|JSON_UNESCAPED_SLASHES),'created'=>$now,'updated'=>$now]);
            }
        }

        if (is_array($data['integrations'] ?? null)) {
            $pdo->exec('DELETE FROM integrations');
            $stmt=$pdo->prepare('INSERT INTO integrations(id,type,name,base_url,username,secret_enc,verify_tls,config_json,enabled,last_status,last_error,last_checked_at,created_at,updated_at) VALUES(:id,:type,:name,:base_url,:username,\'\',:verify_tls,:config_json,1,\'unknown\',\'Credentials must be re-entered after portable import.\',NULL,:created,:updated)');
            foreach ($data['integrations'] as $integration) {
                if (!is_array($integration)) continue;
                $id=trim((string)($integration['id']??'')) ?: Database::uuid('integration');
                $type=mb_substr(trim((string)($integration['type']??'')),0,80);
                $name=mb_substr(trim(strip_tags((string)($integration['name']??''))),0,100);
                if ($type==='' || $name==='') continue;
                $baseUrl=trim((string)($integration['base_url']??''));
                if ($baseUrl!=='' && !preg_match('~^https?://~i',$baseUrl)) continue;
                $username=mb_substr(trim((string)($integration['username']??'')),0,180);
                $config=is_array($integration['config']??null)?$integration['config']:[];
                $now=gmdate(DATE_ATOM);
                $stmt->execute(['id'=>$id,'type'=>$type,'name'=>$name,'base_url'=>$baseUrl,'username'=>$username,'verify_tls'=>!empty($integration['verify_tls'])?1:0,'config_json'=>json_encode($config,JSON_UNESCAPED_UNICODE|JSON_UNESCAPED_SLASHES),'created'=>$now,'updated'=>$now]);
            }
        }

        $ipm = $data['addon_data']['ipmanager'] ?? null;
        if (is_array($ipm) && sqlite_table_exists($db, 'ipm_networks')) {
            $pdo->exec('DELETE FROM ipm_devices');
            $pdo->exec('DELETE FROM ipm_networks');
            $netStmt=$pdo->prepare('INSERT INTO ipm_networks(id,name,cidr,vlan,gateway,dhcp_start,dhcp_end,dns_json,description,source,created_at,updated_at) VALUES(:id,:name,:cidr,:vlan,:gateway,:dhcp_start,:dhcp_end,:dns_json,:description,:source,:created,:updated)');
            foreach (($ipm['networks'] ?? []) as $network) {
                if (!is_array($network)) continue;
                $id=trim((string)($network['id']??'')) ?: Database::uuid('net');
                $cidr=trim((string)($network['cidr']??''));
                if ($cidr==='' || trim((string)($network['name']??''))==='') continue;
                $now=gmdate(DATE_ATOM);
                $netStmt->execute([
                    'id'=>$id,'name'=>mb_substr(trim(strip_tags((string)$network['name'])),0,100),'cidr'=>$cidr,
                    'vlan'=>mb_substr((string)($network['vlan']??''),0,20),'gateway'=>(string)($network['gateway']??''),
                    'dhcp_start'=>(string)($network['dhcp_start']??''),'dhcp_end'=>(string)($network['dhcp_end']??''),
                    'dns_json'=>is_string($network['dns_json']??null)?$network['dns_json']:json_encode($network['dns']??[],JSON_UNESCAPED_SLASHES),
                    'description'=>mb_substr(trim(strip_tags((string)($network['description']??''))),0,500),'source'=>(string)($network['source']??'import'),
                    'created'=>(string)($network['created_at']??$now),'updated'=>$now,
                ]);
            }
            $devStmt=$pdo->prepare('INSERT INTO ipm_devices(id,network_id,hostname,ip,mac,type,description,source,created_at,updated_at) VALUES(:id,:network_id,:hostname,:ip,:mac,:type,:description,:source,:created,:updated)');
            foreach (($ipm['devices'] ?? []) as $device) {
                if (!is_array($device)) continue;
                $networkId=trim((string)($device['network_id']??''));
                $ip=trim((string)($device['ip']??''));
                if ($networkId==='' || !filter_var($ip,FILTER_VALIDATE_IP,FILTER_FLAG_IPV4)) continue;
                $now=gmdate(DATE_ATOM);
                try {
                    $devStmt->execute([
                        'id'=>trim((string)($device['id']??'')) ?: Database::uuid('device'),'network_id'=>$networkId,
                        'hostname'=>mb_substr(trim(strip_tags((string)($device['hostname']??''))),0,120),'ip'=>$ip,
                        'mac'=>mb_substr(trim((string)($device['mac']??'')),0,32),'type'=>(string)($device['type']??'static'),
                        'description'=>mb_substr(trim(strip_tags((string)($device['description']??''))),0,500),'source'=>(string)($device['source']??'import'),
                        'created'=>(string)($device['created_at']??$now),'updated'=>$now,
                    ]);
                } catch (\PDOException) {
                    // Ignore orphaned/duplicate imported device records instead of aborting the complete import.
                }
            }
        }
    });
}

function sqlite_table_exists(Database $db, string $table): bool
{
    $stmt=$db->pdo()->prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name=:name LIMIT 1");
    $stmt->execute(['name'=>$table]);
    return $stmt->fetchColumn() !== false;
}

