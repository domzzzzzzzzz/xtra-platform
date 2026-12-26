/* XTRA hosting: door live count and ID check, table waitlist, richer guest profiles,
   VIP / door / waitlist settings, and the guest's "send to a friend" ticket transfer.
   Loaded after app.js and uses its helpers (esc, egp, POST, render, openSheet...). */

const HX={door:null,wl:null,prof:{},tx:null};
const RAWSET=()=>VENUES[S.vi]?.raw?.settings||{};
const DOORSET=()=>({idCheck:false,minAge:21,capacity:0,...(RAWSET().door||{})});
const VIPSET=()=>({on:true,visits:10,spend:2500000,...(RAWSET().vip||{})});
const WLON=()=>RAWSET().tableWaitlist?.on===true&&HAS('reservations');
const waitAgo=iso=>{const m=Math.max(0,Math.round((Date.now()-new Date(iso))/6e4));return m<1?'just now':m<60?m+' min':Math.floor(m/60)+' h '+(m%60)+' min'};
const clock=iso=>new Date(iso).toLocaleTimeString('en-GB',{timeZone:TZ,hour:'numeric',minute:'2-digit',hour12:true});

/* ---------- door: live count ---------- */
async function doorLoad(){if(!S||!CAN('door'))return;try{HX.door=await GET(vurl('/door'));paintDoor()}catch(_){}}
function paintDoor(){const d=HX.door,el=document.getElementById('dlive');if(!d||!el)return;el.outerHTML=doorLive()}
function doorLive(){const d=HX.door;
  if(!d)return `<div class="dlive" id="dlive"><div class="dl-n"><b class="num">…</b><span>inside now</span></div></div>`;
  const cap=d.capacity,pct=cap?Math.min(100,d.inside/cap*100):0,warn=cap&&d.inside>=cap*.9;
  return `<div class="dlive ${d.full?'full':warn?'near':''}" id="dlive">
    <div class="dl-top"><div class="dl-n"><b class="num">${d.inside}</b><span>${cap?`inside of ${cap}`:'inside now'}</span></div>
    <div class="dl-pm"><button class="dl-b" data-a="dout" aria-label="One person went out" ${d.inside?'':'disabled'}>−</button><button class="dl-b in" data-a="din" aria-label="One walk-in came in">+</button></div></div>
    ${cap?`<div class="meter ${d.full?'bad':''}"><i style="width:${pct}%"></i></div>`:''}
    ${d.full?'<p class="dl-msg">Full. Let people in only as others leave.</p>':''}
    <div class="dl-sub"><span>${d.byType.bookings+d.byType.guestList+d.byType.tickets} scanned</span><span>${d.byType.walkins} walk-ins</span><span>${d.out} out</span><button class="dl-away" data-a="away">${d.turnedAway} turned away</button></div>
  </div>`}
setInterval(()=>{if(S&&ME&&VIEW==='door'&&document.visibilityState==='visible')doorLoad()},5000);

/* ---------- door: ID check and turning guests away ---------- */
const AWAY=['No ID','Under age','Name does not match','Dress code','Too drunk','Venue full','Other'];
function ageLine(r){const min=r.minAge||0;
  if(r.age==null)return `<div class="idrow"><b>Age not on file</b><span>Check the ID shows ${min?min+'+ and ':''}the name ${esc(r.name)}.</span></div>`;
  const born=new Date(r.birthDate+'T12:00:00Z').toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:'UTC'});
  const low=min&&r.age<min;
  return `<div class="idrow ${low?'bad':''}"><b>${low?`Under ${min}: ${r.age}`:`${r.age} years old`}</b><span>Born ${born}. Match it with the ID.</span></div>`}
