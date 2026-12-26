/* XTRA selling more: prices that change by themselves, add-ons, sales at the door
   and the reminder for unfinished orders. Staff screens first, then the guest's.
   Loaded after app.js and uses its helpers (esc, egp, act, render, openSheet...). */

/* ================= shared: price steps ================= */
/** "Fri 1 Jan, 11:59 PM" */
const phWhen=iso=>{const d=new Date(iso);return `${d.toLocaleDateString('en-GB',{weekday:'short',day:'numeric',month:'short',timeZone:TZ})}, ${d.toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit',timeZone:TZ})}`};
const phEnds=(p,unit='ticket')=>[p.until?`until ${phWhen(p.until)}`:'',p.qty!=null?`first ${p.qty} ${unit}${p.qty===1?'':'s'}`:''].filter(Boolean).join(' or ');
/** The step that is on right now, from the steps and how many are sold (same rule as the server). */
function phNow(t,sold=t.bought||0){const open=(t.phases||[]).filter(p=>(!p.until||new Date(p.until)>new Date())&&(p.qty==null||sold<p.qty));
  return open[0]?{price:P2E(open[0].price),phase:open[0],next:open[1]?P2E(open[1].price):t.price}:{price:t.price,phase:null}}
/** What `n` more cost, each at its own step. */
const phSum=(t,n)=>{let s=0;for(let i=0;i<n;i++)s+=phNow(t,(t.bought||0)+i).price;return s};

/* ================= staff: price steps ================= */
let PH=null;
const phRef=(e,key)=>{const [k,id]=key.split(':');return k==='t'?e.types.find(t=>t.zid===id):k==='z'?tz(e,id):e.layout.find(x=>x.kind==='block'&&x.id===id)};
const phUnit=key=>({t:'ticket',z:'table',b:'seat'})[key[0]];
function priceLine(e,key,t){if(e.inviteOnly)return '';const n=phNow(t),over=(t.phases||[]).length&&!n.phase;
  return `<button class="phline ${n.phase?'on':''}" data-a="phopen" data-v="${e.id}:${key}">${n.phase?`<span><b>Now ${egp(n.price)}</b> ${esc(n.phase.name)}, ${phEnds(n.phase,phUnit(key))}. Then ${egp(n.next)}.</span><i>Edit</i>`:over?'<span>Early prices are over</span><i>Edit</i>':'<i>+ Early price</i>'}</button>`}
function phSheet(){const P=PH,e=EVL(P.ev),t=e&&phRef(e,P.key);if(!t)return ['Prices','<div class="empty">Ticket type not found.</div>'];const u=phUnit(P.key),each=u==='table'?' a seat':'';
  return [esc(t.name),`<form id="phform" class="stack" style="margin-top:0"><p class="mute" style="margin:0;font-size:14px">Each price ends by itself, on its date or once enough ${u}s are sold, whichever comes first. The next one starts right away.</p>
  ${P.list.map((p,i)=>`<div class="phcard"><div class="phhd"><b>${i+1}</b><input data-ph="${i}:name" value="${esc(p.name)}" maxlength="40" required placeholder="Early bird" aria-label="Name of this price"><button type="button" class="chip" data-a="phdel" data-v="${i}" aria-label="Remove this price">Remove</button></div>
    <div class="two"><label class="f">Price${each}<input data-ph="${i}:price" type="number" min="0" step="1" required value="${p.price}" inputmode="numeric"></label><label class="f">For the first<input data-ph="${i}:qty" type="number" min="1" value="${p.qty}" placeholder="Any number" inputmode="numeric"></label></div>
    <div class="two"><label class="f">Until<input data-ph="${i}:day" type="date" value="${p.day}"></label><label class="f">At<input data-ph="${i}:time" type="time" value="${p.time}"></label></div></div>`).join('')}
  ${P.list.length<6?`<button type="button" class="btn ghost sm" data-a="phadd">+ ${P.list.length?'Another price':'Early price'}</button>`:''}
  <div class="phlast"><span>After that, the regular price</span><b class="num">${egp(t.price)}${each}</b></div>
  <button class="btn" type="submit" ${P.busy?'disabled':''}>${P.busy?'Saving…':'Save prices'}</button>
  <p class="sent" style="margin:0">“For the first” counts every ${u} of this type sold from the start${P.list.length>1?', so make each number bigger than the one before':''}. Invitations do not count. Guests who already bought keep what they paid.</p></form>`]}
