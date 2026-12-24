/* Food and drinks, staff side: what tables ask for from their QR, menu photos and tags, vendors,
   and the settings and printed QR cards of the table menu. The guest's page itself is table.html.
   The F&B screen puts all of it together with the night's orders.
   Loaded after app.js and service.js and uses their helpers. */
ICON.bell='<path d="M5 17h14M6.5 17v-4.5a5.5 5.5 0 0 1 11 0V17M12 7V4.5M10 20h4"/>';

/* ================= tables calling ================= */
const TO=()=>({on:false,pay:false,confirm:false,...VENUES[S.vi].raw?.settings?.tableOrdering});
const CL={list:[],seen:null,vi:null,busy:false,all:false};
const CTEXT={seat:'Just sat down',waiter:'Wants the waiter',bill:'Wants the bill',order:'New order to confirm',refund:'Paid too much online'};
let clAudio=null;
document.addEventListener('pointerdown',()=>{try{clAudio=clAudio||new (window.AudioContext||window.webkitAudioContext)();clAudio.resume()}catch(_){}},{once:true});
/** Two soft notes, so a call is heard over the kitchen door. */
function clRing(){navigator.vibrate?.(150);if(!clAudio||clAudio.state!=='running')return;[[660,0],[880,.16]].forEach(([f,t])=>{const o=clAudio.createOscillator(),g=clAudio.createGain(),at=clAudio.currentTime+t;o.frequency.value=f;g.gain.setValueAtTime(.0001,at);g.gain.exponentialRampToValueAtTime(.2,at+.02);g.gain.exponentialRampToValueAtTime(.0001,at+.35);o.connect(g).connect(clAudio.destination);o.start(at);o.stop(at+.4)})}
async function clLoad(){if(CL.busy||!S||!ME||GUEST||OFF.on)return;
  if(CL.vi!==S.vi){CL.vi=S.vi;CL.list=[];CL.seen=null}
  if(!HAS('ordering')||!(CAN('floor')||CAN('orders'))||!TO().on){CL.list=[];return clPaint()}
  CL.busy=true;const vi=S.vi;try{const L=await GET(vurl('/table-calls'));if(vi===S.vi){const fresh=CL.seen&&L.some(c=>!CL.seen.has(c.id));CL.seen=new Set(L.map(c=>c.id));CL.list=L;if(fresh){clRing();if(L.some(c=>c.kind==='order'||c.kind==='bill')&&!S.sheet&&!document.activeElement?.matches('input,textarea,select'))refresh()}}}catch(_){}
  CL.busy=false;clPaint()}
function clPaint(){let el=$('#calls');if(!el){el=document.createElement('section');el.id='calls';el.setAttribute('aria-label','Tables calling');el.setAttribute('aria-live','polite');document.body.appendChild(el)}
  const L=CL.list,few=innerWidth<900?1:2,show=CL.all?L:L.slice(0,few);el.className=L.length&&ME?'on':'';
  const h=!L.length?'':show.map(c=>{const m=ago(c.at),act=c.kind==='order'&&CAN('orders')?['clorder','See order']:c.kind==='seat'?['clseat','Seat them']:null;
    return `<div class="cl ${c.kind}"><b class="clt">${esc(c.table)}</b><div class="clx"><b>${c.kind==='waiter'&&c.note?esc(c.note):CTEXT[c.kind]}</b><span>${[c.kind!=='waiter'&&c.note?esc(c.note):'',m?m+' min ago':'Just now'].filter(Boolean).join(' · ')}</span></div>${act?`<button class="btn sm" data-a="${act[0]}" data-v="${c.id}">${act[1]}</button>`:`<button class="btn sm" data-a="cldone" data-v="${c.id}">Done</button>`}</div>`}).join('')+(L.length>few?`<button class="clmore" data-a="clall">${CL.all?'Show less':`${L.length-few} more`}</button>`:'');
  if(el.dataset.h!==h){el.dataset.h=h;el.innerHTML=h}}