const vipBadge=r=>r.vip?`<span class="vipb"><i class="vip" aria-hidden="true"></i>VIP</span>`:'';
const visitTxt=n=>n>1?`${n} visits here`:n===1?'Second visit':'First visit';
function idCheckView(r,tok){
  return `<div class="idchk">${vipBadge(r)}<b class="idk">Check ID before letting in</b><h2>${esc(r.name)}</h2>
    <div class="idmeta">${r.type==='ticket'?`${esc(r.ticketType)}${r.seat?' · '+esc(r.seat):''} · ${esc(r.event)}`:r.host!=null?`${r.table?'Table '+esc(r.table):'No table yet'} · ${esc(r.host)}`:`${r.arrivedCount} of ${r.party} in · Table ${esc(r.table||'—')}`}<br>${visitTxt(r.visits)}</div>
    ${ageLine(r)}</div>
    <div class="stack"><button class="btn teal" data-a="idok" data-v="${esc(tok)}">ID matches, let in</button><button class="btn warn" data-a="awayp" data-v="${esc(r.name)}">Turn away</button></div>`}
function awayPicker(name){return `<div class="stack" style="margin-top:0"><p class="mute" style="margin:0">Why${name?` is ${esc(name)}`:''} not coming in?</p><div class="awaygrid">${AWAY.map(x=>`<button class="chip" data-a="awaygo" data-v="${esc(x)}">${x}</button>`).join('')}</div></div>`}

Object.assign(ACT,{
din:()=>doorTap({kind:'in'}),
dout:()=>doorTap({kind:'out'}),
away:()=>openSheet({k:'away',name:''}),
awayp:v=>{S.sheet={...S.sheet,away:v||''};openSheet(S.sheet,true)},
awaygo:async v=>{const name=S.sheet?.away??S.sheet?.name??'';await doorTap({kind:'turned_away',reason:v,...(name?{name}:{})});toast(`${name||'Guest'} turned away · ${v}`);
  if(S.sheet?.k==='scan'){S.sheet={k:'scan'};openSheet(S.sheet)}else closeSheet()},
dundo:async v=>{try{HX.door=await DEL(vurl(`/door/log/${v}`));paintDoor();if(S.sheet?.k==='away')openSheet(S.sheet,true);toast('Undone')}catch(e){toast(e.message)}},
idok:async v=>{try{const r=await POST(vurl('/checkin'),{token:v,idOk:true});if(S.sheet?.k==='scan'){S.sheet.res=r;openSheet(S.sheet,true)}refresh();doorLoad()}catch(e){toast(e.message)}},
idlist:v=>{const s=S.sheet;closeSheet();ACT.checkinRaw(s.v)},
});
async function doorTap(b){try{HX.door=await POST(vurl('/door/log'),b);paintDoor()}catch(e){toast(e.message)}}
/* With ID check on, "Check in" from the list asks once that the ID was checked. */
ACT.checkinRaw=ACT.checkin;
ACT.checkin=v=>{if(DOORSET().idCheck&&VIEW==='door'){const [k,id]=v.split(':'),row=k==='b'?G(B(id)?.gid)?.name:k==='l'?S.glist.find(l=>l.id===id)?.name:k==='p'?S.bookings.flatMap(b=>b.invited||[]).find(p=>p.id===id)?.name:S.tickets.find(t=>t.id===id)?.name;openSheet({k:'idlist',v,name:row||'Guest'});return}
  Promise.resolve(ACT.checkinRaw(v)).then(()=>setTimeout(doorLoad,600))};

/* ---------- table waitlist ---------- */
async function wlLoad(){if(!S||!WLON())return;try{HX.wl=await GET(vurl('/waitlist'));if(S.sheet?.k==='wl')openSheet(S.sheet,true);const c=document.getElementById('wlct');if(c)c.textContent=wlWaiting()||''}catch(_){}}
const wlWaiting=()=>(HX.wl?.entries||[]).filter(e=>e.status==='waiting').length;
function wlBtn(){if(!WLON())return '';if(!HX.wl)wlLoad();const n=wlWaiting();return `<button class="btn ghost" data-a="wl">Waitlist<span class="wlct" id="wlct">${n||''}</span></button>`}
function wlRows(){const L=(HX.wl?.entries||[]).filter(e=>['waiting','notified'].includes(e.status));
  if(!L.length)return '<div class="empty" style="padding:14px 0">Nobody is waiting.</div>';
  return `<div class="list">${L.map(e=>`<div class="row wlrow"><span class="wlpos">${e.position||'·'}</span><span><span class="n">${esc(e.name)} · ${e.partySize}</span><span class="s">${e.status==='notified'?`Told ${clock(e.notifiedAt)}`:(waitAgo(e.createdAt)==='just now'?'Joined just now':`Waiting ${waitAgo(e.createdAt)}`)}${e.source==='online'?' · online'+(e.time?' · '+t12(hm2min(e.time)):''):''}${e.note?' · '+esc(e.note):''}</span></span><div class="acts">${e.status==='waiting'?`<button class="btn sm teal" data-a="wltell" data-v="${e.id}">Table ready</button>`:`<button class="btn sm" data-a="wlseat" data-v="${e.id}">Seated</button>`}<button class="x sm" data-a="wldel" data-v="${e.id}" aria-label="Take ${esc(e.name)} off the list">×</button></div></div>`).join('')}</div>`}
