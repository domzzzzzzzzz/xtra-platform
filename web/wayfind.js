/* XTRA find your table: the map on a guest's pass, with the way from the door to
   their table, seat or zone, and the walk in plain words.
   - The map is turned so the guest's door is at the bottom: left on the map is left on the floor.
   - The walk keeps to the middle of the aisles and turns as few times as it can.
   - The same drawing serves a venue's floor (web/floorplan.js) and an event's map (web/seatmap.js).
   60 map units are one metre. Uses app.js names (isT, ebox, esc, ACT...) at call time. */
const WF=(()=>{
const U=60,INK='#12153f',MUTE='#5b6280',WAY='#0095b6',FONT='font-family="Archivo,system-ui,sans-serif"';
const LOOK={floor:'#ffffff',wall:'#c3cad6',pole:'#c3cad6',zone:'#ffffff',ink:INK,mute:'#8a90aa',fix:'#e9edf2',line:'#cfd6e0',deep:'#434a6b',deepink:'#ffffff',door:WAY,gold:'#c8a45c'};
const FLAT=['zone','standing','lantern','entrance','exit'],QUIET=['zone','standing','block','lantern','plant','pillar','wall','entrance'];
const r1=v=>Math.round(v*10)/10,clamp=(v,a,b)=>Math.max(a,Math.min(b,v)),hyp=Math.hypot;
const mid=b=>[b.x+b.w/2,b.y+b.h/2];
const boxOf=e=>e.kind==='block'?SM.blockBox(e):ebox(e);
const gap=(a,b)=>hyp(Math.max(0,b.x-(a.x+a.w),a.x-(b.x+b.w)),Math.max(0,b.y-(a.y+a.h),a.y-(b.y+b.h)));
const hits=(a,b)=>a.x<b.x+b.w&&b.x<a.x+a.w&&a.y<b.y+b.h&&b.y<a.y+a.h;

/* ---------- the floor, moved to start at 0,0 and turned door-side down ---------- */
function place(layout,room){
  if(room)return {L:layout,R:room,scale:true};
  const B=SM.bounds(layout);return {L:layout.map(e=>({...e,x:e.x-B.x,y:e.y-B.y})),R:{w:B.w/U,h:B.h/U,shape:'rect'},scale:false}}
function turn(F){const H=F.R.h*U,t=FP.turn(F.L.filter(e=>e.kind!=='block'),F.R),B=F.L.filter(e=>e.kind==='block').map(b=>({...b,x:H-b.y,y:b.x,rot:((b.rot||0)+90)%360}));
  const by=new Map([...t.L,...B].map(e=>[e.id,e]));return {...F,R:t.room,L:F.L.map(e=>by.get(e.id))}}
/* Quarter turns that bring this door to the bottom wall. */
function turnsFor(door,R){const [x,y]=mid(door),W=R.w*U,H=R.h*U,d=[H-y,W-x,y,x];return d.indexOf(Math.min(...d))}

/* ---------- the walk ---------- */
const seatOf=(L,t)=>{const b=t.seat&&L.find(x=>x.id===t.block);if(!b)return null;for(const row of SM.blockRows(b)){const i=row.seats.findIndex(p=>b.seatIds?.[p.label]===t.seat);if(i>=0)return {b,row,i,p:row.seats[i]}}return null};
const targetOf=(L,t)=>t.table?L.find(x=>x.id===t.table):t.block?L.find(x=>x.id===t.block):t.type!=null&&t.type>=0?L.find(x=>x.kind==='standing'&&x.type===t.type):t.area?L.find(x=>x.kind==='zone'&&x.area===t.area):null;
/**
 * The easiest walk from any door: points from the door to the edge of the table (or the seat).
 * A grid search where walking close to things and turning both cost extra.
 */
function walk({L,R},target){
  const T=targetOf(L,target);if(!T)return null;
  const W0=R.w*U,H0=R.h*U,cs=Math.max(4,Math.sqrt(W0*H0/36000)),W=Math.ceil(W0/cs),H=Math.ceil(H0/cs),N=W*H,block=new Uint8Array(N),slow=new Uint8Array(N);
  const cell=(x,y)=>[clamp(Math.floor(x/cs),0,W-1),clamp(Math.floor(y/cs),0,H-1)],at=i=>[(i%W+.5)*cs,(Math.floor(i/W)+.5)*cs];
  const fill=(a,b,pad,v=1)=>{const [x0,y0]=cell(b.x-pad,b.y-pad),[x1,y1]=cell(b.x+b.w+pad,b.y+b.h+pad);for(let y=y0;y<=y1;y++)for(let x=x0;x<=x1;x++)a[y*W+x]=v};
  if(R.shape!=='rect'){const P=FP.outline(R);for(let i=0;i<N;i++){const [x,y]=at(i);if(!FP.inside(P,x,y))block[i]=1}}
  const blocks=L.filter(e=>e.kind==='block');
  L.forEach(e=>{if(e.kind==='block')SM.blockRows(e).forEach(({seats:s})=>s.forEach((p,i)=>{fill(block,{x:p.x-SM.R,y:p.y-SM.R,w:2*SM.R,h:2*SM.R},0);const q=s[i+1];if(q&&hyp(q.x-p.x,q.y-p.y)<SM.PITCH*1.4)fill(block,{x:(p.x+q.x)/2-SM.R,y:(p.y+q.y)/2-SM.R,w:2*SM.R,h:2*SM.R},0)}));
    else if(e.kind==='standing'){if(e.id!==T.id)fill(slow,e,0)}
    else if(!FLAT.includes(e.kind))fill(block,ebox(e),e.kind==='bar'?14:2)});
  // How far each cell is from the nearest thing, up to about 70 cm.
  const far=Math.max(2,Math.round(42/cs)),near=new Uint8Array(N).fill(255);let ring=[];
  for(let i=0;i<N;i++){const x=i%W,y=(i-x)/W;if(block[i]||!x||!y||x===W-1||y===H-1){near[i]=0;ring.push(i)}}
  for(let d=1;d<=far;d++){const next=[];ring.forEach(i=>{const x=i%W;[x&&i-1,x<W-1&&i+1,i-W,i+W].forEach(j=>{if(j!==false&&j>=0&&j<N&&near[j]===255){near[j]=d;next.push(j)}})});ring=next}
  const free=([x,y])=>{const [cx,cy]=cell(x,y);for(let r=0;r<40;r++)for(let dy=-r;dy<=r;dy++)for(let dx=-r;dx<=r;dx++){if(Math.max(Math.abs(dx),Math.abs(dy))!==r)continue;const nx=cx+dx,ny=cy+dy;if(nx>=0&&ny>=0&&nx<W&&ny<H&&!block[ny*W+nx])return ny*W+nx}return cy*W+cx};
  // Where the walk may end, with the extra steps left from there.
  const ends=new Map(),end=(i,extra,tail)=>{if(!ends.has(i)||ends.get(i).extra>extra)ends.set(i,{extra,tail})},S=seatOf(L,target);
  if(S){const s=S.row.seats,out=(p,q)=>{const l=hyp(p.x-q.x,p.y-q.y)||1;return [p.x+(p.x-q.x)/l*SM.PITCH*1.2,p.y+(p.y-q.y)/l*SM.PITCH*1.2]};
    const into=(k,from,dir)=>end(free(from),Math.abs(S.i-k)*SM.PITCH/cs*1.3,{from,k,dir,pts:[from,...(k===S.i?[]:s.slice(Math.min(k,S.i),Math.max(k,S.i)+1).map(p=>[p.x,p.y]))]});
    s.forEach((p,k)=>{const a=s[k-1],b=s[k+1],wide=q=>!q||hyp(p.x-q.x,p.y-q.y)>SM.PITCH*1.4;if(wide(a)&&k<=S.i)into(k,b?out(p,b):[p.x,p.y+SM.ROWGAP],1);if(wide(b)&&k>=S.i)into(k,a?out(p,a):[p.x,p.y+SM.ROWGAP],-1)})}
  else{const flat=FLAT.includes(T.kind),b=flat?T:boxOf(T),[mx,my]=mid(b),seats=T.kind==='block'?SM.blockSeats(T):null;
    for(let i=0;i<N;i++){if(block[i])continue;const [x,y]=at(i),c={x,y,w:0,h:0};
      if(flat){if(gap(c,b)<=0)end(i,0)}
      else if(seats){if(gap(c,b)<20&&seats.some(p=>hyp(p.x-x,p.y-y)<26))end(i,0)}
      else if(gap(c,b)<=cs*1.6+4)end(i,Math.min(Math.abs(x-mx),Math.abs(y-my))/cs*5)}}
  if(!ends.size)return null;
  const doors=L.filter(e=>e.kind==='entrance'),starts=doors.length?doors.map(mid):[[W0/2,H0-12]];
  // The walk starts one step inside the door, whichever wall it is on.
  const inward=([x,y])=>{const d=[H0-y,W0-x,y,x],k=d.indexOf(Math.min(...d));const go=n=>[[x,y-n],[x-n,y],[x,y+n],[x+n,y]][k],open=n=>{const [cx,cy]=cell(...go(n));return !block[cy*W+cx]};return go([40,28,16].find(open)||6)},sc=starts.map(p=>free(inward(p)));
  // Straight aisles for tables; slanted and curved rows of seats also need diagonals.
  const D=blocks.some(b=>b.rot%90||b.curve)?[[1,0],[1,1],[0,1],[-1,1],[-1,0],[-1,-1],[0,-1],[1,-1]]:[[1,0],[0,1],[-1,0],[0,-1]],K=D.length,bend=U*2.2/cs;
  const g=new Float32Array(N*K).fill(Infinity),from=new Int32Array(N*K).fill(-1),heap=[];
  const push=(f,i)=>{let k=heap.length;heap.push([f,i]);while(k){const p=(k-1)>>1;if(heap[p][0]<=heap[k][0])break;[heap[p],heap[k]]=[heap[k],heap[p]];k=p}};
  const pop=()=>{const top=heap[0],last=heap.pop();if(heap.length){heap[0]=last;let k=0;for(;;){const l=2*k+1,r=l+1;let m=k;if(l<heap.length&&heap[l][0]<heap[m][0])m=l;if(r<heap.length&&heap[r][0]<heap[m][0])m=r;if(m===k)break;[heap[m],heap[k]]=[heap[k],heap[m]];k=m}}return top};
  sc.forEach(i=>{for(let d=0;d<K;d++){const c=D[d][1]===-1&&!D[d][0]?0:bend;g[i*K+d]=c;push(c,i*K+d)}});
  let best=Infinity,last=-1;
  while(heap.length){const [f,s]=pop();if(f>=best)break;if(f>g[s]+1e-4)continue;const i=Math.floor(s/K),d=s%K,x=i%W,y=(i-x)/W,E=ends.get(i);
    if(E&&f+E.extra<best){best=f+E.extra;last=s}
    for(let e=0;e<K;e++){const [dx,dy]=D[e],nx=x+dx,ny=y+dy;if(nx<0||ny<0||nx>=W||ny>=H)continue;const j=ny*W+nx;if(block[j]||(dx&&dy&&(block[y*W+nx]||block[ny*W+x])))continue;
      const a=Math.min(Math.abs(e-d),K-Math.abs(e-d))*8/K;if(a>2)continue;const q=near[j]>far?0:1-near[j]/(far+1),n=g[s]+(dx&&dy?1.414:1)*(1+3*q*q+(slow[j]?1.5:0))+a/2*bend,t=j*K+e;
      if(n<g[t]-1e-4){g[t]=n;from[t]=s;push(n,t)}}}
  if(last<0)return null;
  const tail=ends.get(Math.floor(last/K)).tail,P=[];let first=last;for(let s=last;s>=0;s=from[s]){P.push(at(Math.floor(s/K)));first=s}P.reverse();
  const door=doors[sc.indexOf(Math.floor(first/K))]||null,dc=door?mid(door):starts[0];
  // Keep only the corners.
  const pts=P.filter((p,i)=>!i||i===P.length-1||Math.abs((p[0]-P[i-1][0])*(P[i+1][1]-p[1])-(p[1]-P[i-1][1])*(P[i+1][0]-p[0]))>1e-3);
  if(!S){const b=boxOf(T),z=pts[pts.length-1],y=pts[pts.length-2];
    if(isT(T)){// Finish at the edge of the table, facing it.
      const [mx,my]=mid(b),side=z[0]<b.x||z[0]>b.x+b.w;
      if(side)pts.push([z[0]<mx?b.x-3:b.x+b.w+3,z[1]]);else pts.push([z[0],z[1]<my?b.y-3:b.y+b.h+3])}
    else if(FLAT.includes(T.kind)&&y){const l=hyp(z[0]-y[0],z[1]-y[1])||1,k=Math.min(50,Math.min(T.w,T.h)*.3);pts.push([z[0]+(z[0]-y[0])/l*k,z[1]+(z[1]-y[1])/l*k])}}
  else pts.push(...tail.pts);
  // Leave from the middle of the door, straight in.
  if(Math.abs(pts[0][0]-dc[0])<=cs*2){const x=pts[0][0];pts.forEach(p=>{if(Math.abs(p[0]-x)<.01)p[0]=dc[0]})}
  pts.unshift(dc);
  return {pts:tidy(pts),door,T,seat:S&&{...S,...tail},len:pts.reduce((s,p,i)=>i?s+hyp(p[0]-pts[i-1][0],p[1]-pts[i-1][1]):0,0)}}
const tidy=P=>{const o=P.filter((p,i)=>!i||hyp(p[0]-P[i-1][0],p[1]-P[i-1][1])>.5);return o.filter((p,i)=>!i||i===o.length-1||Math.abs(Math.atan2(cross(o[i-1],p,o[i+1]),dot(o[i-1],p,o[i+1])))>.02)};
const cross=(a,b,c)=>(b[0]-a[0])*(c[1]-b[1])-(b[1]-a[1])*(c[0]-b[0]),dot=(a,b,c)=>(b[0]-a[0])*(c[0]-b[0])+(b[1]-a[1])*(c[1]-b[1]);
/* A line with soft corners. */
function rounded(P,r){let d=`M${r1(P[0][0])} ${r1(P[0][1])}`;for(let i=1;i<P.length-1;i++){const [a,b,c]=[P[i-1],P[i],P[i+1]],l=hyp(a[0]-b[0],a[1]-b[1]),m=hyp(c[0]-b[0],c[1]-b[1]),q=Math.min(r,l/2,m/2);
    d+=`L${r1(b[0]+(a[0]-b[0])/l*q)} ${r1(b[1]+(a[1]-b[1])/l*q)}Q${r1(b[0])} ${r1(b[1])} ${r1(b[0]+(c[0]-b[0])/m*q)} ${r1(b[1]+(c[1]-b[1])/m*q)}`}const z=P[P.length-1];return d+`L${r1(z[0])} ${r1(z[1])}`}

/* ---------- the walk in words ---------- */
const metres=(u,ok)=>ok&&u>=2*U?`about ${Math.round(u/U)} m`:'';
/* Something to look for at a corner: a named piece of the room first, then a table number. */
function sign(p,L,T,side){let best=null,bd=1e9;const c={x:p[0],y:p[1],w:0,h:0};
  L.forEach(e=>{if(e.id===T.id||e.kind==='exit'||(QUIET.includes(e.kind))||!e.name)return;const b=boxOf(e),d=gap(c,b);if(d>1.7*U)return;const m=mid(b),s=d+(isT(e)?60:0)+((m[0]-p[0])*side[0]+(m[1]-p[1])*side[1]<0?25:0);if(s<bd){bd=s;best=e}});
  return !best?'':isT(best)?`table <b>${esc(best.name)}</b>`:`the <b>${esc(best.name===FIX[best.kind]?.n?best.name.toLowerCase().replace('dj','DJ'):best.name)}</b>`}
function steps(F,w,t){const {L,scale}=F,{pts,door,T,seat}=w,out=[],add=(i,h,s='')=>out.push({i,h,s});
  add('door',`Come in through ${door?.name&&!/^(main )?entrance$/i.test(door.name)?`<b>${esc(door.name)}</b>`:`the ${esc((door?.name||'main door').toLowerCase())}`}`);
  if(T.kind==='block'){const nm=`<b>${esc(T.name)}</b>`;
    if(!seat){add('up',`Follow the line to ${nm}`);add('flag','Free seating','Take any empty seat in it.');return out}
    const n=Math.abs(seat.i-seat.k)+1,th=n%100>10&&n%100<14?'th':['th','st','nd','rd'][n%10]||'th';
    add('up',`Follow the line to ${nm}`);add(null,`Go into row <b>${esc(seat.row.row)}</b>`);const q=seat.pts.length>1?turnOf(pts.slice(-3)):0;out[2].i=q>0?'right':q<0?'left':'up';
    add('flag',`Seat <b>${seat.p.num}</b> is yours`,n===1?'It is the first seat you reach.':`It is the ${n}${th} seat in.`);return out}
  if(pts.some((p,i)=>i&&Math.min(Math.abs(p[0]-pts[i-1][0]),Math.abs(p[1]-pts[i-1][1]))>5)&&!isT(T)){add('up',`Follow the line to <b>${esc(t.zone||T.name||'your zone')}</b>`);add('flag','You are there',T.kind==='standing'?'Stand anywhere inside it.':'');return out}
  const legs=pts.slice(1).map((p,i)=>({a:pts[i],b:p,l:hyp(p[0]-pts[i][0],p[1]-pts[i][1])})),end=isT(T)?mid(boxOf(T)):null;
  // The last short pieces only reach the table: the table step says which side it is on.
  if(end)while(legs.length>1&&legs[legs.length-1].l<1.6*U)legs.pop();
  let straight=true;
  legs.forEach((g,i)=>{const m=metres(g.l,scale);
    if(!i){if(g.l>=1.2*U||legs.length===1)add('up','Walk straight ahead',cap1(m));else straight=false;return}
    const dir=turnOf([legs[i-1].a,g.a,g.b])>0?'right':'left',v=[(g.b[0]-g.a[0])/g.l,(g.b[1]-g.a[1])/g.l],s=straight||i>1?sign(g.a,L,T,v):'';
    add(dir,`Turn ${dir}${!straight&&i===1?' as you come in':s?` at ${s}`:''}`,m?cap1(`walk ${m}`):'')});
  if(end){const g=legs[legs.length-1],k=Math.atan2(cross(g.a,g.b,end),dot(g.a,g.b,end));
    add('flag',`Table <b>${esc(T.name)}</b> is ${k>.5?'on your right':k<-.5?'on your left':'right in front of you'}`,t.near||'')}
  else add('flag',`You are in <b>${esc(t.zone||T.name||'your zone')}</b>`,T.kind==='standing'?'Stand anywhere inside it.':'');
  return out}
const cap1=s=>s&&s[0].toUpperCase()+s.slice(1);
const turnOf=P=>{if(P.length<3)return 0;const c=cross(...P),d=dot(...P),a=Math.atan2(c,d);return Math.abs(a)<.35?0:a};

/* ---------- drawing ---------- */
/* Seats too far away to matter are dots; the guest's own section keeps a colour. */
function blockSVG(b,on,seat,u){const rows=SM.blockRows(b),c=on?WAY:'#c4cad6';
  return `<path d="${SM.hullPath(rows,SM.R+7)}" fill="${on?WAY:'#8b93a8'}" fill-opacity="${on?.1:.07}" stroke="${on?WAY:'#8b93a8'}" stroke-opacity="${on?.1:.07}" stroke-width="12" stroke-linejoin="round"/>`
    +rows.flatMap(r=>r.seats).map(p=>b.seatIds?.[p.label]||b.free?`<circle cx="${p.x}" cy="${p.y}" r="${SM.R-.4}" fill="${c}" ${on?'fill-opacity=".55"':''}/>`:'').join('')
    +(seat?rows.map(r=>{const a=r.seats[0],q=r.seats[1]||{x:a.x+1,y:a.y},l=hyp(a.x-q.x,a.y-q.y),me=r.row===seat.row.row;return on?`<text x="${r1(a.x+(a.x-q.x)/l*12)}" y="${r1(a.y+(a.y-q.y)/l*12+3)}" text-anchor="middle" font-size="${me?9:7.5}" font-weight="${me?800:600}" fill="${me?INK:'#8a90aa'}" ${FONT}>${esc(r.row)}</text>`:''}).join(''):'')}
/**
 * The whole drawing. u: map units in one screen pixel when the map opens, so names,
 * the line and the marks come out the same size on every map.
 */
function draw(F,w,{areas,u,focus,target}){const {L,R}=F,{pts,door,T,seat}=w,TT=L.filter(isT),tbox=boxOf(T);
  const mine=T.kind==='zone'?T:isT(T)?L.find(z=>z.kind==='zone'&&T.x>=z.x&&T.x<=z.x+z.w&&T.y>=z.y&&T.y<=z.y+z.h):null;
  let o=FP.roomSVG(R,LOOK);
  L.filter(e=>e.kind==='zone').forEach(z=>{const on=z===mine;o+=`<rect x="${z.x}" y="${z.y}" width="${z.w}" height="${z.h}" rx="16" fill="${on?WAY:'#8b93a8'}" fill-opacity="${on?.07:.06}"/>`});
  L.filter(e=>e.kind==='standing').forEach(z=>{const on=z===T;o+=`<rect x="${z.x}" y="${z.y}" width="${z.w}" height="${z.h}" rx="16" fill="${on?WAY:'#8b93a8'}" fill-opacity="${on?.16:.1}" ${on?`stroke="${WAY}" stroke-width="${r1(1.5*u)}"`:''}/>`});
  L.filter(e=>!isT(e)&&!['zone','standing','block','entrance','exit'].includes(e.kind)).forEach(f=>{o+=FP.piece({...f,name:''},LOOK,R)});
  L.filter(e=>e.kind==='block').forEach(b=>{o+=blockSVG(b,b===T,seat,u)});
  // Names are placed after the line, where they cover nothing.
  let readable=99;const busy=[],put=[];
  pts.slice(1).forEach((p,i)=>{const a=pts[i];busy.push({x:Math.min(a[0],p[0])-5*u,y:Math.min(a[1],p[1])-5*u,w:Math.abs(a[0]-p[0])+10*u,h:Math.abs(a[1]-p[1])+10*u})});
  TT.forEach(t=>{const me=t===T,b=ebox(t),f=furn(t,me?INK:'#ffffff',me),core=['round','cabaret'].includes(t.kind)?(20+t.seats*3)*1.75:Math.min(b.w,b.h)*.8,n=String(t.name||''),fs=clamp((me?13:10.5)*u,me?18:14,core/Math.max(1.5,n.length*.62));
    if(me)readable=fs/u;
    o+=`<g class="${me?'wfme':'wftb'}"><g transform="translate(${r1(t.x)} ${r1(t.y)}) rotate(${t.rot||0})">${f.svg}</g>${fs/u>=6?`<text x="${r1(t.x)}" y="${r1(t.y+fs*.36)}" text-anchor="middle" font-size="${r1(fs)}" font-weight="${me?800:650}" fill="${me?'#fff':'#6b7290'}" ${FONT}>${esc(n)}</text>`:''}</g>`;busy.push(b)});
  L.filter(e=>!isT(e)&&!FLAT.includes(e.kind)&&e.kind!=='block').forEach(e=>busy.push({...ebox(e),own:e.id}));
  // The door: a gap in the wall, named outside.
  L.filter(e=>['entrance','exit'].includes(e.kind)).forEach(e=>{const on=e===door,b=ebox(e);o+=`<rect x="${b.x-1}" y="${b.y-2}" width="${b.w+2}" height="${b.h+4}" fill="#fff"/><rect x="${b.x}" y="${b.y}" width="${b.w}" height="${b.h}" rx="${Math.min(b.w,b.h)/2}" fill="${on?WAY:'#aab2c2'}"/>`});
  const line=rounded(pts,22),lw=6*u,a=pts[0],z=pts[pts.length-1];
  o+=`<path d="${line}" fill="none" stroke="#fff" stroke-width="${r1(lw+5*u)}" stroke-linecap="round" stroke-linejoin="round"/><path d="${line}" pathLength="1" class="wfline" fill="none" stroke="${WAY}" stroke-width="${r1(lw)}" stroke-linecap="round" stroke-linejoin="round"/>`;
  // Small arrows along the longer pieces show which way to walk.
  pts.slice(1).forEach((p,i)=>{const q=pts[i],l=hyp(p[0]-q[0],p[1]-q[1]);if(l<46*u)return;const n=Math.max(1,Math.floor(l/(80*u))),an=r1(Math.atan2(p[1]-q[1],p[0]-q[0])*180/Math.PI);for(let k=0;k<n;k++){const s=(k+.5)/n;o+=`<path class="wfar" transform="translate(${r1(q[0]+(p[0]-q[0])*s)} ${r1(q[1]+(p[1]-q[1])*s)}) rotate(${an}) scale(${r1(u*12)/10})" d="M-1.3-2.1L1-0L-1.3 2.1" fill="none" stroke="#fff" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/>`}});
  o+=`<circle cx="${r1(a[0])}" cy="${r1(a[1])}" r="${r1(7*u)}" fill="#fff" stroke="${WAY}" stroke-width="${r1(3.5*u)}"/>`;
  if(seat)o+=`<circle cx="${seat.p.x}" cy="${seat.p.y}" r="${r1(Math.max(SM.R+1.5,6.5*u))}" fill="${INK}" stroke="#fff" stroke-width="${r1(1.6*u)}"/>`;
  else if(!isT(T))o+=`<circle cx="${r1(z[0])}" cy="${r1(z[1])}" r="${r1(7*u)}" fill="${INK}" stroke="#fff" stroke-width="${r1(2.5*u)}"/>`;
  busy.push({x:z[0]-10*u,y:z[1]-10*u,w:20*u,h:20*u});
  const tag=(x,y,s,{fs=11,w:wt=700,fill=INK,bg='',ls=0}={})=>{const f=fs*u,tw=s.length*f*(.6+ls)+(bg?16*u:0),th=bg?22*u:f*1.25;return {b:{x:x-tw/2,y:y-th/2,w:tw,h:th},s:`${bg?`<rect x="${r1(x-tw/2)}" y="${r1(y-th/2)}" width="${r1(tw)}" height="${r1(th)}" rx="${r1(7*u)}" fill="${bg}"/>`:''}<text x="${r1(x)}" y="${r1(y+f*.36)}" text-anchor="middle" font-size="${r1(f)}" font-weight="${wt}" fill="${fill}" ${fill==='#fff'?'':`stroke="#fff" stroke-opacity=".85" stroke-width="${r1(3*u)}" stroke-linejoin="round" paint-order="stroke"`} ${FONT}>${esc(s)}</text>`}};
  if(door||!L.some(e=>e.kind==='entrance')){const t=tag(a[0],R.h*U-a[1]<70?Math.max(a[1]+20*u,R.h*U+14*u):a[1]+20*u,door?.name||'Entrance',{fs:12,w:800});o+=t.s;busy.push(t.b)}
  // A small table or a seat gets its name on a flag above it.
  const small=isT(T)&&readable<9;
  if(seat||small){const nm=seat?`Row ${seat.row.row}, seat ${seat.p.num}`:String(T.name),x=seat?seat.p.x:T.x,top=seat?seat.p.y-8*u:tbox.y,fw=(nm.length*12*.6+18)*u,fx2=clamp(x,focus.x+fw/2+4*u,focus.x+focus.w-fw/2-4*u),y=top-18*u,below=y-13*u<focus.y,yy=below?(seat?seat.p.y+26*u:tbox.y+tbox.h+18*u):y,t=tag(fx2,yy,nm,{fs:12.5,w:800,fill:'#fff',bg:INK}),k=below?-1:1;
    o+=`<path d="M${r1(x-5*u)} ${r1(yy+k*10.5*u)}h${r1(10*u)}l${r1(-5*u)} ${r1(k*6*u)}z" fill="${INK}"/>${t.s}`;busy.push(t.b)}
  // Everything else: inside its piece if it fits, else beside it, else nowhere.
  const within=(b,x,y,w2,h2)=>b.x>=x&&b.y>=y&&b.x+b.w<=x+w2&&b.y+b.h<=y+h2,inside=b=>within(b,0,0,R.w*U,R.h*U)&&(!hits(b,focus)||within(b,focus.x+4*u,focus.y+3*u,focus.w-8*u,focus.h-6*u)),name=(e,s,opt,spots)=>{for(const [x,y,ink] of spots){const t=tag(x,y,s,{...opt,...(ink?{fill:ink}:{})});if(inside(t.b)&&!busy.some(q=>q.own!==e.id&&hits(q,t.b))&&!put.some(q=>hits(q,t.b))){put.push(t.b);o+=t.s;return}}};
  L.filter(e=>!isT(e)&&!QUIET.includes(e.kind)&&e.name).forEach(e=>{const b=ebox(e),[x,y]=mid(b),half=String(e.name).length*3.3*u,dark=['stage','screen','dj','bar'].includes(e.kind),fits=b.w>half*2+8*u&&b.h>15*u&&!['buffet','live','dessert','drinks','shisha','prayer'].includes(e.kind),opt={fs:11,w:700,fill:dark||e.kind==='host'?INK:MUTE},sideX=x<R.w*U/2?1:-1;
    name(e,e.name,opt,[...(fits?[[x,y,dark?'#fff':'']]:[]),[x,b.y+b.h+11*u],[x,b.y-10*u],[sideX>0?b.x+b.w+half+7*u:b.x-half-7*u,y],[sideX>0?b.x-half-7*u:b.x+b.w+half+7*u,y]])});
  const areaName=z=>z.kind==='zone'?areas.find(a=>a.id===z.area)?.name:z.name;
  L.filter(e=>['zone','standing','block'].includes(e.kind)).forEach(z=>{const nm=areaName(z),b=boxOf(z);if(!nm)return;const half=nm.length*3.5*u,on=z===mine||z===T,m=mid(b),x0=Math.max(b.x,focus.x)+half+10*u,x1=Math.min(b.x+b.w,focus.x+focus.w)-half-10*u;
    name(z,nm,{fs:11,w:800,fill:on?'#00748f':'#7b829b'},z.kind==='standing'?[m,[m[0],m[1]-22*u],[m[0],m[1]+22*u]]:z.kind==='block'?[[m[0],b.y],[m[0],b.y+b.h+6*u]]:[[x0,b.y+13*u],[x1,b.y+13*u],[x0,b.y-9*u],[x1,b.y-9*u],[x0,b.y+b.h-12*u],[x1,b.y+b.h-12*u],[x0,b.y+b.h+9*u],[x1,b.y+b.h+9*u]])});
  return o}

/* ---------- the card on the pass ---------- */
const IC={door:'M7 21V4h10v17M4 21h16M13.6 12.5v.01',up:'M12 20V5M6 11l6-6 6 6',right:'M6 20v-7a4 4 0 0 1 4-4h9M14 4l5 5-5 5',left:'M18 20v-7a4 4 0 0 0-4-4H5M10 4L5 9l5 5',flag:'M12 21s7-6.2 7-11.5A7 7 0 0 0 5 9.5C5 14.8 12 21 12 21ZM12 12a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z'};
const icon=k=>`<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true"><path d="${IC[k]}"/></svg>`;
const cache={};
/**
 * layout: the floor or event map in the app's format. room: the venue's real size, or null.
 * guessed: that size is only a guess, so say no distances. target: {table}|{block,seat}|{type}|{area}. areas: [{id,name}]. tile: [small label, big text] pairs.
 */
function card(key,{layout,room,guessed,target,areas,title,where,zone,tile}){
  const wide=innerWidth>=700,id=key+(wide?':w':'');let M=cache[id];
  if(!M){let F=place(layout,room);if(guessed)F.scale=false;let w=walk(F,target);if(!w)return '';
    const n=w.door?turnsFor(w.door,F.R):0,near=isT(w.T)?FP.nearOf(w.T,F.L.filter(e=>e.kind!=='entrance')):null;
    if(n){for(let i=0;i<n;i++)F=turn(F);w=walk(F,target)||w}
    const b=boxOf(w.T),flat=FLAT.includes(w.T.kind)||w.T.kind==='block',xs=w.pts.map(p=>p[0]),ys=w.pts.map(p=>p[1]),W=F.R.w*U,H=F.R.h*U;
    if(!flat){xs.push(b.x,b.x+b.w);ys.push(b.y,b.y+b.h)}
    let x0=Math.min(...xs)-90,x1=Math.max(...xs)+90,y0=Math.min(...ys)-80,y1=Math.max(...ys)+30;
    // Always enough of the room around the walk to recognise it.
    const need=Math.min(W+40,wide?900:560);if(x1-x0<need){const c=(x0+x1)/2;x0=c-need/2;x1=c+need/2}
    if(y1-y0<need*.62){y0=y1-need*.62}
    const slide=(a,z,lo,hi)=>z-a>=hi-lo?[a,z]:a<lo?[lo,lo+z-a]:z>hi?[hi-z+a,hi]:[a,z];[x0,x1]=slide(x0,x1,-20,W+20);if(y0<-20)y0=-20;
    const px=wide?520:322,ar=clamp((y1-y0)/(x1-x0),wide?.5:.8,wide?.8:1.2);
    // Room under the door for its name.
    let u=Math.max((x1-x0)/px,(y1-y0)/(px*ar));y1+=34*u;u=Math.max((x1-x0)/px,(y1-y0)/(px*ar));
    const focus={x:(x0+x1)/2-px*u/2,y:y1-px*ar*u,w:px*u,h:px*ar*u};[focus.x]=slide(focus.x,focus.x+focus.w,-20,W+20);
    const full={x:-24,y:-24,w:W+48,h:H+48};full.h=Math.max(full.h,y1+24);
    M=cache[id]={svg:draw(F,w,{areas,u,focus,target}),box:full,focus,ar,steps:steps(F,w,{near,zone}),len:metres(w.len,F.scale)}}
  const k='wf:'+id;SM.VIEWS[k]||(M.fresh=true);
  const map=SM.frame(k,null,{drawn:{svg:M.svg,box:M.box,mini:''},view:M.focus,mode:'route',soft:true,ar:M.ar,label:title+', with the way from the entrance'});
  const ctl=(a,l,p)=>`<button type="button" data-a="wfz" data-v="${a}" aria-label="${l}"><svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.9" stroke-linecap="round"><path d="${p}"/></svg></button>`;
  const h=`<section class="findseat${M.fresh?' fresh':''}" aria-label="${esc(title)}"><div class="wfh"><div><h3>${esc(title)}</h3><p>${cap1([where&&esc(where),M.len&&`${M.len} from the door`].filter(Boolean).join(' · '))}</p></div>${tile?`<div class="wftile">${tile.map(([l,v])=>`<span><small>${esc(l)}</small><b>${esc(v)}</b></span>`).join('')}</div>`:''}</div>
  <div class="wfmap">${map}<div class="wfbar"><div class="wfseg"><button type="button" class="on" aria-pressed="true" data-a="wfz" data-v="way">Your way</button><button type="button" aria-pressed="false" data-a="wfz" data-v="all">Whole map</button></div><div class="wfzoom">${ctl('out','Zoom out','M3 8h10')}${ctl('in','Zoom in','M3 8h10M8 3v10')}</div></div></div>
  <ol class="wfsteps">${M.steps.map(s=>`<li class="${s.i==='flag'?'end':''}"><i>${icon(s.i)}</i><div><span>${s.h}</span>${s.s?`<small>${esc(s.s)}</small>`:''}</div></li>`).join('')}</ol></section>`;
  M.fresh=false;return h}
return {card,walk,place,turn,steps}})();

Object.assign(ACT,{wfz:(v,el)=>{const card=el.closest('.findseat'),box=card?.querySelector('.smap');if(!box)return;
  if(v==='in'||v==='out')return SM.zoomAt(box,v==='in'?1.6:1/1.6);
  SM[v==='all'?'fit':'home'](box);card.querySelectorAll('.wfseg button').forEach(b=>{const on=b.dataset.v===v;b.classList.toggle('on',on);b.setAttribute('aria-pressed',on)})}});