const phBlank=(L,t)=>({name:L.length?`Price ${L.length+1}`:'Early bird',price:Math.round((t.price||0)*(L.length?0.9:0.8)/10)*10,qty:'',day:'',time:'23:59'});

/* ================= staff: add-ons ================= */
function addonBox(e){const L=e.addons||[];
  return `<div class="bigbox" style="margin-top:16px"><h3>Add-ons</h3><p class="mute" style="font-size:14px;margin:4px 0 6px">Sold with the ticket: parking, a drinks package, a birthday cake. Guests add them before they pay, and the door sees what to hand over.</p>
  ${L.map((a,i)=>`<div class="adrow ${a.active?'':'off'}"><button class="admain" data-a="adopen" data-v="${e.id}:${i}"><b>${esc(a.name)}</b><small class="num">${egp(P2E(a.price))} · ${a.sold} sold${a.left!=null?` · ${a.left} left`:''}</small></button><button class="toggle ${a.active?'on':''}" data-a="adtg" data-v="${e.id}:${i}" role="switch" aria-checked="${a.active}" aria-label="${esc(a.name)} on sale"></button></div>`).join('')}
  <button class="btn ghost sm" style="margin-top:12px" data-a="adopen" data-v="${e.id}:new">+ Add an extra</button></div>`}
function adSheet(d){const e=EVL(d.ev),a=d.i==='new'?{name:'',description:'',price:'',stock:null,maxPerOrder:10,active:true}:e?.addons[+d.i];if(!a)return ['Add-on','<div class="empty">Not found.</div>'];
  return [d.i==='new'?'New add-on':esc(a.name),`<form id="adform" class="stack" style="margin-top:0"><label class="f">Name<input id="adname" required maxlength="60" value="${esc(a.name)}" placeholder="Parking" autocomplete="off"></label>
  <label class="f"><span>What the guest gets <span class="mute" style="font-weight:400">(optional)</span></span><input id="addesc" maxlength="160" value="${esc(a.description)}" placeholder="One car, next to the entrance" autocomplete="off"></label>
  <label class="f">Price<input id="adprice" type="number" min="0" step="1" required value="${a.price===''?'':P2E(a.price)}" inputmode="numeric"></label>
  <div class="two"><label class="f">How many you have<input id="adstock" type="number" min="0" value="${a.stock??''}" placeholder="No limit" inputmode="numeric"></label><label class="f">Most in one order<input id="admax" type="number" min="1" max="100" value="${a.maxPerOrder}" inputmode="numeric"></label></div>
  <button class="btn" type="submit">Save</button>${d.i==='new'?'':`<button type="button" class="btn warn" data-a="addel">Remove</button>`}<p class="sent" style="margin:0">The booking fee is added to it like the ticket. Promo codes do not lower it.</p></form>`]}
const saveAddons=(e,list,ok)=>act(()=>PUT(vurl(`/events/${e.id}/addons`),{addons:list.map(a=>({...(a.id?{id:a.id}:{}),name:a.name,description:a.description,price:a.price,stock:a.stock,maxPerOrder:a.maxPerOrder,active:a.active}))}).then(r=>{delete PEV[e.id];return r}),ok);

