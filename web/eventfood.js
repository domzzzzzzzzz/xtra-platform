/* Event F&B, organiser side: food and drinks at an event with many vendors. Set the event up,
   give each vendor its private link, and watch every order. Guests use food.html, vendors vendor.html.
   Loaded after fnb.js and uses its helpers and app.js's. */
ICON.evfood='<path d="M4.5 10.5V20h15v-9.500M3.500 8L5.500 4h13l2 4a2.800 2.800 0 0 1-5.600 0 2.900 2.900 0 0 1-5.800 0A2.800 2.800 0 0 1 3.500 8zM10 20v-5h4v5"/>';
const EF={lm:null,vi:null,list:null,sel:null,d:null,tab:'vendors',f:'live',busy:false,err:false,ed:null,vd:null,cx:null};
const EFS={new:['New','p-pending'],preparing:['Being prepared','p-booked'],ready:['Ready','p-arrived'],done:['Handed over','p-done'],cancelled:['Cancelled','p-declined'],unpaid:['Not paid yet','p-free']};
const efUrl=(p='')=>vurl('/food-events'+(p?'/'+p:''));
const EFK=[['food','Food','food item'],['drink','Drinks','drink'],['dessert','Desserts','dessert'],['total','In total','item']];
/** "1 food item, 2 drinks and 1 dessert" */
const efLim=l=>{const P=EFK.filter(([k])=>l[k]!=null).map(([k,,w])=>`${l[k]||'no'} ${w}${l[k]===1?'':'s'}${k==='total'?' in total':''}`);return P.length>1?P.slice(0,-1).join(', ')+' and '+P.at(-1):P[0]||''};
const efDay=d=>new Date(d).toLocaleDateString('en-GB',{weekday:'short',day:'numeric',month:'short',year:'numeric',timeZone:TZ});
const efMoney=p=>'EGP'+NB+(p/100).toLocaleString('en-US',{minimumFractionDigits:p%100?2:0,maximumFractionDigits:2});
/** Another venue was picked: nothing of the last one stays on screen. */
function efFor(){const id=VENUES[S.vi].id;if(EF.vi!==id)Object.assign(EF,{vi:id,list:null,sel:null,d:null,err:false,f:'live',tab:'vendors'})}
async function efLoad(){if(EF.busy)return;EF.busy=true;EF.err=false;const vi=EF.vi,sel=EF.sel;
  try{const r=await GET(efUrl(sel||''));if(vi===EF.vi&&sel===EF.sel){if(sel)EF.d=r;else EF.list=r}}catch(e){if(vi===EF.vi&&sel===EF.sel){EF.err=true;if(e.status===404&&sel){EF.sel=null;EF.d=null}else if(!(sel?EF.d:EF.list))toast(e.message)}}
  EF.busy=false;if(VIEW!=='evfood')return;if(vi!==EF.vi||sel!==EF.sel)return efLoad();if(!S.sheet&&!document.activeElement?.matches('#main input,#main select'))render()}
setInterval(()=>{if(S&&ME&&!GUEST&&VIEW==='evfood'&&document.visibilityState==='visible'&&!OFF.on)efLoad()},10000);
const efFail=()=>EF.err?`<div class="bigbox empty">This did not load.<br><button class="btn ghost sm" style="margin-top:12px" data-a="efretry">Try again</button></div>`:'<div class="loading">Loading…</div>';

/* ---------- all events ---------- */
function efList(){const L=EF.list;if(!L){if(!EF.busy&&!EF.err)efLoad();return head('Event F&amp;B','Food and drinks at your events, from many vendors')+efFail()}
  return head('Event F&amp;B','Food and drinks at your events, from many vendors','<button class="btn" data-a="efnew">New event</button>')+(L.length?`<div class="efl">${L.map(e=>`<button class="efe" data-a="efopen" data-v="${e.id}"><span class="efp">${e.photoUrl?`<img src="${esc(e.photoUrl)}" alt="">`:''}</span><span class="efx"><b>${esc(e.name)}</b><span class="mute">${efDay(e.startsAt)} · ${e.vendors} vendor${e.vendors===1?'':'s'}</span></span><span class="efn"><b class="num">${e.free?'Free':egp(e.sales/100)}</b><span class="mute num">${e.orders} order${e.orders===1?'':'s'}</span></span><span class="pill ${e.open?'p-arrived':'p-free'}">${e.open?'Open':'Closed'}</span></button>`).join('')}</div>`
    :`<div class="bigbox efhow"><h3>How it works</h3><ol><li><b>Add the event and its vendors.</b> Each vendor gets a private link to run its stand from a phone.</li><li><b>Put up the QR.</b> Guests scan it, type their WhatsApp number and order from any vendor.</li><li><b>Vendors tap Ready.</b> The guest is told to come and pick it up. You see every order and what each vendor sold.</li></ol><button class="btn" data-a="efnew">New event</button></div>`)}

