/* XTRA approval events: "Approve guests before they pay" and the organiser's own questions
   (age, Instagram, anything). Staff: settings + requests list on the event page.
   Guest: answer questions, send a request, pay from the approval link.
   Loaded after app.js and uses its helpers (esc, POST, PATCH, render, toast...). */

const QTYPES=[['text','Short answer'],['number','Number'],['instagram','Instagram'],['date','Date'],['choice','Pick one']];
const QPRESET={age:{id:'age',label:'Age',type:'number',required:true},instagram:{id:'instagram',label:'Instagram account',type:'instagram',required:true}};
const RQ={list:{},filter:'pending',decl:null,busy:null};

/* ================= staff: settings on the event page ================= */
function askBox(e){if(e.inviteOnly)return '';const Q=e.questions||[];
  const has=id=>Q.some(q=>q.id===id);
  const row=(q,i)=>`<div class="qrow"><div class="qmain"><input class="qlabel" data-qlabel="${i}" value="${esc(q.label)}" maxlength="80" aria-label="Question" placeholder="Question">
    <select data-qtype="${i}" aria-label="Answer type">${QTYPES.map(([k,l])=>`<option value="${k}" ${q.type===k?'selected':''}>${l}</option>`).join('')}</select></div>
    ${q.type==='choice'?`<input class="qopts" data-qopts="${i}" value="${esc((q.options||[]).join(', '))}" maxlength="400" placeholder="Choices, separated by commas: Yes, No" aria-label="Choices">`:''}
    <div class="qacts"><button type="button" class="qreq ${q.required?'on':''}" data-a="qreq" data-v="${e.id}:${i}" role="switch" aria-checked="${!!q.required}"><span class="toggle ${q.required?'on':''}" aria-hidden="true"></span>Required</button><button class="chip" data-a="qdel" data-v="${e.id}:${i}" aria-label="Remove ${esc(q.label)}">Remove</button></div></div>`;
  return `<div class="bigbox askbox" style="margin-top:16px">
  <div class="conn" style="border:0;padding:0"><div><h3>Approve guests before they pay</h3><div class="mute" style="font-size:14px">${e.approval?'On. Guests send a request with their details. You approve or decline it here, and only approved guests can pay. Nothing is held or charged while they wait.':'Off. Guests pay straight away.'}</div></div><button class="toggle ${e.approval?'on':''}" data-a="evappr" data-v="${e.id}" role="switch" aria-checked="${!!e.approval}" aria-label="Approve guests before they pay"></button></div>
  <div class="qhead"><h3>Questions for guests</h3><p class="mute">${Q.length?'Every buyer answers these before they pay'+(e.approval?' or send a request':'')+'. You see the answers on each order.':'Ask buyers for anything you need, like their age or Instagram.'}</p></div>
  ${Q.length?`<div class="asklist">${Q.map(row).join('')}</div>`:''}
  <div class="askadd">${has('age')?'':`<button class="chip" data-a="qadd" data-v="${e.id}:age">+ Age</button>`}${has('instagram')?'':`<button class="chip" data-a="qadd" data-v="${e.id}:instagram">+ Instagram</button>`}${Q.length<15?`<button class="chip" data-a="qadd" data-v="${e.id}:own">+ Your own question</button>`:''}</div></div>`}

function saveQs(e,msg){const Q=e.questions;
  const bad=Q.find(q=>!q.label.trim());if(bad){toast('Give every question a name');return}
  const ch=Q.find(q=>q.type==='choice'&&(q.options||[]).length<2);if(ch){render();return}
  delete PEV[e.id];render();act(()=>PATCH(vurl(`/events/${e.id}`),{questions:Q}),msg||'Saved')}
