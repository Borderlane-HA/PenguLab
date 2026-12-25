// Starts the real server command of the Docker image and checks what is reachable from outside.
const {spawn}=require('child_process'),fs=require('fs'),os=require('os'),path=require('path'),assert=require('assert/strict');
const root=path.resolve(__dirname,'..'),port=20000+Math.floor(Math.random()*20000),base=`http://127.0.0.1:${port}`;
// Data below the document root, exactly as in the container.
const app=fs.mkdtempSync(path.join(os.tmpdir(),'pengulab-router-'));
fs.cpSync(root,app,{recursive:true,filter:f=>!/[\\/](\.git|data|node_modules)$/.test(f)});
const server=spawn('php',['-S',`127.0.0.1:${port}`,'-t',app,app+'/router.php'],{stdio:'ignore',env:{...process.env,PENGULAB_DATA_DIR:app+'/data'}});
const get=(url,o={})=>fetch(base+url,{redirect:'manual',...o});
(async()=>{
 for(let i=0;i<50;i++){try{await get('/');break;}catch{await new Promise(r=>setTimeout(r,100));}}
 const login=await get('/');assert.equal(login.status,200);const html=await login.text();assert.match(html,/pengulab_login/);
 assert.ok(fs.existsSync(app+'/data/secret.key')&&fs.existsSync(app+'/data/pengulab.sqlite'),'data directory in use');
 for(const url of ['/data/secret.key','/data/pengulab.sqlite','/data/pengulab.sqlite-wal','/data','/assets/../data/secret.key','/assets/%2e%2e/data/secret.key','/assets/..%2fdata/secret.key','//data/secret.key','/legacy/api-1.x.php','/legacy/index-1.x.php','/src/Auth.php','/addons/zabbix/connector.php','/addons/zabbix/manifest.json','/addons/ipmanager/api.php','/bin/penguops-worker.php','/tests/lint.php','/router.php','/bootstrap.php','/index.php/data/secret.key','/VERSION','/lang/en.json','/apps.json','/.htaccess','/scripts/pengulabctl']){
  const r=await get(url);assert.equal(r.status,404,url);assert.equal(await r.text(),'Not found',url);
 }
 // Uploaded packages: assets only.
 fs.mkdirSync(app+'/data/addons/demo/assets',{recursive:true});fs.writeFileSync(app+'/data/addons/demo/assets/x.js','1');fs.writeFileSync(app+'/data/addons/demo/connector.php','<?php echo 1;');
 assert.equal((await get('/data/addons/demo/assets/x.js')).status,200);
 for(const url of ['/data/addons/demo/connector.php','/data/addons/demo/assets/../connector.php','/data/addons/demo/assets/../../../secret.key'])assert.equal((await get(url)).status,404,url);
 for(const [url,type] of [['/assets/js/app.js?v=1','text/javascript'],['/assets/css/app.css','text/css'],['/assets/img/pengulab-logo.png','image/png'],['/favicon.png','image/png'],['/addons/penguops/assets/ops.js','text/javascript']]){
  const r=await get(url);assert.equal(r.status,200,url);assert.ok(r.headers.get('content-type').startsWith(type),url);assert.equal(r.headers.get('x-content-type-options'),'nosniff');
  assert.equal(Buffer.from(await r.arrayBuffer()).length,fs.statSync(root+url.split('?')[0]).size,url+' complete');
 }
 const js=await get('/assets/js/app.js?v=1');assert.equal(js.headers.get('content-encoding'),'gzip');assert.match(js.headers.get('cache-control'),/immutable/);
 assert.equal((await get('/assets/css/app.css',{headers:{'If-None-Match':(await get('/assets/css/app.css')).headers.get('etag')}})).status,304);
 assert.equal((await get('/api.php?route=bootstrap')).status,401);
 // Login throttling: five free attempts, then the correct password has to wait as well.
 let cookie=login.headers.getSetCookie().map(c=>c.split(';')[0]).join('; ');const csrf=html.match(/name="csrf" value="([^"]+)"/)[1];
 const attempt=(password,username='admin')=>get('/',{method:'POST',headers:{Cookie:cookie,'Content-Type':'application/x-www-form-urlencoded'},body:new URLSearchParams({pengulab_login:'1',csrf,username,password})});
 for(let i=0;i<5;i++)assert.equal((await attempt('wrong','other')).status,200);
 const blocked=await attempt('wrong','other');assert.equal(blocked.status,429);assert.ok(Number(blocked.headers.get('retry-after'))>0);
 assert.equal((await attempt('admin')).status,302,'other accounts are not affected');
 console.log('Router tests passed (data directory, legacy and source files closed; assets, gzip, caching, login throttling).');
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>{server.kill();fs.rmSync(app,{recursive:true,force:true});});