setInterval(()=>{if(document.visibilityState==='visible')clLoad()},6000);setTimeout(clLoad,2500);
Object.assign(ACT,{
clall:()=>{CL.all=!CL.all;clPaint()},
cldone:async v=>{const was=CL.list;CL.list=was.filter(c=>c.id!==v);clPaint();try{await POST(vurl(`/table-calls/${v}/done`),{})}catch(e){if(e.status!==404){CL.list=was;clPaint();toast(e.message)}}},
clseat:v=>{const c=CL.list.find(x=>x.id===v);if(!c)return;if(CAN('floor')&&VIEW!=='floor')ACT.go('floor');openSheet({k:'table',id:c.tableId})},
clorder:async v=>{const c=CL.list.find(x=>x.id===v);if(!c)return;await refresh();const b=S.bookings.find(b=>S.orders[b.id]?.tabId===c.tabId);if(!b)return toast('This table is closed already');S.otable=b.id;ACT.go('orders')},
});

/* ================= vendors ================= */
let VND=[],vndFor=null;
const vndLoad=async()=>{const id=VENUES[S.vi].id;vndFor=id;try{VND=await GET(vurl('/vendors'))}catch(_){VND=[]}render();if(S.sheet&&['mitem','vend'].includes(S.sheet.k))openSheet(S.sheet,true)};
const vnds=()=>{if(S&&ME&&HAS('ordering')&&vndFor!==VENUES[S.vi].id){VND=[];vndFor=VENUES[S.vi].id;vndLoad()}return VND};
const VST=[['open','Open'],['busy','Busy'],['closed','Closed']];
const vstSeg=v=>`<div class="seg vst" role="group" aria-label="${esc(v.name)}">${VST.map(([k,l])=>`<button type="button" class="${v.status===k?'on '+k:''}" data-a="vstat" data-v="${v.id}:${k}" aria-pressed="${v.status===k}">${l}</button>`).join('')}</div>`;
function vendorView(){const L=vnds();
  return `<p class="mute vndp">More than one kitchen, a shisha corner or a coffee cart? Give each one its name and photo. Guests pick where to order from, all on one bill, and each vendor gets its own kitchen tickets.</p>
  ${L.map(v=>{const n=MENU_ALL.filter(m=>m.vendorId===v.id).length;return `<div class="vndr"><button class="vndo" data-a="vedit" data-v="${v.id}"><span class="mph">${v.photoUrl||v.logoUrl?`<img src="${esc(v.photoUrl||v.logoUrl)}" alt="">`:''}</span><span><b>${esc(v.name)}</b><span class="mute">${n?`${n} item${n===1?'':'s'}`:'No items yet. Pick it on each item.'}</span></span></button>${vstSeg(v)}</div>`}).join('')}`}
const picField=(url,id,k,add)=>`<div class="mpic"><span class="mph big">${url?`<img src="${esc(url)}" alt="">`:''}</span><label class="btn ghost sm" style="cursor:pointer">${url?'Change photo':add}<input type="file" id="${id}" accept="image/jpeg,image/png,image/webp" hidden></label>${url?`<button type="button" class="btn ghost sm" data-a="${k}">Remove</button>`:''}</div>`;
function vendSheet(){const E=S.vend;if(!E)return null;
  return [E.id?'Change vendor':'New vendor',`<div class="stack" style="margin-top:0">${picField(E.photoUrl,'vndphoto','vnopic','Add photo')}
  <label class="f">Name<input data-ve="name" maxlength="60" value="${esc(E.name)}" placeholder="The Grill" autocomplete="off"></label>
  <label class="f">What it serves<input data-ve="about" maxlength="120" value="${esc(E.about)}" placeholder="Kofta, kebab and shawarma" autocomplete="off"></label>
  <button class="btn teal" data-a="vsave">${E.id?'Save':'Add vendor'}</button>
  ${E.id?`<button class="btn warn" data-a="vdel">${E.sure?'Tap again to remove it. Its items stay on the menu.':'Remove vendor'}</button>`:''}</div>`]}
Object.assign(ACT,{
vstat:async v=>{const [id,status]=v.split(':'),x=VND.find(y=>y.id===id);if(!x||x.status===status)return;const was=x.status;x.status=status;render();
  try{await POST(vurl(`/vendors/${id}/status`),{status});toast(status==='closed'?`${x.name} is closed. Guests can't order from it.`:status==='busy'?`Guests see that ${x.name} is busy`:`${x.name} is open`)}catch(e){x.status=was;render();toast(e.message)}},
vedit:v=>{const x=VND.find(y=>y.id===v);S.vend=x?{...x}:{name:'',about:'',photoUrl:null};openSheet({k:'vend'})},
vnopic:()=>{S.vend.photoUrl=null;openSheet(S.sheet,true)},
vsave:async()=>{const E=S.vend;if(!E.name.trim())return toast('Add a name');const b={name:E.name.trim(),about:E.about.trim(),photoUrl:E.photoUrl||null};
  const r=await act(()=>E.id?PATCH(vurl(`/vendors/${E.id}`),b):POST(vurl('/vendors'),b),E.id?'Saved':`${b.name} added`,{reload:false});if(r){closeSheet();vndLoad()}},
vdel:async()=>{const E=S.vend;if(!E.sure){E.sure=true;return openSheet(S.sheet,true)}const r=await act(()=>api('DELETE',vurl(`/vendors/${E.id}`)),`${E.name} removed`);if(r){closeSheet();vndLoad()}},
});

