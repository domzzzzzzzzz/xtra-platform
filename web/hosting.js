/* A host's guests at the host's tables: a company books an iftar on one or more tables and invites
   people to it. Staff run it from the booking (Bookings, Invite guests); the booker from their own
   booking page when staff let them. Loaded after app.js, booking.js, invites.js and sittings.js. */
const HG={id:null,d:null,add:'',why:[],busy:false,kill:null,err:null,tok:null};
const hgIn=()=>GUEST?`/public/bookings/${S.gp.code}/guests`:null;
const hgCall=(m,p,b)=>GUEST?api(m,hgIn()+p,b,GTOKEN||null):api(m,vurl(`/reservations/${HG.id}${p==='/tables'||p==='/hosting'?p:'/guests'+p}`),b);
async function hgLoad(){try{HG.d=await hgCall('GET','');HG.err=null}catch(e){HG.d=null;HG.err=e}render()}
/** Runs one change; the answer is the new list. */
async function hgDo(m,p,b,ok){HG.busy=true;try{const d=await hgCall(m,p,b);if(d?.guests)HG.d=d;if(ok)toast(typeof ok==='function'?ok(d):ok);return d}catch(e){toast(e.message);return null}finally{HG.busy=false;render()}}

/* ---------- the list ---------- */
const HST={pending:['No reply','wait'],yes:['Coming','yes'],no:['Not coming','no']};
const hgState=g=>g.in?['Inside','in']:HST[g.rsvp];
const hgPill=g=>`<span class="hgp ${hgState(g)[1]}">${hgState(g)[0]}</span>`;
const hgFail=g=>Object.values(g.sent||{}).some(s=>s==='failed')&&!Object.values(g.sent).some(s=>['sent','delivered','read'].includes(s));
/** Each guest with their +1s under them. */
const hgOrder=L=>L.filter(g=>!g.plusOf||!L.some(x=>x.id===g.plusOf)).flatMap(g=>[g,...L.filter(p=>p.plusOf===g.id)]);
function hgNums(d){const G2=d.guests,n=f=>G2.filter(f).length;
  return `<div class="hgn"><span><b class="num">${n(g=>g.rsvp==='yes')}</b>coming</span><span><b class="num">${n(g=>g.rsvp==='pending')}</b>no reply</span><span><b class="num">${n(g=>g.rsvp==='no')}</b>not coming</span><span><b class="num">${d.places.left}</b>of ${d.places.booked} places left</span></div>`}
/** One dot per chair: who is coming, who has not said, who is free. */
function hgChairs(t,here,named){const all=[...named.map(p=>p.in?'in':'yes'),...here.map(g=>hgState(g)[1])];
  return `<div class="hgc" role="img" aria-label="${all.length} of ${t.seats} chairs taken">${Array.from({length:Math.max(t.seats,all.length)},(_,i)=>`<i class="${all[i]||''}${i>=t.seats?' over':''}"></i>`).join('')}</div>`}
function hgRow(g,d,by){const p=g.plusOf&&d.guests.find(x=>x.id===g.plusOf);
  const sub=p?g.name.startsWith('Guest of ')?'':`with ${esc(p.name.split(' ')[0])}`:hgFail(g)?'<em>Not delivered</em>':'';
  return `<button class="hgr ${p?'sub':''}" data-a="hgg" data-v="${g.id}"><span><b dir="auto">${esc(g.name)}</b>${sub?`<small>${sub}</small>`:''}</span>${hgPill(g)}</button>`}