/* ================= staff: switches on the event's settings ================= */
function sellBox(e){if(e.inviteOnly)return '';
  const tg=(k,l,on,off,v)=>`<div class="conn"><div><h3>${l}</h3><div class="mute" style="font-size:14px">${v?on:off}</div></div><button class="toggle ${v?'on':''}" data-a="${k}" data-v="${e.id}" role="switch" aria-checked="${v}" aria-label="${l}"></button></div>`;
  return `<div class="bigbox sellbox">${tg('evdoor','Sell at the door','On. The Door screen has a Sell a ticket button. The guest pays you in cash, on your card machine or by InstaPay, and gets a QR right away. No booking fee.','Off. Tickets are sold online only.',e.doorSales)}
  ${e.approval?'':tg('evfin','Remind guests who did not finish','On. A guest who got to the payment page and left gets one message with a link back, half an hour after their tickets were let go. Only guests who agreed to offers, and never at night.','Off. Guests who leave at the payment page hear nothing.',e.finishReminder)}</div>`}
const evSwitch=(v,k,on,off)=>{const e=EVL(v);e[k]=!e[k];delete PEV[v];render();act(()=>PATCH(vurl(`/events/${v}`),{[k]:e[k]}),e[k]?on:off)};

/* ================= staff: orders and door scan ================= */
const DOORPAY={cash:'Cash',card:'Card machine',instapay:'InstaPay'};
const orderExtras=o=>`${o.addons?.length?`<small>${o.addons.map(a=>`${a.qty} × ${esc(a.name)}${a.given?' (given)':''}`).join(', ')}</small>`:''}${o.door?`<small>Sold at the door · ${DOORPAY[o.door]}</small>`:''}`;
function doorExtras(r){const L=r.extras||[];if(!L.length)return '';
  return `<div class="dxt"><b>Hand over</b>${L.map(x=>`<div class="dxrow ${x.givenAt?'done':''}"><span>${x.qty} × ${esc(x.name)}${x.givenAt?`<small>Given at ${clock(x.givenAt)}</small>`:''}</span>${x.givenAt?`<button class="chip" data-a="dxgive" data-v="${x.id}:0">Undo</button>`:`<button class="btn sm" data-a="dxgive" data-v="${x.id}:1">Given</button>`}</div>`).join('')}<small>For the whole order, once.</small></div>`}

/* ================= staff: sell at the door ================= */
let DS=null;
const doorEvents=()=>(S.events||[]).filter(e=>e.doorSales&&!e.inviteOnly&&['live','on sale'].includes(e.status)).sort((a,b)=>(b.status==='live')-(a.status==='live')||new Date(a.startsAt)-new Date(b.startsAt));
const doorSellBtn=()=>doorEvents().some(e=>e.status==='live')?`<button class="btn ghost wide dsbtn" data-a="dsale" data-v="">Sell a ticket</button>`:'';
const dsNew=(ev,keep)=>({ev,cart:{},seats:[],addons:{},method:keep?.method||'cash',name:'',phone:'',letIn:EVL(ev)?.status==='live',busy:false,done:null,sum:keep?.sum||null,key:crypto.randomUUID()});
async function dsLoad(){const D=DS;if(!D)return;try{D.sum=await GET(vurl(`/events/${D.ev}/door-sales`));if(DS===D&&S.sheet?.k==='dsale')openSheet(S.sheet,true)}catch(_){}}
/** Every way to buy: by count (standing, free seating) or one seat or table at a time. */
function dsPlaces(e){const raw=e.raw,by=[],pick=[];
  e.types.forEach(t=>by.push({id:t.zid,t,left:t.closed?0:t.left??0}));
  if(e.seatMap){e.layout.filter(b=>b.kind==='block').forEach(b=>b.free?by.push({id:b.id,t:b,left:b.closed?0:b.left||0}):pick.push({id:b.id,t:b,kind:'seat'}));
    e.tz.forEach(z=>pick.push({id:z.id,t:z,kind:'table'}))}
  pick.forEach(p=>p.free=p.t.closed?[]:(raw.seats||[]).filter(s=>s.zoneId===p.id&&!s.taken).sort((a,b)=>a.label.localeCompare(b.label,'en',{numeric:true})));
  return {by,pick}}