/* ================= menu items: photo, description, tags, vendor ================= */
const MTAG=[['recommended','Recommended'],['new','New'],['spicy','Spicy'],['vegetarian','Vegetarian'],['vegan','Vegan'],['nuts','Contains nuts'],['gluten_free','Gluten free']];
/** The guest-facing part of the item sheet (called from app.js). */
function menuMore(E){const L=vnds();
  return `${picField(E.photoUrl,'mphoto','mnopic','Add photo')}
  <label class="f">Description<input data-me="description" maxlength="300" value="${esc(E.description)}" placeholder="Hand cut, truffle oil, parmesan" autocomplete="off"></label>
  ${L.length?`<label class="f">Vendor<select data-me="vendorId"><option value="">No vendor</option>${L.map(v=>`<option value="${v.id}" ${E.vendorId===v.id?'selected':''}>${esc(v.name)}</option>`).join('')}</select></label>`:''}
  <div class="f" style="display:flex;flex-direction:column;gap:6px;font-size:14px;font-weight:600">Guests see<div class="ochips">${MTAG.map(([k,l])=>`<button type="button" class="chip ${E.tags.includes(k)?'on':''}" data-a="mtag" data-v="${k}" aria-pressed="${E.tags.includes(k)}">${l}</button>`).join('')}</div></div>`}
const menuPic=m=>`<span class="mph">${m.photoUrl?`<img src="${esc(m.photoUrl)}" alt="" loading="lazy">`:''}</span>`;
Object.assign(ACT,{
mtag:v=>{const T=S.medit.tags;S.medit.tags=T.includes(v)?T.filter(x=>x!==v):[...T,v];openSheet(S.sheet,true)},
mnopic:()=>{S.medit.photoUrl=null;openSheet(S.sheet,true)},
});
document.addEventListener('input',e=>{const k=e.target.dataset?.ve;if(k&&S?.vend)S.vend[k]=e.target.value});
document.addEventListener('change',async e=>{const el=e.target;if(el.id!=='mphoto'&&el.id!=='vndphoto'||!el.files[0])return;
  const E=el.id==='mphoto'?S.medit:S.vend;toast('Uploading…');try{E.photoUrl=await upImage(el.files[0],1200);toast('Photo added. Save to keep it.');if(S.sheet)openSheet(S.sheet,true)}catch(err){toast(err.message)}});

/* ================= the kitchen screen, per vendor ================= */
KIT.vendor=store.get('xtra.kvendor')||'';
/** Extra query for the kitchen list: only this vendor's tickets. */
const kitVendor=()=>{const L=vnds();return KIT.vendor&&L.some(v=>v.id===KIT.vendor)?`&vendor=${KIT.vendor}`:''};
function kitVendorBar(){const L=vnds();if(!L.length)return '';const cur=L.find(v=>v.id===KIT.vendor);
  return `<div class="kvb"><div class="ochips">${[['','All vendors'],...L.map(v=>[v.id,v.name])].map(([id,n])=>`<button class="chip ${(cur?cur.id:'')===id?'on':''}" data-a="kvendor" data-v="${id}">${esc(n)}</button>`).join('')}</div>${cur?vstSeg(cur):''}</div>`}
Object.assign(ACT,{kvendor:v=>{KIT.vendor=v;KIT.data=null;KIT.seen=null;store.set('xtra.kvendor',v||null);render();kitLoad()}});