function hgTables(d){const named=d.party,L=d.guests.filter(g=>g.rsvp!=='no'),lost=L.filter(g=>!d.tables.some(t=>t.id===g.tableId)),no=d.guests.filter(g=>g.rsvp==='no');
  const host=p=>`<div class="hgr still"><span><b dir="auto">${esc(p.name)}</b><small>${p.isBooker?'the host':'booked with the host'}</small></span>${p.in?'<span class="hgp in">Inside</span>':''}</div>`;
  const card=(t,rows,top)=>`<section class="hgt"><header><h3>${top}</h3>${t?`<span class="num">${t.used} of ${t.seats}</span>`:''}</header>${t?hgChairs(t,L.filter(g=>g.tableId===t.id),t.main?named:[]):''}${rows||'<p class="mute">Nobody here yet.</p>'}</section>`;
  return `<div class="hgts">${d.tables.map(t=>card(t,(t.main?named.map(host).join(''):'')+hgOrder(L.filter(g=>g.tableId===t.id)).map(g=>hgRow(g,d)).join(''),`Table ${esc(t.name)}`)).join('')}
  ${lost.length||!d.tables.length?card(null,(d.tables.length?'':named.map(host).join(''))+hgOrder(lost).map(g=>hgRow(g,d)).join(''),'No table yet'):''}
  ${no.length?card(null,no.map(g=>hgRow(g,d)).join(''),'Not coming'):''}</div>`}

/* ---------- adding people: a line each, or a sheet ---------- */
/** "Sara Hassan, 010 1234 5678" in any order, with or without a comma. */
function hgLine(l){const parts=l.split(/[\t,;]+/).map(x=>x.trim()).filter(Boolean),o={name:'',phone:'',email:'',why:''},rest=[];
  for(const x of parts){if(!o.email&&mailOk(x))o.email=x;else if(!o.phone&&/^[+\d\u0660-\u0669\u06f0-\u06f9][\d\u0660-\u0669\u06f0-\u06f9\s()./-]{5,}$/.test(x)){const p=sheetPhone(x);if(p.ok)o.phone=p.v;else o.why=p.err}
    else{const m=/^(.*?\S)\s+(\+?[\d\u0660-\u0669\u06f0-\u06f9][\d\u0660-\u0669\u06f0-\u06f9\s-]{7,})$/.exec(x),p=m&&!o.phone&&sheetPhone(m[2]);if(p){rest.push(m[1]);if(p.ok)o.phone=p.v;else o.why=p.err}else rest.push(x)}}
  o.name=rest.join(' ').replace(/\s+/g,' ').trim();
  if(!o.why)o.why=!o.name?'No name':!o.phone&&!o.email?'No WhatsApp number':'';return o}
const hgLines=()=>HG.add.split(/\r?\n/).filter(l=>l.trim()).map(l=>({raw:l,...hgLine(l)}));
function hgCount(){const L=hgLines(),ok=L.filter(x=>!x.why).length,bad=L.filter(x=>x.why),left=HG.d?.places.left??0;
  return {ok,html:`${bad.slice(0,4).map(x=>`<p class="hgbad"><b dir="auto">${esc(x.raw.trim().slice(0,40))}</b> ${esc(x.why)}</p>`).join('')}${bad.length>4?`<p class="hgbad">And ${bad.length-4} more to fix</p>`:''}${ok>left?`<p class="hgbad">${left?`Only ${left} place${left===1?' is':'s are'} left`:'Every place is given'}. ${GUEST?'Ask the venue for more.':'Add a table, or remove someone.'}</p>`:''}`}}
function hgAdd(d){const c=hgCount();
  return `<section class="hgadd"><h3>Invite people</h3><p class="mute">One guest on each line: name and WhatsApp number.</p>
  <textarea id="hgtext" rows="5" dir="auto" aria-label="Guests to invite, one on each line" placeholder="Sara Hassan, 010 1234 5678&#10;Omar Nabil, 011 2345 6789">${esc(HG.add)}</textarea>
  ${HG.why.length?`<div class="hgwhy">${HG.why.map(w=>`<p class="hgbad"><b dir="auto">${esc(w.name)}</b> ${esc(w.why)}</p>`).join('')}</div>`:''}<div id="hgcount">${c.html}</div>
  <div class="hgacts"><button class="${GUEST?'gbtn':'btn'}" id="hgsend" data-a="hgsend" ${c.ok&&!HG.busy?'':'disabled'}>${HG.busy?'Sending…':c.ok?`Invite ${c.ok} guest${c.ok===1?'':'s'}`:'Invite'}</button>
  <label class="btn ghost hgfile">Use an Excel sheet<input type="file" id="hgfile" accept=".xlsx,.csv,.txt"></label></div>
  <p class="hint">${d.hosting.ask?`They are asked if they are coming${d.hosting.plusMax?` and if they bring ${d.hosting.plusMax>1?`up to ${d.hosting.plusMax} people`:'a +1'}`:''}. Then each gets a pass with their table.`:'Each gets a pass with their table straight away.'}</p></section>`}

