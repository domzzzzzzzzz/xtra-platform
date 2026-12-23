/* XTRA sittings: named parts of a night (Iftar, Suhoor) with their own tables, minimum, deposit
   and set menus. Holds the staff switch, the setup cards, booking further ahead, and the guest's
   sitting and menu pickers. Loaded after app.js and uses its helpers. */

/* ---------- which sittings run on a night ---------- */
const SITS=()=>VDATA[S.vi]?.sittings||[],SMENUS=()=>VDATA[S.vi]?.setMenus||[];
const sitsOn=d=>SITS().filter(s=>s.active&&(s.weekday==null||s.weekday===new Date(d+'T12:00:00Z').getUTCDay())&&(!s.fromDate||s.fromDate<=d)&&(!s.toDate||s.toDate>=d));
const sitTime=s=>`${t12(hm2min(s.startsAt||s.from))} to ${t12(hm2min(s.endsAt||s.to))}`;
const sitMenus=id=>SMENUS().filter(m=>m.active&&(!m.slotIds.length||m.slotIds.includes(id)));
/** The sitting the floor shows: the one picked, else the one on now (from an hour before it starts). */
function curSit(){const L=sitsOn(DAYS[0][3]);if(!L.length)return null;
  return L.find(s=>s.id===S.sit)||[...L].reverse().find(s=>hm2min(s.startsAt)-60<=nowNight())||L[0]}
/** Does this booking belong on the floor right now? People already sitting at a table always do. */
const inSit=b=>{const c=curSit();return !c||!b.sit||b.sitId===c.id||b.status==='seated'};
/** Two bookings want the same table at the same time. */
const sameTime=(a,b)=>a.day===b.day&&(!a.sit||!b.sit||a.sitId===b.sitId);
const tableFreeFor=(tid,b)=>!S.bookings.some(x=>x.id!==b.id&&x.table===tid&&LIVE.includes(x.status)&&sameTime(x,b));
const sitTag=b=>b.sit?`<span class="tag sit">${esc(b.sit)}</span>`:'';
const menuTxt=L=>(L||[]).map(m=>`${m.qty} × ${esc(m.name)}`).join(', ');
function sitSwitch(){const L=sitsOn(DAYS[0][3]);if(L.length<2)return '';const c=curSit();
  return `<div class="seg sitsw" role="group" aria-label="Sitting">${L.map(s=>`<button class="${s.id===c.id?'on':''}" data-a="sit" data-v="${s.id}" aria-pressed="${s.id===c.id}">${esc(s.name)} <span class="num">${S.bookings.filter(b=>!b.day&&b.sitId===s.id&&LIVE.includes(b.status)).length}</span></button>`).join('')}</div>`}

/* ---------- bookings: any night, and what the kitchen has to prepare ---------- */
/** Nights loaded for the staff: the next four, every night with a request waiting, and the one picked. */
async function farNights(u,today){const seen=[...S?.far||[]].filter(d=>d>addDays(today,3));
  const get=q=>GET(u('/reservations?'+q)).catch(()=>[]);
  const parts=await Promise.all([get(`date=${addDays(today,4)}&to=${addDays(today,180)}&status=in_review`),...seen.map(d=>get('date='+d))]);
  const by={};parts.flat().forEach(r=>{by[r.id]=r});return Object.values(by)}
async function loadNight(d){if(d<=DAYS[3][3])return;S.far=[...new Set([...(S.far||[]),d])].slice(-6);await refresh()}
function nightBar(){const d=S.bnight,far=d&&!DAYS.slice(0,4).some(x=>x[3]===d);
  return `<div class="nightbar"><button class="chip ${d?'':'on'}" data-a="bnight" data-v="">All nights</button>${DAYS.slice(0,4).map((x,i)=>`<button class="chip ${d===x[3]?'on':''}" data-a="bnight" data-v="${x[3]}">${i?`${x[0]} ${x[1]}`:'Tonight'}</button>`).join('')}<label class="chip nightpick ${far?'on':''}"><span>${far?esc(dparts(d).slice(0,3).join(' ')):'Another night'}</span><input type="date" id="bnightd" min="${DAYS[0][3]}" value="${esc(d||'')}" aria-label="Pick another night"></label></div>`}