/* ================= settings and the printed cards ================= */
function toCard(){const t=TO(),pay=LIVE_INT?.paymob!==false,row=(k,b,s,on,off)=>`<div class="conn" ${off?'style="opacity:.5"':''}><div><b>${b}</b><div class="mute" style="font-size:14px">${s}</div></div><button class="toggle ${on?'on':''}" data-a="toset" data-v="${k}" role="switch" aria-checked="${!!on}" aria-label="${b}" ${off?'disabled':''}></button></div>`;
  return `<div class="bigbox"><h3>Order from the table</h3><p class="mute" style="font-size:14px;margin:4px 0 6px">The QR on each table opens your menu website: photos, search, ordering, the bill and a button to call the waiter. Guests can send an order once the table is seated.</p>
  ${row('on','Guests order by QR',t.on?'On':'Off. The QR shows the menu only.',t.on)}
  ${row('confirm','A waiter confirms each order',t.confirm?'You check it, then send it to the kitchen':'Orders go straight to the kitchen and bar',t.confirm,!t.on)}
  ${row('pay','Guests pay from their phone',`All of it or a share, by card or wallet, with a tip${pay?'':'. Paymob is not connected yet.'}`,t.pay,!t.on)}
  <button class="btn ghost wide" style="margin-top:12px" data-a="tqr">${ic('print')}Table QR cards</button></div>`}
const TQ={list:null};
function tqrSheet(){const L=TQ.list;return ['Table QR cards',!L?'<div class="loading">Loading…</div>':!L.length?'<div class="empty">Draw your tables on the floor map first.</div>':
  `<p class="mute" style="margin:0 0 12px">Four cards on each A4 page. A table's code never changes, so you print once. Tap one to open its menu.</p><div class="tqgrid">${L.map(t=>`<a class="tqcard" href="${esc(t.url)}" target="_blank" rel="noopener"><div class="tqqr">${qrSVG(t.url)}</div><b>${esc(t.name)}</b></a>`).join('')}</div>
  <div class="stack"><button class="btn teal" data-a="tqprint">${ic('print')}Print all (A4)</button></div>`]}
const TQ_CSS=`@page{size:A4;margin:0}*{box-sizing:border-box}body{margin:0;font-family:Archivo,Arial,sans-serif;color:#15161a;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.g{display:grid;grid-template-columns:105mm 105mm;grid-auto-rows:148mm}.c{padding:8mm 10mm;display:flex;justify-content:center;flex-direction:column;align-items:center;text-align:center;break-inside:avoid;outline:.2mm dashed #c8c9cc}
.h{height:15mm;display:flex;align-items:center;justify-content:center;font-size:19px;font-weight:700}.h img{max-height:15mm;max-width:55mm;object-fit:contain}
.t{font-size:60px;line-height:1;font-weight:800;margin:3mm 0 7mm;max-width:100%;overflow-wrap:anywhere}.c svg{width:58mm;height:58mm;display:block}.c svg path{fill:#15161a}
.s{font-size:17px;font-weight:700;margin-top:6mm}.p{font-size:13px;color:#55585f;margin-top:1.5mm}`;
Object.assign(ACT,{
toset:k=>{const t=TO();t[k]=!t[k];if(k==='on'&&!t.on)t.pay=t.confirm=false;saveSettings({tableOrdering:t},'tableOrdering');render();clLoad();
  toast(k==='on'?(t.on?'Guests can order from the table':'Table ordering is off'):k==='confirm'?(t.confirm?'You confirm each guest order':'Guest orders go straight to the kitchen'):(t.pay?'Guests can pay from their phone':'Paying from the phone is off'))},
tqr:async()=>{TQ.list=null;openSheet({k:'tqr'});try{TQ.list=await GET(vurl('/table-qr'))}catch(e){toast(e.message);TQ.list=[]}if(S.sheet?.k==='tqr')openSheet(S.sheet,true)},
tqprint:()=>{const L=TQ.list||[],V=VENUES[S.vi],t=TO(),logo=CFG().logo,f=document.createElement('iframe');f.style.cssText='position:fixed;width:0;height:0;border:0';document.body.appendChild(f);
  const say=t.on?(t.pay?'Order, call your waiter and pay from your phone':'Order and call your waiter from your phone'):'See everything we serve, with photos';
  const d=f.contentDocument;d.open();d.write(`<!doctype html><html><head><meta charset="utf-8"><title>Table QR cards</title><style>${TQ_CSS}</style></head><body><div class="g">${L.map(x=>`<div class="c"><div class="h">${logo?`<img src="${esc(logo)}" alt="">`:esc(V.name)}</div><div class="t">${esc(x.name)}</div>${qrSVG(x.url)}<div class="s">Scan for the menu</div><div class="p">${say}</div></div>`).join('')}</div></body></html>`);d.close();
  setTimeout(()=>{try{f.contentWindow.focus();f.contentWindow.print()}catch(_){}setTimeout(()=>f.remove(),60000)},400)},
});

