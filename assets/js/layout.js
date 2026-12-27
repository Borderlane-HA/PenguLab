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
  const across=(a,b)=>a.x<b.x+b.w&&a.x+a.w>b.x;
  /** The gap that is used most already, so that a dense dashboard stays dense. */
  function usualGap(widgets){
    const list=Object.values(widgets),best=[1,2,3].map(g=>[g,list.reduce((n,a)=>n+list.filter(b=>b.y===a.y+a.h+g&&across(a,b)||b.x===a.x+a.w+g&&b.y<a.y+a.h&&b.y+b.h>a.y).length,0)]).sort((a,b)=>b[1]-a[1]||a[0]-b[0])[0];
    return best[1]?best[0]:2;
  }
  const gapBelow=(w,gap)=>w.type==='heading'?1:gap;
  /**
   * Gives every tile its place from top to bottom. Tiles only ever move down, never sideways, and keep
   * their order: whichever has its centre higher stays above. With `compact` they also close every gap.
   */
  function settle(items,{base={},gap=2,compact=false,moved=new Set()}={}){
    const rank=i=>i.rank??i.y+i.h/2,out={},placed=[];
    const list=[...items].sort((a,b)=>rank(a)-rank(b)||moved.has(b.id)-moved.has(a.id)||a.x-b.x||String(a.id).localeCompare(String(b.id)));
    for(const {rank:_,...i} of list){
      let y=compact?0:i.y;
      for(const p of placed){
        if(!across(p,i))continue;
        const bottom=p.y+p.h;
        if(compact)y=Math.max(y,bottom+gapBelow(p,gap));
        else if(moved.has(p.id)||moved.has(i.id)){if(i.y<bottom)y=Math.max(y,bottom+gapBelow(p,gap));}
        else{const a=base[p.id],b=base[i.id],d=a&&b?b.y-a.y-a.h:-1;y=Math.max(y,bottom+(d<0?gapBelow(p,gap):Math.min(d,gapBelow(p,gap))));}
      }
      const done={...i,y};placed.push(done);out[i.id]=done;
    }
    return out;
  }
  /** One tile moves or changes its size (`resize` = the edges that are pulled, such as "e" or "nw"). */
  function reflow(id,candidate,base,widgets,cols,{resize='',compact=false,gap}={}){
    const active={...base[id],...candidate,id},old=base[id],others=widgets.filter(w=>w.id!==id).map(w=>({...base[w.id]}));
    if(resize){
      // What is above stays above, everything else makes room below.
      const above=w=>w.y+w.h<=old.y;
      if(resize.includes('n')){const top=Math.max(0,...others.filter(w=>above(w)&&across(w,active)).map(w=>w.y+w.h));if(active.y<top){active.h-=top-active.y;active.y=top;}}
      for(const w of others)w.rank=w.y+w.h/2-(above(w)?1e6:0);active.rank=-5e5;
    }
    else if(compact){
      // In a stack a tile changes places as soon as the edge that leads the way passes the middle of the
      // next one, so that large tiles need not be dragged far.
      const centre=w=>w.y+w.h/2,list=[...others].sort((a,b)=>centre(a)-centre(b)||a.x-b.x);
      const before=w=>{const line=!across(w,old)?active.y+active.h/2:w.y>=old.y+old.h?active.y+active.h:active.y;return line<=centre(w);};
      const at=list.findIndex(w=>across(w,active)&&before(w));list.splice(at<0?list.length:at,0,active);list.forEach((w,i)=>{w.rank=i;});
    }
    return settle([active,...others],{base,gap:gap??usualGap(base),compact,moved:new Set([id])});
  }
  /** Two tiles take each other's place. They keep their widths unless that would cover a neighbour. */
  function exchange(a,b,base,widgets,cols,{compact=false,gap}={}){
    const put=own=>[[a,b],[b,a]].map(([id,to])=>{const w=base[id],s=base[to],width=own?w.w:s.w;return {...w,x:Math.max(0,Math.min(cols-width,s.x)),y:s.y,w:width};});
    const others=widgets.filter(w=>w.id!==a&&w.id!==b).map(w=>({...base[w.id]})),row=(w,to)=>({...w,h:Math.min(w.h,base[to].h)});
    let pair=put(true);const [p,q]=[row(pair[0],b),row(pair[1],a)];
    if(overlap(p,q)||others.some(o=>overlap(o,p)||overlap(o,q)))pair=put(false);
    return settle([...pair,...others],{base,gap:gap??usualGap(base),compact,moved:new Set([a,b])});
  }
  /** Tiles of about the same size are worth swapping. */
  const similar=(a,b)=>Math.min(a.w,b.w)/Math.max(a.w,b.w)>=.7&&Math.min(a.h,b.h)/Math.max(a.h,b.h)>=.7;
  /** Where a new tile belongs when someone points at an empty spot: at the edges of that gap if they are near. */
  function anchor(point,base){
    const all=Object.values(base),gap=usualGap(base);
    const left=Math.max(0,...all.filter(w=>w.y<=point.y&&w.y+w.h>point.y&&w.x+w.w<=point.x).map(w=>w.x+w.w+gap)),x=point.x-left<=15?left:point.x;
    const top=Math.max(0,...all.filter(w=>w.x<=point.x&&w.x+w.w>point.x&&w.y+w.h<=point.y).map(w=>w.y+w.h+gapBelow(w,gap)));
    return {x,y:point.y-top<=12?top:point.y};
  }
  function targets(base,id){
    const others=Object.values(base).filter(w=>w.id!==id),xs=[],ys=[];
    for(const w of others){for(const value of [w.x,w.x+w.w/2,w.x+w.w])xs.push(value);for(const value of [w.y,w.y+w.h/2,w.y+w.h])ys.push(value);}
    // Infer existing gaps only from immediate neighbours on overlapping rows/columns.
    const gx=new Set([2]),gy=new Set([2]);
    for(const a of others){let right=Infinity,below=Infinity;for(const b of others){if(a.id===b.id)continue;if(a.y<b.y+b.h&&a.y+a.h>b.y&&b.x>=a.x+a.w)right=Math.min(right,b.x-a.x-a.w);if(a.x<b.x+b.w&&a.x+a.w>b.x&&b.y>=a.y+a.h)below=Math.min(below,b.y-a.y-a.h);}if(right>0&&right<=8)gx.add(right);if(below>0&&below<=8)gy.add(below);}
    return {others,xs:[...new Set(xs)],ys:[...new Set(ys)],gx:[...gx],gy:[...gy]};
  }
  /** Magnetic edges. While resizing only the pulled edges (`resize`, such as "se") move. */
  function snap(raw,refs,resize,lock={},disabled=false){
    if(resize===true)resize='se';
    const out={...raw},guides=[];
    for(const axis of ['x','y']){
      const size=axis==='x'?'w':'h',[near,far]=axis==='x'?['w','e']:['n','s'];
      const mode=!resize?'move':resize.includes(far)?'far':resize.includes(near)?'near':'';if(!mode)continue;
      const key=mode==='far'?size:axis,end=raw[axis]+raw[size],values=[];
      const add=(v,line,label='')=>{if(Number.isInteger(v))values.push({v,line,label});};
      if(!disabled){
        for(const edge of refs[axis==='x'?'xs':'ys']){
          if(mode==='far')add(edge-raw[axis],edge);
          else if(mode==='near')add(edge,edge);
          else for(const offset of [0,raw[size]/2,raw[size]])add(edge-offset,edge);
        }
        for(const n of refs.others){
          if(mode==='far')add(n[size],raw[axis]+n[size],axis==='x'?'Gleiche Breite':'Gleiche Höhe');
          else if(mode==='near')add(Math.round(end)-n[size],Math.round(end)-n[size],axis==='x'?'Gleiche Breite':'Gleiche Höhe');
          if(mode!=='far')for(const gap of refs[axis==='x'?'gx':'gy']){add(n[axis]+n[size]+gap,n[axis]+n[size]+gap,`${gap*8} px Abstand`);if(mode==='move')add(n[axis]-gap-raw[size],n[axis]-gap,`${gap*8} px Abstand`);}
          else for(const gap of refs[axis==='x'?'gx':'gy'])add(n[axis]-gap-raw[axis],n[axis]-gap,`${gap*8} px Abstand`);
        }
      }
      let best=!disabled&&lock[key]&&Math.abs(lock[key].v-raw[key])<=2?lock[key]:null;
      if(!best){values.sort((a,b)=>Math.abs(a.v-raw[key])-Math.abs(b.v-raw[key]));best=values[0]&&Math.abs(values[0].v-raw[key])<=1.1?values[0]:null;}
      lock[key]=best;out[key]=best?best.v:Math.round(raw[key]);if(mode==='near')out[size]=Math.round(end)-out[key];
      if(best)guides.push({axis,line:best.line,label:best.label});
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
    const gap=usualGap(widgets);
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
  /** Moves several tiles as one block. The others make room below it. */
  function moveMany(ids,dx,dy,base,cols,{compact=false,gap}={}){
    const set=new Set(ids),block=[...set].map(id=>base[id]),others=Object.values(base).filter(w=>!set.has(w.id));gap??=usualGap(base);
    dx=Math.max(-Math.min(...block.map(w=>w.x)),Math.min(cols-Math.max(...block.map(w=>w.x+w.w)),Math.round(dx)));dy=Math.max(-Math.min(...block.map(w=>w.y)),Math.round(dy));
    const centre=w=>w.y+w.h/2,top=Math.min(...block.map(w=>centre(w)+dy));
    const place=(lift,apart)=>settle([...block.map(w=>({...w,x:w.x+dx,y:w.y+dy+lift,rank:centre(w)+dy})),...others.map(w=>({...w,rank:centre(w)+(apart&&centre(w)>=top?1e6:0)}))],{base,gap,compact,moved:set});
    if(compact)return place(0,false);
    // If a tile above reaches into the block, the whole block goes below it. A tile that would have to fit
    // between two tiles of the block, but does not, goes below the block instead.
    let lift=0,result;
    for(let round=0;round<40;round++){
      result=place(lift,round>5);const more=Math.max(...block.map(w=>result[w.id].y-(w.y+dy+lift)));
      if(more<=0)break;lift+=more;
    }
    return result;
  }
  root.PenguLayout={overlap,nearestSlot,settle,reflow,exchange,similar,anchor,usualGap,targets,snap,tidy,moveMany};
})(typeof window==='undefined'?globalThis:window);