function dsTotal(e){const D=DS,{by,pick}=dsPlaces(e);let sum=0,n=0;
  by.forEach(p=>{const q=D.cart[p.id]||0;sum+=phSum(p.t,q);n+=q});
  pick.forEach(p=>D.seats.filter(s=>s.zone===p.id).forEach((s,i)=>{const seats=p.kind==='table'?s.seats:1;sum+=phNow(p.t,(p.t.bought||0)+i).price*seats;n+=seats}));
  (e.addons||[]).forEach(a=>sum+=P2E(a.price)*(D.addons[a.id]||0));return {sum,n}}
function dsSheet(){const D=DS,e=D&&EVL(D.ev);if(!e)return ['Sell a ticket','<div class="empty">No event is open for door sales.</div>'];
  if(D.done)return dsDone(e);
  const {by,pick}=dsPlaces(e),T=dsTotal(e),evs=doorEvents();
  const step=(a,id,q,max)=>`<div class="stepper"><button type="button" data-a="${a}" data-v="${id}:-1" aria-label="Fewer" ${q?'':'disabled'}>−</button><b class="num">${q}</b><button type="button" data-a="${a}" data-v="${id}:1" aria-label="More" ${q>=max?'disabled':''}>+</button></div>`;
  const row=(name,sub,r,on)=>`<div class="tkrow ${on?'sel':''}"><div><b>${esc(name)}</b><br><span class="num" style="font-size:13px">${sub}</span></div>${r}</div>`;
  const ad=(e.addons||[]).filter(a=>a.active);
  return ['Sell a ticket',`<form id="dsform" class="stack dsf" style="margin-top:0">
  ${evs.length>1?`<label class="f">Event<select id="dsev">${evs.map(x=>`<option value="${x.id}" ${x.id===e.id?'selected':''}>${esc(x.name)} · ${esc(x.night.replace('Tonight · ',''))}</option>`).join('')}</select></label>`:`<p class="mute" style="margin:0">${esc(e.name)}</p>`}
  <div>${by.map(p=>{const q=D.cart[p.id]||0,now=phNow(p.t,(p.t.bought||0)+Math.max(0,q-1));return row(p.t.name,p.left?`${egp(now.price)}${now.phase?' '+esc(now.phase.name):''} · ${p.left} left`:'Sold out',step('dsq',p.id,q,p.left),q)}).join('')}
  ${pick.map(p=>{const mine=D.seats.filter(s=>s.zone===p.id),free=p.free.filter(s=>!mine.some(m=>m.id===s.id)),now=phNow(p.t,(p.t.bought||0)+mine.length);
    return `<div class="tkrow dspick ${mine.length?'sel':''}"><div><b>${esc(p.t.name)}</b><br><span class="num" style="font-size:13px">${egp(now.price)}${p.kind==='table'?' a seat':''} · ${free.length} ${p.kind}${free.length===1?'':'s'} left</span>${mine.length?`<div class="dschips">${mine.map(s=>`<button type="button" class="chip on" data-a="dsun" data-v="${s.id}" aria-label="Remove ${esc(s.label)}">${esc(p.kind==='table'?`Table ${s.label}`:s.label.replace('-',' '))} ×</button>`).join('')}</div>`:''}</div>
    <select data-dsseat="${p.id}" aria-label="Add a ${p.kind} in ${esc(p.t.name)}" ${free.length?'':'disabled'}><option value="">${free.length?`Pick a ${p.kind}`:'None left'}</option>${free.map(s=>`<option value="${s.id}">${esc(p.kind==='table'?`Table ${s.label}, ${s.seats} seats`:s.label.replace('-',' '))}</option>`).join('')}</select></div>`}).join('')}</div>
  ${ad.length?`<div><b class="dslbl">Add-ons</b>${ad.map(a=>{const q=D.addons[a.id]||0;return row(a.name,`${egp(P2E(a.price))}${a.left!=null?` · ${a.left} left`:''}`,step('dsa',a.id,q,Math.min(a.maxPerOrder,a.left??99)),q)}).join('')}</div>`:''}
  <div class="two"><label class="f">Name<input id="dsname" value="${esc(D.name)}" placeholder="Optional" autocomplete="off"></label><div class="f telf">WhatsApp${telField({id:'dsphone',value:D.phone,ph:'Optional',label:'WhatsApp number'})}</div></div>
  <p class="sent" style="margin:-6px 0 0">With a number, the ticket also goes to their WhatsApp.</p>
  <div><b class="dslbl">Paid by</b><div class="seg dsseg">${Object.entries(DOORPAY).map(([k,l])=>`<button type="button" class="${D.method===k?'on':''}" aria-pressed="${D.method===k}" data-a="dsm" data-v="${k}">${l}</button>`).join('')}</div></div>
  ${e.status==='live'?`<label class="chk"><input type="checkbox" id="dsin" ${D.letIn?'checked':''}>${DOORSET().idCheck?`ID checked${DOORSET().minAge?` (${DOORSET().minAge}+)`:''}, let them in now`:'Let them in now'}</label>`:''}
  <button class="btn teal dspay" type="submit" ${T.n&&!D.busy?'':'disabled'}>${D.busy?'Saving…':T.n?`Paid ${egp(T.sum)}, ${T.n} ticket${T.n===1?'':'s'}`:'Pick a ticket'}</button></form>${dsSum(D.sum)}`]}