const _orderSheetF=orderSheet;
orderSheet=d=>d.k==='tqr'?tqrSheet():d.k==='vend'?vendSheet():_orderSheetF(d);

/* ================= the F&B screen: orders, menu, vendors, stock and the table menu in one place ================= */
ICON.fnb='<path d="M4.5 3.5v5a2.5 2.5 0 0 0 5 0v-5M7 3.5v17M17.5 20.5v-7H14V8.5c0-2.8 1.5-5 3.5-5z"/>';
const FB={tab:'orders',night:null,f:'all',data:null,vi:null,err:false,busy:false,qr:null,table:null};
const FBT=[['orders','Orders'],['items','Menu'],['vendors','Vendors'],['stock','Stock'],['page','Table QR']];
const FBS={waiting:['To confirm','p-pending'],preparing:['Being prepared','p-booked'],ready:['Ready','p-arrived']};
const fbNight=()=>FB.night||nightYmd();
/** Another venue was picked: nothing of the last one stays on screen. */
function fbFor(){const id=VENUES[S.vi].id;if(FB.vi===id)return;Object.assign(FB,{vi:id,data:null,err:false,qr:null,table:null,f:'all',night:null});SK.data=null}
async function fbLoad(){if(FB.busy)return;FB.busy=true;const vi=FB.vi,n=fbNight();let D=null,err=false;
  try{D=await GET(vurl(`/fnb?night=${n}`))}catch(e){err=true;if(!FB.data)toast(e.message)}
  FB.busy=false;if(vi!==FB.vi||n!==fbNight()){if(VIEW==='fnb')fbLoad();return}
  if(D)FB.data=D;FB.err=err;if(VIEW==='fnb'&&FB.tab==='orders'&&!S.sheet&&!document.activeElement?.matches('#main input,#main select'))render()}
setInterval(()=>{if(S&&ME&&!GUEST&&VIEW==='fnb'&&FB.tab==='orders'&&document.visibilityState==='visible'&&!OFF.on)fbLoad()},10000);

function fbOrder(o){const [l,c]=FBS[o.status],can=o.open&&CAN('orders'),tag=can?'button':'div';
  return `<${tag} class="fbo" ${can?`data-a="fborder" data-v="${o.tabId}"`:''}><span class="fbt">${esc(o.table||'Bar')}</span><span class="fbx"><b>${o.items.map(i=>`${i.qty} × ${esc(i.name)}`).join(', ')}</b><span class="mute">${[tm(o.at),o.no?'#'+o.no:'',o.byGuest?'Table QR':esc(o.waiter||'Waiter'),esc(o.guest||'')].filter(Boolean).join(' · ')}</span></span><span class="pill ${o.open?c:'p-done'}">${o.open?l:'Paid'}</span><span class="num fbm">${egp(o.total/100)}</span></${tag}>`}
