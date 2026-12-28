/* XTRA floor map: the venue's room or tent, drawn to scale.
   - One drawing for the live floor (staff), the guest's table picker, the editor and the printed plan.
   - The editor: real size in metres, zoom, many tables at once, alignment guides, undo,
     blocks of tables, ready tents and a check for problems.
   60 map units are one metre. A round table for 8 comes out at 1.5 m, 2.1 m with its chairs.
   Loaded before app.js, so it may only use app.js names (furn, isT, ebox, S, V...) at call time. */

/* Room pieces. as: the kind saved in the database when the piece has none of its own
   (its name goes in "shape"). w, h in metres. near: how a guest reads "close to it". */
const FIX={
  stage:{n:'Stage',w:6,h:2.4,g:'Show',near:'By the stage'},
  screen:{as:'stage',n:'Screen',w:4,h:.3,g:'Show',near:'By the screen'},
  dj:{n:'DJ',w:2.6,h:1.2,g:'Show',near:'By the DJ'},
  buffet:{as:'bar',n:'Buffet',w:6,h:1,g:'Food and service',near:'By the buffet'},
  live:{as:'bar',n:'Live cooking',w:3.6,h:1.2,g:'Food and service',near:'By the live cooking'},
  dessert:{as:'bar',n:'Desserts',w:3,h:1,g:'Food and service',near:'By the desserts'},
  drinks:{as:'bar',n:'Drinks',w:3,h:.9,g:'Food and service',near:'By the drinks'},
  bar:{n:'Bar',w:4.4,h:1.2,g:'Food and service',near:'By the bar'},
  shisha:{as:'bar',n:'Shisha',w:2.4,h:1.2,g:'Food and service',near:'By the shisha corner'},
  host:{as:'bar',n:'Host desk',w:1.6,h:.8,g:'Food and service'},
  cashier:{as:'bar',n:'Cashier',w:1.6,h:.8,g:'Food and service'},
  kitchen:{as:'stage',n:'Kitchen',w:5,h:3,g:'Food and service'},
  entrance:{n:'Entrance',w:2.4,h:.2,g:'Tent',near:'By the entrance'},
  exit:{as:'stage',n:'Exit',w:1.6,h:.2,g:'Tent'},
  pillar:{as:'stage',n:'Tent pole',w:.5,h:.5,g:'Tent'},
  wall:{as:'stage',n:'Partition',w:4,h:.2,g:'Tent'},
  lantern:{as:'stage',n:'Lantern',w:.8,h:.8,g:'Tent'},
  plant:{as:'stage',n:'Plant',w:.8,h:.8,g:'Tent'},
  prayer:{as:'stage',n:'Prayer area',w:4,h:3,g:'Tent'},
  kids:{as:'stage',n:'Kids corner',w:4,h:3,g:'Tent'},
  wc:{as:'stage',n:'Restrooms',w:3,h:2,g:'Tent'}};