Object.assign(ACT,{
  evappr:v=>{const e=EVL(v);e.approval=!e.approval;delete PEV[v];render();act(()=>PATCH(vurl(`/events/${v}`),{approval:e.approval}),e.approval?'Guests now send a request first. You approve them here.':'Guests can pay straight away again.').then(()=>loadReqs(v))},
  qadd:v=>{const [id,k]=v.split(':'),e=EVL(id);if(!e)return;e.questions=[...(e.questions||[]),k==='own'?{id:'q'+Date.now().toString(36),label:'',type:'text',required:true}:{...QPRESET[k]}];
    if(k==='own'){render();setTimeout(()=>{const f=document.querySelectorAll('[data-qlabel]');f[f.length-1]?.focus()},30);return}saveQs(e,`${QPRESET[k].label} added`)},
  qdel:v=>{const [id,i]=v.split(':'),e=EVL(id);e.questions=e.questions.filter((_,j)=>j!==+i);saveQs(e,'Question removed')},
  qreq:v=>{const [id,i]=v.split(':'),e=EVL(id),q=e.questions[+i];q.required=!q.required;saveQs(e,q.required?'Required':'Optional')},
});
document.addEventListener('change',e=>{const el=e.target;if(!S||!el.dataset)return;const ev=S.evSel&&EVL(S.evSel);if(!ev)return;
  if(el.dataset.qlabel!=null){const q=ev.questions[+el.dataset.qlabel];if(q){q.label=el.value.trim();if(q.label)saveQs(ev)}}
  if(el.dataset.qtype!=null){const q=ev.questions[+el.dataset.qtype];if(q){q.type=el.value;if(q.type!=='choice')delete q.options;else q.options=q.options||[];if(q.type==='choice'){render();setTimeout(()=>document.querySelector(`[data-qopts="${el.dataset.qtype}"]`)?.focus(),30)}else saveQs(ev)}}
  if(el.dataset.qopts!=null){const q=ev.questions[+el.dataset.qopts];if(q){q.options=[...new Set(el.value.split(',').map(x=>x.trim()).filter(Boolean))].slice(0,20);if(q.options.length<2){toast('Add at least 2 choices, separated by commas');return}saveQs(ev)}}});

/* ================= staff: requests ================= */
async function loadReqs(id){const e=EVL(id);if(!e)return;try{const r=await GET(vurl(`/events/${id}/requests`));RQ.list[id]=r;const n=r.filter(x=>x.status==='pending').length;if(e.pendingRequests!==n)e.pendingRequests=n;render()}catch(_){}}
const _loadSales=loadSales;loadSales=id=>{loadReqs(id);return _loadSales(id)};
const igLink=v=>{const h=String(v||'').replace(/^@/,'');return /^[A-Za-z0-9._]{1,30}$/.test(h)?`<a href="https://instagram.com/${esc(h)}" target="_blank" rel="noopener">@${esc(h)}</a>`:esc(v)};
const ageOf=d=>{if(!d)return null;const b=new Date(d),n=new Date();let a=n.getFullYear()-b.getFullYear();if(n<new Date(n.getFullYear(),b.getMonth(),b.getDate()))a--;return a>=0&&a<120?a:null};
function answersHtml(e,A){const Q=e.questions||[];const rows=Q.filter(q=>A&&A[q.id]).map(q=>`<span><small>${esc(q.label)}</small>${q.type==='instagram'?igLink(A[q.id]):esc(A[q.id])}</span>`);
  // Answers to questions that were removed since stay visible.
  Object.keys(A||{}).filter(k=>!Q.some(q=>q.id===k)).forEach(k=>rows.push(`<span><small>${esc(k)}</small>${esc(A[k])}</span>`));
  return rows.length?`<div class="answers">${rows.join('')}</div>`:''}