function fbOrders(){const D=FB.data,today=nightYmd(),n=fbNight();if(!D&&!FB.busy&&!FB.err)fbLoad();
  const bar=`<div class="blbar"><div class="seg">${[[today,'Tonight'],[addDays(today,-1),'Last night']].map(([d,l])=>`<button class="${n===d?'on':''}" data-a="fbnight" data-v="${d}">${l}</button>`).join('')}</div><input type="date" class="blday" id="fbday" value="${n}" max="${today}" aria-label="Pick a night"></div>`;
  if(!D)return bar+(FB.err?`<div class="bigbox empty">The orders did not load.<br><button class="btn ghost sm" style="margin-top:12px" data-a="fbretry">Try again</button></div>`:'<div class="loading">Loading…</div>');
  const T=D.totals,F={all:['All',()=>true],waiting:['To confirm',o=>o.open&&o.status==='waiting'],preparing:['Being prepared',o=>o.open&&o.status==='preparing'],ready:['Ready',o=>o.open&&o.status==='ready'],paid:['Paid',o=>!o.open]};
  const L=D.orders.filter(F[FB.f][1]),vs=vnds(),out=n===today?MENU_ALL.filter(m=>m.active&&m.stock===0):[];
  return bar+`<div class="facts fbf"><div><span>Orders</span><b class="num">${T.orders}</b></div><div><span>Sent from the table QR</span><b class="num">${T.byGuest}</b></div><div><span>Food and drinks sold</span><b class="num">${egp(T.sales/100)}</b></div><div><span>Average time to ready</span><b class="num">${T.minutes==null?'—':T.minutes<1?'Under 1 min':mins(T.minutes)}</b></div></div>
  <div class="fbgrid"><div><div class="seg fbseg" role="group" aria-label="Show">${Object.entries(F).map(([k,[l,f]])=>`<button class="${FB.f===k?'on':''}" data-a="fbf" data-v="${k}" aria-pressed="${FB.f===k}">${l} <span class="num">${D.orders.filter(f).length}</span></button>`).join('')}</div>
  ${L.length?`<div class="fblist">${L.map(fbOrder).join('')}</div>`:`<div class="bigbox empty">${D.orders.length?'Nothing here right now.':n===today?'No orders yet tonight. What waiters send and what guests order from the QR on their table shows here.':'No orders that night.'}</div>`}</div>
  <div class="fbside">${out.length?`<section class="bigbox"><h3>Sold out now</h3>${out.map(m=>`<div class="fbi"><b>${esc(m.name)}</b><button class="btn ghost sm" data-a="skadd" data-v="${m.id}">Restock</button></div>`).join('')}</section>`:''}
  <section class="bigbox"><h3>Best sellers</h3>${D.items.length?D.items.map(i=>`<div class="fbi">${menuPic(i)}<b>${esc(i.name)}</b><span class="mute num">${i.qty} sold</span><span class="num">${egp(i.total/100)}</span></div>`).join(''):'<p class="mute fbn">Shows after the first order.</p>'}</section>
  ${vs.length?`<section class="bigbox"><h3>Vendors</h3>${vs.map(v=>{const x=D.vendors.find(y=>y.id===v.id);return `<div class="fbv"><div><b>${esc(v.name)}</b><span class="num">${egp((x?.total||0)/100)}</span></div>${n===today?vstSeg(v):''}</div>`}).join('')}</section>`:''}
  <p class="mute fbn">Item prices only, before service and VAT.</p></div></div>`}

/* The page guests open from the QR, live on a phone, next to everything that changes it. */
async function fbQr(){const vi=FB.vi;FB.qr=[];try{const L=await GET(vurl('/table-qr'));if(vi!==FB.vi)return;FB.qr=L;FB.table=L[0]?.tableId||null}catch(e){toast(e.message)}if(VIEW==='fnb'&&FB.tab==='page')render()}
const fbCur=()=>(FB.qr||[]).find(t=>t.tableId===FB.table);
const fbKey=()=>`${FB.vi}:${FB.table}`;
function fbLook(){const V=VENUES[S.vi],c=CFG(),p=V.raw.photoUrl;
  return `<div class="bigbox"><h3>Name, logo and photo</h3><p class="mute" style="font-size:14px;margin:4px 0 12px">The top of the menu page. Your booking and ticket pages use the same ones.</p>
  <div class="two"><label class="f">Venue name<input data-vset="name" value="${esc(V.name)}" autocomplete="off"></label><label class="f">Location<input data-vset="where" value="${esc(V.where)}" placeholder="Zamalek, Cairo" autocomplete="off"></label></div>
  <div class="logorow">${c.logo?`<img src="${esc(c.logo)}" alt="Venue logo" class="vlogo">`:''}<label class="btn ghost sm" style="cursor:pointer">${c.logo?'Change logo':'Upload logo'}<input type="file" id="logofile" accept="image/*" hidden></label>${c.logo?'<button class="btn ghost sm" data-a="nologo">Remove</button>':''}</div>
  <div class="logorow">${p?`<span class="mph big"><img src="${esc(p)}" alt="Venue photo"></span>`:''}<label class="btn ghost sm" style="cursor:pointer">${p?'Change photo':'Upload venue photo'}<input type="file" id="vphoto" accept="image/jpeg,image/png,image/webp" hidden></label>${p?'<button class="btn ghost sm" data-a="nophoto">Remove</button>':''}</div></div>`}