function wlSheet(){const party=HX.wlParty||2;
  return `${HX.wl&&!HX.wl.whatsapp?'<p class="sent" style="margin:0 0 12px">Messages go by email until Meta approves the WhatsApp templates xtra_table_ready and xtra_table_open.</p>':''}
  ${HX.wl?wlRows():'<div class="loading">Loading…</div>'}
  <h3 style="margin:22px 0 8px">Add a walk-in</h3><form id="wladd" class="stack" style="margin-top:0"><label class="f">Name<input id="wlname" required minlength="2" autocomplete="off"></label><div class="f telf">WhatsApp${telField({id:'wlphone',req:true,label:'WhatsApp number'})}</div>
  <div class="f" style="font-size:14px;font-weight:600">Guests<div class="stepper" style="margin-top:6px"><button type="button" data-a="wlp" data-v="-1" aria-label="Fewer">−</button><b class="num" id="wlparty">${party}</b><button type="button" data-a="wlp" data-v="1" aria-label="More">+</button></div></div>
  <label class="f">Note<input id="wlnote" autocomplete="off" placeholder="Prefers outside, birthday"></label><button class="btn" type="submit">Add to the list</button>
  <p class="mute" style="font-size:13px;margin:0">When a table is paid and free, the first guest who fits gets a WhatsApp that their table is ready.</p></form>`}
Object.assign(ACT,{
wl:()=>{openSheet({k:'wl'});wlLoad()},
wlp:v=>{HX.wlParty=Math.max(1,Math.min(30,(HX.wlParty||2)+(+v)));const b=document.getElementById('wlparty');if(b)b.textContent=HX.wlParty},
wltell:async v=>{try{await POST(vurl(`/waitlist/${v}/notify`));toast('Told them their table is ready');wlLoad()}catch(e){toast(e.message)}},
wlseat:async v=>{try{await POST(vurl(`/waitlist/${v}/status`),{status:'seated'});wlLoad()}catch(e){toast(e.message)}},
wldel:async v=>{try{await POST(vurl(`/waitlist/${v}/status`),{status:'removed'});wlLoad()}catch(e){toast(e.message)}},
});
document.addEventListener('submit',async e=>{const f=e.target;if(f.id!=='wladd')return;e.preventDefault();
  try{const r=await POST(vurl('/waitlist'),{name:$('#wlname').value.trim(),phone:telRead('wlphone'),partySize:HX.wlParty||2,note:$('#wlnote').value.trim()});toast(`${r.name} is number ${r.position} in line`);HX.wlParty=2;f.reset();await wlLoad();openSheet({k:'wl'})}catch(err){toast(err.message)}});
setInterval(()=>{if(S&&ME&&WLON()&&['door','floor'].includes(VIEW)&&document.visibilityState==='visible')wlLoad()},20000);

