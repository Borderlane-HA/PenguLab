<?php
declare(strict_types=1);
namespace PenguLab {
    // Behaves like the 8.0 API: problem.get returns problems of disabled triggers, trigger.get(monitored) does not.
    final class HttpClient {
        public array $calls=[];public array $deny=[];public string $version='8.0.0';public bool $expired=false;
        public function request(string $method,string $url,array $options=[]):array {
            $r=json_decode((string)$options['body'],true);$this->calls[]=['url'=>$url,'header'=>$options['headers']['Authorization']??null]+$r;
            $p=static fn(int $id,int $trigger,int $severity,array $x=[])=>$x+['eventid'=>(string)$id,'objectid'=>(string)$trigger,'name'=>"P$id",'severity'=>(string)$severity,'clock'=>(string)(1000+$id),'acknowledged'=>'0','suppressed'=>'0'];
            $error=null;$result=null;
            if($this->expired&&$r['method']!=='apiinfo.version')$error='API token expired.';
            elseif(in_array($r['method'],$this->deny,true))$error='No permissions to call "'.$r['method'].'".';
            else $result=match($r['method']){
                'apiinfo.version'=>$this->version,
                'host.get'=>[['hostid'=>'1','name'=>'a','status'=>'0','maintenance_status'=>'1','active_available'=>'1','interfaces'=>[]],['hostid'=>'2','name'=>'b','status'=>'0','maintenance_status'=>'0','active_available'=>'0','interfaces'=>[['available'=>'2']]],['hostid'=>'3','name'=>'c','status'=>'1','maintenance_status'=>'0','active_available'=>'0','interfaces'=>[['available'=>'2']]]],
                'problem.get'=>[$p(9,1,2),$p(8,2,5),$p(7,3,3,['acknowledged'=>'1']),$p(6,4,4,['suppressed'=>'1']),$p(5,50,4),$p(4,51,4)],
                'trigger.get'=>array_values(array_map(static fn($t)=>['triggerid'=>$t,'hosts'=>[['hostid'=>'1','name'=>"host$t"]]],array_filter($r['params']['triggerids'],static fn($t)=>(int)$t<50))),
            };
            return ['status'=>200,'json'=>$error?['jsonrpc'=>'2.0','error'=>['code'=>-32500,'message'=>'Application error.','data'=>$error],'id'=>$r['id']]:['jsonrpc'=>'2.0','result'=>$result,'id'=>$r['id']]];
        }
    }
}
namespace {
    if(PHP_SAPI!=='cli'){http_response_code(404);exit;}
    function check(bool $ok,string $label):void{if(!$ok)throw new \RuntimeException($label);}
    $connector=require __DIR__.'/../addons/zabbix/connector.php';
    $run=static function(array $config=[],?callable $setup=null)use($connector){$http=new \PenguLab\HttpClient();if($setup)$setup($http);return [$connector(['base_url'=>'https://zabbix.test/zabbix/api_jsonrpc.php','verify_tls'=>true,'_secrets'=>['api_token'=>'tok'],'config'=>$config],$http),$http];};

    [$s,$http]=$run();
    check($s['problems_total']===3,'disabled triggers and suppressed problems are not counted');
    check($s['problems_high']===1&&$s['problems_suppressed']===1&&$s['problems_acknowledged']===1,'severity, suppressed and acknowledged counters');
    check(array_column($s['recent_problems'],'severity')===[5,3,2],'most severe first');
    check($s['recent_problems'][0]['host']==='host2','host name');
    check($s['recent_problems'][0]['url']==='https://zabbix.test/zabbix/zabbix.php?action=problem.view&filter_set=1&triggerids%5B%5D=2','link to the problem');
    check($s['hosts_monitored']===2&&$s['hosts_disabled']===1&&$s['hosts_maintenance']===1&&$s['hosts_unreachable']===1,'host counters ignore disabled hosts');
    check($http->calls[0]['url']==='https://zabbix.test/zabbix/api_jsonrpc.php'&&$http->calls[0]['header']===null,'version is requested without authorization');
    check($http->calls[1]['header']==='Bearer tok'&&!isset($http->calls[1]['auth']),'bearer header, no auth member (removed in 7.2)');
    $trigger=array_values(array_filter($http->calls,static fn($c)=>$c['method']==='trigger.get'))[0];
    check($trigger['params']['monitored']===true&&$trigger['params']['skipDependent']===true,'same filter as Monitoring > Problems');

    [$s]=$run(['problem_sort'=>'newest','show_suppressed'=>true,'show_acknowledged'=>false,'recent_problem_limit'=>'2']);
    check(array_column($s['recent_problems'],'name')===['P9','P8']&&$s['problems_total']===3,'options: newest, suppressed shown, acknowledged hidden, limit');
    [$s]=$run(['min_severity'=>'4']);check($s['problems_total']===1,'minimum severity');
    [$s]=$run([],static function($h){$h->deny=['trigger.get'];});check($s['problems_filtered']===false&&$s['problems_total']===5,'missing trigger.get permission is reported, not hidden');
    $message='';try{$run([],static function($h){$h->expired=true;});}catch(\RuntimeException $e){$message=$e->getMessage();}
    check($message==='Zabbix authentication failed. Check the API token.','expired token');
    [,$http]=$run([],static function($h){$h->version='6.0.30';});
    check($http->calls[1]['header']===null&&$http->calls[1]['auth']==='tok','auth member before 6.4');
    $problem=array_values(array_filter($http->calls,static fn($c)=>$c['method']==='problem.get'))[0];check(!isset($problem['params']['symptom']),'no symptom parameter before 6.4');
    echo "Zabbix tests passed (frontend filter, counters, sorting, links, options, permissions, expired token, 6.0).\n";
}