/** "Royal iftar 84, Kids menu 12": what the kitchen prepares for the picked night, per sitting. */
function menuCount(){const d=S.bnight||DAYS[0][3],L=S.bookings.filter(b=>b.date===d&&['accepted','confirmed','arrived','seated'].includes(b.status)&&b.menus.length);if(!L.length)return '';
  const by={};L.forEach(b=>b.menus.forEach(m=>{const s=by[b.sit]=by[b.sit]||{};s[m.name]=(s[m.name]||0)+m.qty}));
  return `<div class="bigbox prep"><h3>Set menus to prepare</h3><p class="mute">${d===DAYS[0][3]?'Tonight':esc(dparts(d).slice(0,3).join(' '))}, from accepted and confirmed bookings.</p>${Object.entries(by).map(([s,m])=>`<div class="prow"><b>${esc(s)}</b><span>${Object.entries(m).map(([n,q])=>`${esc(n)} <b class="num">${q}</b>`).join('<i></i>')}</span></div>`).join('')}</div>`}

/* ---------- new booking by staff: night, sitting or time, set menus ---------- */
const NB2={date:null,slot:null,menus:{}};
function nbTimes(){const L=sitsOn(NB2.date);if(L.length)return L.map(s=>[s.id,`${s.name}, ${sitTime(s)}`]);
  return slots().map(m=>[slotIdFor(m),t12(m)]).filter(x=>x[0])}
function nbFields(){if(!NB2.date||NB2.date<DAYS[0][3])NB2.date=S.bnight||DAYS[0][3];const T=nbTimes();if(!T.some(t=>t[0]===NB2.slot))NB2.slot=T[0]?.[0]||null;
  const M=sitsOn(NB2.date).some(s=>s.id===NB2.slot)?sitMenus(NB2.slot):[];
  return `<label class="f">Night<input type="date" id="nnight" min="${DAYS[0][3]}" value="${NB2.date}" required></label><label class="f">Time<select id="nslot">${T.map(([id,l])=>`<option value="${id}" ${id===NB2.slot?'selected':''}>${esc(l)}</option>`).join('')||'<option value="">No times set up</option>'}</select></label>
  ${M.length?`<div class="nbm"><b>Set menus</b>${M.map(m=>`<label class="mrow"><span>${esc(m.name)}<small class="num">${egp(P2E(m.price))} per guest</small></span><input type="number" min="0" max="50" inputmode="numeric" data-nbm="${m.id}" value="${NB2.menus[m.id]||''}" placeholder="0" aria-label="${esc(m.name)}, how many"></label>`).join('')}</div>`:''}`}
const nbPaint=()=>{const el=$('#nbf');if(el)el.innerHTML=nbFields()};
const nbMenus=()=>{const ok=new Set((sitsOn(NB2.date).some(s=>s.id===NB2.slot)?sitMenus(NB2.slot):[]).map(m=>m.id));return Object.entries(NB2.menus).filter(([id,q])=>q>0&&ok.has(id)).map(([id,qty])=>({id,qty}))};

/* ---------- venue setup ---------- */
const PRESET={iftar:{name:'Iftar',startsAt:'17:00',endsAt:'20:30',menuRequired:true},suhoor:{name:'Suhoor',startsAt:'21:30',endsAt:'02:00',menuRequired:false}};
const dRange=s=>s.fromDate||s.toDate?[s.fromDate?dparts(s.fromDate).slice(1,3).join(' '):'Now',s.toDate?dparts(s.toDate).slice(1,3).join(' '):'no end date'].join(' to '):'Every night';
function sitCard(){const L=SITS(),M=SMENUS();
  return `<div class="bigbox sitbox"><h3>Sittings</h3><p class="mute sithint">Split a night into parts, like Iftar and Suhoor. Each table can be booked once in every part. On those nights guests pick a sitting instead of a time.</p>
  ${L.map(s=>`<button class="sitrow ${s.active?'':'off'}" data-a="sitedit" data-v="${s.id}"><span><b>${esc(s.name)}</b><small class="num">${sitTime(s)}</small></span><span><small>${dRange(s)}</small><small>${[s.minPerPerson!=null?`min ${egp(P2E(s.minPerPerson))} a guest`:'area minimum',s.depositPerPerson!=null?(s.depositPerPerson?`deposit ${egp(P2E(s.depositPerPerson))} a guest`:'no deposit'):'area deposit'].join(', ')}</small></span><em>${s.active?'Edit':'Off'}</em></button>`).join('')}
  <div class="sitadd">${L.length?'':`<button class="btn sm" data-a="sitedit" data-v="iftar">Add Iftar</button><button class="btn sm" data-a="sitedit" data-v="suhoor">Add Suhoor</button>`}<button class="btn ghost sm" data-a="sitedit" data-v="new">Add a sitting</button></div></div>
  ${L.length?`<div class="bigbox sitbox"><h3>Set menus</h3><p class="mute sithint">Sold per guest and picked with the booking. They go on the bill when you seat the table. Service and VAT are added on the bill.</p>
  ${M.map(m=>`<button class="sitrow ${m.active?'':'off'}" data-a="smedit" data-v="${m.id}"><span><b>${esc(m.name)}</b><small>${esc(m.description.split('\n')[0])}</small></span><span><small class="num">${egp(P2E(m.price))} a guest</small><small>${m.slotIds.length?esc(L.filter(s=>m.slotIds.includes(s.id)).map(s=>s.name).join(', ')):'All sittings'}</small></span><em>${m.active?'Edit':'Off'}</em></button>`).join('')}
  <div class="sitadd"><button class="btn ghost sm" data-a="smedit" data-v="new">Add a menu</button></div></div>`:''}`}