const dsSum=X=>!X||!X.orders?'':`<div class="dssum"><h3>Taken at the door</h3><div class="kpis">${[['cash','Cash'],['card','Card'],['instapay','InstaPay']].map(([k,l])=>`<div class="kpi"><b class="num">${egp(P2E(X[k]))}</b><span>${l}</span></div>`).join('')}</div>${X.last.slice(0,8).map(o=>`<div class="conn"><span><b>${esc(o.name||'Guest')}</b> <span class="mute">${o.tickets} ticket${o.tickets===1?'':'s'} · ${clock(o.at)}${o.by?' · '+esc(o.by):''}</span></span><b class="num">${egp(P2E(o.total))}</b></div>`).join('')}</div>`;
function dsDone(e){const R=DS.done,out=R.tickets.filter(t=>!t.in),to=[R.sentTo.phone?`WhatsApp ${fmtPhone(R.sentTo.phone)}`:'',R.sentTo.email||''].filter(Boolean).join(' and ');
  return ['Sold',`<div class="paidok"><span class="okic">${ic('ok')}</span><div><b class="num">${egp(P2E(R.total))}</b><span>${DOORPAY[R.method]} · ${R.tickets.length} ticket${R.tickets.length===1?'':'s'}${R.tickets.length>out.length?`, ${R.tickets.length-out.length} in`:''} · ${esc(R.code)}</span></div></div>
  ${R.addons.length?doorExtras({extras:R.addons}):''}
  ${out.length?`<p class="mute" style="margin:14px 0 8px;font-size:14px">${to?`Sent to ${esc(to)}. `:''}${to?'They can also take a photo of it here.':'Ask them to take a photo. This QR is their ticket and works once.'}</p><div class="dsqrs">${out.map(t=>`<div><span>${qrSVG(t.qr)}</span><b>${esc(t.name)}</b><small>${esc(t.place)}</small></div>`).join('')}</div>`:''}
  <div class="stack"><button class="btn teal" data-a="dsagain">Sell another</button><button class="btn ghost" data-a="close">Done</button></div>`]}

function sellSheet(d){
  if(d.k==='phases')return phSheet();
  if(d.k==='addon')return adSheet(d);
  if(d.k==='dsale')return dsSheet();
  return null}
const dsRe=()=>openSheet(S.sheet,true);

