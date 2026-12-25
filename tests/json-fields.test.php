<?php
declare(strict_types=1);
if(PHP_SAPI!=='cli'){http_response_code(404);exit;}
require __DIR__.'/../src/JsonFields.php';
use PenguLab\JsonFields;
function check(bool $ok,string $label):void{if(!$ok)throw new RuntimeException($label);}
$doc=['days'=>1,'totals'=>['success_percent'=>98.2357,'sample_count'=>1247,'flag'=>false],'domains'=>[['domain'=>'a.org','current_state'=>'available'],['domain'=>'b.org','current_state'=>'down']],'x.y'=>['z'=>5]];
foreach(['totals.success_percent'=>98.2357,'$.totals.flag'=>false,'domains[1].current_state'=>'down','domains[domain=b.org].current_state'=>'down','["x.y"].z'=>5] as $path=>$want)check(JsonFields::get($doc,$path)===[true,$want],$path);
foreach(['totals.nope','domains[9].domain','domains[domain=c.org].domain','a..b','[',''] as $path)check(JsonFields::get($doc,$path)[0]===false,'missing: '.$path);
$template=json_decode(file_get_contents(__DIR__.'/../addons/generic-api/manifest.json'),true)['integration']['templates'][0];
$fields=JsonFields::clean(['json_fields'=>$template['fields'],'json_link'=>'https://example.org/demo'])['json_fields'];
$out=JsonFields::map($doc,$fields);check($out[0]['value']===98.2357&&$out[0]['unit']==='%'&&$out[1]['value']===1247,'SiteWatcher template');
$empty=$doc;$empty['totals']=['success_percent'=>0,'sample_count'=>0];
check(array_column(JsonFields::map($empty,$fields),'known')===[false,false],'a window without samples is unknown, not 0 %');
$null=$doc;$null['totals']['success_percent']=null;check(JsonFields::map($null,$fields)[0]['known']===false,'null is unknown');
check(JsonFields::map($doc,[['label'=>'f','path'=>'totals.flag']])[0]['known']===true,'false is a value');
foreach([['json_link'=>'javascript:alert(1)'],['json_fields'=>[['path'=>'a..b']]]] as $bad){$thrown=false;try{JsonFields::clean($bad);}catch(RuntimeException $e){$thrown=true;}check($thrown,'rejects '.json_encode($bad));}
foreach(JsonFields::flatten($doc) as $row)check(JsonFields::get($doc,$row['path'])===[true,$row['value']],'offered path resolves: '.$row['path']);
echo "JSON field tests passed (paths, list search, SiteWatcher template, unknown values, validation, preview).\n";