const money0=(id,v,ph)=>`<input id="${id}" type="number" min="0" step="50" inputmode="numeric" value="${v==null?'':P2E(v)}" placeholder="${ph}">`;
const chk2=(id,on,l,s)=>`<label class="chk"><input type="checkbox" id="${id}" ${on?'checked':''}><span><b>${l}</b><br><span class="mute" style="font-size:13px">${s}</span></span></label>`;
function sitSheet(d){
  if(d.k==='sit'){const s=SITS().find(x=>x.id===d.id)||{capacity:0,active:true,...(PRESET[d.id]||{name:'',startsAt:'19:00',endsAt:'22:00'}),fromDate:SITS()[0]?.fromDate,toDate:SITS()[0]?.toDate},own=!!s.id;
    return [own?esc(s.name):'New sitting',`<form id="sitf" class="stack" style="margin-top:0"><label class="f">Name<input id="siname" required minlength="2" maxlength="30" value="${esc(s.name)}" placeholder="Iftar" autocomplete="off"></label>
    <div class="two"><label class="f">Starts<input id="sifrom" type="time" required value="${s.startsAt}"></label><label class="f">Ends<input id="sito" type="time" required value="${s.endsAt}"></label></div>
    <div class="two"><label class="f">First night<input id="sid1" type="date" value="${s.fromDate||''}"></label><label class="f">Last night<input id="sid2" type="date" value="${s.toDate||''}"></label></div><p class="hint" style="margin:0">With a last night, guests can book the whole season from today.</p>
    <div class="two"><label class="f">Minimum per guest${money0('simin',s.minPerPerson,"Area's minimum")}</label><label class="f">Deposit per guest${money0('sidep',s.depositPerPerson,"Area's deposit")}</label></div>
    <label class="f">Guests in one night<input id="sicap" type="number" min="0" step="10" inputmode="numeric" value="${s.capacity||''}" placeholder="No limit"></label>
    ${chk2('simenu',s.menuRequired,'A set menu for every guest','Guests can\'t book this sitting without picking menus.')}${chk2('sion',s.active,'Open for booking','Off: no new bookings. The ones you have stay.')}
    <button class="btn" type="submit">Save</button>${own?`<p class="hint" style="margin:0">Bookings you already have keep the time and prices they were made with.</p><button class="btn warn" type="button" data-a="sitdel" data-v="${s.id}">${S.sitKill===s.id?'Tap again to delete':'Delete'}</button>`:''}</form>`]}
  if(d.k==='smenu'){const m=SMENUS().find(x=>x.id===d.id)||{name:'',description:'',price:null,slotIds:[],active:true},own=!!m.id;
    return [own?esc(m.name):'New menu',`<form id="smf" class="stack" style="margin-top:0"><label class="f">Name<input id="smname" required minlength="2" maxlength="60" value="${esc(m.name)}" placeholder="Royal iftar" autocomplete="off"></label><label class="f">Price per guest<input id="smprice" type="number" required min="0" step="50" inputmode="numeric" value="${m.price==null?'':P2E(m.price)}"></label>
    <label class="f">What is in it<textarea id="smdesc" rows="4" maxlength="600" placeholder="Soup, mixed grill, rice, oriental desserts">${esc(m.description)}</textarea></label>
    <div><b style="font-size:14px">Offered at</b>${SITS().map(s=>`<label class="chk"><input type="checkbox" name="smsit" value="${s.id}" ${!m.slotIds.length||m.slotIds.includes(s.id)?'checked':''}><span>${esc(s.name)}</span></label>`).join('')}</div>
    ${chk2('smon',m.active,'On sale','Off: guests don\'t see it.')}<button class="btn" type="submit">Save</button>${own?`<button class="btn warn" type="button" data-a="smdel" data-v="${m.id}">${S.sitKill===m.id?'Tap again to delete':'Delete'}</button>`:''}</form>`]}
  return null}