/* ---------- sheets ---------- */
function hostSheet(d){
  if(d.k==='wl')return ['Waitlist tonight',wlSheet()];
  if(d.k==='away'){const L=(HX.door?.recent||[]).filter(l=>l.kind==='turned_away');
    return ['Turn away',`<label class="f" style="margin-bottom:12px">Name<input id="awname" placeholder="Optional" autocomplete="off" value="${esc(d.name||'')}" oninput="S.sheet.name=this.value"></label>${awayPicker('')}${L.length?`<h3 style="margin:22px 0 6px">Tonight</h3><div class="list">${L.map(l=>`<div class="row" style="grid-template-columns:minmax(0,1fr) auto"><span><span class="n">${esc(l.name||'Guest')}</span><span class="s">${esc(l.reason||'')} · ${clock(l.at)}</span></span><button class="chip" data-a="dundo" data-v="${l.id}">Undo</button></div>`).join('')}</div>`:''}`]}
  if(d.k==='idlist')return [`Check in ${esc(d.name)}`,`<div class="idchk"><b class="idk">Check ID before letting in</b><h2>${esc(d.name)}</h2><div class="idmeta">Minimum age ${DOORSET().minAge}. The name on the ID should match.</div></div><div class="stack"><button class="btn teal" data-a="idlist">ID matches, let in</button><button class="btn warn" data-a="awayp" data-v="${esc(d.name)}">Turn away</button></div>${d.away!==undefined?awayPicker(d.name):''}`];
  return null}

/* ---------- guest profile ---------- */
async function profLoad(id){try{HX.prof[id]=(await GET(vurl(`/guests/${id}`))).profile;if(S.sheet?.k==='guest'&&S.sheet.id===id)openSheet(S.sheet,true)}catch(_){HX.prof[id]={err:true}}}
function guestMore(g){if(!HAS('guests')||!CAN('guests')||g.walkin)return '';const p=HX.prof[g.id];if(!p){profLoad(g.id);return '<div class="loading" style="padding:10px 0">Loading profile…</div>'}if(p.err)return '';
  const d=x=>x?new Date(x+(x.length===10?'T12:00:00Z':'')).toLocaleDateString('en-GB',{day:'numeric',month:'short',year:'numeric',timeZone:x.length===10?'UTC':TZ}):'—';
  const rule=VIPSET();
  return `<div class="facts"><div><span>Per visit</span><b class="num">${egp(P2E(p.avgPerVisit))}</b></div><div><span>Average bill</span><b class="num">${p.bills?egp(P2E(p.avgBill)):'—'}</b></div><div><span>On bills</span><b class="num">${egp(P2E(p.billsSpend))}</b><span>${p.bills} bill${p.bills===1?'':'s'}</span></div><div><span>On tickets</span><b class="num">${egp(P2E(p.ticketsSpend))}</b><span>${p.ticketOrders.length} order${p.ticketOrders.length===1?'':'s'}</span></div><div><span>First visit</span><b>${d(p.firstVisit)}</b></div><div><span>Bookings</span><b>${p.cameIn} of ${p.bookings} came</b><span>${p.cancelled} cancelled</span></div></div>
  ${p.vipAuto?`<p class="sent" style="margin:0 0 12px"><i class="vip" aria-hidden="true"></i>VIP by itself: reached ${rule.visits?rule.visits+' visits':''}${rule.visits&&rule.spend?' or ':''}${rule.spend?egp(P2E(rule.spend))+' spent':''}.</p>`:''}
  ${p.favourites.length?`<h3>Usually orders</h3><div class="favs">${p.favourites.map(f=>`<span class="chip">${esc(f.name)} <b class="num">×${f.qty}</b></span>`).join('')}</div>`:''}
  ${p.recentBills.length?`<h3 style="margin-top:16px">Bills</h3>${p.recentBills.slice(0,6).map(b=>`<div class="conn"><span>${b.paidAt?shortDate(b.paidAt):'—'}${b.table?' · Table '+esc(b.table):''} · ${gN(b.party||1)}</span><b class="num">${egp(P2E(b.total))}</b></div>`).join('')}`:''}
  ${p.ticketOrders.length?`<h3 style="margin-top:16px">Tickets</h3>${p.ticketOrders.slice(0,6).map(t=>`<div class="conn"><span>${esc(t.event)} · ${shortDate(t.startsAt)} · ${t.n} ticket${t.n===1?'':'s'}</span><b class="num">${t.kind==='invite'?'Invited':egp(P2E(t.total))}</b></div>`).join('')}`:''}`}