/* ---------- one event ---------- */
const EFT=[['vendors','Vendors'],['orders','Orders'],['limits','Limits'],['settings','Settings']];
const efLive=o=>['new','preparing','ready'].includes(o.status);
function efNotes(){const D=EF.d,e=D.event,N=[],due=D.orders.filter(o=>o.refundDue);
  if(due.length)N.push(`<div class="efnote bad"><b>${due.length===1?'A refund':`${due.length} refunds`} did not go through.</b> Open Orders, then Refunds, and try again.</div>`);
  if(D.paidTwice.length)N.push(`<div class="efnote bad"><b>Paid twice.</b> ${D.paidTwice.map(p=>`${esc(p.guest)} (${esc(fmtPhone(p.phone))}) paid ${efMoney(p.extra)} extra`).join(', ')}. Refund it from your Paymob account.</div>`);
  if(e.payOnline&&!e.free&&!D.paymob)N.push('<div class="efnote"><b>Paymob is not connected yet.</b> Online payments are in test mode, so no real money moves.</div>');
  if(!D.whatsapp.connected)N.push('<div class="efnote"><b>WhatsApp is not connected yet.</b> Guests see their order on the page only.</div>');
  else if(D.whatsapp.waiting.length)N.push('<div class="efnote"><b>WhatsApp messages are waiting for Meta to approve them.</b> Until then guests follow their order on the page.</div>');
  return N.join('')}
function efVendors(){const D=EF.d,L=D.vendors;
  return L.length?`<div class="efvs">${L.map(v=>`<div class="efv"><button class="vndo" data-a="efvedit" data-v="${v.id}"><span class="mph">${v.photoUrl?`<img src="${esc(v.photoUrl)}" alt="">`:''}</span><span><b>${esc(v.name)}</b><span class="mute">${v.items?`${v.items} item${v.items===1?'':'s'}`:'No menu yet'}${v.minutes!=null?` · ${v.minutes<1?'under 1':v.minutes} min to ready`:''}</span></span></button><span class="efn"><b class="num">${D.event.free?`${v.served} ordered`:egp(v.sales/100)}</b><span class="mute num">${v.orders} order${v.orders===1?'':'s'}</span></span><div class="efva"><div class="seg vst" role="group" aria-label="${esc(v.name)}">${VST.map(([k,l])=>`<button type="button" class="${v.status===k?'on '+k:''}" data-a="efvst" data-v="${v.id}:${k}" aria-pressed="${v.status===k}">${l}</button>`).join('')}</div><a class="btn ghost sm" href="${esc(v.url)}#menu" target="_blank" rel="noopener">Menu</a><button class="btn sm" data-a="eflink" data-v="${v.id}">Send link</button></div></div>`).join('')}</div><button class="btn ghost" style="margin-top:14px" data-a="efvedit" data-v="">Add vendor</button>`
    :`<div class="bigbox empty">Add your first vendor. You or the vendor can fill in the menu from its link.<br><button class="btn" style="margin-top:14px" data-a="efvedit" data-v="">Add vendor</button></div>`}
function efOrders(){const L=EF.d.orders,F={live:['Now',efLive],done:['Handed over',o=>o.status==='done'],cancelled:['Cancelled',o=>o.status==='cancelled'],unpaid:['Not paid',o=>o.status==='unpaid'],refund:['Refunds',o=>o.refundDue]};
  if(EF.f==='refund'&&!L.some(F.refund[1]))EF.f='live';const show=L.filter(F[EF.f][1]);
  return `<div class="seg fbseg" role="group" aria-label="Show">${Object.entries(F).filter(([k,[,f]])=>!['unpaid','refund'].includes(k)||L.some(f)||EF.f===k).map(([k,[l,f]])=>`<button class="${EF.f===k?'on':''}" data-a="eff" data-v="${k}" aria-pressed="${EF.f===k}">${l} <span class="num">${L.filter(f).length}</span></button>`).join('')}</div>
  ${show.length?`<div class="fblist">${show.map(o=>`<button class="fbo efo" data-a="eforder" data-v="${o.id}"><span class="fbt num">#${esc(o.code)}</span><span class="fbx"><b>${o.items.map(i=>`${i.qty} × ${esc(i.name)}`).join(', ')}</b><span class="mute">${esc(o.vendor)} · ${tm(o.at)} · ${esc(o.guest)}</span></span><span class="pill ${EFS[o.status][1]}">${o.refundDue?'Refund failed':EFS[o.status][0]}</span><span class="num fbm">${EF.d.event.free&&!o.total?'':efMoney(o.total)}</span></button>`).join('')}</div>`:`<div class="bigbox empty">${L.length?'Nothing here right now.':'No orders yet. They show here as soon as guests order.'}</div>`}`}
