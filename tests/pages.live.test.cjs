// Real server and browser: pages, tidy, info buttons, themes with background, app status, installable app.
const {chromium}=require('playwright'),{spawn,spawnSync}=require('child_process'),http=require('http'),fs=require('fs'),os=require('os'),path=require('path'),assert=require('assert/strict');
const root=path.resolve(__dirname,'..'),port=20000+Math.floor(Math.random()*20000),base=`http://127.0.0.1:${port}/`;
const data=fs.mkdtempSync(path.join(os.tmpdir(),'pengulab-pages-')),env={...process.env,PENGULAB_DATA_DIR:data,PHP_CLI_SERVER_WORKERS:'4'};
const server=spawn('php',['-S',`127.0.0.1:${port}`,'-t',root,root+'/router.php'],{stdio:'ignore',env});
let answer=200;const app=http.createServer((q,r)=>{assert.equal(q.headers.authorization,undefined);r.statusCode=answer;r.end('x');});
const php=code=>{const r=spawnSync('php',['-r',`$p=new PDO('sqlite:${data}/pengulab.sqlite');$p->setAttribute(3,2);${code}`],{encoding:'utf8'});assert.equal(r.status,0,r.stdout+r.stderr);return r.stdout;};
(async()=>{
 await new Promise(r=>app.listen(0,'127.0.0.1',r));const appUrl=`http://127.0.0.1:${app.address().port}/`;
 for(let i=0;i<50;i++){try{await fetch(base);break;}catch{await new Promise(r=>setTimeout(r,100));}}
 const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_EXECUTABLE?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{}),args:['--no-sandbox','--disable-gpu','--no-proxy-server']});
 const login=async(name,password)=>{
  const context=await browser.newContext({viewport:{width:1440,height:1000},locale:'de-DE'}),page=await context.newPage(),errors=[];page.on('pageerror',e=>errors.push(e.message));
  await page.goto(base);await page.fill('[name=username]',name);await page.fill('[name=password]',password);await page.click('.login-button');await page.waitForFunction(()=>window.PENGULAB&&!document.querySelector('.boot-loader'));
  const api=(route,body,form)=>page.evaluate(async([route,body,form])=>{const o={headers:{'X-PenguLab-CSRF':PENGULAB.csrf}};if(form){o.method='POST';o.body=new FormData();if(form!=='remove')o.body.append('image',new Blob([Uint8Array.from(form)]),'x.png');}else if(body){o.method='POST';o.body=JSON.stringify(body);o.headers['Content-Type']='application/json';}const r=await fetch('api.php?route='+route,o);return {status:r.status,...await r.json().catch(()=>({}))};},[route,body,form]);
  return {context,page,errors,api};
 };
 const {context,page,errors,api}=await login('admin','admin');
 try{
 // ---- Pages
 // A fresh installation still uses the coarse grid: adding a page converts it first.
 await page.click('#managePagesBtn');await page.fill('#pageName','Netzwerk');await page.click('#savePage');await page.waitForSelector('.page-tabs a.active:has-text("Netzwerk")');
 let boot=await api('bootstrap');const [first,second]=boot.dashboards;assert.equal(boot.dashboards.length,2);assert.match(page.url(),new RegExp('#dashboard/'+second.id));
 const saved=await api('apps/save',{name:'Router',url:appUrl,add_to_dashboard:true,dashboard:second.id});assert.equal(saved.status,200,saved.error);
 const router=saved.widgets.find(w=>w.dashboard_id===second.id);assert.equal(router.type,'app');
 assert.equal((await api('widgets/create',{type:'heading',title:'Server',dashboard:second.id,w:40,h:5})).status,200);
 const count=async()=>{await page.reload();await page.waitForSelector('.page-tabs');return page.locator('.widget').count();};assert.equal(await count(),2,'the page shows its own tiles only');
 const clock=(await api('widgets/create',{type:'clock',dashboard:first.id})).widgets.find(w=>w.type==='clock'&&w.dashboard_id===first.id);await api('widgets/move',{id:clock.id,dashboard:second.id});assert.equal(await count(),3);
 boot=await api('bootstrap');const rows=boot.widgets.filter(w=>w.dashboard_id===second.id);for(const a of rows)for(const b of rows)if(a!==b)assert.ok(a.x+a.w<=b.x||b.x+b.w<=a.x||a.y+a.h<=b.y||b.y+b.h<=a.y,'moved tiles never overlap');
 // Reserved for administrators
 await api('users/save',{username:'anna',password:'geheim123',role:'user',permissions:{integrations:[],ipmanager:false}});
 assert.equal((await api('dashboards/save',{id:second.id,name:'Netzwerk',admin_only:true})).status,200);
 assert.equal((await api('dashboards/save',{id:first.id,name:'Übersicht',admin_only:true})).status,422,'one page stays visible to everybody');
 const anna=await login('anna','geheim123'),seen=await anna.api('bootstrap');
 assert.deepEqual(seen.dashboards.map(d=>d.id),[first.id]);assert.ok(seen.widgets.every(w=>w.dashboard_id===first.id));
 assert.equal((await anna.api('widgets/data&id='+clock.id)).status,403);assert.equal((await anna.api('dashboards/save',{name:'x'})).status,403);assert.equal(await anna.page.locator('#editLayoutBtn,#managePagesBtn').count(),0);
 // Order, export, delete, import
 await api('dashboards/save',{id:second.id,name:'Netzwerk',admin_only:false});assert.equal((await api('dashboards/save',{order:[second.id]})).status,422);
 assert.deepEqual((await api('dashboards/save',{order:[second.id,first.id]})).dashboards.map(d=>d.id),[second.id,first.id]);
 const dump=await page.evaluate(async()=>(await fetch('api.php?route=export')).json());
 assert.equal((await api('dashboards/delete',{id:second.id})).dashboards.length,1);assert.equal((await api('dashboards/delete',{id:first.id})).status,422);
 const back=await api('import',{data:dump.data});assert.equal(back.status,200,back.error);boot=await api('bootstrap');assert.equal(boot.dashboards.length,2);assert.equal(boot.widgets.filter(w=>w.dashboard_id===second.id).length,3);

 // ---- Tidy and undo in the editor
 await page.goto(base+'#dashboard/'+second.id);await page.reload();await page.click('#editLayoutBtn');
 const boxes=()=>page.$$eval('.widget',x=>x.map(e=>[e.dataset.widgetId,...['--cx','--cy','--cw','--ch'].map(k=>e.style.getPropertyValue(k))].join()).sort());
 const box=await page.locator(`[data-widget-id="${clock.id}"]`).boundingBox(),mx=box.x+box.width/2,my=box.y+box.height/2;
 await page.mouse.move(mx,my);await page.mouse.down();await page.mouse.move(mx+330,my+190,{steps:12});await page.mouse.up();const moved=await boxes();
 assert.ok(await page.locator('#undoLayoutBtn').isEnabled(),'a moved tile can be undone');
 await page.click('#tidyLayoutBtn');assert.notDeepEqual(await boxes(),moved);await page.keyboard.press('Control+z');assert.deepEqual(await boxes(),moved,'undo restores the layout');await page.click('#cancelLayoutBtn');

 // ---- Forms start empty and explain themselves
 await page.goto(base+'#apps');await page.locator('button:has-text("+ App")').first().click();
 assert.deepEqual(await page.$$eval('.modal input:not([type=hidden]),.modal textarea',x=>x.map(e=>e.value+(e.placeholder||'')).join('')),'','no sample values in the fields');
 const info=page.locator('.modal .info-btn').nth(1);await info.hover();await page.waitForSelector('.info-tip');assert.match(await page.locator('.info-tip').innerText(),/Beispiel[\s\S]*http:/);
 await page.mouse.move(5,5);await page.waitForSelector('.info-tip',{state:'detached'});await info.click();await page.mouse.move(5,5);await page.waitForTimeout(350);assert.equal(await page.locator('.info-tip').count(),1,'a click keeps it open');
 await page.keyboard.press('Escape');assert.equal(await page.locator('.info-tip').count(),0);assert.equal(await page.locator('.modal').count(),1,'Escape closes the help only');
 await page.click('label:has-text("Name")',{position:{x:4,y:4}});assert.equal(await page.evaluate(()=>document.activeElement.id),'appName','labels lead to their field');await page.click('.modal-close');
 for(const f of fs.readdirSync(root+'/addons')){const m=JSON.parse(fs.readFileSync(`${root}/addons/${f}/manifest.json`)).integration;for(const x of m?.fields||[]){assert.ok(x.key==='verify_tls'||x.help,`${f}.${x.key} is explained`);assert.equal(x.placeholder,undefined);}}

 // ---- Themes and background
 const png=[...Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==','base64')];
 assert.equal((await api('look/background',null,[60,63,112,104,112])).status,422,'pictures only');
 const look=(await api('look/background',null,png)).look;assert.match(look.background.file,/^[0-9a-f]{16}-[0-9a-f]+\.png$/);assert.ok(fs.existsSync(`${data}/backgrounds/${look.background.file}`));
 const wrong=(await api('look/save',{theme:'nord',background:{file:'../secret.key',blur:9999,brightness:40},custom:{bg:'red;}',radius:-4}})).look;
 assert.equal(wrong.background.file,look.background.file);assert.equal(wrong.background.blur,40);assert.equal(wrong.custom.bg,'#0e1118');assert.equal(wrong.custom.radius,0);
 assert.equal((await fetch(base+'api.php?route=background')).status,401);assert.equal((await anna.api('background')).status,404,'pictures are private');assert.equal((await fetch(base+'data/backgrounds/'+look.background.file)).status,404);
 const pictures=[];page.on('response',r=>/route=background/.test(r.url())&&pictures.push(r.status()));await page.goto(base+'#dashboard');await page.reload();await page.waitForSelector('.widget');
 assert.equal(await page.evaluate(()=>PenguTheme.look.theme),'nord');assert.ok(await page.evaluate(()=>document.documentElement.classList.contains('has-bg')));await page.waitForTimeout(300);assert.deepEqual([...new Set(pictures)],[200],'picture loads');
 await api('look/share',{});await anna.page.reload();await anna.page.waitForSelector('#themeButton');assert.equal(await anna.page.evaluate(()=>PenguTheme.look.theme),'nord','default for everybody without an own choice');
 await anna.page.click('#themeButton');await anna.page.click('[data-theme-id=terminal]');await anna.page.waitForTimeout(700);await anna.page.reload();await anna.page.waitForSelector('#themeButton');assert.equal(await anna.page.evaluate(()=>PenguTheme.look.theme),'terminal');
 assert.equal((await api('look/background',null,'remove')).look.background.file,'');assert.ok(!fs.existsSync(`${data}/backgrounds/${look.background.file}`));
 // Settings: every control changes the page at once
 await page.goto(base+'#settings');await page.waitForSelector('#lookCard [data-hex=primary]');await page.fill('[data-hex=primary]','#ff8800');assert.equal(await page.evaluate(()=>getComputedStyle(document.documentElement).getPropertyValue('--primary').trim()),'#ff8800');
 await page.fill('[data-hex=text]','#20242c');await page.waitForSelector('#lookCard .look-warning:not([hidden])');

 // ---- App status: one failure is ignored, the second one counts
 const worker=()=>new Promise((ok,bad)=>spawn('php',[root+'/bin/penguops-worker.php','--once'],{env,stdio:'ignore'}).on('exit',c=>c?bad(Error('worker '+c)):ok())),later=()=>php(`$p->exec('UPDATE app_status SET checked_at=checked_at-70,since=since-70');`);
 const id=(await api('bootstrap')).apps.find(a=>a.name==='Router').id,status=async()=>(await api('apps/status')).status[id];
 await worker();assert.equal((await status()).ok,true);answer=503;later();await worker();assert.equal((await status()).ok,true);later();await worker();const down=await status();assert.equal(down.ok,false);assert.equal(down.error,'HTTP 503');
 await page.goto(base+'#dashboard');await page.reload();await page.waitForSelector('.app-dot.off');assert.match(await page.locator('.app-dot.off').first().getAttribute('title'),/Nicht erreichbar seit/);assert.match(await page.locator('#healthText').innerText(),/^1 Hinweis$/);
 answer=200;later();await worker();assert.equal((await status()).ok,true);
 await api('apps/save',{id,name:'Router',url:appUrl,monitor:false});await worker();assert.equal(await status(),undefined);

 // ---- Installable, and a page of its own when the server is away
 const manifest=await (await fetch(base+'manifest.webmanifest')).json();for(const icon of manifest.icons)assert.equal((await fetch(base+icon.src)).status,200);
 await page.evaluate(()=>navigator.serviceWorker.ready);await page.reload();await page.waitForSelector('.widget');
 const cached=await page.evaluate(async()=>{const out=[];for(const k of await caches.keys())for(const r of await (await caches.open(k)).keys())out.push(new URL(r.url).pathname+new URL(r.url).search);return out;});
 assert.ok(cached.some(u=>u.includes('app.js?v=')));assert.ok(cached.every(u=>u==='/offline.html'||/^\/(addons\/[a-z]+\/)?assets\/.*\?v=/.test(u)),'nothing personal is stored: '+cached);
 // Full screen
 await page.goto(base+'?kiosk=1');await page.waitForSelector('.kiosk-exit');await page.setViewportSize({width:800,height:600});await page.waitForTimeout(200);assert.ok(await page.evaluate(()=>[...document.querySelectorAll('.widget')].every(e=>e.getBoundingClientRect().right<=innerWidth+1)),'fits the tablet');await page.setViewportSize({width:1440,height:1000});assert.ok(!await page.locator('.sidebar').isVisible());await page.mouse.move(200,200);await page.click('.kiosk-exit button');assert.ok(await page.locator('.sidebar').isVisible());assert.doesNotMatch(page.url(),/kiosk/);
 server.kill();await new Promise(r=>server.on('exit',r));spawnSync('sleep',['0.4']);
 await page.goto(base).catch(()=>{});assert.match(await page.locator('h1').innerText(),/nicht erreichbar/);
 assert.deepEqual(errors.concat(anna.errors),[]);
 console.log('Page tests passed (pages and permissions, export/import, tidy and undo, info buttons, themes and background, app status, offline page, full screen).');
 }catch(e){await page.screenshot({path:os.tmpdir()+'/pengulab-pages-fail.png'});throw e;}finally{await browser.close();}
})().catch(e=>{console.error(e);process.exitCode=1;}).finally(()=>{server.kill();app.close();fs.rmSync(data,{recursive:true,force:true});});