const _hostSheet=hostSheet;hostSheet=d=>sitSheet(d)||_hostSheet(d);
const killTwice=(v,fn)=>{if(S.sitKill!==v){S.sitKill=v;const b=document.querySelector(`#sheet [data-v="${v}"].warn`);if(b)b.textContent='Tap again to delete';setTimeout(()=>{if(S)S.sitKill=null;if(b?.isConnected)b.textContent='Delete'},4000);return}S.sitKill=null;fn()};
Object.assign(ACT,{
sit:v=>{S.sit=v;render()},
bnight:v=>{S.bnight=v||null;render();if(v)loadNight(v)},
newb:()=>{Object.assign(NB2,{date:null,slot:null,menus:{}});openSheet({k:'new'})},
sitedit:v=>openSheet({k:'sit',id:v}),
smedit:v=>openSheet({k:'smenu',id:v}),
sitdel:v=>killTwice(v,()=>act(()=>DEL(vurl(`/sittings/${v}`)),'Sitting deleted').then(r=>r&&closeSheet())),
smdel:v=>killTwice(v,()=>act(()=>DEL(vurl(`/set-menus/${v}`)),'Menu deleted').then(r=>r&&closeSheet())),
});
document.addEventListener('change',e=>{const el=e.target;if(!S)return;
  if(el.id==='bnightd'&&el.value)ACT.bnight(el.value);
  if(el.id==='nnight'&&el.value){NB2.date=el.value;nbPaint()}
  if(el.id==='nslot'){NB2.slot=el.value;nbPaint()}
  if(el.dataset.ahead!=null){saveSettings({bookAhead:+el.value},'ahead');PUB=null;toast('Saved')}});
document.addEventListener('input',e=>{const el=e.target;if(el.dataset?.nbm)NB2.menus[el.dataset.nbm]=Math.max(0,Math.round(+el.value||0))});
document.addEventListener('submit',async e=>{const f=e.target;if(!S||!['sitf','smf'].includes(f.id))return;e.preventDefault();const id=S.sheet.id,own=/^[0-9a-f]{8}-/.test(id),pm=x=>val(x)===''?null:E2P(val(x));
  if(f.id==='sitf'){const b={name:val('siname'),startsAt:val('sifrom'),endsAt:val('sito'),fromDate:val('sid1')||null,toDate:val('sid2')||null,minPerPerson:pm('simin'),depositPerPerson:pm('sidep'),capacity:Math.max(0,Math.round(+val('sicap')||0)),menuRequired:$('#simenu').checked,active:$('#sion').checked};
    if(await act(()=>own?PATCH(vurl(`/sittings/${id}`),b):POST(vurl('/sittings'),b),`${b.name} saved`))closeSheet();return}
  const on=[...f.querySelectorAll('[name=smsit]:checked')].map(x=>x.value);if(!on.length){toast('Pick at least one sitting');return}
  const b={name:val('smname'),price:E2P(val('smprice')),description:val('smdesc'),slotIds:on.length===SITS().length?[]:on,active:$('#smon').checked};
  if(await act(()=>own?PATCH(vurl(`/set-menus/${id}`),b):POST(vurl('/set-menus'),b),`${b.name} saved`))closeSheet()});
const aheadSel=()=>{const v=RAWSET().bookAhead??7;return `<label class="f" style="margin-top:10px">Guests can book<select data-ahead>${[...new Set([1,4,7,14,30,60,90,v])].sort((a,b)=>a-b).map(n=>`<option value="${n}" ${n===v?'selected':''}>${n===1?'Tonight only':n+' nights ahead'}</option>`).join('')}</select></label>`};