function efSettings(){const D=EF.d,e=D.event,row=(k,b,s)=>`<div class="conn"><div><b>${b}</b><div class="mute" style="font-size:14px">${s}</div></div><button class="toggle ${e[k]?'on':''}" data-a="efset" data-v="${k}" role="switch" aria-checked="${e[k]}" aria-label="${b}"></button></div>`;
  const table=row('toTable','Bring it to the table','Guests can type a table number instead of picking up');
  return (e.free?`<div class="bigbox"><h3>Free for guests</h3><p class="mute" style="margin:4px 0 0">${efLim(e.limits)?`Each guest can have ${efLim(e.limits)}, counted by their WhatsApp number.`:'There is no limit for the whole event.'} Change it in <button class="lk" data-a="eftab" data-v="limits">Limits</button>.</p>${table}</div>`:`<div class="bigbox"><h3>How guests pay and get their food</h3>${row('payStand','Pay at the stand','The vendor takes the money when they hand it over')}${row('payOnline','Pay online',`Card or wallet, before the vendor starts${D.paymob?'':'. Test mode until Paymob is connected.'}`)}${table}</div>
  <form id="effee" class="bigbox efform"><label class="f">Service fee on top, %<input id="effeev" inputmode="decimal" value="${e.feeBps/100}" autocomplete="off"></label><button class="btn ghost" type="submit">Save fee</button><p class="mute">Added to the guest's total. Vendors see their own prices only. 0 means no fee.</p></form>`)+`
  <div class="stack"><button class="btn ghost" data-a="efedit">Change name, date, photo or who pays</button>${D.orders.length?'':`<button class="btn warn" data-a="efdel">${EF.sure?'Tap again to delete this event':'Delete event'}</button>`}</div>`}
/* What each guest can have. One place for all of it: the event, each vendor, each section of its menu. */
const efLmOf=()=>{const D=EF.d;return {ev:Object.fromEntries(EFK.map(([k])=>[k,D.event.limits[k]??''])),v:Object.fromEntries(D.vendors.map(v=>[v.id,{total:v.limits.total??'',c:Object.fromEntries(v.categories.map(c=>[c,v.limits.categories?.[c]??'']))}]))}};
function efLimits(){const D=EF.d;if(!D.event.free)return `<div class="bigbox empty">Guests pay at this event, so they can order as much as they like. Limits are for events that are free for guests.<br><button class="btn" style="margin-top:14px" data-a="effreeon">Make it free for guests</button></div>`;
  const M=EF.lm||(EF.lm=efLmOf()),box=(l,key,val,big)=>`<label class="eflr ${big?'big':''}"><span dir="auto">${esc(l)}</span><input inputmode="numeric" maxlength="3" data-eflm="${esc(key)}" value="${esc(val)}" placeholder="No limit" autocomplete="off"></label>`;
  // A vendor or section added since shows up without losing what was typed.
  const now=efLmOf();for(const v of D.vendors){M.v[v.id]??=now.v[v.id];for(const c of v.categories)M.v[v.id].c[c]??=now.v[v.id].c[c]}
  return `<div class="eflm"><p class="mute">How much one guest can have, counted by WhatsApp number. All the limits here apply together. Leave a box empty for no limit. Changes save by themselves.</p>
  <section class="bigbox"><h3>Whole event</h3><div class="eflg">${EFK.map(([k,l])=>box(l,'ev|'+k,M.ev[k])).join('')}</div></section>
  ${D.vendors.map(v=>`<section class="bigbox"><h3 dir="auto">${esc(v.name)}</h3>${box('Everything from this vendor',`v|${v.id}`,M.v[v.id].total,1)}${v.categories.length?`<div class="eflg">${v.categories.map(c=>box(c,`c|${v.id}|${c}`,M.v[v.id].c[c])).join('')}</div>`:'<p class="mute" style="margin:10px 0 0;font-size:14px">No menu yet. Its sections show here once it has one.</p>'}</section>`).join('')||'<div class="bigbox empty">Add vendors to set a limit for each one.</div>'}</div>`}
/** Saves on leaving a box, one save after the other so the last one typed always wins. */
let efLmQ=Promise.resolve();
function efLmSave(){const M=EF.lm,D=EF.d,sel=EF.sel,b={event:{},vendors:{}};let bad=null;if(!M||!D)return;
  const num=(v,set,l)=>{const t=String(v).trim();if(t==='')return;if(!/^\d+$/.test(t)||+t>100)bad??=l;else set(+t)};
  for(const [k,l] of EFK)num(M.ev[k],n=>b.event[k]=n,l);
  for(const v of D.vendors){const o=b.vendors[v.id]={categories:{}},m=M.v[v.id];num(m.total,n=>o.total=n,v.name);for(const c of v.categories)num(m.c[c]??'',n=>o.categories[c]=n,`${v.name}, ${c}`)}
  if(bad)return toast(`${bad}: type a number up to 100, or leave it empty`);
  efLmQ=efLmQ.then(()=>act(()=>PUT(efUrl(`${sel}/limits`),b),'Limit saved',{reload:false})).then(r=>{if(!r||EF.sel!==sel||!EF.d)return;EF.d.event.limits=b.event;for(const v of EF.d.vendors)if(b.vendors[v.id])v.limits=b.vendors[v.id]})}
