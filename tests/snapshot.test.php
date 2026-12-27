<?php
declare(strict_types=1);
if(PHP_SAPI!=='cli'){http_response_code(404);exit;}
// Runs widget_data() from api.php against a counting HTTP service.
$root=dirname(__DIR__);
spl_autoload_register(static function($class)use($root){if(str_starts_with($class,'PenguLab\\'))require_once $root.'/src/'.substr($class,9).'.php';});
$source=file_get_contents($root.'/api.php');
eval('use PenguLab\\Database; use PenguLab\\FeedReader; use PenguLab\\Favicon; use PenguLab\\HttpClient; use PenguLab\\IntegrationManager; '.substr($source,strpos($source,'function json_response(')));
function check(bool $ok,string $label):void{if(!$ok)throw new RuntimeException($label);}
if(!extension_loaded('sodium')){echo "Snapshot tests skipped: sodium unavailable.\n";exit;}
$dir=sys_get_temp_dir().'/pengulab-snapshot-'.bin2hex(random_bytes(4));mkdir($dir.'/www',0770,true);putenv('PENGULAB_DATA_DIR='.$dir);
file_put_contents($dir.'/www/index.php','<?php $f=__DIR__."/n";if(is_file(__DIR__."/down")){http_response_code(503);file_put_contents(__DIR__."/fails",(int)@file_get_contents(__DIR__."/fails")+1);exit;}$n=(int)@file_get_contents($f)+1;file_put_contents($f,$n);header("Content-Type: application/json");echo json_encode(["counter"=>$n]);');
$port=random_int(20000,40000);$server=proc_open([PHP_BINARY,'-S',"127.0.0.1:$port",'-t',$dir.'/www'],[1=>['file','/dev/null','w'],2=>['file','/dev/null','w']],$pipes);
register_shutdown_function(static function()use($server){proc_terminate($server);});
for($i=0;$i<50&&!@fsockopen('127.0.0.1',$port);$i++)usleep(100000);
$db=new PenguLab\Database($dir,$root);$addons=new PenguLab\AddonManager($db,$root.'/addons',$dir.'/addons');$addons->install('generic-api');
$manager=new PenguLab\IntegrationManager($db,$addons,new PenguLab\Secrets($dir));
$id=$manager->save(['type'=>'generic-api','name'=>'Counter','base_url'=>"http://127.0.0.1:$port/",'config'=>['refresh_interval'=>'5']])['id'];
$ctx=['db'=>$db,'addons'=>$addons,'integrations'=>$manager];
$widget=create_widget($ctx,['type'=>'integration-summary','config'=>['integration_id'=>$id],'w'=>24,'h'=>12]);
$read=static fn(bool $cached=false):array=>widget_data($ctx,$widget['id'],$cached);
$value=static fn(array $d):int=>(int)$d['summary']['values']['counter'];
$first=$read();check($value($first)===1,'first fetch');check($value($read())===1,'requests in quick succession share one fetch');
// Up to 2.11 every read renewed the timestamp, so an open dashboard never saw a new value.
for($i=0;$i<5;$i++){sleep(1);$last=$read();}
check($value($last)>1,'polling faster than the lifetime must still deliver new values');
touch($dir.'/www/down');sleep(4);
$stale=$read();check(($stale['stale']??false)===true&&$value($stale)>=1&&str_contains($stale['error'],'503'),'outage: last values, marked as stale');
$read();$read();check((int)file_get_contents($dir.'/www/fails')===1,'a failing service is not asked again by every request');
unlink($dir.'/www/down');sleep(4);$back=$read();check(empty($back['stale'])&&$value($back)>$value($stale),'recovers by itself');
$new=$manager->save(['type'=>'generic-api','name'=>'Never seen','base_url'=>"http://127.0.0.1:1/"])['id'];
$w2=create_widget($ctx,['type'=>'integration-summary','config'=>['integration_id'=>$new],'w'=>24,'h'=>12]);
$thrown=false;try{widget_data($ctx,$w2['id']);}catch(RuntimeException $e){$thrown=true;}check($thrown,'no invented data for a service that never answered');
// An unread cursor used to turn the next write into "database is locked".
$pdo=$db->pdo();$q=$pdo->prepare('SELECT * FROM settings');$q->execute();$q->fetch();
(new PDO('sqlite:'.$dir.'/pengulab.sqlite'))->exec("INSERT OR REPLACE INTO settings VALUES('probe','1')");
$db->setSetting('probe2',1);check($db->setting('probe2')===1,'write after a partial read');
check($manager->refreshSeconds(['type'=>'generic-api','config'=>[]])===30&&$manager->refreshSeconds(['type'=>'generic-api','config'=>['refresh_interval'=>'9999']])===300,'refresh interval default and bounds');
echo "Snapshot tests passed (sharing, fresh values, outage, back-off, recovery, database lock).\n";