function reqBox(e){const L=RQ.list[e.id];if(!e.approval&&!(L&&L.length))return '';if(!L)return `<div class="bigbox" style="margin-top:16px"><h3>Requests</h3><div class="empty">Loading…</div></div>`;
  const cnt=k=>L.filter(x=>k==='all'||x.status===k||(k==='approved'&&x.status==='paid')).length,F=RQ.filter,shown=L.filter(x=>F==='all'||x.status===F||(F==='approved'&&x.status==='paid'));
  const chip=(k,l)=>`<button class="chip ${F===k?'on':''}" data-a="rqf" data-v="${k}">${l} <span class="num">${cnt(k)}</span></button>`;
  const st=x=>x.status==='pending'?`<small class="mute">${esc(when(x.createdAt))}</small>`:x.status==='paid'?'<span class="pill p-arrived">Paid</span>':x.status==='approved'?`<span class="pill p-booked">Approved</span><small class="mute">Waiting for payment${x.decidedBy?' · '+esc(x.decidedBy):''}</small>`:`<span class="pill p-declined">Declined</span><small class="mute">${x.decidedBy?esc(x.decidedBy):''}</small>`;
  const acts=x=>x.status==='paid'?'':RQ.decl===x.id?'':x.status==='pending'?`<button class="btn sm teal" data-a="rqok" data-v="${e.id}:${x.id}" ${RQ.busy===x.id?'disabled':''}>Approve</button><button class="chip" data-a="rqno" data-v="${x.id}">Decline</button>`:x.status==='approved'?`<button class="chip" data-a="rqno" data-v="${x.id}">Decline</button>`:`<button class="chip" data-a="rqok" data-v="${e.id}:${x.id}">Approve</button>`;
  return `<div class="bigbox" style="margin-top:16px" id="reqs"><div class="conn" style="border:0;padding:0;align-items:flex-start"><div><h3>Requests</h3><p class="mute" style="font-size:14px;margin:4px 0 0">${e.approval?'Approve a guest and they get a WhatsApp and email with a link to pay. Places are not held until they pay.':'Approval is off now: new guests pay straight away. These are the requests from before.'}</p></div></div>
  <div class="ochips" style="margin-top:12px">${chip('pending','To review')}${chip('approved','Approved')}${chip('declined','Declined')}${chip('all','All')}</div>
  <div class="olist">${shown.map(x=>{const age=ageOf(x.birthDate);return `<div class="orow rqrow ${x.status}"><div class="who"><span><b>${esc(x.name)}</b>${age!=null&&!(e.questions||[]).some(q=>q.id==='age')?` <span class="mute">${age}</span>`:''} <span class="rqvis">${x.visits?`Came ${x.visits} time${x.visits===1?'':'s'}`:'New guest'}</span></span><small>${esc(x.what)} · ${esc([fmtPhone(x.phone),x.email||''].filter(Boolean).join(' · '))}</small>${x.friends.length>1?`<small>With ${esc(x.friends.slice(1).join(', '))}</small>`:''}${answersHtml(e,x.answers)}${x.status==='declined'&&x.reason?`<small class="inote">“${esc(x.reason)}”</small>`:''}</div>
    <div class="st">${st(x)}</div><div class="acts">${acts(x)}</div>
    ${RQ.decl===x.id?`<form class="rqwhy" data-rqdecl="${e.id}:${x.id}"><input id="rqwhy" maxlength="300" autocomplete="off" placeholder="Reason for the guest (optional), like: This night is 21+"><button class="btn sm warn" type="submit" ${RQ.busy===x.id?'disabled':''}>Decline</button><button type="button" class="chip" data-a="rqno" data-v="">Keep</button></form>`:''}</div>`}).join('')||`<div class="empty" style="padding:18px 8px 6px">${F==='pending'?'Nothing to review.':'None yet.'}</div>`}</div></div>`}
async function decideReq(ev,id,to,reason){RQ.busy=id;render();try{await POST(vurl(`/events/${ev}/requests/${id}/${to}`),to==='decline'?{reason:reason||undefined}:{});RQ.decl=null;toast(to==='approve'?'Approved. We sent them the link to pay.':'Declined. We let them know.')}catch(x){toast(x.message)}RQ.busy=null;await loadReqs(ev)}
Object.assign(ACT,{
  rqf:v=>{RQ.filter=v;RQ.decl=null;render()},
  rqok:v=>{const [ev,id]=v.split(':');decideReq(ev,id,'approve')},
  rqno:v=>{RQ.decl=v||null;render();if(v)setTimeout(()=>$('#rqwhy')?.focus(),30)},
});
document.addEventListener('submit',e=>{const f=e.target.closest?.('[data-rqdecl]');if(!f)return;e.preventDefault();const [ev,id]=f.dataset.rqdecl.split(':');decideReq(ev,id,'decline',($('#rqwhy')?.value||'').trim())});