const FP=(()=>{
const U=60,STEP=6;
const m1=u=>(Math.round(u/U*10)/10).toFixed(1).replace(/\.0$/,'')+' m';
const r1=v=>Math.round(v*10)/10,clamp=(v,a,b)=>Math.max(a,Math.min(b,v));
const uid=()=>crypto.randomUUID?.()??'10000000-1000-4000-8000-100000000000'.replace(/[018]/g,c=>(+c^crypto.getRandomValues(new Uint8Array(1))[0]&15>>+c/4).toString(16));
const ACOL=['#2e3192','#0b8aa3','#b4316f','#a86a00','#1c855b','#7450c9','#c04a32','#4b5a73'];
const areaCol=(areas,id)=>{const i=areas.findIndex(a=>a.id===id);return areas[i]?.color||ACOL[Math.max(0,i)%ACOL.length]};
const LIM={round:[2,14],square:[1,4],long:[2,24],sofa:[3,12],couch:[3,8],majlis:[4,16],cabaret:[2,10]};
const FONT='font-family="Archivo,system-ui,sans-serif"';

/* ---------- colours: staff screens follow the theme, guests and paper are always light ---------- */
const STAFF={floor:'var(--bg)',wall:'var(--fpwall)',pole:'var(--fppole)',zone:'var(--zone)',ink:'var(--ink)',mute:'var(--mute)',fix:'var(--fix)',line:'var(--fixline)',deep:'var(--fpdeep)',deepink:'var(--fpdeepink)',door:'var(--fpdoor)',gold:'#d8a53a'};
const LIGHT={floor:'#ffffff',wall:'#c3cad6',pole:'#12153f',zone:'#ffffff',ink:'#12153f',mute:'#5b6280',fix:'#eef1f5',line:'#c9d1dc',deep:'#12153f',deepink:'#ffffff',door:'#00a7c9',gold:'#c8922b'};

/* ---------- the room ---------- */
/* Maps drawn before rooms had a size: a room that holds the old canvas and everything on it. */
function roomOf(room,L){if(room?.w)return room;let w=1000,h=620;L.forEach(e=>{const b=ebox(e);w=Math.max(w,b.x+b.w+16);h=Math.max(h,b.y+b.h+16)});return {w:Math.ceil(w/U*2)/2,h:Math.ceil(h/U*2)/2,shape:'rect'}}
/* The outline as points, clockwise from the top left. */
function outline(R){const W=R.w*U,H=R.h*U,P=[];const arc=(cx,cy,rx,ry,a0,a1,n)=>{for(let i=0;i<=n;i++){const a=a0+(a1-a0)*i/n;P.push([cx+Math.cos(a)*rx,cy+Math.sin(a)*ry])}};
  if(R.shape==='oct'){const c=Math.min(W,H)*.24;return [[c,0],[W-c,0],[W,c],[W,H-c],[W-c,H],[c,H],[0,H-c],[0,c]]}
  if(R.shape==='round'){arc(W/2,H/2,W/2,H/2,-Math.PI/2,Math.PI*1.5-.001,72);return P}
  if(R.shape==='apse'){const r=Math.min(W,H)/2;if(W>=H){arc(W-r,r,r,r,-Math.PI/2,Math.PI/2,28);arc(r,r,r,r,Math.PI/2,Math.PI*1.5,28)}else{arc(r,r,r,r,Math.PI,Math.PI*2,28);arc(r,H-r,r,r,0,Math.PI,28)}return P}
  return [[0,0],[W,0],[W,H],[0,H]]}
const pathOf=P=>'M'+P.map(p=>r1(p[0])+' '+r1(p[1])).join('L')+'Z';
function inside(P,x,y){let c=false;for(let i=0,j=P.length-1;i<P.length;j=i++){const [xi,yi]=P[i],[xj,yj]=P[j];if((yi>y)!==(yj>y)&&x<(xj-xi)*(y-yi)/(yj-yi)+xi)c=!c}return c}
/* A frame pole at every corner and about every 5 metres in between, like a real tent. */
function poles(R){const P=outline(R),out=[],curved=R.shape==='round'||R.shape==='apse';
  if(!curved){P.forEach((a,i)=>{const b=P[(i+1)%P.length],l=Math.hypot(b[0]-a[0],b[1]-a[1]),n=Math.max(1,Math.round(l/(5*U)));for(let k=0;k<n;k++)out.push([a[0]+(b[0]-a[0])*k/n,a[1]+(b[1]-a[1])*k/n])});return out}
  const seg=P.map((a,i)=>{const b=P[(i+1)%P.length];return Math.hypot(b[0]-a[0],b[1]-a[1])}),tot=seg.reduce((s,v)=>s+v,0),n=Math.max(6,Math.round(tot/(5*U))),st=tot/n;let next=0,at=0;
  P.forEach((a,i)=>{const b=P[(i+1)%P.length];while(next<at+seg[i]&&out.length<n){const t=(next-at)/seg[i];out.push([a[0]+(b[0]-a[0])*t,a[1]+(b[1]-a[1])*t]);next+=st}at+=seg[i]});return out}
function roomSVG(R,T){const d=pathOf(outline(R));
  return `<path d="${d}" fill="${T.floor}" stroke="${T.wall}" stroke-width="9" stroke-linejoin="round"/>`}
const poleSVG=(R,T)=>poles(R).map(([x,y])=>`<rect x="${r1(x-5.5)}" y="${r1(y-5.5)}" width="11" height="11" rx="2.5" fill="${T.pole}"/>`).join('');

/* ---------- turned a quarter for tall phone screens ---------- */
function turn(L,R){const H=R.h*U;return {room:{...R,w:R.h,h:R.w},L:L.map(e=>isT(e)?{...e,x:H-e.y,y:e.x,rot:((e.rot||0)+90)%360}:{...e,x:H-(e.y+e.h),y:e.x,w:e.h,h:e.w})}}

/* ---------- room pieces ---------- */
/* A name inside the piece when it fits, otherwise just outside it. */
function label(f,T,{out=false,ink=T.ink}={}){const nm=(f.name||'').toUpperCase();if(!nm)return '';const {x,y,w,h}=f,vert=h>w*1.25,L=vert?h:w,S2=vert?w:h,fs=clamp(Math.min(S2*.36,L/(nm.length*.78+1)),12,24),fits=!out&&S2>=26&&nm.length*fs*.74<L-8;
  const cx=x+w/2,cy=y+h/2;
  if(fits)return `<text x="${r1(cx)}" y="${r1(cy+fs*.36)}" text-anchor="middle" font-size="${r1(fs)}" font-weight="800" letter-spacing="${r1(fs*.1)}" fill="${ink}" ${FONT} ${vert?`transform="rotate(-90 ${r1(cx)} ${r1(cy)})"`:''}>${esc(nm)}</text>`;
  return vert?`<text x="${r1(x+w+16)}" y="${r1(cy+4)}" text-anchor="middle" font-size="13" font-weight="700" letter-spacing="1.2" fill="${T.mute}" ${FONT} transform="rotate(-90 ${r1(x+w+12)} ${r1(cy)})">${esc(nm)}</text>`
    :`<text x="${r1(cx)}" y="${r1(y+h+17)}" text-anchor="middle" font-size="13" font-weight="700" letter-spacing="1.2" fill="${T.mute}" ${FONT}>${esc(nm)}</text>`}
/* Things standing along a counter: n copies of draw(x,y) down its long side. */
function along(f,step,draw){const vert=f.h>f.w,L=vert?f.h:f.w,n=Math.max(1,Math.floor((L-8)/step));let s='';for(let i=0;i<n;i++){const t=(i+.5)/n*L;s+=vert?draw(f.x+f.w/2,f.y+t,true):draw(f.x+t,f.y+f.h/2,false)}return s}
function piece(f,T=LIGHT,R=null){const {x,y,w,h}=f,cx=x+w/2,cy=y+h/2,k=f.kind,s=Math.min(w,h),box=(fill,rx=8,stroke=T.line)=>`<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${Math.min(rx,s/2)}" fill="${fill}" stroke="${stroke}" stroke-width="1.5"/>`;
  const RW=R?R.w*U:cx*2,RH=R?R.h*U:cy*2;
  if(k==='entrance'||k==='exit'){const vert=h>w,c=k==='exit'?T.mute:T.door,nx=vert?(cx<RW/2?1:-1):0,ny=vert?0:(cy<RH/2?1:-1),ex=k==='exit'?-1:1,ax=cx+nx*24,ay=cy+ny*24;
    const lx=cx+nx*44,ly=cy+ny*44;
    return `<rect x="${x-1}" y="${y-1}" width="${w+2}" height="${h+2}" fill="${T.floor}"/><rect x="${x}" y="${y}" width="${w}" height="${h}" rx="${s/2}" fill="${c}"/><path transform="translate(${ax} ${ay}) rotate(${Math.atan2(ny*ex,nx*ex)*180/Math.PI})" d="M-7 0H7M1 -6L7 0L1 6" fill="none" stroke="${c}" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/><text x="${lx}" y="${ly+(vert?4:ny>0?10:0)}" text-anchor="middle" font-size="14" font-weight="800" letter-spacing="1.6" fill="${T.ink}" ${FONT} ${vert?`transform="rotate(-90 ${lx} ${ly})"`:''}>${esc((f.name||'').toUpperCase())}</text>`}
  if(k==='stage'){const ny=Math.abs(cy-RH/2)/RH>=Math.abs(cx-RW/2)/RW,dn=cy<RH/2,rt=cx<RW/2;
    const e=ny?`M${x+10} ${dn?y+h-8:y+8}H${x+w-10}`:`M${rt?x+w-8:x+8} ${y+10}V${y+h-10}`;
    return `${box(T.deep,10,'none')}<path d="${e}" stroke="${T.deepink}" stroke-opacity=".5" stroke-width="3" stroke-dasharray="1 9" stroke-linecap="round" fill="none"/>${label(f,T,{ink:T.deepink})}`}
  if(k==='screen'){const vert=h>w,d=vert?(cx<RW/2?1:-1):(cy<RH/2?1:-1),l=90;
    const beam=vert?`M${cx} ${y}L${cx+d*l} ${y-22}V${y+h+22}L${cx} ${y+h}Z`:`M${x} ${cy}L${x-22} ${cy+d*l}H${x+w+22}L${x+w} ${cy}Z`;
    return `<path d="${beam}" fill="${T.ink}" opacity=".05"/>${box(T.deep,4,'none')}${label(f,T,{out:true})}`}
  if(k==='dj')return `${box(T.deep,8,'none')}${[-1,1].map(d=>{const vert=h>w,q=(vert?h:w)*.31*d,px=vert?cx:cx+q,py=vert?cy+q:cy,r=Math.min(s*.3,(vert?h:w)*.15);return `<circle cx="${px}" cy="${py}" r="${r}" fill="none" stroke="${T.deepink}" stroke-opacity=".5" stroke-width="2"/><circle cx="${px}" cy="${py}" r="2.5" fill="${T.deepink}"/>`}).join('')}<text x="${cx}" y="${cy+5}" text-anchor="middle" font-size="14" font-weight="800" fill="${T.deepink}" ${FONT}>${esc((f.name||'').slice(0,6).toUpperCase())}</text>`;
  if(k==='buffet')return box(T.fix)+along(f,56,(a,b,v)=>`<g transform="translate(${r1(a)} ${r1(b)}) ${v?'rotate(90)':''}"><rect x="-21" y="${-s*.28}" width="42" height="${s*.56}" rx="6" fill="${T.floor}" stroke="${T.line}" stroke-width="1.5"/><path d="M-21 0H21M-5 ${-s*.14}h10" stroke="${T.mute}" stroke-opacity=".6" stroke-width="1.6" stroke-linecap="round"/></g>`)+label(f,T,{out:true});
  if(k==='live')return box(T.fix)+along(f,62,(a,b,v)=>`<g transform="translate(${r1(a)} ${r1(b)}) ${v?'rotate(90)':''}"><circle r="${s*.3}" fill="${T.floor}" stroke="${T.mute}" stroke-opacity=".7" stroke-width="2"/><circle r="${s*.18}" fill="none" stroke="${T.gold}" stroke-width="2" stroke-dasharray="4 3"/><path d="M${s*.3} 0h11" stroke="${T.mute}" stroke-width="3.5" stroke-linecap="round"/></g>`)+label(f,T,{out:true});
  if(k==='dessert')return box(T.fix)+along(f,44,(a,b)=>`<circle cx="${r1(a)}" cy="${r1(b)}" r="${s*.29}" fill="${T.floor}" stroke="${T.line}" stroke-width="1.5"/><circle cx="${r1(a)}" cy="${r1(b)}" r="${s*.17}" fill="none" stroke="${T.gold}" stroke-width="1.8"/><circle cx="${r1(a)}" cy="${r1(b)}" r="3" fill="${T.gold}"/>`)+label(f,T,{out:true});
  if(k==='drinks')return box(T.fix)+along(f,20,(a,b,v)=>[-1,1].map(d=>`<circle cx="${r1(v?a+d*s*.2:a)}" cy="${r1(v?b:b+d*s*.2)}" r="5" fill="${T.floor}" stroke="${T.door}" stroke-width="1.8"/>`).join(''))+label(f,T,{out:true});
  if(k==='bar'){const vert=h>w,L=vert?h:w,n=Math.max(2,Math.floor(L/38));let st='';for(let i=0;i<n;i++){const t=(i+.5)/n*L,far=vert?(cx<RW/2?x+w+11:x-11):(cy<RH/2?y+h+11:y-11);st+=vert?`<circle cx="${far}" cy="${r1(y+t)}" r="7"/>`:`<circle cx="${r1(x+t)}" cy="${far}" r="7"/>`}
    return `<g fill="${T.floor}" stroke="${T.line}" stroke-width="1.5">${st}</g>${box(T.deep,10,'none')}<rect x="${x+6}" y="${y+6}" width="${Math.max(1,w-12)}" height="${Math.max(1,h-12)}" rx="6" fill="none" stroke="${T.deepink}" stroke-opacity=".22" stroke-width="1.5"/>${label(f,T,{ink:T.deepink})}`}
  if(k==='shisha')return box(T.fix)+along(f,46,(a,b)=>`<circle cx="${r1(a)}" cy="${r1(b)}" r="12" fill="${T.floor}" stroke="${T.mute}" stroke-opacity=".7" stroke-width="1.8"/><circle cx="${r1(a)}" cy="${r1(b)}" r="4.5" fill="${T.gold}"/><path d="M${r1(a+10)} ${r1(b+7)}q9 5 5 13" fill="none" stroke="${T.mute}" stroke-opacity=".7" stroke-width="2" stroke-linecap="round"/>`)+label(f,T,{out:true});
  if(k==='pillar')return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="4" fill="${T.pole}"/><circle cx="${cx}" cy="${cy}" r="${s*.2}" fill="none" stroke="${T.floor}" stroke-width="2"/>`;
  if(k==='wall')return `<rect x="${x}" y="${y}" width="${w}" height="${h}" rx="3" fill="${T.wall}"/>`;
  if(k==='lantern'){const q=s*.36,sq=`<rect x="${cx-q}" y="${cy-q}" width="${2*q}" height="${2*q}" rx="1.5" fill="${T.gold}"`;return `${sq}/>${sq} transform="rotate(45 ${cx} ${cy})"/><circle cx="${cx}" cy="${cy}" r="${q*.5}" fill="${T.floor}"/>`}
  if(k==='plant'){let p='';for(let i=0;i<8;i++){const a=i*Math.PI/4;p+=`<ellipse cx="${r1(cx+Math.cos(a)*s*.27)}" cy="${r1(cy+Math.sin(a)*s*.27)}" rx="${s*.22}" ry="${s*.11}" transform="rotate(${i*45} ${r1(cx+Math.cos(a)*s*.27)} ${r1(cy+Math.sin(a)*s*.27)})"/>`}return `<g fill="#5fa77f">${p}</g><circle cx="${cx}" cy="${cy}" r="${s*.12}" fill="#2f7a53"/>`}
  if(k==='prayer'){let p='';const cw=36,rh=58,nc=Math.floor((w-16)/cw),nr=Math.floor((h-34)/rh);for(let r=0;r<nr;r++)for(let c=0;c<nc;c++){const px=x+w/2-nc*cw/2+c*cw+4,py=y+h-10-(nr-r)*rh+4;p+=`<path d="M${r1(px)} ${r1(py+50)}V${r1(py+14)}q0-10 14-14q14 4 14 14V${r1(py+50)}Z"/>`}
    return `${box(T.fix,10)}<g fill="${T.floor}" stroke="${T.line}" stroke-width="1.5">${p}</g><text x="${cx}" y="${y+20}" text-anchor="middle" font-size="13" font-weight="800" letter-spacing="1.2" fill="${T.ink}" ${FONT}>${esc((f.name||'').toUpperCase())}</text>`}
  return box(T.fix,k==='kids'?18:8)+(k==='kitchen'||k==='kids'||k==='wc'?`<rect x="${x+6}" y="${y+6}" width="${Math.max(1,w-12)}" height="${Math.max(1,h-12)}" rx="${k==='kids'?13:4}" fill="none" stroke="${T.line}" stroke-width="1.5" stroke-dasharray="5 6"/>`:'')+label(f,T)}

/* ---------- tables ---------- */
const topR=t=>t.kind==='round'?20+t.seats*3:t.kind==='cabaret'?26+t.seats*3:0;
const nameFs=t=>{const r=topR(t);return r?clamp(r*.6,16,30):t.kind==='couch'?17:t.kind==='majlis'||t.kind==='sofa'?19:21};
/* t with its chairs, its name and a line below it. */
function tableSVG(t,{fill,tint=true,ink,name=t.name,line='',occ=0,after='',shade=''}){const f=furn(t,fill,tint,occ),a=nameFs(t),b=clamp(a*.62,11.5,17),two=!!line;
  return `<g transform="translate(${r1(t.x)} ${r1(t.y)}) rotate(${t.rot||0})" ${shade}>${f.svg}</g><text x="${r1(t.x)}" y="${r1(t.y+(two?a*.36-b*.55:a*.36))}" text-anchor="middle" font-size="${r1(a)}" font-weight="800" fill="${ink}" ${FONT}>${esc(name)}</text>${two?`<text x="${r1(t.x)}" y="${r1(t.y+a*.36+b*.62)}" text-anchor="middle" font-size="${r1(b)}" font-weight="600" fill="${ink}" opacity=".82" class="fpl" ${FONT}>${esc(line)}</text>`:''}${after}`}
/* An area: a soft carpet with its name on a tab in the corner. */
/* above: the tab sits on top of the area, for turned maps where tables fill that corner. */
function zoneSVG(z,{name,sub='',color,T,tint=true,strong=false,tab='',above=false}){const nm=name.toUpperCase(),fs=clamp(Math.min(z.w,z.h)/22,15,24),tw=nm.length*fs*.74,room=z.w-36,show=nm&&room>fs*3,cut=tw>room?nm.slice(0,Math.max(2,Math.floor(room/(fs*.74))-1))+'…':nm,w1=Math.min(tw,room),withSub=sub&&w1+sub.length*fs*.46+16<room;
  return `<rect x="${z.x}" y="${z.y}" width="${z.w}" height="${z.h}" rx="16" fill="${tint?color:T.zone}" fill-opacity="${tint?(strong?.13:.065):1}" stroke="${tint?color:T.line}" stroke-opacity="${tint?.4:1}" stroke-width="1.5"/>
  ${show?`<g ${tab} ${above&&z.y>fs*1.75?`transform="translate(-4 ${r1(-fs*1.75-9)})"`:''}><rect x="${z.x+6}" y="${z.y+6}" width="${r1(w1+(withSub?sub.length*fs*.48+14:0)+22)}" height="${r1(fs*1.75)}" rx="9" fill="${tint?color:'transparent'}" fill-opacity="${tint?.12:1}"/><text x="${z.x+17}" y="${r1(z.y+6+fs*1.22)}" font-size="${r1(fs)}" font-weight="800" letter-spacing="${r1(fs*.06)}" fill="${tint?color:T.ink}" class="fpzn" ${FONT}>${esc(cut)}${withSub?`<tspan dx="9" font-weight="600" letter-spacing="0" font-size="${r1(fs*.84)}" fill="${T.mute}">${esc(sub)}</tspan>`:''}</text></g>`:''}`}
const SHADOW='<filter id="fpsh" x="-20%" y="-20%" width="140%" height="150%"><feDropShadow dx="0" dy="2" stdDeviation="2.4" flood-color="#0c1033" flood-opacity=".13"/></filter>';
/** The box the whole drawing needs: the room, plus anything that sticks out of it. */
function extent(L,R,pad=34){let x0=0,y0=0,x1=R.w*U,y1=R.h*U;L.forEach(e=>{const b=ebox(e);x0=Math.min(x0,b.x);y0=Math.min(y0,b.y);x1=Math.max(x1,b.x+b.w);y1=Math.max(y1,b.y+b.h)});return {x:x0-pad,y:y0-pad,w:x1-x0+2*pad,h:y1-y0+2*pad}}
/** A thumbnail: shapes only. */
function mini(L,areas,R,T=LIGHT){return `<path d="${pathOf(outline(R))}" fill="${T.floor}" stroke="${T.wall}" stroke-width="${r1(Math.max(R.w,R.h)*.6)}"/>`+L.filter(e=>e.kind==='zone').map(z=>`<rect x="${z.x}" y="${z.y}" width="${z.w}" height="${z.h}" rx="16" fill="${areaCol(areas,z.area)}" opacity=".1"/>`).join('')
  +L.filter(e=>e.kind!=='zone').map(e=>{if(!isT(e))return `<rect x="${e.x}" y="${e.y}" width="${e.w}" height="${e.h}" rx="6" fill="${e.kind==='entrance'?T.door:e.kind==='lantern'?T.gold:['stage','dj','bar','screen'].includes(e.kind)?T.deep:T.line}"/>`;
    const b=ebox(e),c=areaCol(areas,e.zone||areaOf2(e,L,areas));return topR(e)?`<circle cx="${r1(e.x)}" cy="${r1(e.y)}" r="${topR(e)+8}" fill="${c}"/>`:`<rect x="${r1(b.x+5)}" y="${r1(b.y+5)}" width="${r1(b.w-10)}" height="${r1(b.h-10)}" rx="10" fill="${c}"/>`}).join('')}
const thumb=T=>{const B=extent(T.layout,T.room,30);return `<svg viewBox="${B.x} ${B.y} ${B.w} ${B.h}" aria-hidden="true">${mini(T.layout,T.areas,T.room)}</svg>`};
const roomSet=()=>VENUES[S.vi].raw.settings?.room||null;

/* ================= the live floor (staff) ================= */
function live(narrow){let L=VDATA[S.vi].layout,R=roomOf(roomSet(),L);const areas=VDATA[S.vi].areas,T=STAFF,turned=narrow&&R.w>R.h*1.1;
  const area=new Map(L.filter(isT).map(t=>[t.id,areaOf(t)]));if(turned)({L,room:R}=turn(L,R));
  const TT=L.filter(isT),filt=S.fq||S.fst;let o=`<defs>${SHADOW}</defs>${roomSVG(R,T)}`;
  L.filter(e=>e.kind==='zone').forEach(z=>{const A=areas.find(a=>a.id===z.area)||{name:'Area'},inZ=TT.filter(t=>area.get(t.id)===z.area),busy=inZ.filter(t=>tstate(t)!=='free').length;
    o+=zoneSVG(z,{name:A.name,sub:inZ.length?`${busy} of ${inZ.length} taken`:'',color:areaCol(areas,z.area),T,tint:false,above:turned})});
  o+=poleSVG(R,T);L.filter(e=>!isT(e)&&e.kind!=='zone').forEach(f=>o+=piece(f,T,R));
  const sel=S.sheet&&(S.sheet.k==='table'?S.sheet.id:S.sheet.k==='booking'||S.sheet.k==='bill'?B(S.sheet.id)?.table:null);
  TT.forEach(t=>{const st=tstate(t),b=atTable(t.id),occ=['seated','bill','arrived'].includes(st)&&b?Math.min(t.seats,st==='arrived'?b.arrivedN||b.party:Math.max(b.arrivedN,b.party)):0;
    const ink=st==='free'?'var(--ink)':st==='bill'?'var(--billink)':st==='seated'?'var(--seatink)':'var(--chipink)',nm=b?first(b):t.seats+' seats',bx=ebox(t),tag=tableTag(st,b);let after='';
    if(tag){const ts=16,w=tag.t.length*ts*.6+20,h=27,ty=bx.y+bx.h-7,fill={late:'var(--red)',bill:'var(--yellow)',door:'var(--green)'}[tag.c]||'var(--bg)',ti={late:'#fff',bill:'var(--chipink)',door:'var(--chipink)'}[tag.c]||'var(--ink)';
      after+=`<g class="ttag"><rect x="${r1(t.x-w/2)}" y="${r1(ty)}" width="${r1(w)}" height="${h}" rx="${h/2}" fill="${fill}" ${fill==='var(--bg)'?'stroke="var(--line)"':''}/><text x="${r1(t.x)}" y="${r1(ty+h/2+ts*.36)}" text-anchor="middle" font-size="${ts}" font-weight="700" fill="${ti}" class="num">${esc(tag.t)}</text></g>`}
    if(b&&(isVip(b)||b.note)){const r=topR(t),px=r1(t.x+(r?r*.74:Math.min(bx.w/2-14,44))),py=r1(t.y-(r?r*.74:20));
      after+=isVip(b)?`<circle cx="${px}" cy="${py}" r="11" fill="var(--ink)" stroke="var(--bg)" stroke-width="2"/><path transform="translate(${px} ${py}) scale(1.2)" d="M0-5.2l1.5 3.1 3.4.5-2.5 2.4.6 3.4L0 2.6-3 4.2l.6-3.4-2.5-2.4 3.4-.5z" fill="var(--yellow)"/>`
        :`<circle cx="${px}" cy="${py}" r="9" fill="var(--bg)" stroke="var(--ink)" stroke-width="1.6"/><path d="M${px-4} ${py-2}h8M${px-4} ${py+2}h5" stroke="var(--ink)" stroke-width="1.6" stroke-linecap="round"/>`}
    o+=`<g class="tb${sel===t.id?' sel':''}${filt&&!tableHit(t)?' dim':''}" data-id="${t.id}" tabindex="0" role="button" aria-label="Table ${esc(t.name)}, ${STL[st]}${b?', '+esc(G(b.gid).name):''}" data-a="table" data-v="${t.id}">${tableSVG(t,{fill:SFILL[st],tint:st!=='free',ink,line:nm.length>9?nm.slice(0,8)+'…':nm,occ,after,shade:'filter="url(#fpsh)"'})}</g>`});
  const Bx=extent(L,R,26);Bx.h+=Bx.w*(narrow?.1:.05);
  return SM.frame('floor:'+VENUES[S.vi].id+(turned?':t':''),null,{drawn:{svg:o,box:Bx,mini:mini(L,areas,R,STAFF)},soft:true,label:'Floor map',ar:clamp(Bx.h/Bx.w,.5,narrow?1.7:.95)})}

/* ================= the guest's table picker ================= */
const gapTo=(a,b)=>Math.hypot(Math.max(0,b.x-(a.x+a.w),a.x-(b.x+b.w)),Math.max(0,b.y-(a.y+a.h),a.y-(b.y+b.h)));
/* What a guest would say about where the table is. */
function nearOf(t,L){let best=null,bd=3.2*U;const a=ebox(t);L.forEach(f=>{const n=FIX[f.kind]?.near;if(!n||isT(f))return;const d=gapTo(a,ebox(f));if(d<bd){bd=d;best=n}});return best}
const fitsParty=t=>t.seats>=S.gp.party;
function guestMap(){const gp=S.gp,host=document.querySelector('.gmap'),wide=(host?.clientWidth||Math.min(innerWidth,480))>=560;
  let L=PUB.layout,R=roomOf(PUB.room,L);const areas=PUB.areas,T=LIGHT,L0=L,turned=!wide&&R.w>R.h*1.1,tk=pubTaken();if(turned)({L,room:R}=turn(L,R));
  let o=`<defs>${SHADOW}</defs>${roomSVG(R,T)}`;const zones=L.filter(e=>e.kind==='zone'),picked=gp.table&&pubEL(gp.table);
  zones.forEach(z=>{const A=areas.find(a=>a.id===z.area);if(A)o+=zoneSVG(z,{name:A.name,color:areaCol(areas,z.area),T,strong:picked?.zone===z.area,above:turned})});
  o+=poleSVG(R,T);L.filter(e=>!isT(e)&&e.kind!=='zone').forEach(f=>o+=piece(f,T,R));
  let small=false,taken=false;
  L.filter(isT).forEach(t=>{const out=tk.has(t.id),me=gp.table===t.id,tiny=!out&&!fitsParty(t),c=areaCol(areas,t.zone);if(out)taken=true;if(tiny)small=true;
    const b=me?ebox(t):null,after=me?`<circle cx="${r1(t.x)}" cy="${r1(t.y)}" r="${r1(Math.max(b.w,b.h)/2+7)}" fill="none" stroke="#12153f" stroke-width="3.5" class="fppulse"/>`:'';
    o+=`<g class="fpt${out?' out':tiny?' tiny':''}" ${out?'':`data-a="gptable" data-v="${t.id}" tabindex="0"`} role="button" aria-pressed="${me}" aria-label="Table ${esc(t.name)}, ${t.seats} seats${out?', taken':tiny?', too small for your group':''}">${tableSVG(t,{fill:me?'#12153f':out?'#e1e5ec':tiny?'#ffffff':c,tint:!tiny,ink:me?'#fff':out?'#9aa1b5':tiny?'#8a90aa':'#fff',line:out?'Taken':t.seats+' seats',occ:me?gp.party:0,after,shade:out?'':'filter="url(#fpsh)"'})}</g>`});
  const Bx=extent(L,R,24);Bx.h+=Bx.w*(wide?.05:.1);const free=L.filter(t=>isT(t)&&!tk.has(t.id)&&fitsParty(t)).length;
  const map=SM.frame('gp:'+PUB.slug+(turned?':t':''),null,{drawn:{svg:o,box:Bx,mini:mini(L,areas,R)},soft:true,label:'Pick your table',ar:clamp(Bx.h/Bx.w,.5,wide?.8:1.55)});
  const A=picked&&areas.find(a=>a.id===picked.zone),near=picked&&nearOf(picked,L0);
  const key=(st,l)=>`<span><i style="${st}"></i>${l}</span>`;
  // A sitting can have its own minimum and deposit (booking.js).
  const min=A?mainMin(A):0,dep=A?mainDep(A):0;
  return `<div class="fpg"><div class="fpg-top"><span>${free?`<b class="num">${free}</b> free table${free===1?'':'s'} for ${gN(gp.party)}`:`No free table for ${gN(gp.party)} this night`}</span>${free?'<button type="button" data-fp="best">Pick the best for us</button>':''}</div>${map}
  <div class="fpg-key">${areas.filter(a=>zones.some(z=>z.area===a.id)).map(a=>key(`background:${areaCol(areas,a.id)}`,esc(a.name))).join('')}${taken?key('background:#e1e5ec','Taken'):''}${small?key('background:#fff;box-shadow:inset 0 0 0 1.5px #b9c3ce','Too small'):''}</div>
  <div class="fpg-card${picked?' on':''}" aria-live="polite">${picked?`<b class="fpg-n" style="background:${areaCol(areas,picked.zone)}">${esc(picked.name)}</b><div><b>${esc(KLABEL[picked.kind]||'Table')} for ${picked.seats}</b><span>${[A&&esc(A.name),near].filter(Boolean).join(' · ')}</span></div>${A&&(min||dep)?`<div class="fpg-p">${min?`<span>Min spend <b>${egp(min)}</b></span>`:''}${dep?`<span>Deposit <b>${egp(dep)}</b></span>`:''}</div>`:''}`:'<span>Tap a table to see its seats and price. Pinch or use + to zoom in.</span>'}</div></div>`}
/* The smallest free table that fits, in the chosen area first, closest to the stage. */
function best(){const gp=S.gp,tk=pubTaken(),L=PUB.layout,st=L.find(e=>e.kind==='stage')||L.find(e=>e.kind==='screen'),R=roomOf(PUB.room,L),px=st?st.x+st.w/2:R.w*U/2,py=st?st.y+st.h/2:R.h*U/2;
  const c=L.filter(t=>isT(t)&&!tk.has(t.id)&&fitsParty(t)).map(t=>({t,s:(t.seats-gp.party)*400+Math.hypot(t.x-px,t.y-py)+(t.zone===gp.area?0:4000)})).sort((a,b)=>a.s-b.s)[0]?.t;
  if(c&&gp.table!==c.id)ACT.gptable(c.id)}

/* ================= problems on the map ================= */
function polyOf(e){if(!isT(e))return [[e.x,e.y],[e.x+e.w,e.y],[e.x+e.w,e.y+e.h],[e.x,e.y+e.h]];
  const f=furn(e,'',0);if(topR(e)){const r=f.bw/2-2;return Array.from({length:16},(_,i)=>[e.x+Math.cos(i*Math.PI/8)*r,e.y+Math.sin(i*Math.PI/8)*r])}
  const a=(e.rot||0)*Math.PI/180,c=Math.cos(a),s=Math.sin(a),w=f.bw/2-2,h=f.bh/2-2;return [[-w,-h],[w,-h],[w,h],[-w,h]].map(([x,y])=>[e.x+x*c-(y+f.cy)*s,e.y+x*s+(y+f.cy)*c])}
function overlap(P,Q){for(const [A,B2] of [[P,Q],[Q,P]])for(let i=0;i<A.length;i++){const a=A[i],b=A[(i+1)%A.length],nx=b[1]-a[1],ny=a[0]-b[0];let p1=-1e9,q0=1e9;A.forEach(p=>p1=Math.max(p1,p[0]*nx+p[1]*ny));B2.forEach(p=>q0=Math.min(q0,p[0]*nx+p[1]*ny));if(q0>=p1)return false}return true}
function apart(P,Q){let d=1e9;const seg=(p,a,b)=>{const dx=b[0]-a[0],dy=b[1]-a[1],t=clamp(((p[0]-a[0])*dx+(p[1]-a[1])*dy)/(dx*dx+dy*dy||1),0,1);return Math.hypot(p[0]-a[0]-t*dx,p[1]-a[1]-t*dy)};
  for(const [A,B2] of [[P,Q],[Q,P]])for(const p of A)for(let i=0;i<B2.length;i++)d=Math.min(d,seg(p,B2[i],B2[(i+1)%B2.length]));return d}
const AISLE=.45*U,FLAT=['zone','lantern'];
function check(L,R){const out=[],T=L.filter(isT),F=L.filter(e=>!isT(e)&&!FLAT.includes(e.kind)),Z=L.filter(e=>e.kind==='zone'),W=outline(R),P=new Map([...T,...F].map(e=>[e.id,{p:polyOf(e),b:ebox(e)}])),nm=e=>e.name||KLABEL[e.kind]||FIX[e.kind]?.n||'item';
  T.forEach((a,i)=>{const A=P.get(a.id);
    if(A.p.some(([x,y])=>!inside(W,x,y)))out.push({bad:true,ids:[a.id],t:`${nm(a)} is outside the walls`});
    if(!Z.some(z=>a.x>=z.x&&a.x<=z.x+z.w&&a.y>=z.y&&a.y<=z.y+z.h))out.push({ids:[a.id],t:`${nm(a)} is not inside an area`});
    for(let j=i+1;j<T.length;j++){const b=T[j],Q=P.get(b.id);if(gapTo(A.b,Q.b)>AISLE)continue;if(overlap(A.p,Q.p))out.push({bad:true,ids:[a.id,b.id],t:`${nm(a)} and ${nm(b)} overlap`});else{const d=apart(A.p,Q.p);if(d<AISLE)out.push({ids:[a.id,b.id],t:`Only ${Math.max(1,Math.round(d/U*100))} cm between ${nm(a)} and ${nm(b)}`})}}
    F.forEach(f=>{const Q=P.get(f.id),door=f.kind==='entrance'||f.kind==='exit',g=gapTo(A.b,Q.b);if(door){if(g<1.2*U)out.push({bad:true,ids:[a.id,f.id],t:`${nm(a)} blocks the ${nm(f).toLowerCase()}`})}else if(g<=0&&overlap(A.p,Q.p))out.push({bad:true,ids:[a.id,f.id],t:`${nm(a)} is on top of ${nm(f)}`})})});
  const by={};T.forEach(t=>(by[t.name]=by[t.name]||[]).push(t.id));Object.entries(by).forEach(([n,ids])=>{if(ids.length>1)out.push({bad:true,ids,t:`${ids.length} tables are named ${n}`})});
  if(T.length&&!F.some(f=>f.kind==='entrance'))out.push({ids:[],t:'No entrance yet. Guests get walking directions from it.'});
  return out.sort((a,b)=>!!b.bad-!!a.bad)}

/* ================= building blocks of tables ================= */
/* How big one table is with its chairs, and where its middle sits. */
const foot=(kind,seats,rot=0)=>{const b=ebox({kind,seats,rot,x:0,y:0});return {w:b.w,h:b.h,cx:b.x+b.w/2,cy:b.y+b.h/2}};
/* rows x cols tables around (x, y), gap metres of free floor between chairs. */
function blockAt(b){const f=foot(b.kind,b.seats,b.rot),px=f.w+b.gap*U,py=f.h+b.gap*U,out=[];
  for(let r=0;r<b.rows;r++)for(let c=0;c<b.cols;c++){const off=b.stagger&&r%2?px/2:0;out.push({kind:b.kind,seats:b.seats,rot:b.rot||0,x:r1(b.x+(c-(b.cols-1)/2)*px+off-(b.stagger?px/4:0)-f.cx),y:r1(b.y+(r-(b.rows-1)/2)*py-f.cy)})}return out}
/* As many as fit inside an area, under its name. */
function fitBlock(z,b){const f=foot(b.kind,b.seats,b.rot),g=b.gap*U,top=44,pad=12,w=z.w-2*pad-(b.stagger?(f.w+g)/2:0),h=z.h-top-pad;
  return {...b,cols:clamp(Math.floor((w+g)/(f.w+g)),1,30),rows:clamp(Math.floor((h+g)/(f.h+g)),1,30),x:z.x+z.w/2,y:z.y+top+h/2}}
function numberFor(L,pre,n){const used=new Set(L.filter(isT).map(t=>t.name)),out=[];let k=1;while(out.length<n){if(!used.has(pre+k))out.push(pre+k);k++}return out}
const letterOf=(areas,id)=>((areas.find(a=>a.id===id)||areas[0])?.name.match(/[A-Za-z]/)?.[0]||'T').toUpperCase();

/* ---------- ready tents ---------- */
const READY=[['show','Show tent','Stage in front, VIP sofas, round tables behind'],['family','Family iftar','Long tables and a buffet on both sides'],['suhoor','Suhoor lounge','Sofas, majlis floor seating, screen and shisha'],['company','Company iftar','Many round tables of 10 for corporate groups'],['small','Small tent','A cosy tent for 60 guests'],['empty','Empty tent','Just the walls and an entrance. Build it yourself']];
function ready(k){const L=[],areas=[],m=v=>v*U;
  const zone=(name,x,y,w,h,...bs)=>{const id=uid();areas.push({id,name,min:0,dep:0,color:ACOL[areas.length%ACOL.length]});const z={id,kind:'zone',area:id,x:m(x),y:m(y),w:m(w),h:m(h),rot:0};L.unshift(z);
    bs.forEach(([kind,seats,gap,part,o={}])=>{const r=part?{x:m(x+part[0]),y:m(y+part[1]),w:m(part[2]),h:m(part[3])}:z,T=blockAt(fitBlock(r,{kind,seats,gap,rot:0,...o})),N=numberFor(L,letterOf(areas,id),T.length);T.forEach((t,i)=>L.push({...t,id:uid(),name:N[i]}))})};
  const fx=(kind,x,y,w,h,name=FIX[kind].n)=>L.push({id:uid(),kind,name,x:m(x),y:m(y),w:m(w||FIX[kind].w),h:m(h||FIX[kind].h),rot:0});
  const door=(kind,side,at,R)=>{const w=FIX[kind].w,h=.2;side==='b'?fx(kind,at-w/2,R.h-.1,w,h):side==='t'?fx(kind,at-w/2,-.1,w,h):side==='l'?fx(kind,-.1,at-w/2,h,w):fx(kind,R.w-.1,at-w/2,h,w)};
  let room;
  if(k==='show'){room={w:30,h:21,shape:'rect'};
    zone('VIP',4,4.4,22,3.6,['sofa',8,.8]);zone('Main',.8,8.8,26.6,10.2,['round',8,.9]);
    fx('stage',11,.8,8,2.6);fx('dj',20,1.4);fx('lantern',6,1.7);fx('lantern',24.4,1.7);
    fx('buffet',28,10.4,1,7);fx('host',17.4,19.4);door('entrance','b',15,room);door('exit','l',2.4,room);door('exit','r',2.4,room)}
  if(k==='family'){room={w:30,h:20,shape:'rect'};
    zone('Family',2.6,1.6,24.8,7.6,['long',12,1]);zone('Garden',2.6,9.8,24.8,7.6,['long',12,1]);
    fx('buffet',.7,5,1,9);fx('buffet',28.3,5,1,9);fx('dessert',4,18.2);fx('drinks',8.4,18.2);fx('host',17.6,18.3);door('entrance','b',15,room);door('exit','l',2.4,room);door('exit','r',2.4,room)}
  if(k==='suhoor'){room={w:26,h:18,shape:'oct'};
    zone('Lounge',5,3.2,16,5.2,['sofa',6,.8]);zone('Majlis',1,8.9,11.6,5,['majlis',8,.8]);zone('Terrace',13.4,8.9,11.6,5,['couch',5,.8]);
    fx('screen',11,1,4,.3);fx('drinks',9,15.6);fx('shisha',5.6,15.4);fx('plant',4.4,2.6);fx('plant',20.8,2.6);door('entrance','b',15,room);door('exit','r',6.4,room)}
  if(k==='company'){room={w:40,h:25,shape:'rect'};
    zone('Main',2.8,4.8,34.4,17.2,['round',10,.9]);
    fx('stage',15,.8,10,3);fx('screen',9,1,4,.3);fx('screen',27,1,4,.3);fx('buffet',.8,8,1,10);fx('buffet',38.2,8,1,10);fx('host',22.6,23.2);door('entrance','b',20,room);door('exit','l',3,room);door('exit','r',3,room)}
  if(k==='small'){room={w:16,h:13,shape:'rect'};
    zone('Main',1,3.6,14,6.9,['round',6,.8]);
    fx('stage',5.5,.7,5,1.9);fx('lantern',4,1.2);fx('lantern',11.2,1.2);fx('buffet',1,11.2,4.6,1);door('entrance','b',9.5,room);door('exit','r',2,room)}
  if(k==='empty'){room={w:20,h:15,shape:'rect'};zone('Main',.8,.8,18.4,12.4);door('entrance','b',10,room)}
  return {layout:L,areas,room}}

/* ================= the editor ================= */
const E={vid:null,v:null,sel:new Set(),undo:[],redo:[],cur:null,saved:null,room:null,clip:null,block:null,drag:null,pts:{},space:false,issues:[],guides:[],dirty:false,busy:null,timer:null,status:'saved automatically'};
const D=()=>VDATA[S.vi],L=()=>D().layout,el=id=>L().find(e=>e.id===id),picked=()=>L().filter(e=>E.sel.has(e.id)),room=()=>roomOf(E.room,L());
const snap=()=>JSON.stringify({L:L(),A:D().areas,R:E.room});
const typing=()=>document.activeElement?.matches?.('input,select,textarea');
const isWide=e=>!isT(e)&&e.kind!=='zone'&&(e.kind==='entrance'||e.kind==='exit'||e.kind==='wall'||e.kind==='screen');
/* A change is done: remember it for undo, redraw and save. key joins quick repeats (typing) into one step. */
function commit(key,{ins=true}={}){const s=snap();if(s!==E.cur){if(!(key&&key===E.key&&Date.now()-E.kt<1500)){E.undo.push(E.cur);if(E.undo.length>120)E.undo.shift()}E.redo=[];E.cur=s;E.key=key;E.kt=Date.now();save()}paint();if(ins)side()}
function restore(s){const o=JSON.parse(s);D().layout=o.L;D().areas=o.A;E.room=o.R;E.cur=s;E.key=null;E.sel=new Set([...E.sel].filter(el));paint();side()}
function undo(){if(!E.undo.length)return;E.redo.push(E.cur);restore(E.undo.pop());save()}
function redo(){if(!E.redo.length)return;E.undo.push(E.cur);restore(E.redo.pop());save()}
const say=t=>{E.status=t;const n=document.getElementById('fpst');if(n)n.textContent=t};
function save(){E.dirty=true;say('saving…');clearTimeout(E.timer);E.timer=setTimeout(flush,700)}
/** Sends the map now if it changed. Also runs before the venue reloads, so nothing is lost on the way out. */
async function flush(){if(E.busy)await E.busy;if(!E.dirty||!S)return;clearTimeout(E.timer);if(E.drag){E.timer=setTimeout(flush,400);return}
  E.dirty=false;const vi=S.vi,VD=VDATA[vi],vid=VENUES[vi].id,mine=E.vid===vid,at=mine?snap():null,R=E.room,cur=VENUES[vi].raw.settings=VENUES[vi].raw.settings||{};
  E.busy=(async()=>{try{await PUT(`/venues/${vid}/floor`,{items:layoutToFloor(VD.layout,VD.areas)});
      if(mine&&R&&JSON.stringify(R)!==JSON.stringify(cur.room)){await PATCH(`/venues/${vid}`,{settings:{room:R}});cur.room=R}
      if(mine)E.saved=at;if(!E.dirty)say('saved')}
    catch(e){if(e.status===401){toast(e.message);signOut();return}
      if(e.status&&e.status<500){toast(e.message);if(mine&&E.saved){E.undo.push(E.cur);restore(E.saved);E.undo.pop();E.dirty=false;clearTimeout(E.timer);say('saved')}else say('not saved')}
      else{E.dirty=true;say('not saved yet, trying again');clearTimeout(E.timer);E.timer=setTimeout(flush,5000)}}
    finally{E.busy=null}})();return E.busy}

/* ---------- the canvas ---------- */
const svg=()=>document.getElementById('fpc');
const kpx=()=>{const s=svg();return s?E.v.w/(s.clientWidth||800):1};
function fit(ids){const s=svg();if(!s)return;const W=s.clientWidth||800,H=s.clientHeight||560;let B;
  if(ids?.length){let x0=1e9,y0=1e9,x1=-1e9,y1=-1e9;ids.map(el).filter(Boolean).forEach(e=>{const b=ebox(e);x0=Math.min(x0,b.x);y0=Math.min(y0,b.y);x1=Math.max(x1,b.x+b.w);y1=Math.max(y1,b.y+b.h)});const p=3*U;B={x:x0-p,y:y0-p,w:x1-x0+2*p,h:y1-y0+2*p}}
  else B=extent(L(),room(),20);
  const px=26,k=Math.max(B.w/(W-px-14),B.h/(H-px-14));E.v={w:W*k,h:H*k,x:B.x+B.w/2-(W+px)*k/2,y:B.y+B.h/2-(H+px)*k/2};view0()}
function view0(){const s=svg();if(!s||!E.v)return;E.v.h=E.v.w*(s.clientHeight||560)/(s.clientWidth||800);s.classList.toggle('far',kpx()>2.6);s.setAttribute('viewBox',`${E.v.x} ${E.v.y} ${E.v.w} ${E.v.h}`);overlay();const z=document.getElementById('fpz');if(z)z.textContent=Math.round(100/kpx())+'%'}
function zoom(f,cx,cy){const s=svg();if(!s)return;const r=s.getBoundingClientRect(),fx=cx==null?.5:(cx-r.left)/r.width,fy=cy==null?.5:(cy-r.top)/r.height,w=clamp(E.v.w/f,4*U,Math.max(room().w,room().h)*U*4),mx=E.v.x+E.v.w*fx,my=E.v.y+E.v.h*fy,h=w*E.v.h/E.v.w;E.v={w,h,x:mx-w*fx,y:my-h*fy};view0()}
const pt=e=>{const r=svg().getBoundingClientRect();return {x:E.v.x+(e.clientX-r.left)/r.width*E.v.w,y:E.v.y+(e.clientY-r.top)/r.height*E.v.h}};
function world(){const R=room(),areas=D().areas,T=STAFF,Ls=L(),d=pathOf(outline(R)),bad=new Set(),warn=new Set();E.issues=check(Ls,R);E.issues.forEach(i=>i.ids.forEach(x=>{if(isT(el(x)||{}))(i.bad?bad:warn).add(x)}));
  let o=`<defs><pattern id="fpg1" width="${U}" height="${U}" patternUnits="userSpaceOnUse"><path d="M${U} 0H0V${U}" fill="none" stroke="var(--fpgrid)" stroke-width="1.4"/></pattern><clipPath id="fpcl"><path d="${d}"/></clipPath>${SHADOW}</defs>${roomSVG(R,T)}<g clip-path="url(#fpcl)"><rect width="${R.w*U}" height="${R.h*U}" fill="url(#fpg1)"/></g>`;
  Ls.filter(e=>e.kind==='zone').forEach(z=>{const A=areas.find(a=>a.id===z.area)||{name:'Area'},c=areaCol(areas,z.area),n=Ls.filter(t=>isT(t)&&areaOf2(t,Ls,areas)===z.area);o+=`<g class="el zone" data-id="${z.id}">${zoneSVG(z,{name:A.name,sub:n.length?`${n.length} tables · ${n.reduce((s,t)=>s+t.seats,0)} seats`:'',color:c,T,tab:`class="ztab" data-tab="${z.id}"`})}</g>`});
  o+=poleSVG(R,T);
  Ls.filter(e=>!isT(e)&&e.kind!=='zone').forEach(f=>o+=`<g class="el" data-id="${f.id}">${piece(f,T,R)}<rect x="${f.x-6}" y="${f.y-6}" width="${f.w+12}" height="${f.h+12}" fill="transparent"/></g>`);
  Ls.filter(isT).forEach(t=>{const b=ebox(t),c=bad.has(t.id)?'var(--red)':warn.has(t.id)?'#e39a14':null;o+=`<g class="el" data-id="${t.id}">${tableSVG(t,{fill:'var(--top)',tint:false,ink:areaCol(areas,areaOf2(t,Ls,areas)),line:t.seats+' seats',shade:'filter="url(#fpsh)"',after:c?`<rect x="${r1(b.x)}" y="${r1(b.y)}" width="${r1(b.w)}" height="${r1(b.h)}" rx="${topR(t)?r1(b.w/2):12}" fill="${c}" fill-opacity=".1" stroke="${c}" stroke-width="2.5"/>`:''})}</g>`});
  return o}
/* Rulers, selection, guides and handles: always the same size on screen. */
function overlay(){const g=document.getElementById('fpu');if(!g)return;const k=kpx(),v=E.v,R=room(),W=R.w*U,H=R.h*U,rw=24*k,stepM=[.5,1,2,5,10,20,50].find(s=>s*U/k>=44)||50,sub=stepM>=5?stepM/5:stepM/2,P=picked();let o='';
  if(E.drag?.mode==='box'){const a=E.drag,x=Math.min(a.x0,a.x),y=Math.min(a.y0,a.y);o+=`<rect x="${x}" y="${y}" width="${Math.abs(a.x-a.x0)}" height="${Math.abs(a.y-a.y0)}" fill="var(--fpsel)" fill-opacity=".1" stroke="var(--fpsel)" stroke-width="${1.2*k}"/>`}
  if(E.block)o+=`<g opacity=".62" class="fpghost" style="cursor:move">${blockAt(E.block).map(t=>tableSVG({...t,name:''},{fill:'var(--fpsel)',ink:'#fff',line:''})).join('')}</g>`;
  const dx=E.drag?.dx||0,dy=E.drag?.dy||0,mv=E.drag?.mode==='move';
  P.forEach(e=>{const b=ebox(e),p=4*k,x=b.x-p+(mv?dx:0),y=b.y-p+(mv?dy:0);o+=`<rect x="${x}" y="${y}" width="${b.w+2*p}" height="${b.h+2*p}" rx="${8*k}" fill="none" stroke="var(--fpsel)" stroke-width="${2*k}"/>`});
  E.guides.forEach(q=>{o+=q.d?`<path d="${q.d}" stroke="#ff3d7f" stroke-width="${1.3*k}" fill="none"/>`:'';if(q.t){const w=(q.t.length*6.6+12)*k;o+=`<rect x="${q.x-w/2}" y="${q.y-9*k}" width="${w}" height="${18*k}" rx="${5*k}" fill="#ff3d7f"/><text x="${q.x}" y="${q.y+4*k}" text-anchor="middle" font-size="${11.5*k}" font-weight="700" fill="#fff" ${FONT}>${q.t}</text>`}});
  if(P.length===1&&!E.block&&!mv){const e=P[0],b=ebox(e),hs=isT(e)?[]:isWide(e)?(e.w>=e.h?['w','e']:['n','s']):['nw','n','ne','e','se','s','sw','w'];
    hs.forEach(h=>{const x=h.includes('w')?b.x:h.includes('e')?b.x+b.w:b.x+b.w/2,y=h.includes('n')?b.y:h.includes('s')?b.y+b.h:b.y+b.h/2;o+=`<g data-h="${h}" style="cursor:${{n:'ns',s:'ns',e:'ew',w:'ew',nw:'nwse',se:'nwse',ne:'nesw',sw:'nesw'}[h]}-resize"><rect x="${x-14*k}" y="${y-14*k}" width="${28*k}" height="${28*k}" fill="transparent"/><rect x="${x-5*k}" y="${y-5*k}" width="${10*k}" height="${10*k}" rx="${2.5*k}" fill="var(--bg)" stroke="var(--fpsel)" stroke-width="${2*k}"/></g>`});
    if(isT(e)){const x=b.x+b.w/2,y=b.y-26*k;o+=`<path d="M${x} ${b.y-4*k}V${y}" stroke="var(--fpsel)" stroke-width="${1.6*k}"/><g data-h="rot" style="cursor:grab"><circle cx="${x}" cy="${y}" r="${15*k}" fill="transparent"/><circle cx="${x}" cy="${y}" r="${6.5*k}" fill="var(--bg)" stroke="var(--fpsel)" stroke-width="${2*k}"/></g>`}
    if(!isT(e)||E.drag?.mode==='rot'){const t=isT(e)?`${Math.round(e.rot||0)}°`:isWide(e)?m1(Math.max(e.w,e.h)):`${m1(e.w)} × ${m1(e.h)}`,w=(t.length*6.8+14)*k,y=b.y+b.h+10*k;o+=`<rect x="${b.x+b.w/2-w/2}" y="${y}" width="${w}" height="${20*k}" rx="${6*k}" fill="var(--fpsel)"/><text x="${b.x+b.w/2}" y="${y+14*k}" text-anchor="middle" font-size="${12*k}" font-weight="700" fill="#fff" ${FONT}>${t}</text>`}}
  // Rulers
  let t='';const f=11*k;
  for(let m=Math.floor(v.x/U/sub)*sub;m*U<v.x+v.w;m+=sub){const x=m*U;if(x<-1||x>W+1)continue;const big=Math.abs(m/stepM-Math.round(m/stepM))<.01;t+=`<path d="M${x} ${v.y+rw}v${-(big?8:4)*k}" stroke="var(--mute)" stroke-width="${k}"/>${big?`<text x="${x}" y="${v.y+12*k}" text-anchor="middle" font-size="${f}" font-weight="600" fill="var(--mute)" ${FONT}>${+m.toFixed(1)}</text>`:''}`}
  for(let m=Math.floor(v.y/U/sub)*sub;m*U<v.y+v.h;m+=sub){const y=m*U;if(y<-1||y>H+1)continue;const big=Math.abs(m/stepM-Math.round(m/stepM))<.01;t+=`<path d="M${v.x+rw} ${y}h${-(big?8:4)*k}" stroke="var(--mute)" stroke-width="${k}"/>${big?`<text x="${v.x+8*k}" y="${y}" text-anchor="middle" font-size="${f}" font-weight="600" fill="var(--mute)" transform="rotate(-90 ${v.x+8*k} ${y})" dy="${4*k}" ${FONT}>${+m.toFixed(1)}</text>`:''}`}
  o+=`<path d="M${v.x} ${v.y}h${v.w}v${rw}H${v.x+rw}V${v.y+v.h}h${-rw}Z" fill="var(--panel)"/>${t}<text x="${v.x+rw/2}" y="${v.y+rw/2+4*k}" text-anchor="middle" font-size="${f}" font-weight="800" fill="var(--mute)" ${FONT}>m</text>`;
  g.innerHTML=o}
function paint(){const w=document.getElementById('fpw');if(!w)return;w.innerHTML=world();overlay();bar()}

/* ---------- moving things: snap to a neighbour's line, equal gaps, or 10 cm ---------- */
function snapMove(ids,dx,dy){const Ls=L(),me=E.drag.main,b0=ebox(me),moving=new Set(ids),k=kpx(),near=8*k,R=room();E.guides=[];
  const c=isT(me)?{x:me.x,y:me.y}:{x:b0.x+b0.w/2,y:b0.y+b0.h/2};let bx=null,by=null;
  const X=v=>{const d=v-(c.x+dx);if(Math.abs(d)<near&&(!bx||Math.abs(d)<Math.abs(bx.d)))bx={d,v}},Y=v=>{const d=v-(c.y+dy);if(Math.abs(d)<near&&(!by||Math.abs(d)<Math.abs(by.d)))by={d,v}};
  // Doors stick to the walls and turn with them.
  if((me.kind==='entrance'||me.kind==='exit')&&ids.length===1){const W=R.w*U,H=R.h*U,x=c.x+dx,y=c.y+dy,s=[['l',x],['r',W-x],['t',y],['b',H-y]].sort((a,b)=>a[1]-b[1])[0];
    if(s[1]<1.2*U){const len=Math.max(me.w,me.h),th=Math.min(me.w,me.h),v=s[0]==='l'||s[0]==='r';return {dx:0,dy:0,door:{w:v?th:len,h:v?len:th,x:s[0]==='l'?-th/2:s[0]==='r'?W-th/2:clamp(Math.round((x-len/2)/STEP)*STEP,0,W-len),y:s[0]==='t'?-th/2:s[0]==='b'?H-th/2:clamp(Math.round((y-len/2)/STEP)*STEP,0,H-len)}}}}
  const others=Ls.filter(e=>!moving.has(e.id)&&(me.kind==='zone'?e.kind==='zone':e.kind!=='zone'));
  others.forEach(e=>{const b=ebox(e),ex=isT(e)?e.x:b.x+b.w/2,ey=isT(e)?e.y:b.y+b.h/2;X(ex);Y(ey);if(!isT(me)){X(b.x+b0.w/2);X(b.x+b.w-b0.w/2);X(b.x+b.w+b0.w/2);X(b.x-b0.w/2);Y(b.y+b0.h/2);Y(b.y+b.h-b0.h/2);Y(b.y+b.h+b0.h/2);Y(b.y-b0.h/2)}});
  X(R.w*U/2);Y(R.h*U/2);
  if(isT(me)){const px=c.x+dx,py=by?by.v:c.y+dy,qx=bx?bx.v:px,O=others.filter(isT);
    const row=O.filter(e=>Math.abs(e.y-py)<3).map(e=>e.x).sort((a,b)=>a-b),col=O.filter(e=>Math.abs(e.x-qx)<3).map(e=>e.y).sort((a,b)=>a-b);
    const even=(A,p,add)=>{const l=A.filter(v=>v<p-20),r=A.filter(v=>v>p+20),a=l.at(-1),a2=l.at(-2),z=r[0],z2=r[1];if(a2!=null)add(a+(a-a2));if(z2!=null)add(z-(z2-z));if(a!=null&&z!=null)add((a+z)/2)};
    even(row,px,X);even(col,py,Y)}
  let nx=bx?dx+bx.d:Math.round((c.x+dx)/STEP)*STEP-c.x,ny=by?dy+by.d:Math.round((c.y+dy)/STEP)*STEP-c.y;
  const y0=-.2*U,x0=-.2*U;nx=clamp(nx,x0-b0.x,R.w*U+.2*U-b0.x-b0.w);ny=clamp(ny,y0-b0.y,R.h*U+.2*U-b0.y-b0.h);
  if(bx)E.guides.push({d:`M${bx.v} 0V${R.h*U}`});if(by)E.guides.push({d:`M0 ${by.v}H${R.w*U}`});
  // Free floor to the closest neighbour on each side, in metres.
  if(isT(me)&&ids.length===1){const b={x:b0.x+nx,y:b0.y+ny,w:b0.w,h:b0.h},O=others.map(e=>ebox(e)),ov=(a,b2,s,l)=>a[s]<b2[s]+b2[l]&&b2[s]<a[s]+a[l],pick=(f,g)=>O.filter(f).sort((p,q)=>g(p)-g(q))[0];
    const l=pick(o=>ov(o,b,'y','h')&&o.x+o.w<=b.x,o=>b.x-o.x-o.w),r=pick(o=>ov(o,b,'y','h')&&o.x>=b.x+b.w,o=>o.x-b.x-b.w),t=pick(o=>ov(o,b,'x','w')&&o.y+o.h<=b.y,o=>b.y-o.y-o.h),d=pick(o=>ov(o,b,'x','w')&&o.y>=b.y+b.h,o=>o.y-b.y-b.h),my=b.y+b.h/2,mx=b.x+b.w/2,lab=(g,x,y,dd)=>{if(g>2&&g<5*U)E.guides.push({d:dd,t:m1(g),x,y})};
    if(l)lab(b.x-l.x-l.w,(b.x+l.x+l.w)/2,my,`M${l.x+l.w} ${my}H${b.x}`);if(r)lab(r.x-b.x-b.w,(r.x+b.x+b.w)/2,my,`M${b.x+b.w} ${my}H${r.x}`);if(t)lab(b.y-t.y-t.h,mx,(b.y+t.y+t.h)/2,`M${mx} ${t.y+t.h}V${b.y}`);if(d)lab(d.y-b.y-b.h,mx,(d.y+b.y+b.h)/2,`M${mx} ${b.y+b.h}V${d.y}`)}
  return {dx:nx,dy:ny}}
function shift(e,dx,dy){e.x=r1(e.x+dx);e.y=r1(e.y+dy)}
/* An area carries everything standing on it. */
function withInside(ids){const out=new Set(ids),Ls=L();ids.map(el).filter(e=>e?.kind==='zone').forEach(z=>Ls.forEach(e=>{if(e.kind==='zone'||e.kind==='entrance'||e.kind==='exit')return;const b=ebox(e),x=isT(e)?e.x:b.x+b.w/2,y=isT(e)?e.y:b.y+b.h/2;if(x>=z.x&&x<=z.x+z.w&&y>=z.y&&y<=z.y+z.h)out.add(e.id)}));return [...out]}
function copies(src,dx,dy){const Ls=L(),out=[];src.filter(e=>e.kind!=='zone').forEach(e=>{const c={...e,id:uid()};shift(c,dx,dy);if(isT(c))c.name=numberFor(Ls,(e.name.match(/^\D+/)||[letterOf(D().areas,areaOf2(c,Ls,D().areas))])[0].slice(0,4),1)[0];Ls.push(c);out.push(c)});return out}

document.addEventListener('pointerdown',e=>{const s=e.target.closest?.('#fpc');if(!s)return;if(typing())document.activeElement.blur();
  E.pts[e.pointerId]={x:e.clientX,y:e.clientY};const ids=Object.keys(E.pts);try{s.setPointerCapture(e.pointerId)}catch(_){}e.preventDefault();s.focus({preventScroll:true});
  if(ids.length===2){const [a,b]=ids.map(i=>E.pts[i]);E.drag={mode:'pinch',d:Math.hypot(a.x-b.x,a.y-b.y),cx:(a.x+b.x)/2,cy:(a.y+b.y)/2};E.guides=[];paint();return}
  const p=pt(e),touch=e.pointerType==='touch',add=e.shiftKey||e.metaKey||e.ctrlKey,h=e.target.closest('[data-h]')?.dataset.h,g=e.target.closest('.el'),id=g?.dataset.id,tab=e.target.closest('[data-tab]');
  const pan=()=>{E.drag={mode:'pan',sx:e.clientX,sy:e.clientY,vx:E.v.x,vy:E.v.y,id}};
  if(E.block&&e.target.closest('.fpghost')){E.drag={mode:'ghost',x0:p.x-E.block.x,y0:p.y-E.block.y};return}
  if(E.space||e.button===1)return pan();
  if(h){const one=picked()[0];E.drag={mode:h==='rot'?'rot':'size',h,x0:p.x,y0:p.y,o:{...one}};return}
  // Areas move by their name tab, or anywhere once they are picked. Their floor is for drawing a selection box.
  if(id&&(!g.classList.contains('zone')||tab||(E.sel.has(id)&&!add))){
    if(touch&&!E.sel.has(id))return pan();
    if(add){E.sel.has(id)?E.sel.delete(id):E.sel.add(id);paint();side();return}
    if(!E.sel.has(id)){E.sel=new Set([id]);E.block=null;side()}
    E.drag={mode:'move',main:el(id),x0:p.x,y0:p.y,dx:0,dy:0,alt:e.altKey,ids:withInside([...E.sel]),id};overlay();return}
  if(touch)return pan();
  E.drag={mode:'box',x0:p.x,y0:p.y,x:p.x,y:p.y,id,add}});
document.addEventListener('pointermove',e=>{const d=E.drag;if(!d||!E.pts[e.pointerId]||!svg())return;E.pts[e.pointerId]={x:e.clientX,y:e.clientY};
  if(d.mode==='pinch'){const [a,b]=Object.values(E.pts);if(!b)return;const n=Math.hypot(a.x-b.x,a.y-b.y),cx=(a.x+b.x)/2,cy=(a.y+b.y)/2,k=kpx();E.v.x-=(cx-d.cx)*k;E.v.y-=(cy-d.cy)*k;zoom(n/d.d,cx,cy);d.d=n;d.cx=cx;d.cy=cy;return}
  if(d.mode==='pan'){const k=kpx();if(Math.hypot(e.clientX-d.sx,e.clientY-d.sy)>5)d.moved=true;if(d.moved){E.v.x=d.vx-(e.clientX-d.sx)*k;E.v.y=d.vy-(e.clientY-d.sy)*k;view0()}return}
  const p=pt(e);
  if(d.mode==='ghost'){E.block.x=Math.round((p.x-d.x0)/STEP)*STEP;E.block.y=Math.round((p.y-d.y0)/STEP)*STEP;E.block.zone=null;overlay();return}
  if(d.mode==='box'){d.x=p.x;d.y=p.y;d.moved=d.moved||Math.hypot(p.x-d.x0,p.y-d.y0)>5*kpx();overlay();return}
  if(d.mode==='rot'){const t=el(d.o.id);t.rot=(Math.round((Math.atan2(p.y-t.y,p.x-t.x)*180/Math.PI+90)/15)*15+360)%360;d.moved=true;paint();return}
  if(d.mode==='size'){const t=el(d.o.id),o=d.o,min=t.kind==='zone'?1.5*U:isWide(t)?.5*U:.3*U,q=v=>Math.round(v/STEP)*STEP;let x0=o.x,y0=o.y,x1=o.x+o.w,y1=o.y+o.h;const dx=p.x-d.x0,dy=p.y-d.y0;
    if(d.h.includes('w'))x0=Math.min(q(x0+dx),x1-min);if(d.h.includes('e'))x1=Math.max(q(x1+dx),x0+min);if(d.h.includes('n'))y0=Math.min(q(y0+dy),y1-min);if(d.h.includes('s'))y1=Math.max(q(y1+dy),y0+min);
    Object.assign(t,{x:x0,y:y0,w:x1-x0,h:y1-y0});d.moved=true;paint();return}
  if(d.mode==='move'){const dx=p.x-d.x0,dy=p.y-d.y0;if(!d.moved&&Math.hypot(dx,dy)<4*kpx())return;
    if(!d.moved&&d.alt){const src=picked(),c=copies(src,0,0);if(c.length){E.sel=new Set(c.map(x=>x.id));d.main=c[0];d.ids=[...E.sel];paint()}}
    d.moved=true;const s=snapMove(d.ids,dx,dy);
    if(s.door){Object.assign(d.main,s.door);d.dx=d.dy=0;d.x0=p.x;d.y0=p.y;E.guides=[];paint();return}
    d.dx=s.dx;d.dy=s.dy;const w=document.getElementById('fpw');d.ids.forEach(i=>w.querySelector(`[data-id="${i}"]`)?.setAttribute('transform',`translate(${s.dx} ${s.dy})`));overlay()}});
const drop=e=>{if(!E.pts[e.pointerId])return;delete E.pts[e.pointerId];const d=E.drag;if(!d)return;if(d.mode==='pinch'){if(!Object.keys(E.pts).length)E.drag=null;return}E.drag=null;E.guides=[];if(!svg())return;
  if(d.mode==='pan'){if(!d.moved){E.sel=new Set(d.id&&!E.space?[d.id]:[]);paint();side()}return}
  if(d.mode==='box'){const inn=b=>b.x+b.w/2>Math.min(d.x0,d.x)&&b.x+b.w/2<Math.max(d.x0,d.x)&&b.y+b.h/2>Math.min(d.y0,d.y)&&b.y+b.h/2<Math.max(d.y0,d.y);
    if(!d.moved)E.sel=new Set(d.id?[d.id]:[]);else{const hit=L().filter(x=>x.kind!=='zone'&&inn(ebox(x))).map(x=>x.id);E.sel=new Set([...(d.add?E.sel:[]),...hit])}paint();side();return}
  if(d.mode==='move'&&d.moved&&(d.dx||d.dy))d.ids.map(el).filter(Boolean).forEach(x=>shift(x,d.dx,d.dy));
  if(d.moved)commit();else overlay()};
document.addEventListener('pointerup',drop);document.addEventListener('pointercancel',drop);
document.addEventListener('wheel',e=>{if(!e.target.closest?.('#fpc'))return;e.preventDefault();if(e.shiftKey){E.v.x+=(e.deltaX||e.deltaY)*kpx();view0();return}zoom(Math.exp(-e.deltaY*(e.deltaMode?.05:e.ctrlKey?.01:.0016)),e.clientX,e.clientY)},{passive:false});
addEventListener('resize',()=>{if(svg()&&E.v)view0()});

document.addEventListener('keydown',e=>{if(!svg()||typing()||document.querySelector('dialog[open]')||S.sheet)return;const c=e.metaKey||e.ctrlKey,k=e.key.toLowerCase(),go=f=>{e.preventDefault();f()};
  if(c&&k==='z')return go(e.shiftKey?redo:undo);if(c&&k==='y')return go(redo);
  if(c&&k==='a')return go(()=>{E.sel=new Set(L().filter(isT).map(t=>t.id));paint();side()});
  if(c&&k==='d')return go(OPS.dup);if(c&&k==='c'){E.clip=picked().map(x=>({...x}));return}
  if(c&&k==='v'&&E.clip?.length)return go(()=>{const n=copies(E.clip,U*.7,U*.7);E.clip=n.map(x=>({...x}));E.sel=new Set(n.map(x=>x.id));commit()});
  if(c)return;
  if(k===' '){if(!e.target.closest('button')){e.preventDefault();E.space=true;svg().classList.add('pan')}return}
  if(k==='escape')return go(()=>{E.block=null;E.sel.clear();paint();side()});if(k==='+'||k==='=')return go(()=>zoom(1.25));if(k==='-')return go(()=>zoom(.8));if(k==='0')return go(()=>fit());
  if(!E.sel.size)return;if(k==='delete'||k==='backspace')return go(OPS.del);if(k==='r')return go(()=>OPS.turn(e.shiftKey?-15:15));
  const d={arrowleft:[-1,0],arrowright:[1,0],arrowup:[0,-1],arrowdown:[0,1]}[k];if(d)go(()=>{const n=e.shiftKey?U:STEP;withInside([...E.sel]).map(el).forEach(x=>shift(x,d[0]*n,d[1]*n));commit('nudge')})});
document.addEventListener('keyup',e=>{if(e.key===' '){E.space=false;svg()?.classList.remove('pan')}});

/* ---------- what the buttons do ---------- */
/* An open spot near the middle of the view. */
function spot(w,h){const cx=E.v.x+E.v.w/2,cy=E.v.y+E.v.h/2,R=room(),B=L().filter(e=>e.kind!=='zone').map(ebox),free=(x,y)=>x-w/2>=0&&y-h/2>=0&&x+w/2<=R.w*U&&y+h/2<=R.h*U&&!B.some(b=>gapTo(b,{x:x-w/2,y:y-h/2,w,h})<AISLE);
  for(let r=0;r<40;r++)for(let i=0;i<(r?r*6:1);i++){const a=i/(r*6||1)*Math.PI*2,x=Math.round((cx+Math.cos(a)*r*30)/STEP)*STEP,y=Math.round((cy+Math.sin(a)*r*30)/STEP)*STEP;if(free(x,y))return {x,y}}
  return {x:clamp(cx,w/2,R.w*U-w/2),y:clamp(cy,h/2,R.h*U-h/2)}}
function addItem(v,at){const [k,n]=v.split(':'),Ls=L(),areas=D().areas;let e;
  if(isT({kind:k})){const f=foot(k,+n),p=at||spot(f.w,f.h);e={id:uid(),kind:k,seats:+n,rot:0,x:r1(p.x-(at?0:f.cx)),y:r1(p.y-(at?0:f.cy))};e.name=numberFor(Ls,letterOf(areas,areaOf2(e,Ls,areas)),1)[0];Ls.push(e)}
  else if(k==='zone'){const R=room(),w=Math.min(5*U,R.w*U),h=Math.min(4*U,R.h*U),p=at||{x:E.v.x+E.v.w/2,y:E.v.y+E.v.h/2},id=uid();e={id,kind:'zone',area:id,x:Math.round(clamp(p.x-w/2,0,R.w*U-w)/STEP)*STEP,y:Math.round(clamp(p.y-h/2,0,R.h*U-h)/STEP)*STEP,w,h,rot:0};const used=new Set(areas.map(a=>a.color));areas.push({id,name:'New area',min:0,dep:0,color:ACOL.find(c=>!used.has(c)&&!areas.some(a=>areaCol(areas,a.id)===c))||ACOL[areas.length%ACOL.length]});Ls.unshift(e)}
  else{const f=FIX[k],R=room(),w=f.w*U,h=f.h*U,door=k==='entrance'||k==='exit',p=at||(door?{x:R.w*U/2,y:R.h*U}:spot(w,h));e={id:uid(),kind:k,name:f.n,x:Math.round((p.x-w/2)/STEP)*STEP,y:door&&!at?R.h*U-h/2:Math.round((p.y-h/2)/STEP)*STEP,w,h,rot:0};Ls.push(e);
    if(door&&at){E.drag={main:e};const s=snapMove([e.id],0,0);E.drag=null;E.guides=[];if(s.door)Object.assign(e,s.door)}}
  E.sel=new Set([e.id]);E.block=null;commit()}
function turnBy(e,d){if(isT(e)){e.rot=((e.rot||0)+d+360)%360;return}if(e.kind==='zone')return;const cx=e.x+e.w/2,cy=e.y+e.h/2;[e.w,e.h]=[e.h,e.w];e.x=r1(cx-e.w/2);e.y=r1(cy-e.h/2)}
const OPS={undo,redo,best,fit:()=>fit(),zin:()=>zoom(1.3),zout:()=>zoom(1/1.3),
  /* The copy lands beside the original, on the first side with free floor. */
  dup(){const P=picked().filter(e=>e.kind!=='zone');if(!P.length)return;const Bs=P.map(ebox),x0=Math.min(...Bs.map(b=>b.x)),x1=Math.max(...Bs.map(b=>b.x+b.w)),y0=Math.min(...Bs.map(b=>b.y)),y1=Math.max(...Bs.map(b=>b.y+b.h)),w=x1-x0+.9*U,h=y1-y0+.9*U,R=room(),O=L().filter(e=>e.kind!=='zone').map(ebox);
    const ok=([dx,dy])=>x0+dx>=0&&y0+dy>=0&&x1+dx<=R.w*U&&y1+dy<=R.h*U&&!Bs.some(b=>O.some(o=>gapTo(o,{...b,x:b.x+dx,y:b.y+dy})<AISLE)),side=[1,2,3].flatMap(n=>[[w*n,0],[0,h*n],[-w*n,0],[0,-h*n]]).find(ok)||(p=>[p.x-(x0+x1)/2,p.y-(y0+y1)/2])(spot(x1-x0,y1-y0));
    E.sel=new Set(copies(P,...side).map(e=>e.id));commit()},
  del(){const P=picked(),busy=P.find(e=>isT(e)&&atTable(e.id));if(busy){toast(`${busy.name} has a booking tonight. Move it first.`);return}
    const z=P.filter(e=>e.kind==='zone');if(z.length&&L().filter(e=>e.kind==='zone').length<=z.length){toast('Keep at least one area.');return}
    D().areas=D().areas.filter(a=>!z.some(e=>e.area===a.id));D().layout=L().filter(e=>!E.sel.has(e.id));E.sel.clear();commit()},
  turn(v){picked().forEach(e=>turnBy(e,+v));commit('turn')},
  seats(v){picked().filter(isT).forEach(e=>{const [a,b]=LIM[e.kind];e.seats=clamp(e.seats+ +v,a,b)});commit('seats')},
  align(v){const P=picked();if(P.length<2)return;const Bs=P.map(ebox),x0=Math.min(...Bs.map(b=>b.x)),x1=Math.max(...Bs.map(b=>b.x+b.w)),y0=Math.min(...Bs.map(b=>b.y)),y1=Math.max(...Bs.map(b=>b.y+b.h));
    P.forEach((e,i)=>{const b=Bs[i];shift(e,v==='l'?x0-b.x:v==='r'?x1-b.x-b.w:v==='c'?(x0+x1)/2-b.x-b.w/2:0,v==='t'?y0-b.y:v==='b'?y1-b.y-b.h:v==='m'?(y0+y1)/2-b.y-b.h/2:0)});commit()},
  /* Same free floor between each one and the next. */
  even(v){const P=picked().map(e=>({e,b:ebox(e)}));if(P.length<3)return;const [s,l]=v==='h'?['x','w']:['y','h'];P.sort((a,b)=>a.b[s]-b.b[s]);const last=P.at(-1).b,gap=(last[s]+last[l]-P[0].b[s]-P.reduce((n,p)=>n+p.b[l],0))/(P.length-1);let at=P[0].b[s];P.forEach(p=>{const d=at-p.b[s];shift(p.e,v==='h'?d:0,v==='h'?0:d);at+=p.b[l]+gap});commit()},
  /* Number the picked tables like reading: left to right, row by row. */
  number(){const pre=(document.getElementById('fpnp')?.value||'').trim().slice(0,4),st=Math.max(0,+document.getElementById('fpnn')?.value||1),P=picked().filter(isT).sort((a,b)=>a.y-b.y),rows=[];P.forEach(t=>{const r=rows.at(-1);if(r&&t.y-r.y<.8*U)r.t.push(t);else rows.push({y:t.y,t:[t]})});
    const ord=rows.flatMap(r=>r.t.sort((a,b)=>a.x-b.x)),other=new Set(L().filter(t=>isT(t)&&!E.sel.has(t.id)).map(t=>t.name)),clash=ord.map((_,i)=>pre+(st+i)).filter(n=>other.has(n));if(clash.length){toast(`${clash[0]} is already used by another table. Pick another letter or start number.`);return}ord.forEach((t,i)=>t.name=pre+(st+i));commit()},
  same(){const t=picked().filter(isT)[0];if(!t)return;E.sel=new Set(L().filter(e=>e.kind===t.kind&&e.seats===t.seats).map(e=>e.id));paint();side()},
  inside(){E.sel=new Set(withInside([...E.sel]).filter(i=>isT(el(i))));paint();side()},
  block(){const z=picked()[0]?.kind==='zone'?picked()[0]:null,b={kind:'round',seats:8,rows:3,cols:4,gap:.9,rot:0,stagger:false,x:Math.round((E.v.x+E.v.w/2)/STEP)*STEP,y:Math.round((E.v.y+E.v.h/2)/STEP)*STEP,zone:z?.id||null};E.block=z?fitBlock(z,b):b;E.sel.clear();paint();side()},
  blockset(v){const [k,x]=v.split(':'),b=E.block;if(k==='kind'){b.kind=x;b.seats={round:8,cabaret:6,square:4,long:12,sofa:8,couch:5,majlis:8}[x]}else if(k==='seats'){const [a,c]=LIM[b.kind];b.seats=clamp(b.seats+ +x,a,c)}else if(k==='rot')b.rot=(b.rot+90)%360;else if(k==='stagger')b.stagger=!b.stagger;else if(k==='gap')b.gap=clamp(Math.round((b.gap+ +x)*10)/10,.3,4);else b[k]=clamp(b[k]+ +x,1,30);
    if(b.zone&&!['rows','cols'].includes(k))E.block=fitBlock(el(b.zone),b);else if(b.zone)b.zone=b.zone;overlay();side()},
  blockadd(){const Ls=L(),A=D().areas,T=blockAt(E.block),pre=letterOf(A,areaOf2({x:E.block.x,y:E.block.y},Ls,A)),N=numberFor(Ls,pre,T.length),n=T.map((t,i)=>({...t,id:uid(),name:N[i]}));Ls.push(...n);E.block=null;E.sel=new Set(n.map(t=>t.id));commit();toast(`${n.length} tables added, ${N[0]} to ${N.at(-1)}`)},
  blockno(){E.block=null;overlay();side()},
  shape(v){E.room={...room(),shape:v};commit()},kind(v){picked().filter(isT).forEach(e=>{e.kind=v;const [a,b]=LIM[v];e.seats=clamp(e.seats,a,b)});commit()},
  color(v){const z=picked()[0],a=D().areas.find(x=>x.id===z?.area);if(a){a.color=v;commit()}},
  issue(v){const i=E.issues[+v];if(!i?.ids.length)return;E.sel=new Set(i.ids);fit(i.ids);paint();side()},
  room(){E.sel.clear();E.block=null;paint();side();if(innerWidth<1100)document.getElementById('fpi')?.scrollIntoView({behavior:'smooth',block:'start'})},
  ready(){const d=dlg();d.innerHTML=`<div class="fpd-h"><div><h2>Ready tents</h2><p>Pick one, then change anything. Sizes are real, in metres.</p></div><button class="fpd-x" data-fp="close" aria-label="Close">×</button></div><div class="fpd-g">${READY.map(([k,n,t])=>{const r=ready(k),T=r.layout.filter(isT);return `<button data-fp="use:${k}">${thumb(r)}<b>${n}</b><span>${t}</span><small class="num">${r.room.w} × ${r.room.h} m${T.length?` · ${T.length} tables · ${T.reduce((s,x)=>s+x.seats,0)} seats`:''}</small></button>`}).join('')}</div>`;d.showModal()},
  use(k){const n=L().filter(isT).length,R=READY.find(r=>r[0]===k);if(!n)return OPS.useok(k);dlg().innerHTML=`<div class="fpd-h"><div><h2>Replace your map with ${R[1]}?</h2><p>Your ${n} tables and your areas, with their minimum spend and deposit, are replaced. You can still undo it while this page is open.</p></div></div><div class="fpd-b"><button class="btn ghost" data-fp="ready">Back</button><button class="btn" data-fp="useok:${k}">Replace the map</button></div>`},
  useok(k){const r=ready(k);dlg().close();D().layout=r.layout;D().areas=r.areas;E.room=r.room;E.sel.clear();E.block=null;commit();fit();toast(`${READY.find(x=>x[0]===k)[1]} is ready. Set each area's minimum spend and deposit.`)},
  close(){dlg().close()},print};
function dlg(){let d=document.getElementById('fpd');if(!d){d=document.createElement('dialog');d.id='fpd';document.body.appendChild(d);d.addEventListener('click',e=>{if(e.target===d)d.close()})}return d}
document.addEventListener('click',e=>{const b=e.target.closest?.('[data-fp]');if(!b||b.matches('input,select'))return;const s=b.dataset.fp,i=s.indexOf(':'),k=i<0?s:s.slice(0,i);OPS[k]?.(i<0?undefined:s.slice(i+1))});
/* Pieces: click to add one, or drag it to its place. */
let carry=null;
document.addEventListener('pointerdown',e=>{const b=e.target.closest?.('[data-fpadd]');if(b&&e.pointerType!=='touch')carry={v:b.dataset.fpadd,x:e.clientX,y:e.clientY}});
document.addEventListener('pointermove',e=>{if(!carry)return;if(!carry.g&&Math.hypot(e.clientX-carry.x,e.clientY-carry.y)>6){carry.g=document.createElement('div');carry.g.className='fpcarry';const [k,n]=carry.v.split(':');carry.g.innerHTML=icon(k,+n);document.body.appendChild(carry.g)}if(carry.g){carry.g.style.left=e.clientX+'px';carry.g.style.top=e.clientY+'px'}});
document.addEventListener('pointerup',e=>{const c=carry;carry=null;if(!c?.g)return;c.g.remove();c.dropped=true;lastCarry=Date.now();const r=svg()?.getBoundingClientRect();if(r&&e.clientX>r.left&&e.clientX<r.right&&e.clientY>r.top&&e.clientY<r.bottom){const p=pt(e);addItem(c.v,{x:Math.round(p.x/STEP)*STEP,y:Math.round(p.y/STEP)*STEP})}});
let lastCarry=0;
document.addEventListener('click',e=>{const b=e.target.closest?.('[data-fpadd]');if(b&&Date.now()-lastCarry>80)addItem(b.dataset.fpadd)});
document.addEventListener('input',e=>{const i=e.target,k=i.dataset?.fpin;if(!k||!svg())return;const P=picked(),one=P[0],num=()=>parseFloat(String(i.value).replace(',','.'));
  if(k==='name'){const n=i.value.trim();if(!n)return;if(one.kind==='zone'){const a=D().areas.find(a=>a.id===one.area);if(a)a.name=n}else one.name=n}
  else if(k==='min'||k==='dep'){const a=D().areas.find(a=>a.id===one.area);if(a)a[k]=Math.max(0,num()||0)}
  else if(k==='w'||k==='h'){const v=num();if(!(v>=.1&&v<=200))return;one[k]=Math.round(v*U)}
  else if(k==='rw'||k==='rh'){const v=num();if(!(v>=3&&v<=200))return;E.room={...room(),[k[1]]:Math.round(v*10)/10}}
  commit('in:'+k,{ins:false});if(k[0]==='r')fit()});
document.addEventListener('change',e=>{if(e.target.dataset?.fpin&&svg())side()});

/* ---------- panels ---------- */
const PAL2=[['Tables',[['round',4],['round',8],['round',10],['long',8],['long',12],['square',4],['cabaret',6]]],['Lounge',[['sofa',8],['couch',5],['majlis',8]]]];
function icon(k,n){let e,b,s;if(k==='zone')return `<svg viewBox="0 0 60 44"><rect x="3" y="3" width="54" height="38" rx="8" fill="#2e319218" stroke="#5b60c9" stroke-width="2.4" stroke-dasharray="6 4"/></svg>`;
  if(isT({kind:k})){e={kind:k,seats:n,rot:0,x:0,y:0};s=furn(e,'var(--top)',0).svg;b=ebox(e)}else{const f=FIX[k],w=Math.min(f.w,f.h>1?f.w:3.2)*U;e={kind:k,name:'',x:0,y:0,w,h:f.h*U};s=piece(e,STAFF,{w:w/U+.01,h:20});b=k==='entrance'||k==='exit'?{x:-6,y:-6,w:w+12,h:50}:ebox(e)}
  const p=6,q=Math.max(b.w+2*p,(b.h+2*p)*1.3);return `<svg viewBox="${b.x+b.w/2-q/2} ${b.y+b.h/2-q/2.6} ${q} ${q/1.3}">${s}</svg>`}
const palBtn=(v,l,s)=>{const [k,n]=v.split(':');return `<button data-fpadd="${v}" title="Click to add, or drag to its place">${icon(k,+n)}<span>${l}${s?`<small>${s}</small>`:''}</span></button>`};
const step=(l,k,v,by=1)=>`<div class="f">${l}<div class="stepper"><button data-fp="${k}:${-by}" aria-label="Less">−</button><b class="num">${v}</b><button data-fp="${k}:${by}" aria-label="More">+</button></div></div>`;
const inp=(l,k,v,x='')=>`<label class="f">${l}<input data-fpin="${k}" value="${esc(v)}" autocomplete="off" ${x}></label>`;
const NUM='type="number" inputmode="decimal"';
const AI={l:'M3 2v14M6 5h9v3H6zM6 10h6v3H6z',c:'M9 2v14M4 5h10v3H4zM6 10h6v3H6z',r:'M15 2v14M3 5h9v3H3zM6 10h6v3H6z',t:'M2 3h14M5 6v9h3V6zM10 6v6h3V6z',m:'M2 9h14M5 4v10h3V4zM10 6v6h3V6z',b:'M2 15h14M5 3v9h3V3zM10 6v6h3V6z',h:'M2 2v14M16 2v14M7 5h4v8H7z',v:'M2 2h14M2 16h14M5 7h8v4H5z',undo:'M7 4L3 8l4 4M3 8h7a5 5 0 0 1 0 8H8',redo:'M11 4l4 4-4 4M15 8H8a5 5 0 0 0 0 8h2'};
const ib=(op,i,t,off)=>`<button class="fpib" data-fp="${op}" title="${t}" aria-label="${t}" ${off?'disabled':''}><svg viewBox="0 0 18 18" width="18" height="18" fill="none" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round"><path d="${AI[i]}"/></svg></button>`;
function bar(){const b=document.getElementById('fpb');if(!b)return;const n=E.sel.size,bad=E.issues.filter(i=>i.bad).length,all=E.issues.length;
  b.innerHTML=`<div>${ib('undo','undo','Undo (Ctrl Z)',!E.undo.length)}${ib('redo','redo','Redo (Ctrl Shift Z)',!E.redo.length)}</div><div class="${n<2?'off':''}">${[['l','Line up left sides'],['c','Line up centres'],['r','Line up right sides'],['t','Line up tops'],['m','Line up middles'],['b','Line up bottoms']].map(([k,t])=>ib('align:'+k,k,t,n<2)).join('')}</div><div class="${n<3?'off':''}">${ib('even:h','h','Same space between, across',n<3)}${ib('even:v','v','Same space between, down',n<3)}</div><button class="fpchk ${bad?'bad':all?'warn':'ok'}" data-fp="room"><i></i>${all?`${all} to check`:'No problems'}</button>`}
function side(){const h=document.getElementById('fpi');if(h)h.innerHTML=panel()}
function panel(){const P=picked(),one=P.length===1?P[0]:null,areas=D().areas,acts=(x='')=>`<div class="fprow">${x}<button class="btn ghost sm" data-fp="dup">Duplicate</button></div><button class="btn warn sm" data-fp="del">Delete</button>`;
  if(E.block){const b=E.block,n=b.rows*b.cols,z=b.zone&&el(b.zone),A=z&&areas.find(a=>a.id===z.area);
    return `<h3>${A?`Fill ${esc(A.name)} with tables`:'Block of tables'}</h3><div class="stack"><div class="fpkinds">${Object.keys(LIM).map(k=>`<button class="${b.kind===k?'on':''}" data-fp="blockset:kind:${k}" title="${KLABEL[k]}" aria-label="${KLABEL[k]}">${icon(k,{round:8,cabaret:6,square:4,long:8,sofa:6,couch:4,majlis:6}[k])}</button>`).join('')}</div>${step('Seats at each table','blockset:seats',b.seats)}<div class="two">${step('Rows','blockset:rows',b.rows)}${step('In a row','blockset:cols',b.cols)}</div>${step('Free floor between chairs','blockset:gap',b.gap.toFixed(1)+' m',.1)}<div class="fprow"><button class="btn ghost sm" data-fp="blockset:rot">Turn</button><button class="btn ghost sm ${b.stagger?'on':''}" data-fp="blockset:stagger" aria-pressed="${b.stagger}">Zigzag rows</button></div>
    <p class="hint">${A?'As many as fit are drawn on the map.':'Drag the blue tables to their place.'}</p><button class="btn" data-fp="blockadd">Add ${n} table${n===1?'':'s'} · ${n*b.seats} seats</button><button class="btn ghost sm" data-fp="blockno">Cancel</button></div>`}
  if(P.length>1){const T=P.filter(isT),seats=T.reduce((s,t)=>s+t.seats,0),kinds=new Set(T.map(t=>t.kind)),pre=T.length?(T[0].name.match(/^\D+/)||[''])[0]:'',nums=T.map(t=>+(t.name.match(/\d+$/)||[1])[0]);
    return `<h3>${P.length} selected</h3><p class="mute">${T.length?`${T.length} tables, ${seats} seats`:'Room pieces'}</p><div class="stack">${T.length?`${step('Seats at each table','seats',new Set(T.map(t=>t.seats)).size===1?T[0].seats:'mixed')}${kindPick(kinds.size===1?T[0].kind:'')}<div class="fpnum"><b>Number them in order</b><div class="two"><label class="f">Letter<input id="fpnp" value="${esc(pre)}" maxlength="4" autocomplete="off"></label><label class="f">Start at<input id="fpnn" ${NUM} value="${Math.min(...nums)}" min="0"></label></div><button class="btn ghost sm" data-fp="number">Number left to right</button></div>`:''}<p class="hint">Line them up and space them evenly with the buttons above the map.</p>${acts('<button class="btn ghost sm" data-fp="turn:90">Turn 90°</button>')}</div>`}
  if(one&&isT(one)){const b=foot(one.kind,one.seats),A=areas.find(a=>a.id===areaOf2(one,L(),areas));
    return `<h3>${KLABEL[one.kind]}</h3><div class="stack"><div class="two">${inp('Name','name',one.name,'maxlength="6"')}${step('Seats','seats',one.seats)}</div>${kindPick(one.kind)}<div class="fpfacts"><span>Area<b>${esc(A?.name||'—')}</b></span><span>Size with chairs<b class="num">${m1(b.w)} × ${m1(b.h)}</b></span><span>Turned<b class="num">${one.rot||0}°</b></span></div>${acts('<button class="btn ghost sm" data-fp="turn:15">Turn 15°</button>')}<button class="btn ghost sm" data-fp="same">Select all like this</button></div>`}
  if(one?.kind==='zone'){const a=areas.find(a=>a.id===one.area)||{name:'',min:0,dep:0},n=L().filter(t=>isT(t)&&areaOf2(t,L(),areas)===one.area);
    return `<h3>Area</h3><div class="stack">${inp('Name','name',a.name,'maxlength="40"')}<div class="two">${inp('Min spend','min',a.min,NUM+' min="0" step="500"')}${inp('Deposit','dep',a.dep,NUM+' min="0" step="500"')}</div><p class="hint">In EGP. Every table on this area takes them.</p><div class="f">Colour<div class="fpcols">${ACOL.map(c=>`<button style="background:${c}" class="${areaCol(areas,one.area)===c?'on':''}" data-fp="color:${c}" aria-label="Colour ${c}"></button>`).join('')}</div></div><div class="two">${inp('Width, m','w',+(one.w/U).toFixed(1),NUM+' step="0.5"')}${inp('Length, m','h',+(one.h/U).toFixed(1),NUM+' step="0.5"')}</div><button class="btn" data-fp="block">Fill with tables</button>${n.length?`<button class="btn ghost sm" data-fp="inside">Select its ${n.length} tables</button>`:''}<button class="btn warn sm" data-fp="del">Delete area</button></div>`}
  if(one)return `<h3>${FIX[one.kind]?.n||KLABEL[one.kind]||'Item'}</h3><div class="stack">${['pillar','wall','plant','lantern'].includes(one.kind)?'':inp('Label','name',one.name,'maxlength="18"')}<div class="two">${inp('Width, m','w',+(one.w/U).toFixed(1),NUM+' step="0.1" min="0.1"')}${inp('Length, m','h',+(one.h/U).toFixed(1),NUM+' step="0.1" min="0.1"')}</div>${['entrance','exit'].includes(one.kind)?'<p class="hint">Drag it along the wall. It turns by itself.</p>':''}${acts('<button class="btn ghost sm" data-fp="turn:90">Turn 90°</button>')}</div>`;
  const R=room(),T=L().filter(isT),seats=T.reduce((s,t)=>s+t.seats,0),m2=R.w*R.h*({round:.785,oct:.885,apse:1-.215*Math.min(R.w,R.h)/Math.max(R.w,R.h)}[R.shape]||1);
  return `<h3>Tent or room</h3><div class="stack"><div class="two">${inp('Width, m','rw',R.w,NUM+' step="0.5" min="3" max="200"')}${inp('Length, m','rh',R.h,NUM+' step="0.5" min="3" max="200"')}</div><div class="fpshapes">${[['rect','Rectangle'],['oct','Cut corners'],['apse','Round ends'],['round','Round']].map(([k,l])=>`<button class="${R.shape===k?'on':''}" data-fp="shape:${k}" title="${l}" aria-label="${l}"><svg viewBox="-3 -3 66 46"><path d="${pathOf(outline({w:1,h:40/60,shape:k}))}"/></svg></button>`).join('')}</div>
  <div class="fpfacts"><span>Tables<b class="num">${T.length}</b></span><span>Seats<b class="num">${seats}</b></span><span>Floor<b class="num">${Math.round(m2)} m²</b></span>${seats?`<span>Per guest<b class="num">${(m2/seats).toFixed(1)} m²</b></span>`:''}</div>
  ${E.issues.length?`<div class="fpiss"><b>Check these</b>${E.issues.slice(0,12).map((i,n)=>`<button class="${i.bad?'bad':''}" data-fp="issue:${n}" ${i.ids.length?'':'disabled'}><i></i>${esc(i.t)}</button>`).join('')}${E.issues.length>12?`<small>and ${E.issues.length-12} more</small>`:''}</div>`:''}
  <p class="hint fpkeys">Tap anything to edit it. Drag over empty floor to select many. Hold <kbd>Shift</kbd> to add to them, <kbd>Alt</kbd> and drag to copy, <kbd>Space</kbd> and drag to move around.</p></div>`}
const kindPick=k=>`<label class="f">Shape<select data-fpsel>${k?'':'<option value="">Mixed</option>'}${Object.keys(LIM).map(x=>`<option value="${x}" ${x===k?'selected':''}>${KLABEL[x]}</option>`).join('')}</select></label>`;
document.addEventListener('change',e=>{if(e.target.matches?.('[data-fpsel]')&&e.target.value)OPS.kind(e.target.value)});

function view(){const vid=VENUES[S.vi].id;
  if(E.vid!==vid){Object.assign(E,{vid,v:null,sel:new Set(),undo:[],redo:[],clip:null,block:null,room:null})}
  if(!E.dirty){E.room=roomSet();E.cur=E.saved=snap()}
  E.issues=check(L(),room());E.drag=null;E.pts={};
  requestAnimationFrame(()=>{if(!svg())return;if(E.v)view0();else fit();paint();side()});
  return head('Floor map',`${esc(VENUES[S.vi].name)} · drawn to scale, every screen uses it`,`<div class="topacts"><button class="btn ghost" data-fp="ready">Ready tents</button><button class="btn ghost" data-fp="print">Print plan</button><button class="btn" data-a="go" data-v="floor">Done</button></div>`)+
  `<div class="fp"><div class="fppal"><button class="fpblock" data-fp="block"><svg viewBox="0 0 44 34" aria-hidden="true">${[0,1,2].flatMap(c=>[0,1].map(r=>`<circle cx="${8+c*14}" cy="${10+r*14}" r="5"/>`)).join('')}</svg><span>Block of tables<small>rows at once</small></span></button>${palBtn('zone:0','Area','own min spend')}${PAL2.map(([h,I])=>`<h3>${h}</h3>${I.map(([k,n])=>palBtn(k+':'+n,KLABEL[k].replace(' table','').replace(' floor seating','').replace('Sofa and armchairs','Sofa, armchairs').replace('Show','Show (faces stage)'),n+' seats')).join('')}`).join('')}${['Show','Food and service','Tent'].map(g=>`<h3>${g}</h3>${Object.entries(FIX).filter(([,f])=>f.g===g).map(([k,f])=>palBtn(k+':0',f.n)).join('')}`).join('')}</div>
  <div class="fpmid"><div class="fpbar" id="fpb"></div><div class="fpstage"><svg id="fpc" tabindex="0" aria-label="Floor map editor"><g id="fpw"></g><g id="fpu"></g></svg><div class="fpzoom"><button data-fp="zout" aria-label="Zoom out">−</button><button data-fp="fit" id="fpz" title="Show the whole room">100%</button><button data-fp="zin" aria-label="Zoom in">+</button></div></div><p class="hint"><span id="fpst">${E.status}</span></p></div>
  <div class="insp bigbox fpins" id="fpi">${panel()}</div></div>`}

/* ---------- the plan on paper, for the setup crew ---------- */
function print(){const Ls=L(),R=room(),areas=D().areas,T=LIGHT,B2=extent(Ls,R,40),tb=Ls.filter(isT),W=R.w*U,H=R.h*U;
  let o=`<defs>${SHADOW}</defs>${roomSVG(R,T)}`;Ls.filter(e=>e.kind==='zone').forEach(z=>o+=zoneSVG(z,{name:(areas.find(a=>a.id===z.area)||{name:''}).name,color:areaCol(areas,z.area),T}));o+=poleSVG(R,T);
  Ls.filter(e=>!isT(e)&&e.kind!=='zone').forEach(f=>o+=piece(f,T,R));tb.forEach(t=>o+=tableSVG(t,{fill:'#fff',tint:false,ink:'#12153f',line:t.seats+' seats'}));
  const dim=(x1,y1,x2,y2,t,rot)=>`<path d="M${x1} ${y1}L${x2} ${y2}" stroke="#5b6280" stroke-width="2"/><text x="${(x1+x2)/2}" y="${(y1+y2)/2-7}" text-anchor="middle" font-size="24" font-weight="700" fill="#12153f" ${FONT} ${rot?`transform="rotate(-90 ${(x1+x2)/2} ${(y1+y2)/2})"`:''}>${t}</text>`;
  o+=dim(0,-22,W,-22,R.w+' m')+dim(-22,H,-22,0,R.h+' m',true);
  const list=areas.map(a=>{const t=tb.filter(x=>areaOf2(x,Ls,areas)===a.id).sort((x,y)=>x.name.localeCompare(y.name,'en',{numeric:true}));if(!t.length)return '';const by={};t.forEach(x=>{const k=`${KLABEL[x.kind]}, ${x.seats} seats`;(by[k]=by[k]||[]).push(x.name)});return `<section><h2><i style="background:${areaCol(areas,a.id)}"></i>${esc(a.name)} <small>${t.length} tables · ${t.reduce((s,x)=>s+x.seats,0)} seats</small></h2>${Object.entries(by).map(([k,n])=>`<p><b>${n.length} × ${k}</b><br>${n.map(esc).join(', ')}</p>`).join('')}</section>`}).join('');
  const css=`@page{size:A4 ${B2.w>=B2.h?'landscape':'portrait'};margin:10mm}*{box-sizing:border-box}:root{--chair:#fff;--chairline:#9aa4b5;--sofa:#e6eaf0;--chairon:#12153f}body{margin:0;font:12px/1.45 Archivo,'Helvetica Neue',Arial,sans-serif;color:#12153f;-webkit-print-color-adjust:exact;print-color-adjust:exact}.ch{fill:var(--chair);stroke:var(--chairline);stroke-width:1.5}.sofa{fill:var(--sofa);stroke:var(--chairline);stroke-width:1.5}.seam{fill:none;stroke:var(--chairline);stroke-width:1.2}header{display:flex;justify-content:space-between;align-items:end;margin-bottom:4mm}h1{font-size:20px;margin:0}svg{display:block;width:100%;height:${B2.w>=B2.h?'168mm':'245mm'}}main{break-before:page;columns:3;column-gap:8mm}section{break-inside:avoid;margin-bottom:5mm}h2{font-size:15px;margin:0 0 2mm}h2 small{font-weight:500;color:#5b6280}h2 i{display:inline-block;width:10px;height:10px;border-radius:3px;margin-right:6px}p{margin:0 0 2mm}`;
  const html=`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(VENUES[S.vi].name)} floor plan</title><style>${css}</style></head><body><header><h1>${esc(VENUES[S.vi].name)}</h1><span>${R.w} × ${R.h} m · ${tb.length} tables · ${tb.reduce((s,t)=>s+t.seats,0)} seats · ${new Date().toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric'})}</span></header><svg viewBox="${B2.x-20} ${B2.y-20} ${B2.w+20} ${B2.h+20}">${o}</svg><main>${list}</main></body></html>`;
  const f=document.createElement('iframe');f.id='fpprint';f.setAttribute('aria-hidden','true');f.style.cssText='position:fixed;width:0;height:0;border:0;right:0;bottom:0';document.getElementById('fpprint')?.remove();document.body.appendChild(f);
  const d=f.contentDocument;d.open();d.write(html);d.close();setTimeout(()=>{try{f.contentWindow.focus();f.contentWindow.print()}catch(_){}},150)}

return {view,live,guestMap,piece,save,flush,check,ready,room:()=>room(),roomSVG,roomOf,outline,inside,turn,nearOf};
})();
/** The guest's table picker: map, legend and the picked table. Called by the booking page. */
const gpMap=()=>FP.guestMap();