function efSide(){const D=EF.d,e=D.event;
  return `<section class="bigbox efqr"><div class="efopen"><div><b>${e.open?'Guests can order':'Orders are closed'}</b><span class="mute">${e.open?'Close it when the event ends':'Open it when the stands are ready'}</span></div><button class="toggle ${e.open?'on':''}" data-a="efset" data-v="open" role="switch" aria-checked="${e.open}" aria-label="Guests can order"></button></div>
  <a href="${esc(e.url)}" target="_blank" rel="noopener" class="qrw" aria-label="Open the guest page">${qrSVG(e.url)}</a><p class="mute">One QR for the whole event. Put it at the entrance, on the tables and at each stand.</p>
  <div class="stack"><button class="btn teal" data-a="efprint">${ic('print')}Print QR poster</button><button class="btn ghost" data-a="efcopy" data-v="guest">Copy link</button></div></section>`}
function efOne(){const D=EF.d,ev=D?.event.eventId&&EVL(D.event.eventId),back=`<div class="efbacks"><button class="btn ghost sm efback" data-a="efback">All events</button>${ev?`<button class="btn ghost sm efback" data-a="evfoodback" data-v="${ev.id}">${ic('events')}${esc(ev.name)}</button>`:''}</div>`;if(!D){if(!EF.busy&&!EF.err)efLoad();return back+efFail()}
  const e=D.event,T=D.totals;return back+head(esc(e.name),`${efDay(e.startsAt)} at ${tm(e.startsAt)}`)+efNotes()+(e.free?`<div class="facts fbf"><div><span>Items ordered</span><b class="num">${T.items}</b></div><div><span>Orders</span><b class="num">${T.orders}</b></div><div><span>Guests</span><b class="num">${T.guests}</b></div><div><span>Average time to ready</span><b class="num">${T.minutes==null?'—':T.minutes<1?'Under 1 min':mins(T.minutes)}</b></div></div>`:`<div class="facts fbf"><div><span>Sold</span><b class="num">${egp(T.sales/100)}</b></div><div><span>Orders</span><b class="num">${T.orders}</b></div><div><span>Paid online</span><b class="num">${egp(T.online/100)}</b></div><div><span>${T.fees?'Service fees':'Average time to ready'}</span><b class="num">${T.fees?egp(T.fees/100):T.minutes==null?'—':T.minutes<1?'Under 1 min':mins(T.minutes)}</b></div></div>`)+`
  <div class="fbgrid"><div><div class="fbtabs" style="margin-top:0"><div class="seg" role="group" aria-label="This event">${EFT.map(([k,l])=>{const n=k==='orders'?D.orders.filter(efLive).length:0;return `<button class="${EF.tab===k?'on':''}" data-a="eftab" data-v="${k}" aria-pressed="${EF.tab===k}">${l}${n?` <span class="ct">${n}</span>`:''}</button>`}).join('')}</div></div>${{vendors:efVendors,orders:efOrders,limits:efLimits,settings:efSettings}[EF.tab]()}</div><div class="fbside">${efSide()}</div></div>`}
function vEvFood(){efFor();return EF.sel?efOne():efList()}

/* ---------- the Food tab of an event ---------- */
const EFE={vi:null,busy:false,at:0};
/** Event F&B set up for this event. The list loads by itself and is kept fresh while the event is open. */
function efLinked(e){if(!CAN('event_food'))return [];efFor();const id=VENUES[S.vi].id;
  if(!EFE.busy&&(EFE.vi!==id||Date.now()-EFE.at>10000)){EFE.busy=true;GET(efUrl()).then(L=>{const same=EFE.vi===id&&JSON.stringify(L)===JSON.stringify(EF.list);if(VENUES[S.vi].id!==id)return;EFE.vi=id;if(!same){EF.list=L;if(VIEW==='events'&&S.evSel&&!S.sheet&&!document.activeElement?.matches('#main input,#main textarea,#main select'))render()}}).catch(()=>{EFE.vi=id}).finally(()=>{EFE.busy=false;EFE.at=Date.now()})}
  return (EF.list||[]).filter(x=>x.eventId===e.id)}