/* ---------- venue setup: VIP, door, waitlist ---------- */
const hostTg=(a,on,l,s)=>`<div class="conn"><div><b>${l}</b><div class="mute" style="font-size:14px">${s}</div></div><button class="toggle ${on?'on':''}" data-a="${a}" role="switch" aria-checked="${on}" aria-label="${l}"></button></div>`;
function waitCard(){const wl=WLON(),tg=hostTg;return `<div class="bigbox"><h3 style="margin-bottom:4px">Waitlist</h3>${tg('wlon',wl,'Waitlist when you are full',wl?'Full nights show "Join the waitlist" on your booking page, and the door can add walk-ins. When a table frees, the first guest who fits gets a WhatsApp.':'Off. Full nights just show as full.')}</div>`}
function hostCards(){if(!CAN('setup'))return '';const v=VIPSET(),dr=DOORSET(),tg=hostTg;
  return `<div class="bigbox"><h3 style="margin-bottom:4px">VIP guests</h3><p class="mute" style="font-size:14px;margin:0 0 6px">Regulars get the VIP tag by themselves. Take it off a guest and it stays off.</p>
  ${tg('vipon',v.on,'Tag VIPs automatically',v.on?'When a guest reaches either number below.':'Off. You tag VIPs by hand.')}
  ${v.on?`<div class="two" style="margin-top:10px"><label class="f">After visits<select data-hvip="visits">${[[0,'Not by visits'],...[...new Set([5,10,15,20,30,v.visits].filter(Boolean))].sort((a,b)=>a-b).map(n=>[n,n+' visits'])].map(([n,l])=>`<option value="${n}" ${v.visits===n?'selected':''}>${l}</option>`).join('')}</select></label><label class="f">Or after spending (EGP)<input type="number" min="0" step="1000" inputmode="numeric" data-hvip="spend" value="${P2E(v.spend)||''}" placeholder="Not by spend"></label></div>`:''}</div>
  ${HAS('reservations')?`<div class="bigbox"><h3 style="margin-bottom:4px">Door</h3>
  ${tg('idon',dr.idCheck,'Check ID at the door',dr.idCheck?`Every scan asks the door to check the ID first. Guests under ${dr.minAge} are flagged.`:'Off. A valid QR lets the guest in straight away.')}
  ${dr.idCheck?`<div class="seg" style="margin:10px 0 2px">${[18,21,25].map(n=>`<button class="${dr.minAge===n?'on':''}" data-a="idage" data-v="${n}">${n}+</button>`).join('')}</div>`:''}
  <label class="f" style="margin-top:12px">People the venue holds<input type="number" min="0" step="10" inputmode="numeric" data-hdoor="capacity" value="${dr.capacity||''}" placeholder="No limit"></label><p class="mute" style="font-size:13px;margin:6px 0 0">The door shows how many are inside against this number, live on every phone.</p></div>`:''}`}
const hostSave=(k,v)=>{saveSettings({[k]:v},'h'+k);render()};
Object.assign(ACT,{
vipon:()=>hostSave('vip',{...VIPSET(),on:!VIPSET().on}),
idon:()=>hostSave('door',{...DOORSET(),idCheck:!DOORSET().idCheck}),
idage:v=>hostSave('door',{...DOORSET(),minAge:+v}),
wlon:()=>{hostSave('tableWaitlist',{on:!(RAWSET().tableWaitlist?.on===true)});HX.wl=null},
});
document.addEventListener('change',e=>{const el=e.target;if(!S)return;
  if(el.dataset.hvip){const k=el.dataset.hvip,n=Math.max(0,Math.round(+el.value||0));saveSettings({vip:{...VIPSET(),[k]:k==='spend'?n*100:n}},'hvip');toast('VIP rule saved. Guests who already reach it are tagged now.')}
  if(el.dataset.hdoor){saveSettings({door:{...DOORSET(),capacity:Math.max(0,Math.round(+el.value||0))}},'hdoor');toast('Saved')}});

/* ---------- events: transfers on/off ---------- */
ACT.evxfer=v=>{const e=EVL(v);e.allowTransfer=!e.allowTransfer;render();act(()=>PATCH(vurl(`/events/${v}`),{allowTransfer:e.allowTransfer}),e.allowTransfer?'Guests can send tickets to friends.':'Tickets stay with the person who bought them.')};

