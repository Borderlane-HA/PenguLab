const assert=require('node:assert/strict');
require('../assets/js/layout.js');
const {overlap,reflow,targets,snap,tidy,moveMany,settle,exchange,similar,anchor}=globalThis.PenguLayout;
function valid(map){const a=Object.values(map);for(let i=0;i<a.length;i++){assert.ok(a[i].x>=0&&a[i].y>=0);for(let j=i+1;j<a.length;j++)assert.equal(overlap(a[i],a[j]),false,`${a[i].id}/${a[j].id}`);}}
const widgets=[{id:'a',x:0,y:0,w:20,h:10},{id:'b',x:22,y:0,w:20,h:10},{id:'c',x:44,y:0,w:20,h:10}];
const base=Object.fromEntries(widgets.map(w=>[w.id,w]));
const moved=reflow('a',{x:22,y:0,w:20,h:10},base,widgets,100);valid(moved);assert.deepEqual(moved.c,base.c);
const refs=targets(base,'a');
assert.equal(snap({...base.a,x:22.8,y:13},refs,false,{}).position.x,22);
assert.equal(snap({...base.a,w:19.2},refs,true,{}).position.w,20);
assert.equal(snap({...base.a,x:22.8,y:13},refs,false,{},true).position.x,23);
// Hysteresis: hold the selected guide beyond its initial capture distance.
const lock={};snap({...base.a,x:22.8,y:13},refs,false,lock);assert.equal(snap({...base.a,x:23.6,y:13},refs,false,lock).position.x,22);
// Several tiles move as one block, stop at the edges and never cover the others.
const both=moveMany(['a','b'],3,12,base,100);valid(both);assert.deepEqual([both.a.x,both.a.y,both.b.x,both.b.y],[3,12,25,12]);assert.deepEqual(both.c,base.c);
const edge=moveMany(['a','b'],-50,-9,base,100);assert.deepEqual([edge.a,edge.b],[base.a,base.b]);const far=moveMany(['a','b'],500,0,base,100);valid(far);assert.equal(far.b.x+far.b.w,100);assert.equal(far.b.x-far.a.x,22);
// Nobody jumps aside: the others only move down, and come back as soon as there is room.
const down=reflow('a',{x:20,y:0},base,widgets,100);assert.deepEqual([down.b.x,down.b.y],[22,12]);assert.deepEqual(down.c,base.c);assert.deepEqual(reflow('a',{x:0,y:20},base,widgets,100).b,base.b);
// Pulling an edge keeps the tile where it is, whatever is next to it.
const wider=reflow('a',{w:30},base,widgets,100,{resize:'e'});assert.deepEqual([wider.a.x,wider.a.y,wider.b.y],[0,0,12]);
const pulled=snap({...base.b,x:19.7,w:22.3},targets(base,'b'),'w',{}).position;assert.deepEqual([pulled.x,pulled.w,pulled.h],[20,22,10]);
// Swapping: same slots, nobody else moves; a wider tile does not cover its new neighbour.
const pair=exchange('a','c',base,widgets,100);assert.deepEqual([pair.a.x,pair.c.x],[44,0]);assert.deepEqual(pair.b,base.b);
const uneven=[{id:'a',x:0,y:0,w:20,h:10},{id:'b',x:22,y:0,w:26,h:12},{id:'c',x:50,y:0,w:20,h:10}],ub=Object.fromEntries(uneven.map(w=>[w.id,w])),un=exchange('b','a',ub,uneven,100);valid(un);assert.equal(un.c.y,0);assert.ok(similar(ub.a,ub.b));assert.ok(!similar(ub.a,{w:60,h:10}));
// Closing gaps, and changing places in a stack.
const loose=[{id:'t',type:'heading',x:0,y:3,w:100,h:5},{id:'a',x:0,y:20,w:20,h:30},{id:'b',x:0,y:60,w:20,h:10},{id:'c',x:30,y:44,w:20,h:10}],stack=settle(loose,{compact:true});
assert.deepEqual(['t','a','b','c'].map(k=>stack[k].y),[0,6,38,6]);const sb=stack,after=reflow('a',{y:16},sb,loose,100,{compact:true,gap:2});assert.deepEqual([after.b.y,after.a.y],[6,18]);assert.deepEqual(reflow('a',{y:9},sb,loose,100,{compact:true,gap:2}).a.y,6);
assert.deepEqual(anchor({x:27,y:3},{a:{id:'a',x:0,y:0,w:20,h:10}}),{x:22,y:0});
// Tidy: aligns, never overlaps, keeps the rows and the size limits.
const messy=[{id:'a',type:'x',x:1,y:0,w:20,h:11,minW:11,minH:9},{id:'b',type:'x',x:23,y:2,w:21,h:10,minW:11,minH:9},{id:'c',type:'x',x:0,y:14,w:20,h:12,minW:11,minH:9},{id:'d',type:'x',x:24,y:15,w:19,h:11,minW:11,minH:9}];
const neat=tidy(messy,100);valid(neat);assert.equal(neat.a.y,neat.b.y);assert.equal(neat.c.y,neat.d.y);assert.equal(neat.a.x,neat.c.x);assert.equal(neat.b.x,neat.d.x);assert.equal(new Set(Object.values(neat).map(w=>w.w)).size,1);assert.ok(neat.c.y>neat.a.y);
let seed=7;const rnd=n=>(seed=(seed*1103515245+12345)&0x7fffffff)%n;
for(let run=0;run<800;run++){const cols=100+rnd(80),ws=[];for(let i=0;i<4+rnd(22);i++){const w={id:'w'+i,type:['app','x','y'][rnd(3)],w:11+rnd(40),h:9+rnd(30),minW:11,minH:9};w.x=rnd(cols-w.w);w.y=rnd(120);ws.push(PenguLayout.nearestSlot(w,ws,cols));}const n=tidy(ws,cols);valid(n);for(const w of ws)assert.ok(n[w.id].x+n[w.id].w<=cols&&n[w.id].w>=11&&n[w.id].h>=9);}
// Random dashboards: never an overlap, nothing moves without a reason, sideways never.
for(let run=0;run<900;run++){const cols=100+rnd(80),ws=[];for(let i=0;i<4+rnd(26);i++){const w={id:'w'+i,type:rnd(9)?'x':'heading',w:11+rnd(40),h:9+rnd(30)};w.x=rnd(cols-w.w);w.y=rnd(120);ws.push(PenguLayout.nearestSlot(w,ws,cols));}
const base=Object.fromEntries(ws.map(w=>[w.id,w])),id=ws[rnd(ws.length)].id,b=base[id];
for(const compact of [false,true]){const start=compact?PenguLayout.settle(ws,{compact:true}):base;valid(start);const o={compact,gap:2},B=start[id];
 const same=PenguLayout.reflow(id,{},start,ws,cols,o);for(const w of ws)assert.deepEqual([same[w.id].x,same[w.id].y],[start[w.id].x,start[w.id].y],'nichts bewegt sich ohne Grund '+compact);
 const m=PenguLayout.reflow(id,{x:rnd(cols-b.w),y:rnd(140)},start,ws,cols,o);valid(m);if(!compact)for(const w of ws)if(w.id!==id){assert.equal(m[w.id].x,start[w.id].x);assert.ok(m[w.id].y>=start[w.id].y);}
 const e=['e','s','se','w','n','sw','ne'][rnd(7)],d=rnd(30),c={x:B.x,y:B.y,w:B.w,h:B.h};if(e.includes('e'))c.w=Math.min(cols-c.x,c.w+d);if(e.includes('s'))c.h+=d;if(e.includes('w')){const k=Math.min(c.x,d);c.x-=k;c.w+=k;}if(e.includes('n')){const k=Math.min(c.y,d);c.y-=k;c.h+=k;}
 const r=PenguLayout.reflow(id,c,start,ws,cols,{...o,resize:e});valid(r);if(!compact){assert.ok(r[id].h>=B.h);assert.ok(r[id].y<=B.y,'Größe ändern verschiebt die Kachel nicht')}
 const other=ws[rnd(ws.length)].id;if(other!==id&&base[other].w<=cols)valid(PenguLayout.exchange(id,other,start,ws,cols,o));
 const ids=[...new Set(Array.from({length:1+rnd(6)},()=>ws[rnd(ws.length)].id))],mm=PenguLayout.moveMany(ids,rnd(100)-50,rnd(100)-50,start,cols,o);valid(mm);if(!compact){const f=ids[0];for(const i of ids){assert.equal(mm[i].y-mm[f].y,start[i].y-start[f].y,'Block bleibt zusammen');assert.equal(mm[i].x-mm[f].x,start[i].x-start[f].x);}}
}}
const dense=Array.from({length:150},(_,i)=>({id:String(i),x:(i%10)*22,y:Math.floor(i/10)*12,w:20,h:10}));
const denseBase=Object.fromEntries(dense.map(w=>[w.id,w]));
for(let i=0;i<200;i++){const ids=[...new Set(Array.from({length:1+rnd(9)},()=>String(rnd(150))))];valid(moveMany(ids,rnd(160)-80,rnd(120)-60,denseBase,220));}
const times=[];
for(let i=0;i<250;i++){const start=performance.now();const result=reflow('0',{x:(i*7)%190,y:(i*3)%170,w:25,h:16},denseBase,dense,220);times.push(performance.now()-start);valid(result);}
times.sort((a,b)=>a-b);console.log(JSON.stringify({cases:250,widgets:150,reflowP95Ms:times[Math.floor(times.length*.95)]}));