/* ================= guest: questions in the details step ================= */
function askFields(e){const Q=e?.questions||[];if(!Q.length)return '';const P=S.evp;P.ans=P.ans||{};
  const f=q=>{const v=esc(P.ans[q.id]||''),ph=esc(q.label)+(q.required?'':' (optional)'),a=`data-qa="${esc(q.id)}" aria-label="${esc(q.label)}"`;
    if(q.type==='choice')return `<select class="gsel" ${a}><option value="">${ph}</option>${(q.options||[]).map(o=>`<option ${P.ans[q.id]===o?'selected':''}>${esc(o)}</option>`).join('')}</select>`;
    if(q.type==='instagram')return `<label class="igin"><span>@</span><input class="gin" ${a} value="${v.replace(/^@/,'')}" placeholder="${ph}" autocomplete="off" autocapitalize="off" spellcheck="false"></label>`;
    if(q.type==='date')return `<label class="qdate"><small>${ph}</small><input class="gin" type="date" ${a} value="${v}"></label>`;
    return `<input class="gin" ${a} value="${v}" placeholder="${ph}" ${q.type==='number'?'inputmode="decimal"':''} autocomplete="off" maxlength="300">`};
  return `<div class="gcard"><div class="gch">${e.approval&&!P.reqCode?'For your request':'A few questions'}</div>${Q.map(f).join('')}</div>`}
function askAnswers(e){const P=S.evp,out={};(e?.questions||[]).forEach(q=>{const v=String(P.ans?.[q.id]||'').trim();if(v)out[q.id]=v});return out}
function askMissing(e){const A=askAnswers(e);for(const q of (e?.questions||[])){const v=A[q.id];
  if(!v){if(q.required)return `Please answer: ${q.label}`;continue}
  if(q.type==='number'&&!/^\d{1,6}([.,]\d{1,2})?$/.test(v))return `${q.label}: type a number`;
  if(q.type==='instagram'&&!/^@?(https?:\/\/)?(www\.)?(instagram\.com\/)?[A-Za-z0-9._]{1,30}\/?$/i.test(v))return `${q.label}: type your Instagram username`}
  return null}
document.addEventListener('input',e=>{const el=e.target;if(!el.dataset||el.dataset.qa==null||!S?.evp)return;S.evp.ans=S.evp.ans||{};S.evp.ans[el.dataset.qa]=el.value});
document.addEventListener('change',e=>{const el=e.target;if(!el.dataset||el.dataset.qa==null||!S?.evp)return;S.evp.ans=S.evp.ans||{};S.evp.ans[el.dataset.qa]=el.value});

/* ================= guest: request, then pay from the link ================= */
const myReq=e=>GUEST?.req&&GUEST.req.eventId===e.id?GUEST.req:null;
async function reqLoad(code){try{GUEST.req=await pubGet(`/requests/${encodeURIComponent(code)}`)}catch(_){GUEST.req=null}}
function reqBuy(e,draft,open){const R=myReq(e);
  if(R?.status==='approved')return `<div class="reqst ok"><b>You're approved</b><span>${esc(R.what)}. Pay now to get your tickets.</span></div><button class="gbtn" data-a="reqpay">Pay now</button>`;
  if(R?.status==='pending')return `<div class="reqst"><b>Request sent</b><span>${esc(R.what)}. We message you on WhatsApp and email when ${esc(evVenue(e).name)} replies.</span></div>`;
  if(R?.status==='declined')return `<div class="reqst no"><b>Not approved</b><span>${R.reason?esc(R.reason)+' ':''}Nothing was charged.</span></div>`;
  if(R?.status==='paid')return `<div class="reqst ok"><b>You have your tickets</b><span>Open them from the WhatsApp or email we sent you.</span></div>`;
  if(draft)return `<button class="gbtn" disabled>Not on sale yet</button>`;
  if(!open)return `<button class="gbtn" data-a="wlopen">Sold out · Join the waitlist</button>`;
  return `<button class="gbtn" data-a="tkstart">Request tickets</button><small class="reqnote">${esc(evVenue(e).name)} approves each guest. You pay only once approved.</small>`}