Object.assign(ACT,{
  phopen:v=>{const [ev,...k]=v.split(':'),key=k.join(':'),t=phRef(EVL(ev),key);if(!t)return;
    const list=(t.phases||[]).map(p=>({name:p.name,price:P2E(p.price),qty:p.qty??'',day:p.until?tzYmd(p.until):'',time:p.until?tzHm(p.until):'23:59'}));
    if(!list.length)list.push(phBlank(list,t));PH={ev,key,list,busy:false};openSheet({k:'phases'})},
  phadd:()=>{const P=PH;P.list.push(phBlank(P.list,phRef(EVL(P.ev),P.key)));dsRe()},
  phdel:v=>{PH.list.splice(+v,1);dsRe()},
  adopen:v=>{const [ev,i]=v.split(':');openSheet({k:'addon',ev,i})},
  adtg:v=>{const [ev,i]=v.split(':'),e=EVL(ev),a=e.addons[+i];a.active=!a.active;render();saveAddons(e,e.addons,`${a.name} ${a.active?'is on sale':'is off sale'}`)},
  addel:async()=>{const d=S.sheet,e=EVL(d.ev);if(await saveAddons(e,e.addons.filter((_,j)=>j!==+d.i),'Removed. Guests who bought it keep it.'))closeSheet()},
  evdoor:v=>evSwitch(v,'doorSales','The Door screen can sell tickets now','Door sales are off'),
  evfin:v=>evSwitch(v,'finishReminder','Guests who leave at the payment page get one reminder','No reminders for unfinished orders'),
  dxgive:async v=>{const [id,on]=v.split(':'),s=S.sheet;try{const r=await POST(vurl(`/checkin/extras/${id}`),{given:on==='1'});if(r.before)toast(`Already given at ${clock(r.givenAt)}`);
    const L=s.k==='dsale'?DS.done.addons:s.res.extras,x=L.find(y=>y.id===id);if(x)x.givenAt=r.givenAt;if(S.sheet===s)dsRe()}catch(e){toast(e.message)}},
  dsale:v=>{const ev=v||doorEvents()[0]?.id;if(!ev)return;DS=dsNew(ev);openSheet({k:'dsale'});dsLoad();refresh().catch(()=>{})},
  dsagain:()=>{DS=dsNew(DS.ev,DS);openSheet({k:'dsale'});dsLoad()},
  dsq:v=>{const [id,d]=v.split(':'),D=DS,p=dsPlaces(EVL(D.ev)).by.find(x=>x.id===id),max=EVL(D.ev).raw.maxPerOrder||10,q=D.cart[id]||0;if(!p)return;
    if(+d>0&&dsTotal(EVL(D.ev)).n>=max){toast(`Max ${max} tickets in one sale`);return}D.cart[id]=Math.max(0,Math.min(p.left,q+ +d));dsRe()},
  dsa:v=>{const [id,d]=v.split(':');DS.addons[id]=Math.max(0,(DS.addons[id]||0)+ +d);dsRe()},
  dsun:v=>{DS.seats=DS.seats.filter(s=>s.id!==v);dsRe()},
  dsm:v=>{DS.method=v;dsRe()},
});
document.addEventListener('input',e=>{const el=e.target;if(!S)return;
  if(el.dataset?.ph&&PH){const [i,k]=el.dataset.ph.split(':');PH.list[+i][k]=el.value}
  if(DS&&el.id==='dsname')DS.name=el.value;
  if(DS&&el.closest?.('.tel')?.querySelector('#dsphone'))DS.phone=telRead('dsphone')});
document.addEventListener('change',e=>{const el=e.target;if(!S||!DS)return;
  if(el.closest?.('.tel')?.querySelector('#dsphone'))DS.phone=telRead('dsphone');
  if(el.id==='dsin')DS.letIn=el.checked;
  if(el.id==='dsev'){DS=dsNew(el.value,{method:DS.method});dsRe();dsLoad()}
  if(el.dataset?.dsseat&&el.value){const s=EVL(DS.ev).raw.seats.find(x=>x.id===el.value);if(s)DS.seats.push({id:s.id,zone:s.zoneId,label:s.label,seats:s.seats||1});dsRe()}});