/* ---------- staff ---------- */
/** On the booking sheet. */
function hostBtn(b){if(b.walkin||!CAN('bookings')||!['confirmed','arrived','seated'].includes(b.status))return '';
  const n=b.invited.filter(p=>p.rsvp!=='no').length;return `<button class="btn ghost" data-a="hgopen" data-v="${b.id}">${n?`Guest list, ${n} invited`:'Invite guests to this booking'}</button>`}
function hgSettings(d){const h=d.hosting,tog=(k,on,l,s)=>`<label class="conn"><span><b>${l}</b><br><span class="mute">${s}</span></span><button type="button" class="toggle ${on?'on':''}" data-a="hgset" data-v="${k}" aria-pressed="${on}" aria-label="${l}"></button></label>`;
  return `<section class="hgset"><h3>Invitation</h3>
  <label class="f">What guests are invited to<input data-hgs="title" maxlength="80" value="${esc(h.title)}"></label>
  <label class="f">Message from the host<textarea data-hgs="note" rows="2" maxlength="300" placeholder="Optional">${esc(h.note)}</textarea></label>
  <div class="hgplus"><b>Each guest can bring</b><div class="seg">${[0,1,2,3].map(n=>`<button class="${h.plusMax===n?'on':''}" data-a="hgplus" data-v="${n}" aria-pressed="${h.plusMax===n}">${n?'+'+n:'Nobody'}</button>`).join('')}</div></div>
  ${tog('ask',h.ask,'Ask if they are coming','Off sends the pass straight away')}
  ${tog('host',h.host,'The host can invite too','From their booking page, after a WhatsApp login')}
  ${h.host?`<button class="btn ghost sm" data-a="hgcopy" data-v="${esc(d.code)}">Copy the host's link</button>`:''}</section>`}
function vHosting(){const b=B(HG.id),d=HG.d,back='<button class="back" data-a="hgback">← Bookings</button>';
  if(!b){HG.id=null;return _vBookings()}
  const wait=d?d.guests.filter(g=>g.rsvp==='pending').length:0;
  const top=`${back}<div class="top hgtop"><div><h1 dir="auto">${esc(G(b.gid).name)}</h1><p>${esc(dayStr(b.day))}${b.sit?', '+esc(b.sit):''}, ${t12(b.time)}. ${gN(b.party)}${b.tables.length?`, table${b.tables.length>1?'s':''} ${esc(b.tables.map(TN).join(', '))}`:''}.</p></div><div class="topacts"><button class="btn ghost" data-a="hgtabs" data-v="${b.id}">${b.tables.length?'Change tables':'Pick tables'}</button>${wait&&d.open?`<button class="btn ghost" data-a="hgremind" ${HG.busy?'disabled':''}>Ask ${wait} again</button>`:''}</div></div>`;
  if(!d)return top+`<div class="loading">${HG.err?esc(HG.err.message):'Loading…'}</div>`;
  return top+hgNums(d)+`<div class="hggrid"><div>${hgTables(d)}</div><aside>${d.open?hgAdd(d):`<section class="hgadd"><p>${d.why==='over'?'This is over.':'Only confirmed bookings can invite guests.'}</p></section>`}${hgSettings(d)}</aside></div>`}
const _vBookings=vBookings;
vBookings=()=>HG.id?vHosting():_vBookings();

function hgSheet(x){
  if(x.k==='hgg'){const d=HG.d,g=d?.guests.find(q=>q.id===x.id);if(!g)return null;const p=g.plusOf&&d.guests.find(q=>q.id===g.plusOf);
    const mv=d.tables.length>1&&g.rsvp!=='no'?`<h3>Table</h3><div class="tpick">${d.tables.map(t=>`<button class="tpk ${t.id===g.tableId?'hgon':''}" data-a="hgmove" data-v="${g.id}:${t.id}" aria-pressed="${t.id===g.tableId}" ${GUEST&&t.id!==g.tableId&&t.used>=t.seats?'disabled':''}><b>${esc(t.name)}</b><span>${t.used>=t.seats?'Full':`${t.seats-t.used} free`}</span></button>`).join('')}</div>${g.rsvp==='yes'?'<p class="hint">Their pass shows the new table by itself.</p>':''}`:'';
    const say=!GUEST&&!p&&d.open&&!g.in?(g.rsvp==='yes'?`<button class="btn ghost" data-a="hgans" data-v="${g.id}:no">They are not coming</button>`:`<button class="btn" data-a="hgans" data-v="${g.id}:yes">They are coming</button>${g.rsvp==='pending'?`<button class="btn ghost" data-a="hgans" data-v="${g.id}:no">They are not coming</button>`:''}`):'';
    return [esc(g.name),`<div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap">${hgPill(g)}<span class="mute num">${esc(g.phone?fmtPhone(g.phone):g.email||'')}</span></div>${p?`<p class="mute" style="margin:8px 0 0">Came as the +1 of ${esc(p.name)}.</p>`:''}${hgFail(g)?'<p class="hgbad" style="margin-top:10px">The message did not reach them. Check the number.</p>':''}
    <div class="stack hgsh">${mv}${say}${!GUEST&&d.open&&g.rsvp!=='no'&&!g.in?`<button class="btn ghost" data-a="hgagain" data-v="${g.id}">Send ${g.rsvp==='yes'?'their pass':'the invitation'} again</button>`:''}${g.in?'':`<button class="btn warn" data-a="hgdel" data-v="${g.id}">${HG.kill===g.id?'Tap again to remove':'Remove from the list'}</button>`}</div>`]}
  if(x.k==='hgt'){const b=B(x.id);if(!b)return null;const on=x.sel,T=TABLES().filter(t=>holds(b,t.id)||tableFreeFor(t.id,b)),seats=T.filter(t=>on.includes(t.id)).reduce((n,t)=>n+t.seats,0);
    const same=t=>areaOf(t)===b.area;T.sort((p,q)=>b.tables.includes(q.id)-b.tables.includes(p.id)||same(q)-same(p)||p.name.localeCompare(q.name,'en',{numeric:true}));
    return ['Tables for '+esc(first(b)),`<p class="mute" style="margin:0 0 12px">Pick as many as they need. One bill covers them all.</p><div class="tpick">${T.map(t=>`<button class="tpk ${on.includes(t.id)?'hgon':''}" data-a="hgtog" data-v="${t.id}" aria-pressed="${on.includes(t.id)}"><b>${esc(t.name)}</b><span>${t.seats} seats${same(t)?'':' · '+esc(AR(areaOf(t)).name)}</span></button>`).join('')}</div>
    <div class="stack"><p class="hgsum ${seats<b.party?'low':''}"><b class="num">${seats}</b> chairs for <b class="num">${b.party}</b> guests</p><button class="btn" data-a="hgtok" ${on.length&&!HG.busy?'':'disabled'}>Save ${on.length} table${on.length===1?'':'s'}</button></div>`]}
  return null}
const _hgSheets=orderSheet;
orderSheet=d=>hgSheet(d)||_hgSheets(d);

/* ---------- the host, on their booking page ---------- */
function hostSection(st){
  if(!GTOKEN||HG.err?.code==='sign_in'){if(!GTOKEN)HG.tok=HG.err=null;
    return bkSec('Invite your guests',`<div class="hglog">${HG.err&&GTOKEN?`<p class="hgbad">${esc(HG.err.message)}</p>`:''}${GTOKEN?'<button class="btn ghost" data-a="hgout">Use another number</button>':otpForm()}</div>`,{hint:'Log in with the WhatsApp number of this booking. Then invite people and pick who sits where.'})}
  if(HG.tok!==GTOKEN+st.code){HG.tok=GTOKEN+st.code;HG.d=null;setTimeout(hgLoad)}
  const d=HG.d;if(!d)return bkSec('Your guests',HG.err?`<p class="hgbad">${esc(HG.err.message)}</p>`:'<div class="loading">Loading…</div>');
  const wait=d.guests.filter(g=>g.rsvp==='pending').length;
  return bkSec('Your guests',`${hgNums(d)}${d.open?hgAdd(d):''}${hgTables(d)}${wait&&d.open?`<button class="btn ghost" data-a="hgremind" ${HG.busy?'disabled':''}>Ask the ${wait} who did not reply</button>`:''}`)}
/* The booking page has no side sheet: a guest opens in place of the list's own row. */
function hgGuestBox(id){const r=hgSheet({k:'hgg',id});return r?`<div class="hgveil" data-a="hgshut"></div><div class="hgbox" role="dialog" aria-modal="true" aria-label="${r[0]}"><header><h3 dir="auto">${r[0]}</h3><button class="x" data-a="hgshut" aria-label="Close">×</button></header>${r[1]}</div>`:''}
const _hgRender=render;
render=()=>{const f=document.activeElement?.id==='hgtext'&&document.activeElement,at=f&&f.selectionStart;_hgRender();
  document.querySelector('#hgpop')?.remove();
  if(GUEST&&HG.pop){const h=hgGuestBox(HG.pop);if(h){const e=document.createElement('div');e.id='hgpop';e.innerHTML=h;($('#guest .bkscreen')||$('#guest')).append(e)}else HG.pop=null}
  if(f){const n=$('#hgtext');if(n){n.focus();n.setSelectionRange(at,at)}}};
const hgAgain=()=>{if(!GUEST&&S.sheet)openSheet(S.sheet,true)};

Object.assign(ACT,{
hgopen:async v=>{const b=B(v);Object.assign(HG,{id:v,d:null,add:'',why:[],err:null,kill:null});closeSheet();VIEW='bookings';render();$('#main').scrollTop=0;if(b.day>3)await loadNight(b.date);await hgLoad()},
hgback:()=>{HG.id=null;render()},
hgtabs:async v=>{const b=B(v);if(b.day>3)await loadNight(b.date);openSheet({k:'hgt',id:v,sel:[...B(v).tables]})},
hgtog:v=>{const x=S.sheet;x.sel=x.sel.includes(v)?x.sel.filter(t=>t!==v):[...x.sel,v];openSheet(x,true)},
hgtok:async()=>{const x=S.sheet,r=await act(()=>PUT(vurl(`/reservations/${x.id}/tables`),{tableIds:x.sel}),`${first(B(x.id))} has ${x.sel.length} table${x.sel.length===1?'':'s'}`);if(!r)return;if(HG.id===x.id){HG.d=r;closeSheet();render()}else openSheet({k:'booking',id:x.id})},
hgg:v=>{HG.kill=null;if(GUEST){HG.pop=v;render()}else openSheet({k:'hgg',id:v})},
hgshut:()=>{HG.pop=null;render()},
hgsend:async()=>{const L=hgLines(),ok=L.filter(x=>!x.why);if(!ok.length||HG.busy)return;HG.busy=true;HG.why=[];render();
  try{const r=await hgCall('POST','',{people:ok.slice(0,500).map(x=>({name:x.name.slice(0,80),...(x.phone?{phone:x.phone}:{}),...(x.email?{email:x.email}:{})}))});
    HG.d=r.list;HG.why=r.skipped;HG.add=[...L.filter(x=>x.why).map(x=>x.raw),...r.skipped.filter(s=>s.why!=='Already on the list').map(s=>ok[s.row].raw)].join('\n');
    toast(r.invited?`${r.invited} invitation${r.invited===1?'':'s'} on the way`:'Nobody new to invite');if(!GUEST)refresh()}catch(e){toast(e.message)}HG.busy=false;render()},
hgremind:async()=>{const r=await hgDo('POST','/remind',{},r=>r.sent?`Asked ${r.sent} again`:'Everyone replied');if(r)hgLoad()},
hgmove:async v=>{const [g,t]=v.split(':');if(await hgDo('PATCH','/'+g,{tableId:t},'Table changed')){HG.pop=null;if(!GUEST){closeSheet();refresh()}render()}},
hgans:async v=>{const [g,a]=v.split(':');if(await hgDo('PATCH','/'+g,{answer:a},a==='yes'?'Their pass is on the way':'Their chair is free')){hgAgain();refresh()}},
hgagain:v=>hgDo('POST',`/${v}/send`,{},'Sent again').then(hgAgain),
hgdel:async v=>{if(HG.kill!==v){HG.kill=v;GUEST?render():hgAgain();setTimeout(()=>{if(HG.kill===v){HG.kill=null;GUEST?render():hgAgain()}},4000);return}
  HG.kill=null;if(await hgDo('DELETE','/'+v,undefined,'Removed. Their pass no longer works.')){HG.pop=null;if(!GUEST){closeSheet();refresh()}render()}},
hgset:v=>hgDo('PATCH','/hosting',{[v]:!HG.d.hosting[v]}),
hgplus:v=>hgDo('PATCH','/hosting',{plusMax:+v}),
hgcopy:v=>{const u=`${location.origin}/b/${v}`;navigator.clipboard?.writeText(u).then(()=>toast('Link copied. Send it to the host.'),()=>toast(u))},
hgout:()=>{HG.tok=HG.err=null;ACT.logout()},
});
const _hgGo=ACT.go;ACT.go=v=>{HG.id=null;_hgGo(v)};
document.addEventListener('input',e=>{if(e.target.id!=='hgtext')return;HG.add=e.target.value;HG.why=[];document.querySelector('.hgwhy')?.remove();const c=hgCount(),b=$('#hgsend');$('#hgcount').innerHTML=c.html;b.disabled=!c.ok;b.textContent=c.ok?`Invite ${c.ok} guest${c.ok===1?'':'s'}`:'Invite'});
document.addEventListener('change',async e=>{const k=e.target.dataset?.hgs;
  if(k){const v=e.target.value.trim();if(k==='title'&&v.length<2){e.target.value=HG.d.hosting.title;return}hgDo('PATCH','/hosting',{[k]:v},'Saved')}
  if(e.target.id==='hgfile'&&e.target.files[0]){const f=e.target.files[0];try{const buf=await f.arrayBuffer(),rows=new Uint8Array(buf.slice(0,2))[0]===0x50?await readXlsx(buf):parseCSV(decodeText(buf)),g=guessMap(rows),m=g.map,at=(r,i)=>i>=0?String(r[i]??'').trim():'';
    const L=g.data.map(r=>[`${at(r,m.first)} ${at(r,m.last)}`.trim(),at(r,m.phone),at(r,m.email)]).filter(r=>r.some(Boolean)&&!TPL_EX.has(`${r[0]}|${sheetPhone(r[1]).v||''}|${r[2].toLowerCase()}`));
    if(!L.length)throw new Error('No guests found in this sheet');HG.why=[];HG.add=[HG.add.trim(),...L.map(r=>r.filter(Boolean).join(', '))].filter(Boolean).join('\n');render()}catch(x){toast(x.message);e.target.value=''}}});