/* ---------- guest booking page: sittings and set menus ---------- */
/** The sitting cards that replace the time list. `sl` is the night's slots from the API. */
const isSit=sl=>!!sl?.[0]?.name;
function gSits(sl,gp){return `<div class="gsits">${sl.map(s=>`<button class="${gp.slot===s.id?'on':''}" data-a="gpslot" data-v="${s.id}" ${s.full?'disabled':''} aria-pressed="${gp.slot===s.id}"><b>${esc(s.name)}</b><span class="num">${sitTime(s)}</span><small>${s.full?'Full':s.menus.length?`Menus from ${egp(P2E(Math.min(...s.menus.map(m=>m.price))))}`:s.minPerPerson?`Minimum ${egp(P2E(s.minPerPerson))} a guest`:'Order at the table'}</small></button>`).join('')}</div>`}
const gMenuN=gp=>Object.values(gp.menus||{}).reduce((s,n)=>s+n,0);
/** How many guests have each menu. Shown once a sitting with menus is picked. */
function gMenus(s,gp){if(!s?.menus?.length)return '';const n=gMenuN(gp),left=gp.party-n;
  return `<div><div class="lbl">${s.menuRequired?'Pick a menu for every guest':'Set menus'}</div><div class="gmenus">${s.menus.map(m=>{const q=gp.menus?.[m.id]||0;return `<div class="gmenu ${q?'on':''}"><div><b>${esc(m.name)}</b>${m.description?`<p>${esc(m.description)}</p>`:''}<span class="num">${egp(P2E(m.price))} a guest</span></div><div class="stepper"><button data-a="gpmenu" data-v="${m.id}:-1" aria-label="One less ${esc(m.name)}" ${q?'':'disabled'}>−</button><b class="num">${q}</b><button data-a="gpmenu" data-v="${m.id}:1" aria-label="One more ${esc(m.name)}" ${left>0?'':'disabled'}>+</button></div></div>`}).join('')}</div>
  <p class="gmhint">${left>0?`${n} of ${gp.party} guests have a menu.${s.menuRequired?'':' The rest can order at the table.'}`:`All ${gp.party} guests have a menu.`} Service and VAT are added on the bill.</p></div>`}
const gMenuErr=(s,gp)=>s?.menuRequired&&s.menus.length&&gMenuN(gp)<gp.party?'Pick a menu for every guest.':'';
const gMenuBody=(s,gp)=>{const L=(s?.menus||[]).filter(m=>gp.menus?.[m.id]).map(m=>({id:m.id,qty:gp.menus[m.id]}));return L.length?{menus:L}:{}};
const gMenuSum=(s,gp)=>{const L=(s?.menus||[]).filter(m=>gp.menus?.[m.id]);return L.length?`<div class="gcard"><div class="gch">Set menus</div>${L.map(m=>`<div class="sum" style="font-size:14px"><span>${gp.menus[m.id]} × ${esc(m.name)}</span><b class="num">${egp(P2E(m.price*gp.menus[m.id]))}</b></div>`).join('')}<div style="font-size:12px;color:#5b6280">Before service and VAT. You pay on the night.</div></div>`:''};
/** Minimum and deposit for this booking: the sitting's own, or the area's. */
const gMoney=(s,A,gp)=>({min:s?.minPerPerson!=null?P2E(s.minPerPerson)*gp.party:A.min,dep:s?.depositPerPerson!=null?P2E(s.depositPerPerson)*gp.party:A.dep});
ACT.gpmenu=v=>{const [id,d]=v.split(':'),gp=S.gp;gp.menus=gp.menus||{};const q=Math.max(0,(gp.menus[id]||0)+ +d);if(+d>0&&gMenuN(gp)>=gp.party)return;gp.menus[id]=q;gp.err='';render()};
/** Fewer guests, or another sitting: drop what no longer fits. */
const gMenuTrim=gp=>{const s=pubSlot(gp.slot),ok=new Set((s?.menus||[]).map(m=>m.id));Object.keys(gp.menus||{}).forEach(k=>{if(!ok.has(k))delete gp.menus[k]});
  let over=gMenuN(gp)-gp.party;for(const k of Object.keys(gp.menus||{}).reverse()){const c=Math.min(over,gp.menus[k]);if(c>0){gp.menus[k]-=c;over-=c}}
  if(gp.table&&pubTaken().has(gp.table))gp.table=null};