document.addEventListener('submit',async e=>{const f=e.target;if(!S)return;
  if(f.id==='phform'){e.preventDefault();const P=PH,ev=EVL(P.ev),t=phRef(ev,P.key);if(P.busy)return;
    const bad=P.list.find(p=>!p.day&&!p.qty);if(bad){toast(`Say when “${bad.name}” ends: a date or a number`);return}
    const phases=P.list.map(p=>({name:p.name.trim(),price:E2P(p.price),qty:p.qty?Math.max(1,Math.round(+p.qty)):null,until:p.day?cairoISO(p.day,hmMin(p.time||'23:59')):null}));
    const was=t.phases;t.phases=phases;P.busy=true;dsRe();
    const r=await act(()=>PUT(vurl(`/events/${ev.id}/map`),{zones:eventToZones(ev)}).then(x=>{delete PEV[ev.id];return x}),phases.length?'Prices saved. They change by themselves.':'Only the regular price now.');
    P.busy=false;if(r)closeSheet();else{t.phases=was;dsRe()}return}
  if(f.id==='adform'){e.preventDefault();const d=S.sheet,ev=EVL(d.ev),st=$('#adstock').value;
    const a={name:val('adname'),description:val('addesc'),price:E2P($('#adprice').value),stock:st===''?null:Math.max(0,Math.round(+st)),maxPerOrder:Math.max(1,Math.min(100,Math.round(+$('#admax').value||10))),active:true};
    const list=d.i==='new'?[...ev.addons,a]:ev.addons.map((x,j)=>j===+d.i?{...x,...a,active:x.active}:x);
    const btn=f.querySelector('[type=submit]');btn.disabled=true;if(await saveAddons(ev,list,'Saved'))closeSheet();else btn.disabled=false;return}
  if(f.id==='dsform'){e.preventDefault();const D=DS,ev=EVL(D.ev);if(D.busy)return;const T=dsTotal(ev);if(!T.n)return;
    const phone=D.phone&&telNorm(D.phone);if(phone&&phone.replace(/\D/g,'').length>4&&!telOk(phone)){toast('Check the WhatsApp number');return}
    D.busy=true;dsRe();
    try{const r=await fetch('/api'+vurl(`/events/${ev.id}/door-sales`),{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+TOKEN,'idempotency-key':D.key},body:JSON.stringify({
        items:[...Object.entries(D.cart).filter(([,q])=>q).map(([zoneId,qty])=>({zoneId,qty})),...D.seats.map(s=>({zoneId:s.zone,seatId:s.id}))],
        addons:Object.entries(D.addons).filter(([,q])=>q).map(([addonId,qty])=>({addonId,qty})),method:D.method,name:D.name.trim(),...(phone&&telOk(phone)?{phone}:{}),letIn:ev.status==='live'&&D.letIn,expect:E2P(T.sum)})});
      const b=await r.json().catch(()=>({}));if(!r.ok){const x=new Error(b.message||'Something went wrong. Please try again.');x.code=b.error;throw x}
      D.done=b;navigator.vibrate?.(60);doorLoad()}
    catch(x){toast(x.message||'No connection. Try again.')}
    D.busy=false;await refresh().catch(()=>{});if(DS===D&&S.sheet?.k==='dsale'){dsRe();if(D.done)$('#sheet .bd').scrollTop=0}}});

/* ================= guest ================= */
const phLeft=(p,z)=>p.left!=null&&p.left<=20?`Only ${p.left} left at this price`:p.until?`Until ${phWhen(p.until)}`:'';
/** Under a ticket type: which price is on, when it ends and what comes after. */
function phaseNote(t){const p=t.phase;if(!p)return '';const n=P2E(p.next);
  return `<div class="phn"><b>${esc(p.name)}</b> ${[phLeft(p),n>t.price?`then ${egp(n)}`:''].filter(Boolean).join(', ')}</div>`}