/* ---------- booking page: join the waitlist ---------- */
function wlPub(sl){const I=PUB?.info;if(!I?.waitlist||!sl.length||!sl.some(s=>s.full))return '';const gp=S.gp,w=gp.wl||{};
  const all=sl.every(s=>s.full);
  if(w.done)return `<div class="wlpub done"><b>You're on the waitlist</b><span>Number ${w.pos} in line. We'll WhatsApp you as soon as a table opens up.</span></div>`;
  if(!w.open)return `<div class="wlpub"><div><b>${all?'This night is full':'Your time is full?'}</b><span>Join the waitlist and we'll WhatsApp you if a table opens up.</span></div><button class="btn sm" data-a="wlpub">Join the waitlist</button></div>`;
  const full=sl.filter(s=>s.full);
  return `<form class="wlpub form" id="wlpubf"><b>Join the waitlist</b><span>For ${esc(dayStrP(gp.day))}, ${gN(gp.party)}. Change the night or the number of guests above.</span>
    ${full.length>1||!all?`<label class="f">Time<select id="wlpslot"><option value="">Any time</option>${full.map(s=>`<option value="${s.id}">From ${t12(hm2min(s.from))}</option>`).join('')}</select></label>`:''}
    <label class="f">Full name<input id="wlpname" required minlength="2" autocomplete="name" value="${esc(gp.f?.name||'')}"></label><div class="f telf">WhatsApp number${telField({id:'wlpphone',req:true,value:gp.f?.phone||'',label:'WhatsApp number'})}</div>
    <label class="f">Email<input id="wlpemail" type="email" autocomplete="email" value="${esc(gp.f?.email||'')}" placeholder="name@example.com"></label>
    ${w.err?`<div class="err" role="alert">${esc(w.err)}</div>`:''}<button class="gbtn" type="submit" ${w.busy?'disabled':''}>${w.busy?'Adding…':'Add me to the waitlist'}</button></form>`}
ACT.wlpub=()=>{S.gp.wl={open:true};render()};
document.addEventListener('submit',async e=>{const f=e.target;if(f.id!=='wlpubf')return;e.preventDefault();const gp=S.gp;gp.wl={...gp.wl,busy:true,err:null};
  const email=$('#wlpemail').value.trim(),full=(PUB.days[PDAYS[gp.day][3]]?.slots||[]).filter(s=>s.full);
  const slot=$('#wlpslot')?($('#wlpslot').value||null):full.length===1?full[0].id:null;
  try{const r=await pubPost(`/venues/${PUB.slug}/waitlist`,{date:PDAYS[gp.day][3],slotId:slot,partySize:gp.party,name:$('#wlpname').value.trim(),phone:telRead('wlpphone'),...(email?{email}:{})});gp.wl={done:true,pos:r.position}}
  catch(err){gp.wl={open:true,err:err.message}}render()});