function reqDone(e){const P=S.evp,R=P.reqOut||{};return `<div class="gdone"><h2 style="font-size:24px">Request sent</h2><p style="margin:0;color:#5b6280">${esc(evVenue(e).name)} will look at your request for ${esc(R.what||'your tickets')}. When they approve it, we send you a link on WhatsApp and email to pay. Nothing is charged until then.</p><div class="reqsteps"><span class="on"><i>✓</i>Request sent</span><span><i>2</i>Approval</span><span><i>3</i>Pay and get tickets</span></div><button class="gbtn" data-a="tkinfo">Back to the event</button></div>`}
Object.assign(ACT,{
  reqsend:async()=>{const P=S.evp,e=curEv();if(P.busy||!e)return;
    const split=P.holders.length>1&&P.split===true&&e.sendEach!==false,list=split?P.holders:P.holders.slice(0,1);
    const bad=list.findIndex((h,i)=>!h.first.trim()||!h.last.trim()||(i===0&&(!/^\S+@\S+\.\S+$/.test(h.email)||!ph20(h.phone)))||(i>0&&!ph20(h.phone))||(h.email&&!/^\S+@\S+\.\S+$/.test(h.email))||(h.phone&&!ph20(h.phone)));
    if(bad>=0){toast(bad?`Ticket ${bad+1}: add their name and WhatsApp number. Email is optional.`:'Add your name, email and a valid mobile number');return}
    const miss=askMissing(e);if(miss){toast(miss);return}
    const H=list.map(h=>({firstName:h.first.trim(),lastName:h.last.trim(),...(/^\S+@\S+\.\S+$/.test(h.email)?{email:h.email.trim()}:{}),...(ph20(h.phone)?{phone:ph20(h.phone)}:{}),...(h.dob?{birthDate:h.dob}:{}),...(h.gender?{gender:h.gender.toLowerCase()}:{})}));
    const ok=P.consent!==false,me=P.holders[0];store.set('xtra.me',JSON.stringify({first:me.first,last:me.last,email:me.email,phone:me.phone,dob:me.dob,gender:me.gender}));
    P.busy=true;render();
    try{const r=await pubPost(`/events/${e.id}/requests`,{items:holdItems(e),buyer:{...H[0],whatsappOptIn:ok,emailOptIn:ok},attendees:H,answers:askAnswers(e)});
      P.reqOut=r;P.busy=false;if(GUEST)GUEST.req=r;
      if(r.status==='approved'){toast('You are already approved. Pay now.');P.step='info'}else P.step='requested';render();scrollPhoneTop()}
    catch(x){P.busy=false;toast(x.message);render()}},
  reqpay:async()=>{const e=curEv(),R=e&&myReq(e);if(!R)return;const z=S.evp.zoom;S.evp=newEVP();const P=S.evp;P.zoom=z;P.reqCode=R.code;
    picksFromOrder(e,{lines:R.items.map(i=>({zoneId:i.zoneId,seatId:i.seatId||null,qty:i.qty||1,kind:i.seatId&&e.tables.some(t=>t.id===i.seatId)?'table':'seat'}))});
    P.step='seats';P.busy=true;render();syncHold();await holdQ;if(S.evp!==P)return;P.busy=false;
    if(P.order){P.step='pay';toast('Your tickets are held. Pay to get them.')}else toast('Some of your places are gone. Pick again, then pay.');
    render();scrollPhoneTop()},
});