/** Part of the picks fell on the next price. */
function splitNote(zid){const L=(S.evp.order?.lines||[]).filter(l=>l.zoneId===zid&&!l.seatId);if(new Set(L.map(l=>l.unitPrice)).size<2)return '';
  return `<div class="phn">${L.map(l=>`${l.qty} at ${egp(P2E(l.unitPrice))}`).join(', ')}</div>`}
const phTypes=e=>[...e.types,...(e.seatMap?[...e.tz,...e.layout.filter(x=>x.kind==='block')]:[])].filter(t=>t.phase&&!t.closed);
const phaseList=e=>{const L=phTypes(e);return L.length?`<div class="phbox">${L.map(t=>`<div><span>${esc(t.name)}</span>${phaseNote(t)}</div>`).join('')}</div>`:''};
/** Next to "Price from": the cheapest price that is about to end. */
const phaseBest=e=>{const t=phTypes(e).sort((a,b)=>a.price-b.price)[0];return t?`<small class="phbest">${esc([t.phase.name,phLeft(t.phase)].filter(Boolean).join('. '))}</small>`:''};
/** The order before paying, each line with its price. */
function payLines(e){const o=S.evp.order,by={};if(!o)return [...new Set(evLines(e))].map(l=>`<div class="sum" style="font-size:14px"><span>${evLines(e).filter(x=>x===l).length} × ${esc(l)}</span></div>`).join('');
  o.lines.forEach(l=>{const k=(l.place||l.zone)+'|'+l.unitPrice,x=by[k]=by[k]||{n:0,s:0,l:l.place||l.zone};x.n+=l.tickets;x.s+=l.qty*l.unitPrice});
  return Object.values(by).map(x=>`<div class="sum" style="font-size:14px"><span>${x.n} × ${esc(x.l)}</span><span class="num">${egp2(x.s/100)}</span></div>`).join('')+(o.addons||[]).map(a=>`<div class="sum" style="font-size:14px"><span>${a.qty} × ${esc(a.name)}</span><span class="num">${egp2(a.qty*a.unitPrice/100)}</span></div>`).join('')}
const adQty=id=>(S.evp.order?.addons||[]).find(a=>a.addonId===id)?.qty||0;
function extrasCard(e){const L=(e.addons||[]).filter(a=>a.max>0||adQty(a.id));if(!L.length||!S.evp.order)return '';
  return `<div class="gcard xcard"><div class="gch">Add to your night</div>${L.map(a=>{const q=adQty(a.id);return `<div class="xrow"><div><b>${esc(a.name)}</b>${a.description?`<small>${esc(a.description)}</small>`:''}<span class="num">${egp(P2E(a.price))}${a.left!=null&&a.left<=20?` · ${a.left} left`:''}</span></div>${q?`<div class="stepper"><button data-a="xad" data-v="${a.id}:-1" aria-label="Remove one ${esc(a.name)}" ${S.evp.xbusy?'disabled':''}>−</button><b class="num">${q}</b><button data-a="xad" data-v="${a.id}:1" aria-label="Add one ${esc(a.name)}" ${S.evp.xbusy?'disabled':''}>+</button></div>`:`<button class="btn ghost sm" data-a="xad" data-v="${a.id}:1" aria-label="Add ${esc(a.name)}" ${S.evp.xbusy?'disabled':''}>Add</button>`}</div>`}).join('')}</div>`}
Object.assign(ACT,{
  xad:async v=>{const [id,d]=v.split(':'),P=S.evp,e=curEv();if(P.xbusy||P.busy||!P.order)return;const a=e.addons.find(x=>x.id===id),q=adQty(id)+ +d;
    const items=[...P.order.addons.filter(x=>x.addonId&&x.addonId!==id).map(x=>({addonId:x.addonId,qty:x.qty})),...(q>0?[{addonId:id,qty:q}]:[])];
    P.xbusy=true;render();try{const o=await pubPut(`/orders/${P.order.code}/addons`,{items});if(S.evp===P)P.order=o}
    catch(x){toast(x.message);if(x.code==='hold_expired'){S.evp=newEVP();reloadEv()}}P.xbusy=false;render()},
});