function evFoodTab(e){const L=efLinked(e),free=(EF.list||[]).filter(x=>!x.eventId);
  if(!EF.list)return '<div class="loading">Loading…</div>';
  if(L.length)return `<div class="evcol">${L.map(x=>`<div class="bigbox evfood"><div class="conn" style="border:0;padding:0"><div><h3>${esc(x.name)}</h3><div class="mute" style="font-size:14px">${x.vendors} vendor${x.vendors===1?'':'s'} · ${x.free?'free for guests':'guests pay'}</div></div><span class="pill ${x.open?'p-arrived':'p-free'}">${x.open?'Guests can order':'Orders are closed'}</span></div>
    <div class="facts"><div><span>Orders</span><b class="num">${x.orders}</b></div>${x.free?'':`<div><span>Sold</span><b class="num">${egp(x.sales/100)}</b></div>`}</div><button class="btn" data-a="evfoodopen" data-v="${x.id}">Vendors, orders and QR</button></div>`).join('')}</div>`;
  return `<div class="evcol"><div class="bigbox empty"><h3>No food at this event yet</h3><p class="mute" style="margin:6px auto 16px;max-width:44ch">Guests scan one QR and order from any vendor. Each vendor runs its stand from its own phone.</p><button class="btn" data-a="evfoodnew" data-v="${e.id}">Add food and drinks</button>
    ${free.length?`<label class="f evlink">Already set it up in Event F&amp;B?<select data-evlink="${e.id}"><option value="">Pick it here</option>${free.map(x=>`<option value="${x.id}">${esc(x.name)} · ${efDay(x.startsAt)}</option>`).join('')}</select></label>`:''}</div></div>`}
