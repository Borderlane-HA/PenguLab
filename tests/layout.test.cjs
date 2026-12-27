const assert=require('node:assert/strict');
require('../assets/js/layout.js');
const {overlap,reflow,targets,snap,tidy,moveMany}=globalThis.PenguLayout;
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
// Tidy: aligns, never overlaps, keeps the rows and the size limits.
const messy=[{id:'a',type:'x',x:1,y:0,w:20,h:11,minW:11,minH:9},{id:'b',type:'x',x:23,y:2,w:21,h:10,minW:11,minH:9},{id:'c',type:'x',x:0,y:14,w:20,h:12,minW:11,minH:9},{id:'d',type:'x',x:24,y:15,w:19,h:11,minW:11,minH:9}];
const neat=tidy(messy,100);valid(neat);assert.equal(neat.a.y,neat.b.y);assert.equal(neat.c.y,neat.d.y);assert.equal(neat.a.x,neat.c.x);assert.equal(neat.b.x,neat.d.x);assert.equal(new Set(Object.values(neat).map(w=>w.w)).size,1);assert.ok(neat.c.y>neat.a.y);
let seed=7;const rnd=n=>(seed=(seed*1103515245+12345)&0x7fffffff)%n;
for(let run=0;run<800;run++){const cols=100+rnd(80),ws=[];for(let i=0;i<4+rnd(22);i++){const w={id:'w'+i,type:['app','x','y'][rnd(3)],w:11+rnd(40),h:9+rnd(30),minW:11,minH:9};w.x=rnd(cols-w.w);w.y=rnd(120);ws.push(PenguLayout.nearestSlot(w,ws,cols));}const n=tidy(ws,cols);valid(n);for(const w of ws)assert.ok(n[w.id].x+n[w.id].w<=cols&&n[w.id].w>=11&&n[w.id].h>=9);}
const dense=Array.from({length:150},(_,i)=>({id:String(i),x:(i%10)*22,y:Math.floor(i/10)*12,w:20,h:10}));
const denseBase=Object.fromEntries(dense.map(w=>[w.id,w]));
for(let i=0;i<200;i++){const ids=[...new Set(Array.from({length:1+rnd(9)},()=>String(rnd(150))))];valid(moveMany(ids,rnd(160)-80,rnd(120)-60,denseBase,220));}
const times=[];
for(let i=0;i<250;i++){const start=performance.now();const result=reflow('0',{x:(i*7)%190,y:(i*3)%170,w:25,h:16},denseBase,dense,220);times.push(performance.now()-start);valid(result);}
times.sort((a,b)=>a-b);console.log(JSON.stringify({cases:250,widgets:150,reflowP95Ms:times[Math.floor(times.length*.95)]}));
