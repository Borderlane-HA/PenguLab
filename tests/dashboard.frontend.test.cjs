// Text size, outage marking and translation in a real browser.
const {chromium}=require('playwright');
const fs=require('fs'),path=require('path'),http=require('http'),assert=require('assert/strict');
const root=path.resolve(__dirname,'..'),dict=fs.readFileSync(root+'/lang/en.json','utf8');
const page$=lang=>`<!doctype html><html lang="${lang}" data-theme="light" style="--ui-fs:1"><head><meta charset="utf-8"><link rel="stylesheet" href="/assets/css/app.css"><link rel="stylesheet" href="/assets/css/tiles.css"><script>window.PENGULAB_I18N={lang:'${lang}',dict:${lang==='en'?dict.replace(/</g,'\\u003c'):'{}'}};</script><script src="/assets/js/i18n.js"></script></head><body><div class="shell"><aside class="sidebar" id="sidebar"></aside><div class="workspace"><header class="topbar"><button id="globalSearchButton"></button><div class="topbar-spacer"></div><div class="health-pill"><span class="status-dot"></span><span id="healthText"></span></div><button id="fontButton" class="topbar-font">A</button></header><main class="main" id="app"></main></div></div><script>window.PENGULAB={api:'/api.php',csrf:'x'};</script><script src="/assets/js/layout.js"></script><script src="/assets/js/shell.js"></script><script src="/assets/js/charts.js"></script><script src="/assets/js/tiles.js"></script><script src="/assets/js/app.js"></script></body></html>`;
const server=http.createServer((req,res)=>{const url=req.url.split('?')[0],file=path.join(root,url);if(url==='/'||url==='/en'){res.setHeader('Content-Type','text/html');return res.end(page$(url==='/en'?'en':'de'));}if(fs.existsSync(file)&&fs.statSync(file).isFile()){res.setHeader('Content-Type',file.endsWith('.css')?'text/css':'text/javascript');return res.end(fs.readFileSync(file));}res.statusCode=404;res.end();});
(async()=>{
 await new Promise(r=>server.listen(0,'127.0.0.1',r));const base=`http://127.0.0.1:${server.address().port}`;
 const browser=await chromium.launch({headless:true,...(process.env.CHROMIUM_EXECUTABLE?{executablePath:process.env.CHROMIUM_EXECUTABLE}:{}),args:['--disable-gpu','--no-zygote','--no-sandbox']});
 const page=await browser.newPage({viewport:{width:1800,height:1100}}),errors=[];page.on('pageerror',e=>errors.push(e.message));
 const integration=(id,type,extra={})=>({id,type,name:id,enabled:true,refresh_seconds:5,config:{show_graph:false,...extra}});
 const integrations=[integration('dns1','pihole'),integration('dns2','pihole'),integration('zabbix','zabbix'),integration('json','generic-api')];
 const w=(id,type,x,y,width,h,config={},title='')=>({id,type,title,x,y,w:width,h,config});
 let widgets=[w('clock','clock',0,0,32,11),w('dns1','integration-summary',0,12,42,19,{integration_id:'dns1'}),w('dns2','integration-summary',43,12,42,19,{integration_id:'dns2'}),w('zabbix','integration-summary',86,12,65,24,{integration_id:'zabbix'}),w('json','integration-summary',0,37,42,16,{integration_id:'json'}),
  ...Array.from({length:120},(_,i)=>w('app'+i,'app',(i%12)*15,60+Math.floor(i/12)*12,14,11,{app_id:'a'+i,layout:'vertical'}))];
 const apps=Array.from({length:120},(_,i)=>({id:'a'+i,name:i%3?'Docker Host':'NAS',url:'https://example.org',category:'x'}));
 const summary={dns1:{queries:49600,blocked_percent:9.1,clients:11,protection:true},dns2:{queries:8,blocked_percent:1,clients:8,protection:true},json:{fields:[{label:'Verfügbar',value:98.2357,known:true,unit:'%',decimals:2,format:'auto'},{label:'Messungen',value:null,known:false,unit:'',decimals:0,format:'auto'}],link:'https://example.org/demo'},
  zabbix:{hosts_monitored:39,hosts_disabled:7,problems_total:6,problems_high:1,url:'https://z.test/x',version:'8.0.0',recent_problems:Array.from({length:12},(_,i)=>({name:'<img src=x onerror=window.xss=1> Problem '+i,host:'host'+i,severity:i%6,clock:Math.floor(Date.now()/1000)-(i?86400*3:60),acknowledged:i===1,url:'https://z.test/p'+i}))}};
 let down=false,offline=false,saved=null;const prefs=[];
 await page.route('**/api.php?**',async route=>{
  const url=new URL(route.request().url()),key=url.searchParams.get('route');let r={ok:true};
  if(offline&&key==='widgets/data')return route.abort();
  if(key==='bootstrap')r={ok:true,csrf:'x',settings:{theme:'light',layout_engine:'canvas8',dashboard_title:'Test'},user:{role:'admin'},widgets,apps,integrations,widgetCatalog:[],integrationTypes:[],addons:[]};
  else if(key==='widgets/data'){const id=url.searchParams.get('id');assert.ok(!id.startsWith('app'),'apps need no request');r.data={kind:'integration',integration:{...integrations.find(i=>i.id===id),last_checked_at:String(Math.random())},summary:summary[id],fetched_at:Math.floor(Date.now()/1000)-(down?3600:0),...(url.searchParams.has('cached')?{cached:true,cache_age:1}:{}),...(down?{stale:true,error:'Zabbix returned HTTP 502.'}:{})};}
  else if(key==='widgets/layout'){saved=route.request().postDataJSON();widgets=widgets.map(x=>({...x,...saved.widgets.find(y=>y.id===x.id)}));r={ok:true,widgets,settings:{layout_engine:'canvas8',theme:'light'}};}
  else if(key==='users/preference')prefs.push(route.request().postDataJSON());
  await route.fulfill({json:r});
 });
 await page.goto(base+'/');await page.waitForSelector('[data-widget-id=zabbix] .zabbix-problem');await page.waitForTimeout(400);
 const size=(id,sel)=>page.locator(`[data-widget-id=${id}] ${sel}`).first().evaluate(e=>parseFloat(getComputedStyle(e).fontSize));
 const cut=()=>page.evaluate(()=>[...document.querySelectorAll('.metric-value,.app-widget-name,.clock-time,.service-state')].filter(e=>{const b=e.closest('.widget-body').getBoundingClientRect(),r=e.getBoundingClientRect();return e.scrollWidth>e.clientWidth||r.top<b.top-1||r.bottom>b.bottom+1;}).length);
 assert.equal(await cut(),0,'nothing cut off at 100 %');
 const before={value:await size('zabbix','.metric-value'),app:await size('app0','.app-widget-name')};
 await page.click('#fontButton');await page.locator('.font-popover input').fill('150');
 const started=Date.now();await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(r))));const fitMs=Date.now()-started;
 assert.equal(await size('zabbix','.metric-value'),before.value*1.5,'full size where there is room');assert.ok(await size('app0','.app-widget-name')>before.app*1.15,'app names grow');
 assert.equal(await cut(),0,'a larger font never cuts off what was readable');
 assert.equal(await size('dns1','.metric-value'),await size('dns2','.metric-value'),'equal tiles, equal text');
 await page.keyboard.press('Escape');await page.waitForTimeout(500);assert.deepEqual(prefs.at(-1),{key:'font_scale',value:1.5});
 // Zabbix list
 assert.equal(await page.evaluate(()=>window.xss),undefined);assert.equal(await page.locator('[data-widget-id=zabbix] .zabbix-problem').count(),12);
 const times=await page.locator('[data-widget-id=zabbix] .zabbix-problem-time').allTextContents();assert.match(times[0],/^\d\d:\d\d$/);assert.match(times[1],/^\d\d\.\d\d\./,'old problems show their date');
 const text=await page.locator('[data-widget-id=json]').innerText();assert.match(text,/98,24 %/);assert.match(text,/unbekannt/);
 // The list keeps its scroll position across refreshes.
 await page.locator('[data-widget-id=zabbix] .zabbix-problems').evaluate(e=>{e.scrollTop=40;});
 summary.zabbix.problems_total=7;await page.waitForFunction(()=>document.querySelectorAll('[data-widget-id=zabbix] .metric-value')[1].textContent==='7',null,{timeout:9000});
 assert.ok(await page.locator('[data-widget-id=zabbix] .zabbix-problems').evaluate(e=>e.scrollTop)>30,'scroll position kept');
 // Outage: service, then PenguLab itself, then recovery
 down=true;await page.waitForFunction(()=>document.querySelectorAll('.is-stale').length===4,null,{timeout:9000});
 assert.equal(await page.locator('[data-widget-id=zabbix] .service-state').textContent(),'Offline');assert.equal(await page.locator('#healthText').textContent(),'4 Probleme');
 assert.doesNotMatch(await page.locator('[data-widget-id=json]').innerText(),/98,24/,'a failed fetch shows unknown, not the old percentage');
 down=false;await page.waitForFunction(()=>!document.querySelector('.is-stale'),null,{timeout:9000});offline=true;await page.waitForFunction(()=>document.querySelectorAll('.is-stale').length===4,null,{timeout:9000});
 offline=false;await page.waitForFunction(()=>!document.querySelector('.is-stale'),null,{timeout:9000});assert.equal(await page.locator('#healthText').textContent(),'Alles in Ordnung');
 // Size of a single tile belongs to the layout: cancel restores it, save keeps it.
 const setTile=async value=>{await page.click('#editLayoutBtn');await page.locator('[data-widget-id=clock]').hover();await page.locator('[data-widget-id=clock] .widget-font-btn').click();await page.locator('.font-popover input').fill(value);await page.keyboard.press('Escape');};
 const factor=()=>page.locator('[data-widget-id=clock]').evaluate(e=>e.style.getPropertyValue('--wfs'));
 await setTile('70');assert.equal(await factor(),'0.7');await page.click('#cancelLayoutBtn');assert.equal(await factor(),'1');
 await setTile('70');await page.click('#saveLayoutBtn');await page.waitForSelector('#editLayoutBtn');assert.equal(saved.widgets.find(x=>x.id==='clock').config.font_scale,.7);assert.equal(await factor(),'0.7');
 // English
 await page.goto(base+'/en');await page.waitForSelector('[data-widget-id=zabbix] .zabbix-problem');const en=await page.locator('body').innerText();
 for(const word of ['Edit layout','Problems','7 disabled','unknown'])assert.ok(en.toLowerCase().includes(word.toLowerCase()),word);assert.doesNotMatch(en,/Probleme|bearbeiten|Anfragen|deaktiviert/);
 assert.deepEqual(errors,[]);console.log(`Dashboard browser tests passed (text size, fit of ${widgets.length} tiles in ${fitMs} ms, Zabbix, unknown values, outage, recovery, tile size, English).`);
 await browser.close();server.close();
})().catch(e=>{console.error(e);process.exit(1);});
