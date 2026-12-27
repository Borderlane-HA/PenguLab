/* Geometry is expressed in existing 8px canvas units: saved layouts need no migration. */
(function(root){
  'use strict';
  const overlap=(a,b)=>a.id!==b.id&&a.x<b.x+b.w&&a.x+a.w>b.x&&a.y<b.y+b.h&&a.y+a.h>b.y;
  function nearestSlot(source,occupied,cols){
    const maxX=Math.max(0,cols-source.w), candidates=[];
    const add=(x,y)=>{if(x>=0&&x<=maxX&&y>=0)candidates.push({...source,x,y});};
    add(Math.min(source.x,maxX),source.y);
    for(const o of occupied){add(o.x-source.w,source.y);add(o.x+o.w,source.y);add(source.x,o.y-source.h);add(Math.min(source.x,maxX),o.y+o.h);}
    // Guaranteed free fallback below the occupied layout, even for very tall cards.
    add(Math.min(source.x,maxX),occupied.reduce((y,o)=>Math.max(y,o.y+o.h),0));
    candidates.sort((a,b)=>(Math.abs(a.x-source.x)+Math.abs(a.y-source.y))-(Math.abs(b.x-source.x)+Math.abs(b.y-source.y))||a.y-b.y||a.x-b.x);
    return candidates.find(c=>!occupied.some(o=>overlap(c,o)));
  }
  function reflow(id,candidate,base,widgets,cols){
    const active={...base[id],...candidate,id},result={[id]:active},occupied=[active],displaced=[];
    // Reserve every unaffected neighbour before placing displaced cards.
    for(const w of widgets){if(w.id===id)continue;const p=base[w.id];if(overlap(active,p))displaced.push(p);else{result[w.id]={...p};occupied.push(p);}}
    displaced.sort((a,b)=>a.y-b.y||a.x-b.x||String(a.id).localeCompare(String(b.id)));
    for(const p of displaced){const slot=nearestSlot(p,occupied,cols);result[p.id]=slot;occupied.push(slot);}
    return result;
  }
  function targets(base,id){
    const others=Object.values(base).filter(w=>w.id!==id),xs=[],ys=[];
    for(const w of others){for(const value of [w.x,w.x+w.w/2,w.x+w.w])xs.push(value);for(const value of [w.y,w.y+w.h/2,w.y+w.h])ys.push(value);}
    // Infer existing gaps only from immediate neighbours on overlapping rows/columns.
    const gx=new Set([2]),gy=new Set([2]);
    for(const a of others){let right=Infinity,below=Infinity;for(const b of others){if(a.id===b.id)continue;if(a.y<b.y+b.h&&a.y+a.h>b.y&&b.x>=a.x+a.w)right=Math.min(right,b.x-a.x-a.w);if(a.x<b.x+b.w&&a.x+a.w>b.x&&b.y>=a.y+a.h)below=Math.min(below,b.y-a.y-a.h);}if(right>0&&right<=8)gx.add(right);if(below>0&&below<=8)gy.add(below);}
    return {others,xs:[...new Set(xs)],ys:[...new Set(ys)],gx:[...gx],gy:[...gy]};
  }
  function snap(raw,refs,resize,lock={},disabled=false){
    const out={...raw},guides=[];
    for(const axis of ['x','y']){
      const size=axis==='x'?'w':'h',key=resize?size:axis,values=[];
      const add=(v,line,label='')=>{if(Number.isInteger(v))values.push({v,line,label});};
      if(!disabled){
        for(const edge of refs[axis==='x'?'xs':'ys']){
          if(resize)add(edge-raw[axis],edge);
          else for(const offset of [0,raw[size]/2,raw[size]])add(edge-offset,edge);
        }
        for(const n of refs.others){
          if(resize)add(n[size],raw[axis]+n[size],axis==='x'?'Gleiche Breite':'Gleiche Höhe');
          else for(const gap of refs[axis==='x'?'gx':'gy']){add(n[axis]+n[size]+gap,n[axis]+n[size]+gap,`${gap*8} px Abstand`);add(n[axis]-gap-raw[size],n[axis]-gap,`${gap*8} px Abstand`);}
        }
      }
      let best=!disabled&&lock[key]&&Math.abs(lock[key].v-raw[key])<=2?lock[key]:null;
      if(!best){values.sort((a,b)=>Math.abs(a.v-raw[key])-Math.abs(b.v-raw[key]));best=values[0]&&Math.abs(values[0].v-raw[key])<=1.1?values[0]:null;}
      lock[key]=best;out[key]=best?best.v:Math.round(raw[key]);if(best)guides.push({axis,line:best.line,label:best.label});
    }
    return {position:out,guides};
  }
  /** Groups nearly equal numbers and maps each one to the most frequent of its group. */
  function cluster(values,tolerance){
    const sorted=[...values].sort((a,b)=>a-b),map=new Map();let group=[];
    const close=()=>{if(!group.length)return;const counts=new Map();for(const v of group)counts.set(v,(counts.get(v)||0)+1);const best=[...counts].sort((a,b)=>b[1]-a[1]||a[0]-b[0])[0][0];for(const v of group)map.set(v,best);group=[];};
    for(const v of sorted){if(group.length&&v-group[0]>tolerance)close();group.push(v);}close();return map;
  }
  /** Aligns edges, evens out sizes of equal tiles and closes gaps. Keeps rows and columns as they are and never overlaps. */
  function tidy(widgets,cols){
    let items=widgets.map(w=>({...w}));
    for(const type of new Set(items.map(w=>w.type)))for(const [size,min] of [['w','minW'],['h','minH']]){
      const same=items.filter(w=>w.type===type),map=cluster(same.map(w=>w[size]),2);for(const w of same)w[size]=Math.min(size==='w'?cols:Infinity,Math.max(w[min]||1,map.get(w[size])));
    }
    // The gap that is used most already, so that a dense dashboard stays dense.
    const gaps=[1,2,3].map(g=>[g,widgets.reduce((n,a)=>n+widgets.filter(b=>b.y===a.y+a.h+g&&b.x<a.x+a.w&&b.x+b.w>a.x||b.x===a.x+a.w+g&&b.y<a.y+a.h&&b.y+b.h>a.y).length,0)]).sort((a,b)=>b[1]-a[1]||a[0]-b[0]),gap=gaps[0][1]?gaps[0][0]:2;
    const pass=list=>{
      const left=cluster(list.map(w=>w.x),3),bands=[];
      for(const w of [...list].sort((a,b)=>a.y-b.y||a.x-b.x||String(a.id).localeCompare(String(b.id)))){
        // Tiles that start at about the same height form a row and get one common top edge.
        const band=bands.at(-1);
        if(band&&w.y-band[0].y<=3&&!band.some(o=>w.x<o.x+o.w-3&&w.x+w.w>o.x+3))band.push(w);else bands.push([w]);
      }
      const done=[];
      for(const band of bands){
        band.sort((a,b)=>a.x-b.x);let row=[],edge=0;
        const flush=()=>{
          // One common top edge. A tile that was close to the one above it does not leave it for that.
          const floor=(w,all)=>Math.max(0,...all.filter(o=>o.x<w.x+w.w&&o.x+o.w>w.x).map(o=>o.y+o.h+gap));
          let rest=row.map(w=>({w,low:floor(w,done),slack:w.y-floor(w,list.filter(o=>o.id!==w.id&&o.y+o.h<=w.y))}));
          while(rest.length){
            const top=Math.max(...rest.map(r=>r.low)),stay=r=>r.low===top||top-r.low<=Math.max(4,r.slack+1);
            done.push(...rest.filter(stay).map(r=>({...r.w,y:top})));rest=rest.filter(r=>!stay(r));
          }
          row=[];edge=0;
        };
        for(const w of band){
          const near=left.get(w.x)<=3?0:left.get(w.x);let x=row.length?Math.max(near,edge+gap):near;
          if(x+w.w>cols){x=cols-w.w;if(row.length&&x<edge)flush();}
          row.push({...w,x});edge=x+w.w;
        }
        flush();
      }
      return done;
    };
    for(let i=0;i<12;i++){const next=pass(items),same=next.every(n=>{const o=items.find(x=>x.id===n.id);return o.x===n.x&&o.y===n.y;});items=next;if(same)break;}
    return Object.fromEntries(items.map(w=>[w.id,{id:w.id,x:w.x,y:w.y,w:w.w,h:w.h}]));
  }
  /** Moves several tiles as one block. Everything in its way finds the nearest free place. */
  function moveMany(ids,dx,dy,base,cols){
    const set=new Set(ids),block=[...set].map(id=>base[id]);
    dx=Math.max(-Math.min(...block.map(w=>w.x)),Math.min(cols-Math.max(...block.map(w=>w.x+w.w)),Math.round(dx)));dy=Math.max(-Math.min(...block.map(w=>w.y)),Math.round(dy));
    const result={},occupied=[],displaced=[];
    for(const w of block){const p={...w,x:w.x+dx,y:w.y+dy};result[w.id]=p;occupied.push(p);}
    for(const w of Object.values(base)){if(set.has(w.id))continue;if(block.some(b=>overlap(result[b.id],w)))displaced.push(w);else{result[w.id]={...w};occupied.push(w);}}
    displaced.sort((a,b)=>a.y-b.y||a.x-b.x||String(a.id).localeCompare(String(b.id)));
    for(const w of displaced){const slot=nearestSlot(w,occupied,cols);result[w.id]=slot;occupied.push(slot);}
    return result;
  }
  root.PenguLayout={overlap,nearestSlot,reflow,targets,snap,tidy,moveMany};
})(typeof window==='undefined'?globalThis:window);