Object.assign(ACT,{
evfoodopen:v=>{ACT.go('evfood');ACT.efopen(v)},
evfoodback:v=>{ACT.go('events');ACT.ev(v);ACT.evtab('food')},
evfoodnew:v=>{const e=EVL(v);efFor();ACT.efnew();Object.assign(EF.ed,{name:e.name,day:tzYmd(e.startsAt),time:tzHm(e.startsAt),photoUrl:e.poster||null,eventId:e.id});openSheet({k:'efev'},true)},
});
document.addEventListener('change',async x=>{const el=x.target;if(!el.dataset?.evlink||!el.value)return;await act(()=>PATCH(efUrl(el.value),{eventId:el.dataset.evlink}),'Food added to this event',{reload:false});EFE.at=0;EF.list=null;EFE.vi=null;render()});
/* ---------- sheets ---------- */
function efSheet(d){
  if(d.k==='efev'){const E=EF.ed,evs=E.id?[]:(S.events||[]).filter(x=>x.startsAt&&new Date(x.startsAt)>Date.now()-864e5),old=E.id?[]:(EF.list||[]).filter(x=>x.vendors);
    return [E.id?'Change event':'New event',`<form id="efform" class="stack" style="margin-top:0">${evs.length?`<label class="f">Fill in from one of your events<select id="effrom"><option value="">Not one of them</option>${evs.map(x=>`<option value="${x.id}" ${E.eventId===x.id?'selected':''}>${esc(x.name)}</option>`).join('')}</select></label>`:''}
    ${picField(E.photoUrl,'efphoto','efnopic','Add photo')}<label class="f">Name<input data-efe="name" maxlength="80" value="${esc(E.name)}" placeholder="Sahel Food Festival" autocomplete="off"></label>
    <div class="two"><label class="f">Date<input type="date" data-efe="day" value="${esc(E.day)}"></label><label class="f">Starts at<input type="time" data-efe="time" value="${esc(E.time)}"></label></div>
    <div class="efpay" role="group" aria-label="Who pays"><span>Who pays?</span><div class="seg">${[[false,'Guests pay'],[true,'Free for guests']].map(([v,l])=>`<button type="button" class="${E.free===v?'on':''}" data-a="effree" data-v="${v}" aria-pressed="${E.free===v}">${l}</button>`).join('')}</div></div>
    ${E.free&&E.id?`<p class="mute" style="margin:0;font-size:14px">Set how much each guest can have in the Limits tab.</p>`:E.free?`<div class="eflim"><p>How many can each guest have?</p><div>${EFK.map(([k,l])=>`<label class="f">${l}<input inputmode="numeric" data-eflim="${k}" maxlength="3" value="${esc(E.lim[k])}" placeholder="No limit" autocomplete="off"></label>`).join('')}</div><p class="mute">For the whole event, counted by WhatsApp number. Leave one empty for no limit.</p></div>`:''}
    ${old.length?`<label class="f">Vendors and menus<select data-efe="copyFrom"><option value="">Start empty</option>${old.map(x=>`<option value="${x.id}" ${E.copyFrom===x.id?'selected':''}>Same as ${esc(x.name)}</option>`).join('')}</select></label>`:''}
    <button class="btn teal" type="submit">${E.id?'Save':'Create event'}</button></form>`]}
  if(d.k==='efvend'){const E=EF.vd,v=EF.d?.vendors.find(x=>x.id===E.id);return [E.id?'Change vendor':'New vendor',`<form id="efvform" class="stack" style="margin-top:0">${picField(E.photoUrl,'efvphoto','efvnopic','Add photo')}<label class="f">Name<input data-efv="name" maxlength="60" value="${esc(E.name)}" placeholder="The Grill" autocomplete="off"></label><label class="f">What it serves<input data-efv="about" maxlength="120" value="${esc(E.about)}" placeholder="Burgers and fries" autocomplete="off"></label>
    <button class="btn teal" type="submit">${E.id?'Save':'Add vendor'}</button>${E.id?`<button class="btn ghost" type="button" data-a="eflink" data-v="${E.id}">Vendor's link</button>${v&&!v.orders?`<button class="btn warn" type="button" data-a="efvdel">${E.sure?'Tap again to remove it and its menu':'Remove vendor'}</button>`:''}`:''}</form>`]}
  if(d.k==='eflink'){const v=EF.d?.vendors.find(x=>x.id===d.id);if(!v)return ['Vendor','<div class="empty">This vendor is gone.</div>'];
    const say=`${v.name}, this is your screen for ${EF.d.event.name}. Your orders come in here, and you set your menu here too. Keep it private: ${v.url}`;
    return [`Link for ${esc(v.name)}`,`<p class="mute" style="margin:0">The vendor opens this on any phone. No account and no password, so send it only to them.</p><div class="qrw sm">${qrSVG(v.url)}</div><div class="stack"><a class="btn teal" href="https://wa.me/?text=${encodeURIComponent(say)}" target="_blank" rel="noopener">Send on WhatsApp</a><button class="btn ghost" data-a="efcopy" data-v="${v.id}">Copy link</button><a class="btn ghost" href="${esc(v.url)}" target="_blank" rel="noopener">Open their screen</a><button class="btn warn" data-a="efnewlink" data-v="${v.id}">${d.sure?'Tap again. The old link stops working.':'Make a new link'}</button></div>`]}
  if(d.k==='eford'){const o=EF.d?.orders.find(x=>x.id===d.id);if(!o)return ['Order','<div class="empty">This order is gone.</div>'];
    return [`Order #${esc(o.code)}`,`<p style="margin:0"><span class="pill ${EFS[o.status][1].replace('p-','ef-')}">${EFS[o.status][0]}</span> <span class="mute">${esc(o.vendor)} · ${tm(o.at)}${o.table?` · table ${esc(o.table)}`:''}</span></p><p style="margin:10px 0 0"><b>${esc(o.guest)}</b> <span class="mute num">${esc(fmtPhone(o.phone))}</span></p>
    <div class="efitems">${o.items.map(i=>`<div><span>${i.qty} × ${esc(i.name)}${i.extras||i.note?`<small class="mute">${esc([i.extras,i.note].filter(Boolean).join(', '))}</small>`:''}</span>${o.total?`<span class="num">${efMoney(i.total)}</span>`:''}</div>`).join('')}${o.fee?`<div class="mute"><span>Service fee</span><span class="num">${efMoney(o.fee)}</span></div>`:''}${!o.total?'':`<div class="t"><b>${o.pay==='online'?(o.paid?'Paid online':'To pay online'):(o.paid?'Paid at the stand':'To pay at the stand')}</b><b class="num">${efMoney(o.total)}</b></div>`}</div>
    ${o.status==='cancelled'?`<p class="mute">${esc(o.reason||'No reason given')}${o.refunded?`. ${efMoney(o.total)} went back to their card.`:''}</p>`:''}${o.refundDue?`<div class="efnote bad"><b>The refund did not go through.</b> ${esc(o.refundError||'')}</div><button class="btn teal wide" data-a="efrefund" data-v="${o.id}">Try the refund again</button>`:''}
    ${efLive(o)?`<label class="f" style="margin-top:18px">Cancel it? Tell the guest why<input id="efwhy" maxlength="120" value="${esc(EF.cx?.why||'')}" placeholder="The stand ran out" autocomplete="off"></label><button class="btn warn wide" style="margin-top:10px" data-a="efcancel" data-v="${o.id}">${EF.cx?.sure?`Tap again to cancel${o.pay==='online'&&o.paid&&o.total?` and refund ${efMoney(o.total)}`:''}`:'Cancel order'}</button>`:''}`]}
  return null}
const _orderSheetEF=orderSheet;
orderSheet=d=>efSheet(d)||_orderSheetEF(d);

const EF_CSS=`@page{size:A4;margin:0}*{box-sizing:border-box}body{margin:0;font-family:Archivo,Arial,sans-serif;color:#15161a;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.p{width:210mm;height:296mm;padding:20mm 18mm;display:flex;flex-direction:column;justify-content:space-between}.l{height:16mm;font-size:22px;font-weight:700}.l img{height:16mm;max-width:70mm;object-fit:contain}
h1{font-size:88px;line-height:.94;font-weight:800;font-stretch:118%;letter-spacing:-.03em;margin:0}.b{display:flex;gap:12mm;align-items:flex-end}.b svg{width:92mm;height:92mm;flex:none;display:block}.b svg path{fill:#15161a}
ol{margin:0;padding:0;list-style:none;font-size:23px;line-height:1.25;font-weight:600}li{padding:5mm 0;border-top:.5mm solid #15161a}.n{font-size:20px;font-weight:600}`;
const efCopy=async t=>{try{await navigator.clipboard.writeText(t);toast('Link copied')}catch(_){prompt('Copy this link',t)}};
const efSave=(b,ok)=>act(()=>PATCH(efUrl(EF.sel),b),ok,{reload:false});
Object.assign(ACT,{
efretry:()=>{EF.err=false;render()},
efopen:v=>{Object.assign(EF,{sel:v,d:null,tab:'vendors',f:'live',lm:null,err:false,sure:false});render();scrollTo(0,0)},
efback:()=>{Object.assign(EF,{sel:null,d:null,list:null,err:false,sure:false});render()},
effreeon:async()=>{const e=EF.d.event;if(await efSave({free:true,...(Object.keys(e.limits).length?{}:{limits:{food:1,drink:2,dessert:1}})},'Free for guests now')){EF.lm=null;efLoad()}},
eftab:v=>{EF.tab=v;EF.lm=null;EF.sure=false;render()},eff:v=>{EF.f=v;render()},
efnew:()=>{EF.ed={name:'',day:tzYmd(Date.now()),time:'18:00',free:false,lim:{food:'1',drink:'2',dessert:'1',total:''},photoUrl:null,eventId:'',copyFrom:''};openSheet({k:'efev'})},
efedit:()=>{const e=EF.d.event;EF.ed={id:e.id,name:e.name,day:tzYmd(e.startsAt),time:tzHm(e.startsAt),photoUrl:e.photoUrl,free:e.free,lim:{food:'1',drink:'2',dessert:'1',total:''}};openSheet({k:'efev'})},
effree:v=>{EF.ed.free=v==='true';openSheet(S.sheet,true)},
efnopic:()=>{EF.ed.photoUrl=null;openSheet(S.sheet,true)},efvnopic:()=>{EF.vd.photoUrl=null;openSheet(S.sheet,true)},
efset:async k=>{const e=EF.d.event,on=!e[k];if(!on&&(k==='payStand'&&!e.payOnline||k==='payOnline'&&!e.payStand))return toast('Keep at least one way to pay');e[k]=on;render();
  const r=await efSave({[k]:on},k==='open'?(on?'Guests can order now':'Orders are closed'):'Saved');if(!r){e[k]=!on;render()}},
efdel:async()=>{if(!EF.sure){EF.sure=true;return render()}if(await act(()=>api('DELETE',efUrl(EF.sel)),'Event deleted',{reload:false}))ACT.efback()},
efvst:async v=>{const [id,status]=v.split(':'),x=EF.d.vendors.find(y=>y.id===id);if(!x||x.status===status)return;const was=x.status;x.status=status;render();if(!await act(()=>PATCH(efUrl(`${EF.sel}/vendors/${id}`),{status}),`${x.name} is ${status}`,{reload:false})){x.status=was;render()}},
efvedit:v=>{const x=EF.d.vendors.find(y=>y.id===v);EF.vd=x?{id:x.id,name:x.name,about:x.about||'',photoUrl:x.photoUrl}:{name:'',about:'',photoUrl:null};openSheet({k:'efvend'})},
efvdel:async()=>{const E=EF.vd;if(!E.sure){E.sure=true;return openSheet(S.sheet,true)}if(await act(()=>api('DELETE',efUrl(`${EF.sel}/vendors/${E.id}`)),`${E.name} removed`,{reload:false})){closeSheet();efLoad()}},
eflink:v=>openSheet({k:'eflink',id:v}),
efcopy:v=>efCopy(v==='guest'?EF.d.event.url:EF.d.vendors.find(x=>x.id===v).url),
efnewlink:async v=>{if(!S.sheet.sure)return openSheet({...S.sheet,sure:true},true);const r=await act(()=>POST(efUrl(`${EF.sel}/vendors/${v}/new-link`),{}),'New link made. Send it to the vendor.',{reload:false});if(r){const x=EF.d.vendors.find(y=>y.id===v);if(x)x.url=r.url;openSheet({k:'eflink',id:v},true)}},
eforder:v=>{EF.cx=null;openSheet({k:'eford',id:v})},
efcancel:async v=>{EF.cx={...EF.cx,why:$('#efwhy').value.trim()};if(!EF.cx.sure){EF.cx.sure=true;return openSheet(S.sheet,true)}const r=await act(()=>POST(efUrl(`${EF.sel}/orders/${v}/cancel`),{reason:EF.cx.why}),r=>r.refundFailed?'Cancelled, but the refund did not go through':r.refunded?'Cancelled and refunded':'Cancelled',{reload:false});if(r){closeSheet();efLoad()}},
efrefund:async v=>{const r=await act(()=>POST(efUrl(`${EF.sel}/orders/${v}/refund`),{}),'Refunded',{reload:false});if(r)closeSheet();efLoad()},
efprint:()=>{const D=EF.d,e=D.event,V=VENUES[S.vi],logo=CFG().logo,wa=D.whatsapp.connected&&!D.whatsapp.waiting.includes('xtra_food_ready'),f=document.createElement('iframe');f.style.cssText='position:fixed;width:0;height:0;border:0';document.body.appendChild(f);
  const d=f.contentDocument;d.open();d.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(e.name)} QR poster</title><style>${EF_CSS}</style></head><body><div class="p"><div class="l">${logo?`<img src="${esc(logo)}" alt="">`:esc(V.name)}</div><h1>Order here. Skip the queue.</h1><div class="b">${qrSVG(e.url)}<ol><li>Scan the code</li><li>Order from any stand</li><li>${wa?'We WhatsApp you when it is ready':'Your phone tells you when it is ready'}</li></ol></div><div class="n">${esc(e.name)}</div></div></body></html>`);d.close();
  setTimeout(()=>{try{f.contentWindow.focus();f.contentWindow.print()}catch(_){}setTimeout(()=>f.remove(),60000)},400)},
});
const _goEF=ACT.go;
ACT.go=v=>{if(v==='evfood')Object.assign(EF,{sel:null,d:null,list:null,err:false});_goEF(v)};
document.addEventListener('input',e=>{const k=e.target.dataset||{};if(k.efe&&EF.ed)EF.ed[k.efe]=e.target.value;if(k.eflm&&EF.lm){const [t,a,...c]=k.eflm.split('|'),x=e.target.value;if(t==='ev')EF.lm.ev[a]=x;else if(t==='v')EF.lm.v[a].total=x;else EF.lm.v[a].c[c.join('|')]=x}if(k.eflim&&EF.ed)EF.ed.lim[k.eflim]=e.target.value;if(k.efv&&EF.vd)EF.vd[k.efv]=e.target.value;if(e.target.id==='efwhy')EF.cx={...EF.cx,why:e.target.value}});
document.addEventListener('change',async e=>{const el=e.target;
  if(el.dataset?.eflm)return efLmSave();
  if(el.id==='effrom'){const x=(S.events||[]).find(y=>y.id===el.value);EF.ed.eventId=el.value;if(x)Object.assign(EF.ed,{name:x.name,day:tzYmd(x.startsAt),time:tzHm(x.startsAt),photoUrl:x.poster||EF.ed.photoUrl});return openSheet(S.sheet,true)}
  if(el.id!=='efphoto'&&el.id!=='efvphoto'||!el.files[0])return;const E=el.id==='efphoto'?EF.ed:EF.vd;toast('Uploading…');try{E.photoUrl=await upImage(el.files[0],1400);toast('Photo added. Save to keep it.');if(S.sheet)openSheet(S.sheet,true)}catch(x){toast(x.message)}});
document.addEventListener('submit',async e=>{const id=e.target.id;if(!['efform','efvform','effee'].includes(id))return;e.preventDefault();const go=e.target.querySelector('[type=submit]');
  if(id==='effee'){const n=Number($('#effeev').value);if(!Number.isFinite(n)||n<0||n>30)return toast('The fee is between 0 and 30%');document.activeElement?.blur();if(await efSave({feeBps:Math.round(n*100)},'Fee saved'))efLoad();return}
  const E=id==='efform'?EF.ed:EF.vd;if(!E.name.trim())return toast('Add a name');
  if(id==='efvform'){const b={name:E.name.trim(),about:E.about.trim(),photoUrl:E.photoUrl||null};go.disabled=true;const r=await act(()=>E.id?PATCH(efUrl(`${EF.sel}/vendors/${E.id}`),b):POST(efUrl(`${EF.sel}/vendors`),b),E.id?'Saved':`${b.name} added`,{reload:false});go.disabled=false;if(!r)return;
    if(E.id){closeSheet();return efLoad()}EF.d=await GET(efUrl(EF.sel)).catch(()=>EF.d);render();return openSheet({k:'eflink',id:r.id})}
  if(E.name.trim().length<2)return toast('Use a longer name');if(!E.day||!E.time)return toast('Pick a date and time');
  const b={name:E.name.trim(),startsAt:cairoISO(E.day,hmMin(E.time)),photoUrl:E.photoUrl||null,free:E.free};
  if(E.free&&E.id){if(!EF.d.event.free&&!Object.keys(EF.d.event.limits).length)b.limits={food:1,drink:2,dessert:1}}
  else if(E.free){b.limits={};for(const [k,l] of EFK){const v=String(E.lim[k]).trim();if(v==='')continue;if(!/^\d+$/.test(v)||+v>100)return toast(`${l}: type a number up to 100, or leave it empty`);b.limits[k]=+v}}
  if(!E.id)Object.assign(b,{eventId:E.eventId||null,copyFrom:E.copyFrom||null});go.disabled=true;
  const r=await act(()=>E.id?PATCH(efUrl(E.id),b):POST(efUrl(),b),E.id?'Saved':'Event created. Add its vendors.',{reload:false});go.disabled=false;if(!r)return;closeSheet();if(E.id)return efLoad();EFE.at=0;if(VIEW!=='evfood')ACT.go('evfood');ACT.efopen(r.id)});