/* ---------- ticket page: send to a friend ---------- */
const passTok=()=>location.pathname.split('/').pop();
/** Ticket calls carry the guest's log in, so the owner needs no second code. */
const gTx=(m,u,b)=>api(m,'/public'+u,b,GTOKEN||null);
function txBlock(p){if(p.type!=='ticket'||p.used)return '';const t=HX.tx;
  if(!t)return `<button class="xferbtn" data-a="txopen"><span><b>Can't go? Send it to a friend</b><small>The ticket moves to their name with a new QR.</small></span><span aria-hidden="true">›</span></button>`;
  if(t.loading)return '<div class="xfer"><div class="loading" style="padding:8px 0">Checking…</div></div>';
  if(!t.allowed)return `<div class="xfer"><b>Send to a friend</b><p>${esc(t.reason)}</p></div>`;
  if(t.done)return `<div class="xfer ok"><b>Sent to ${esc(t.to)}</b><p>It is theirs now: they got it by WhatsApp${t.email?' and email':''}. The QR on this page no longer works.</p></div>`;
  const err=t.err?`<div class="err" role="alert">${esc(t.err)}</div>`:'';
  if(t.step==='who')return `<form class="xfer" id="txwho"><b>Send to a friend</b><p>Free, and only through XTRA. After this, your QR stops working and the ticket is theirs: they open it with their own WhatsApp number. You can send it once.</p>
    <label class="f">Their full name<input id="txname" required minlength="2" autocomplete="off" placeholder="As on their ID" value="${esc(t.name||'')}"></label><div class="f telf">Their WhatsApp${telField({id:'txphone',req:true,value:t.phone||'',label:'Their WhatsApp number'})}</div>
    <label class="f">Their email<input id="txemail" type="email" autocomplete="off" placeholder="Optional" value="${esc(t.email||'')}"></label>${err}
    <button class="gbtn" type="submit" ${t.busy?'disabled':''}>${t.busy?'Sending…':t.signedIn?'Send ticket':'Continue'}</button><button type="button" class="btn ghost" data-a="txclose">Keep my ticket</button></form>`;
  return `<form class="xfer" id="txcode"><b>Is it you?</b><p>We sent a code by WhatsApp to ${esc(t.codeTo)}, the number on this ticket.${t.test?` Test mode code: <b class="num">${esc(t.test)}</b>`:''}</p>
    <label class="f">Code<input id="txotp" required inputmode="numeric" pattern="[0-9]{6}" maxlength="6" autocomplete="one-time-code" placeholder="6 digits"></label>${err}
    <button class="gbtn" type="submit" ${t.busy?'disabled':''}>${t.busy?'Sending…':`Send ticket to ${esc(t.name.split(' ')[0])}`}</button><button type="button" class="btn ghost" data-a="txback">Back</button></form>`}
Object.assign(ACT,{
txopen:async()=>{HX.tx={loading:true};render();try{const r=await gTx('GET',`/tickets/${passTok()}/transfer`);HX.tx={...r,step:'who'}}catch(e){HX.tx={allowed:false,reason:e.message}}render()},
txclose:()=>{HX.tx=null;render()},
txback:()=>{HX.tx={...HX.tx,step:'who',err:null};render()},
});
document.addEventListener('submit',async e=>{const f=e.target;if(!['txwho','txcode'].includes(f.id))return;e.preventDefault();const t=HX.tx;
  if(f.id==='txwho'){Object.assign(t,{name:$('#txname').value.trim(),phone:telRead('txphone'),email:$('#txemail').value.trim(),busy:true,err:null});render();
    if(t.signedIn){try{await gTx('POST',`/tickets/${passTok()}/transfer`,{name:t.name,phone:t.phone,...(t.email?{email:t.email}:{})});t.done=true;t.to=t.name;try{await loadPass()}catch(_){}}catch(err){t.err=err.message}t.busy=false;render();return}
    try{const r=await pubPost(`/tickets/${passTok()}/transfer/code`);Object.assign(t,{step:'code',codeTo:r.to,test:r.code||null})}catch(err){t.err=err.message}t.busy=false;render();return}
  t.busy=true;t.err=null;const code=$('#txotp').value.trim();render();
  try{await gTx('POST',`/tickets/${passTok()}/transfer`,{code,name:t.name,phone:t.phone,...(t.email?{email:t.email}:{})});t.done=true;t.to=t.name;try{await loadPass()}catch(_){}}catch(err){t.err=err.message}t.busy=false;render()});
function movedScreen(p){const night=new Date(p.startsAt).toLocaleDateString('en-GB',{weekday:'short',day:'numeric',month:'short',timeZone:TZ});
  return `<div class="gdone"><h2 style="font-size:22px">This ticket now belongs to ${esc(p.transferredTo)}</h2><p style="margin:0;color:#5b6280">${esc(p.event)} · ${esc(night)} · ${esc(p.venue)}. It was sent through XTRA, so this old QR no longer works at the door.</p></div>`}
ACT.evsend=v=>{const e=EVL(v);e.sendEach=!e.sendEach;render();act(()=>PATCH(vurl(`/events/${v}`),{sendEach:e.sendEach}),e.sendEach?'Guests can send each ticket to its guest at checkout.':'Every ticket stays on the buyer\'s number.')};