const fbPageSide=()=>toCard()+fbLook();
function fbPage(){if(!FB.qr)fbQr();const L=FB.qr||[],t=fbCur();
  const phone=t?`<div class="fbph" id="fbph" data-k="${esc(fbKey())}"><label class="fbpick">Table<select id="fbtable">${L.map(x=>`<option value="${x.tableId}" ${x.tableId===FB.table?'selected':''}>${esc(x.name)}</option>`).join('')}</select></label><div class="phone"><div class="screen"><iframe title="The menu page guests see" src="${esc(new URL(t.url).pathname)}"></iframe></div></div><p class="mute fbn">This is the real page. An order sent here is a real order.</p></div>`
    :`<div class="bigbox empty">Draw your tables on the floor map first. Each one gets its own QR and menu page.<br>${hasFloor()?'<button class="btn ghost sm" style="margin-top:12px" data-a="go" data-v="editor">Open the floor map</button>':''}</div>`;
  return `<div class="gp"><div class="fbcards" id="fbcards">${fbPageSide()}</div>${phone}</div>`}
/** The preview keeps its place while the rest of the screen repaints. */
const _renderF=render;
render=()=>{const el=$('#fbph');if(el&&!GUEST&&S&&ME&&VIEW==='fnb'&&FB.tab==='page'&&CAN('menu')&&VENUES[S.vi].id===FB.vi&&el.dataset.k===fbKey()){shell();$('#fbcards').innerHTML=fbPageSide();if(S.sheet)openSheet(S.sheet,true);return}_renderF()};
/* Name, logo or photo saved: show it on the phone. */
const _apiF=api;
api=async(method,url,...rest)=>{const r=await _apiF(method,url,...rest);if(method==='PATCH'&&S&&url===vurl(''))$('#fbph iframe')?.contentWindow.location.reload();return r};
const fbLink=()=>`<div class="bigbox"><h3>Order from the table</h3><p class="mute" style="font-size:14px;margin:4px 0 12px">QR ordering, paying from the phone, the QR cards and your menu are in F&amp;B.</p><button class="btn ghost sm" data-a="fbopen" data-v="page">Open F&amp;B</button></div>`;

function vFnb(){fbFor();const t=FB.tab,sub={orders:'Every order, from waiters and from the QR on each table',items:`${MENU_ALL.filter(m=>m.active).length} items on the menu. Tap one to change its photo, price or extras.`,vendors:'Who cooks what',stock:'What sold, what came in, what is left',page:'The menu page guests open from the QR on their table'}[t];
  const add=t==='vendors'?'<button class="btn" data-a="vedit" data-v="">Add vendor</button>':t==='items'||t==='stock'?'<button class="btn" data-a="mnew">Add item</button>':'';
  const out=MENU_ALL.filter(m=>m.stock===0).length;
  return head('F&amp;B',sub,add)+`<div class="fbtabs"><div class="seg" role="group" aria-label="F&amp;B">${FBT.map(([k,l])=>`<button class="${t===k?'on':''}" data-a="fbtab" data-v="${k}" aria-pressed="${t===k}">${l}${k==='stock'&&out?` <span class="ct">${out}</span>`:''}</button>`).join('')}</div></div>`
    +{orders:fbOrders,items:menuList,vendors:vendorView,stock:stockView,page:fbPage}[t]()}
const _goF=ACT.go;
Object.assign(ACT,{
go:v=>{if(v==='fnb')FB.data=null;_goF(v)},
fbopen:v=>{FB.tab=v;ACT.go('fnb')},
fbtab:v=>{FB.tab=v;if(v==='stock')SK.data=null;if(v==='orders')FB.data=null;if(v==='page')FB.qr=null;FB.err=false;render();$('.fbtabs .on')?.scrollIntoView({block:'nearest',inline:'center'})},
fbnight:v=>{FB.night=v===nightYmd()?null:v;FB.data=null;FB.err=false;FB.f='all';render()},
fbretry:()=>{FB.err=false;render()},
fbf:v=>{FB.f=v;render()},
fborder:async v=>{await refresh();const b=S.bookings.find(b=>S.orders[b.id]?.tabId===v);if(!b){fbLoad();return toast('This table is closed already')}S.otable=b.id;ACT.go('orders')},
});
document.addEventListener('change',e=>{if(e.target.id==='fbday'&&e.target.value){e.target.blur();ACT.fbnight(e.target.value)}if(e.target.id==='fbtable'){FB.table=e.target.value;render()}});
