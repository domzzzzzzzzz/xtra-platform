/* ================= Guest booking page: /book/:slug and /b/:code =================
   One idea: the booking is a pass that fills itself in. It starts as the venue's photo and name,
   every answer lands on it, and it is the same pass the guest sees on their status page.
   The floor map (gpMap) lives in floorplan.js. */
const BK_MAXCHIP=7;
const mainDep=a=>{const s=pubSlot(S.gp.slot);return s?.depositPerPerson!=null?P2E(s.depositPerPerson)*S.gp.party:PUB.areas.length?a.dep:P2E(PUB.info.depositPerPerson)*S.gp.party};
/** Minimum spend for the table: the sitting's own per guest, or the area's. */
const mainMin=a=>{const s=pubSlot(S.gp.slot);return s?.minPerPerson!=null?P2E(s.minPerPerson)*S.gp.party:a.min};
const nightTxt=d=>dparts(d).slice(0,3).join(' ');
/* Dark text on light venue colours, white on the rest. */
const inkOn=c=>{const m=/^#([0-9a-f]{6})$/i.exec(c||'');if(!m)return '#fff';const n=parseInt(m[1],16);return (.299*(n>>16)+.587*(n>>8&255)+.114*(n&255))>165?'#12153f':'#fff'};

/* ---------- steps and checks ---------- */
function wsteps(){const a=[{k:'main',t:'Your booking'}];if(S.gp.party>1&&PUB.info.askNames)a.push({k:'guests',t:'Your guests'});a.push({k:'review',t:PUB.info.instant?'Review and book':'Review and send'});return a}
/** What is missing for one person, by field. Whoever comes along only needs a name; the rest is checked if they fill it. */
function personErrs(o,plus){const e={},ask=v=>!plus||!!v;
  if(o.name.trim().length<2)e.name='Add the full name.';
  if(ask(o.phone)&&!telOk(o.phone))e.phone='Add a valid WhatsApp number. For Egypt: 10 1234 5678.';
  const F=PUB.info.fields,must=k=>!plus&&F[k]==='must';
  if((must('email')||o.email.trim())&&!/^\S+@\S+\.\S+$/.test(o.email.trim()))e.email='Add a valid email.';
  if(must('instagram')&&!o.ig.trim())e.ig='Add the Instagram handle.';
  if(must('gender')&&!o.gender)e.gender='Choose one.';return e}
function stepErrs(k){const gp=S.gp,e={};
  if(k==='main'){const sl=PUB.days[PDAYS[gp.day][3]]?.slots;if(gp.slot==null)e.slot=isSit(sl)?'Pick one of these.':'Pick an arrival time.';
    const me=gMenuErr(pubSlot(gp.slot),gp);if(me)e.menus=me;
    if(PUB.info.mapPick&&PUB.layout.length&&!gp.table)e.table='Pick your table on the map.';
    Object.assign(e,personErrs(gp.f))}
  if(k==='guests')gp.others.forEach((o,i)=>Object.entries(personErrs(o,true)).forEach(([f,m])=>{e[i+':'+f]=m}));
  return e}
const errLine=k=>S.gp.errs[k]?`<span class="bk-err" role="alert">${esc(S.gp.errs[k])}</span>`:'';
function toFirstErr(){const el=document.querySelector('.bk [data-bad]');if(!el)return;el.scrollIntoView({block:'center'});el.querySelector('input,select,button:not(:disabled)')?.focus({preventScroll:true})}
const toTop=()=>{const g=$('#gscroll');if(g)g.scrollTop=0};

/* ---------- the pass ---------- */
/** rows: [label, value]. An empty value shows as a line still to fill. dir adds a small Directions link beside the area. */
function bkPass(PV,rows,{pill='',code='',dir=false}={}){
  const to=dir?mapsOf(PV).open:'';
  const logo=PV.logoUrl?`<img src="${esc(PV.logoUrl)}" alt="" class="vlogo">`:PV.photoUrl?'':`<span class="vlogo mono">${esc(PV.name.split(' ').map(w=>w[0]).join('').slice(0,2))}</span>`;
  return `<section class="bk-pass" aria-label="${rows.length?'Your booking':esc(PV.name)}">
    ${PV.photoUrl?`<img class="bk-photo" src="${esc(PV.photoUrl)}" alt="">`:''}
    <div class="bk-name">${logo}<div><h1>${esc(PV.name)}</h1>${PV.where||to?`<p>${PV.where?`<span>${esc(PV.where)}</span>`:''}${to?`<a href="${esc(to)}" target="_blank" rel="noopener">Directions</a>`:''}</p>`:''}</div></div>
    ${rows.length?`<dl class="bk-rows">${rows.map(([l,v,wide])=>`<div class="${wide?'wide':''}"><dt>${l}</dt><dd class="${v?'':'todo'}">${v?esc(v):'<span class="bk-sr">Not picked yet</span>'}</dd></div>`).join('')}</dl>`:''}
    ${pill||code?`<div class="bk-stub">${pill}${code?`<span>Booking <b class="num">${esc(code)}</b></span>`:''}</div>`:''}</section>`}
function formRows(){const gp=S.gp,s=pubSlot(gp.slot),A=pubAR(gp.area),t=gp.table&&pubEL(gp.table),r=[['Night',dayStrP(gp.day)],['Guests',String(gp.party)],['Arrival',s?`${s.name?s.name+', ':''}${slotTxt(s)}`:'',1]];
  if(PUB.areas.length)r.push(['Area',A.name]);
  if(PUB.info.mapPick&&PUB.layout.length)r.push(['Table',t?t.name:'']);
  if(s?.menus?.length&&(gMenuN(gp)||s.menuRequired))r.push(['Set menus',gMenuTxt(s,gp),1]);
  return r}

/* ---------- form pieces ---------- */
const bkSec=(title,body,{hint='',err='',id=''}={})=>`<section class="bk-sec" ${err&&S.gp.errs[err]?'data-bad':''} ${id?`id="${id}"`:''}><h2>${title}</h2>${hint?`<p class="bk-hint">${hint}</p>`:''}${body}${err?errLine(err):''}</section>`;
function bkPerson(attr,pre,o,me){const E=S.gp.errs,bad=k=>E[pre+k]?'data-bad':'';
  const inp=(k,l,ph,type,extra)=>`<label class="f" ${bad(k)}><span>${l}</span><input ${attr}="${pre}${k}" type="${type}" value="${esc(o[k])}" placeholder="${ph}" ${extra} ${E[pre+k]?'aria-invalid="true"':''}>${errLine(pre+k)}</label>`;
  // Guests who come along: a name is enough, the rest opens when someone wants to add it.
  const more=me||o.more||[o.email,o.ig,o.gender].some(Boolean),opt=me?'':' <i>(optional)</i>',F=PUB.info.fields,has=k=>F[k]!=='off',tag=k=>me&&F[k]==='must'?'':' <i>(optional)</i>';
  const extra=[['email','email'],['instagram','Instagram'],['gender','gender']].filter(([k])=>has(k)).map(x=>x[1]),addTxt='Add '+(extra.length>1?extra.slice(0,-1).join(', ')+' and '+extra.at(-1):extra[0]);
  return `<div class="bk-fields">${inp('name','Full name','As on ID','text',`autocomplete="${me?'name':'off'}"`)}
    <div class="f telf" ${bad('phone')}><span>WhatsApp number${opt}</span>${telField({bind:`${attr}="${pre}phone"`,value:o.phone,label:'WhatsApp number'})}${errLine(pre+'phone')}</div>
    ${more?`${has('email')?inp('email','Email'+tag('email'),'name@example.com','email',`autocomplete="${me?'email':'off'}"`):''}
    ${has('instagram')?inp('ig','Instagram'+tag('instagram'),'@handle','text','autocapitalize="off" autocorrect="off" spellcheck="false" autocomplete="off"'):''}
    ${has('gender')?`<fieldset class="bk-gender" ${bad('gender')}><legend>Gender${tag('gender')}</legend><div>${['Female','Male'].map(x=>`<label><input type="radio" name="g${esc(pre)||'me'}" ${attr}="${pre}gender" value="${x}" ${o.gender===x?'checked':''}><span>${x}</span></label>`).join('')}</div>${errLine(pre+'gender')}</fieldset>`:''}`:extra.length?`<button class="linkbtn" data-a="gpmore" data-v="${parseInt(pre)}">${addTxt}</button>`:''}</div>`}
function bkNights(){const gp=S.gp,L=PUB.info.nights?PDAYS:PDAYS.slice(0,Math.max(PUB.info.bookAhead||4,gp.day+1)),n=L.length,today=nightYmd();
  // Far ahead, month buttons jump along the strip.
  const months=n>14?L.map((d,i)=>[d[2],i]).filter(([m],i)=>!i||L[i-1][2]!==m):[];
  return `${months.length>1?`<div class="bk-months">${months.map(([m,i])=>`<button data-a="gpmonth" data-v="${i}" class="${L[gp.day][2]===m?'on':''}">${m}</button>`).join('')}</div>`:''}
  <div class="bk-nights ${n>4?'long':''}" id="bknights">${L.map(([d,num,mo,iso],i)=>`<button class="${gp.day===i?'on':''}" aria-pressed="${gp.day===i}" data-a="gpday" data-v="${i}"><span>${iso===today?'Tonight':d}</span><b>${num}</b><span>${mo}</span></button>`).join('')}</div>`}
function bkParty(){const p=S.gp.party,big=p>BK_MAXCHIP;
  return `<div class="bk-party">${Array.from({length:BK_MAXCHIP},(_,i)=>i+1).map(n=>`<button class="${p===n?'on':''}" aria-pressed="${p===n}" data-a="gpset" data-v="${n}">${n}</button>`).join('')}<button class="${big?'on':''}" aria-pressed="${big}" data-a="gpset" data-v="${big?p:BK_MAXCHIP+1}">${BK_MAXCHIP+1}+</button></div>
  ${big?`<div class="stepper bk-step"><button data-a="gpparty" data-v="-1" aria-label="One guest fewer">−</button><b class="num" aria-live="polite">${p}</b><button data-a="gpparty" data-v="1" aria-label="One guest more" ${p>=20?'disabled':''}>+</button><span>guests, you included</span></div>`:''}`}
function bkTimes(day){const gp=S.gp;
  if(!day||day.loading)return `<div class="bk-times" aria-busy="true" aria-label="Loading times">${'<i class="bk-wait"></i>'.repeat(4)}</div>`;
  const sl=day.slots||[];if(!sl.length)return '<p class="bk-none">No times open this night. Try another one.</p>';
  if(isSit(sl))return gSits(sl,gp)+wlPub(sl);
  return `<div class="bk-times">${sl.map(s=>{const few=!s.full&&s.placesLeft!=null&&s.placesLeft<gp.party,on=gp.slot===s.id;
    return `<button class="${on?'on':''}" aria-pressed="${on}" data-a="gpslot" data-v="${s.id}" ${s.full||few?'disabled':''}><span>${s.name?`<b>${esc(s.name)}</b> `:''}From <b>${t12(hm2min(s.from))}</b> to <b>${t12(hm2min(s.to))}</b></span>${s.full?'<small>Full</small>':s.placesLeft!=null&&(few||s.placesLeft<=10)?`<small>${s.placesLeft} ${s.placesLeft===1?'place':'places'} left</small>`:''}</button>`}).join('')}</div>${wlPub(sl)}`}
/** On a night with sittings the prices depend on the sitting, so they wait for that pick. */
function bkAreas(){const wait=isSit(PUB.days[PDAYS[S.gp.day][3]]?.slots)&&!pubSlot(S.gp.slot);return `<div class="bk-areas">${PUB.areas.map(a=>{const on=S.gp.area===a.id;return `<button class="${on?'on':''}" aria-pressed="${on}" data-a="gparea" data-v="${a.id}"><b>${esc(a.name)}</b>${wait?'':`<span>${mainMin(a)?`Minimum spend <em class="num">${egp(mainMin(a))}</em>`:'No minimum spend'}</span><span>${mainDep(a)?`Deposit <em class="num">${egp(mainDep(a))}</em>`:'No deposit'}</span>`}</button>`}).join('')}</div>`}
function bkReview(){const gp=S.gp,f=gp.f,A=pubAR(gp.area),dep=mainDep(A),min=mainMin(A),I=PUB.info,PV=I.venue;
  // A logged-in guest's profile fills more than this venue asks for: show only what is sent.
  const asks=k=>I.fields[k]!=='off';
  const who=(o,l)=>`<li><b>${esc(o.name)}</b>${l?` <span>${l}</span>`:''}<small>${esc([o.phone&&fmtPhone(o.phone),asks('email')&&o.email.trim(),asks('instagram')&&o.ig.trim()&&'@'+o.ig.trim().replace(/^@/,''),asks('gender')&&o.gender].filter(Boolean).join(', '))}</small></li>`;
  return `<div class="bk-revpass">${bkPass(PV,formRows())}</div>
  ${bkSec('What it costs',`<dl class="bk-cost"><div><dt>To ${I.instant?'book':'send this request'}</dt><dd>Free</dd></div>${dep?`<div><dt>Deposit${I.instant?', to confirm your table':`, once ${esc(PV.name)} accepts`}<small>Comes off your bill</small></dt><dd class="num">${egp(dep)}</dd></div>`:''}${gMenuCost(pubSlot(gp.slot),gp)}${min?`<div><dt>Minimum spend for the table</dt><dd class="num">${egp(min)}</dd></div>`:''}</dl>`)}
  ${bkSec(PUB.info.askNames&&gp.party>1?'Who is coming':'Your details',`<ul class="bk-who">${who(f,gp.party>1?'(you)':'')}${PUB.info.askNames?gp.others.map(o=>who(o)).join(''):''}</ul>${f.note.trim()?`<p class="bk-note"><b>Your note</b>${esc(f.note.trim())}</p>`:''}`)}
  ${bkSec('What happens next',`<ol class="bk-next">${(I.instant?[dep?'You pay the deposit online.':'Your table is booked straight away.','Your QR pass comes by WhatsApp and email.']:[esc(PV.name)+' reviews your request.','You get the answer by WhatsApp and email.',dep?'You pay the deposit online and get your QR pass.':'Once accepted, you get your QR pass.']).map(x=>`<li>${x}</li>`).join('')}</ol>`)}`}

/* ---------- the page ---------- */
function guestPhone(){
  const slug=GUEST?GUEST.slug:VENUES[S.vi].slug;ensurePub();
  if(!PUB||PUB.slug!==slug)return `<div class="phone"><div class="screen"><div class="loading">Loading…</div></div></div>`;
  const I=PUB.info,PV=I.venue,gp=S.gp,form=gp.step==='form';
  if(GUEST)document.title=form?`Book a table at ${PV.name}`:`Your booking at ${PV.name}`;
  if(!gp.area||!PUB.areas.some(a=>a.id===gp.area))gp.area=PUB.areas[0]?.id||null;
  // Guests who are logged in don't type themselves again.
  if(GUEST&&form&&!gp.filled&&ACCT.user){const u=ACCT.user;gp.filled=true;Object.assign(gp.f,{name:[u.first,u.last].filter(Boolean).join(' '),phone:u.phone,email:u.email,ig:u.ig,gender:['Female','Male'].includes(u.gender)?u.gender:''})}
  while(gp.others.length<gp.party-1)gp.others.push({name:'',phone:'',email:'',ig:'',gender:''});gp.others.length=Math.max(0,gp.party-1);
  const ST=wsteps();if(gp.w>=ST.length)gp.w=ST.length-1;const cur=ST[gp.w],day=PUB.days[PDAYS[gp.day][3]];
  let side,main,arriving=false;
  if(form){
    side=bkPass(PV,formRows(),{dir:true});
    let inner='';
    if(cur.k==='main'){
      const map=I.mapPick&&PUB.layout.length?bkSec('Pick your table',`<div class="evmap gmap">${gpMap()}</div>`,{err:'table'}):'';
      inner=bkSec('Which night?',bkNights())+bkSec('How many guests?',bkParty(),{hint:'Count yourself too.'})+bkSec(isSit(day?.slots)?'Which one?':'When will you arrive?',bkTimes(day),{err:'slot'})+gMenus(pubSlot(gp.slot),gp)
        +(PUB.areas.length?bkSec('Where would you like to sit?',bkAreas()):'')+map
        +bkSec('Your details',bkPerson('data-gp','',gp.f,true)+`<label class="f bk-wide">Anything we should know?<textarea data-gp="note" rows="2" maxlength="500" placeholder="Birthday, allergies, step-free access (optional)">${esc(gp.f.note)}</textarea></label><label class="chk"><input type="checkbox" data-gp="consent" ${gp.f.consent?'checked':''}>Send me offers and events from ${esc(PV.name)} on WhatsApp and email</label>`)}
    if(cur.k==='guests')inner=`<p class="bk-hint">Only names are needed. Add a WhatsApp number and that guest gets their own pass on it.</p>`+gp.others.map((o,i)=>bkSec(esc(o.name.trim())||'Guest '+(i+2),bkPerson('data-gpo',i+':',o))).join('');
    if(cur.k==='review')inner=bkReview();
    const s=pubSlot(gp.slot),n=Object.keys(gp.errs).length;
    main=`<header class="bk-prog">${gp.w?'<button class="bk-back" data-a="gpprev" aria-label="Back to the step before"><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M15 5l-7 7 7 7"/></svg></button>':''}<div><div class="wbar">${ST.map((_,i)=>`<i class="${i<=gp.w?'on':''}"></i>`).join('')}</div><div class="wlbl">Step ${gp.w+1} of ${ST.length}: <b>${cur.t}</b></div></div></header>
      <div class="bk-form">${inner}</div>
      <footer class="bk-bar">${gp.err||n?`<div class="err" role="alert">${esc(gp.err||(n===1?'One thing is missing above.':`${n} things are missing above.`))}</div>`:''}<div class="bk-sum"><b>${esc(dayStrP(gp.day))}${s?', '+t12(hm2min(s.from)):''}</b><span>${gN(gp.party)}${PUB.areas.length?', '+esc(pubAR(gp.area).name):''}</span></div><button class="gbtn" data-a="${cur.k==='review'?'gpsubmit':'gpnext'}" ${gp.busy?'disabled':''}>${cur.k==='review'?(gp.busy?'Sending…':I.instant?'Book table':'Send request'):'Continue'}</button></footer>
      ${cur.k==='review'?`<p class="bk-terms">By ${I.instant?'booking':'sending'} you agree to the <a href="/terms" target="_blank" rel="noopener">Terms</a> and <a href="/refunds" target="_blank" rel="noopener">deposit rules</a>.</p>`:''}`;
  }else{const st=gp.st;arriving=['confirmed','arrived'].includes(st?.status);
    side=st?bkPass(PV,[['Night',nightTxt(st.date)],['Guests',String(st.partySize)],['Arrival',(st.sitting?st.sitting+', ':'')+st.time.split(' to ').map(x=>t12(hm2min(x))).join(' to '),1],...(st.area?[['Area',st.area]]:[]),...(st.table?[['Table',st.table]]:[]),...(st.menus?.length?[['Set menus',st.menus.map(m=>`${m.qty} × ${m.name}`).join(', '),1]]:[])],{pill:pillFor(PILL[st.status]||st.status),code:st.code,dir:!arriving}):bkPass(PV,[]);
    main=st?bkStatus(st):'<div class="loading">Loading…</div>'}
  const socials=Object.entries(I.socials||{}).filter(([,u])=>u).map(([k,u])=>`<a href="https://${esc(u.replace(/^https?:\/\//,''))}" target="_blank" rel="noopener">${esc(k)}</a>`).join('');
  // The map waits until the table is booked. Before that it reads as one more step, so the pass carries a Directions link instead.
  const foot=!form||gp.w===0?`<div class="bk-foot">${arriving?bkSec('Getting there',locCard({...PV,photoUrl:null})):''}${PV.phone?`<p class="bk-hint">Questions? Call <a class="num" href="tel:${esc(PV.phone.replace(/[^\d+]/g,''))}">${esc(fmtPhone(PV.phone))}</a></p>`:''}${socials?`<div class="bk-soc">${socials}</div>`:''}${LEGAL}</div>`:'';
  const vc=PV.color||'#12153f';
  return `<div class="phone"><div class="screen bkscreen" style="--vc:${esc(vc)};--von:${inkOn(vc)}"><div class="sbar"><span>9:41</span><span>●●● 5G</span></div><div class="gscroll" id="gscroll"><div class="bk ${form?'form':'status'} s-${form?cur.k:'st'}"><div class="bk-grid"><aside class="bk-side">${side}</aside><div class="bk-main">${main}${foot}</div></div></div></div></div></div>`;
}

/* ---------- after sending: where the booking stands ---------- */
const STEPS=[['in_review','In review'],['accepted','Accepted, pay the deposit'],['confirmed','Confirmed, QR pass ready'],['arrived','At the venue']];
const PILL={in_review:'request',accepted:'accepted',confirmed:'confirmed',arrived:'arrived',completed:'done',declined:'declined',cancelled:'cancelled',no_show:'noshow'};
function bkStatus(st){
  const order=['in_review','accepted','confirmed','arrived','completed'],idx=order.indexOf(st.status),s=st.status,V=esc(st.venue.name);
  const off=['declined','cancelled','no_show'].includes(s),dep=P2E(st.deposit.amount),min=P2E(st.minSpend);
  const paidOff=st.deposit.paid&&dep?(st.deposit.refunded?`Your ${egp(dep)} deposit was refunded.`:`We got your ${egp(dep)} deposit, and it will be refunded to you.`):'';
  // A booking with no deposit skips the paying step.
  const list=STEPS.filter(([k])=>k!=='accepted'||s==='in_review'||dep>0);
  const steps=off?`<div class="done">Request sent</div><div class="now bad">${s==='declined'?'Declined by the venue':s==='no_show'?'Marked as no-show':st.deposit.expired?'Deposit not paid in time':'Cancelled'}</div>`
    :`<div class="done">Request sent</div>`+list.map(([k,l])=>{const si=order.indexOf(k);return `<div class="${idx>si||(k==='arrived'&&idx>=3)?'done':idx===si?'now':''}">${k==='accepted'&&s==='in_review'?'Accepted':l}</div>`}).join('');
  const T={in_review:['Request sent',`${V} will reply by ${{both:'WhatsApp and email',whatsapp:'WhatsApp',email:'email'}[st.notifyChannel]||'message'}. This page updates by itself.`],
    accepted:[`${V} said yes`,st.deposit.due?(st.deposit.dueAt?`Pay the deposit by <b class="num">${momentTxt(st.deposit.dueAt)}</b> to keep your table. After that it goes to someone else.`:'Pay the deposit to confirm your table.'):''],confirmed:["You're booked",'Show your QR pass at the door.'],arrived:['Welcome in','Enjoy your night.'],completed:['Thanks for coming',`We hope to see you at ${V} again.`],
    declined:[`${V} can't take this booking`,`${st.declineReason?esc(st.declineReason)+' ':''}${paidOff||'You were not charged.'}`],cancelled:st.deposit.expired?['Your table was released',`The deposit was not paid in time. ${paidOff||'You were not charged.'}`]:['This booking is cancelled',paidOff],no_show:['This booking has passed','']}[s]||['Your booking',''];
  let act='';
  if(s==='accepted'&&st.deposit.due)act=`<div class="bk-pay"><dl class="bk-cost"><div><dt>Deposit to pay now<small>Comes off your bill</small></dt><dd class="num">${egp(dep)}</dd></div>${min?`<div><dt>Minimum spend for the table</dt><dd class="num">${egp(min)}</dd></div>`:''}</dl><button class="gbtn" data-a="gppay" ${S.gp.busy?'disabled':''}>${S.gp.busy?'Opening payment…':'Pay '+egp(dep)}</button><p class="bk-hint">Card, Meeza, wallets, InstaPay or valU. Secure payment by Paymob.</p></div>`;
  if(['confirmed','arrived','completed'].includes(s)&&st.passUrl){const rest=st.party.filter(p=>!p.isBooker);
    act=`<div class="bk-pay"><a class="gbtn" href="${esc(st.passUrl)}">Open my pass</a><p class="bk-hint">Log in with your WhatsApp number to show the QR.${dep&&st.deposit.paid?` Deposit of <b class="num">${egp(dep)}</b> paid.`:''}</p></div>
    ${rest.length?bkSec('Passes for your guests',`<ul class="bk-who links">${rest.map(p=>`<li><b>${esc(p.name)}</b>${p.passUrl?`<a href="${esc(p.passUrl)}" target="_blank" rel="noopener">Open pass</a>`:''}</li>`).join('')}</ul>`,{hint:'Each guest opens their pass with their own WhatsApp number. Guests without a number use yours.'}):''}`}
  if(off)act=`<button class="btn ghost bk-again" data-a="gpreset">${s==='declined'?'Try another night':'Book again'}</button>`;
  const canKill=['in_review','accepted','confirmed'].includes(s)&&!(st.deposit.paid&&st.deposit.amount);
  return `<div class="bk-form"><header class="bk-now"><h2>${T[0]}</h2>${T[1]?`<p>${T[1]}</p>`:''}</header>${act}${bkSec('Where it stands',`<div class="steps">${steps}</div>`)}
  ${canKill?(S.gp.kill?`<div class="bk-kill"><b>Cancel this booking?</b><span>Your table goes to someone else.</span><div class="two"><button class="btn warn" data-a="gpcancel">Yes, cancel</button><button class="btn ghost" data-a="gpkeep">Keep it</button></div></div>`:`<button class="linkbtn" data-a="gpkill">Can't make it? Cancel booking</button>`):''}</div>`}

/* A redraw keeps the night strip where the guest left it, and the keyboard on the button they pressed. */
const _bkRender=render;
render=()=>{const strip=$('#bknights')?.scrollLeft||0,on=document.activeElement?.closest?.('.bk')&&document.activeElement.dataset?.a?{...document.activeElement.dataset}:null;
  _bkRender();
  const n=$('#bknights');if(n&&strip)n.scrollLeft=strip;
  if(on)[...document.querySelectorAll(`.bk [data-a="${on.a}"]`)].find(b=>b.dataset.v===on.v)?.focus({preventScroll:true})};

/* ---------- buttons ---------- */
const gpFix=(...ks)=>{ks.forEach(k=>delete S.gp.errs[k]);S.gp.err=''};
Object.assign(ACT,{
gpday:v=>{S.gp.day=+v;S.gp.slot=null;S.gp.table=null;S.gp.wl=null;render()},
gpmonth:v=>{const n=$('#bknights'),b=n?.children[+v];if(b)n.scrollTo({left:b.offsetLeft-n.offsetLeft,behavior:matchMedia('(prefers-reduced-motion:reduce)').matches?'auto':'smooth'})},
gpmore:v=>{S.gp.others[+v].more=true;render();document.querySelector(`[data-gpo="${v}:email"]`)?.focus()},
gpprev:()=>{S.gp.err='';S.gp.errs={};S.gp.w=Math.max(0,S.gp.w-1);render();toTop()},
gpnext:()=>{const gp=S.gp;gp.err='';gp.errs=stepErrs(wsteps()[gp.w].k);const ok=!Object.keys(gp.errs).length;if(ok)gp.w++;render();ok?toTop():toFirstErr()},
gpslot:v=>{S.gp.slot=v;gMenuTrim(S.gp);gpFix('slot','menus');render()},
gpset:v=>{const gp=S.gp;gp.party=Math.max(1,Math.min(20,+v));
  const s=pubSlot(gp.slot);if(s&&s.placesLeft!=null&&s.placesLeft<gp.party)gp.slot=null;
  if(gp.table&&pubEL(gp.table)?.seats<gp.party)gp.table=null;gMenuTrim(gp);render()},
gpparty:v=>ACT.gpset(S.gp.party+ +v),
gparea:v=>{const gp=S.gp;gp.area=v;if(gp.table&&pubEL(gp.table)?.zone!==v)gp.table=null;render()},
gptable:v=>{const gp=S.gp,t=pubEL(v);if(t.seats<gp.party){toast(`Table ${t.name} has ${t.seats} seats. Pick a bigger one or fewer guests.`);return}gp.table=gp.table===v?null:v;if(gp.table&&t.zone)gp.area=t.zone;gpFix('table');render()},
gpsubmit:async()=>{const gp=S.gp,f=gp.f;if(gp.busy)return;gp.busy=true;gp.err='';render();
  const has=k=>PUB.info.fields[k]!=='off',P=o=>({name:o.name.trim(),...(o.phone.trim()?{phone:o.phone.trim()}:{}),...(has('email')&&/^\S+@\S+\.\S+$/.test(o.email.trim())?{email:o.email.trim()}:{}),...(has('instagram')&&o.ig.trim()?{instagram:o.ig.trim().replace(/^@/,'')}:{}),...(has('gender')&&o.gender?{gender:o.gender.toLowerCase()}:{})});
  try{const r=await pubPost(`/venues/${PUB.slug}/bookings`,{...(REF()?{ref:REF()}:{}),...(SRCQ()?{src:SRCQ()}:{}),date:PDAYS[gp.day][3],slotId:gp.slot,...(gp.area?{zoneId:gp.area}:{}),...(gp.table?{tableId:gp.table}:{}),partySize:gp.party,...gMenuBody(pubSlot(gp.slot),gp),...(f.note.trim()?{note:f.note.trim()}:{}),
      booker:{...P(f),whatsappOptIn:!!f.consent,emailOptIn:!!f.consent},guests:PUB.info.askNames?gp.others.map(P):[]});
    gp.code=r.code;gp.step='status';gp.busy=false;PUB.days={};
    if(GUEST)history.replaceState(null,'','/b/'+r.code);
    await loadStatus();if(!GUEST)await refresh();toTop();
    if(!GUEST)toast(r.status==='in_review'?'Request is in review. Accept or decline it here or under Bookings.':'Accepted. Check the booking page.')}
  catch(e){gp.busy=false;gp.err=e.message;
    // The time or table went while they were typing: back to step one to pick again.
    if(e.code==='slot_full'||e.code==='table_taken'){PUB.days={};gp.w=0;if(e.code==='slot_full'){gp.slot=null;gp.errs={slot:e.message}}else{gp.table=null;gp.errs={table:e.message}}gp.err='';render();toFirstErr()}else render()}},
gppay:async()=>{const gp=S.gp;if(gp.busy)return;const w=window.open('','_blank');gp.busy=true;render();
  try{const r=await pubPost(`/bookings/${gp.code}/pay`);if(w)w.location=r.checkoutUrl;else location.href=r.checkoutUrl;toast('Finish paying in the new tab. This page updates by itself.')}catch(e){w&&w.close();toast(e.message)}
  gp.busy=false;render();clearTimeout(statusTimer);statusTimer=setTimeout(loadStatus,4000)},
gpreset:()=>{S.gp=newGP();if(GUEST){GUEST.kind='book';history.replaceState(null,'','/book/'+PUB.slug)}render();toTop()},
});
/* An error goes away as soon as its field is touched, without redrawing under the guest's fingers. */
['input','change'].forEach(t=>document.addEventListener(t,e=>{const k=e.target.dataset?.gp||e.target.dataset?.gpo;if(!k||!S?.gp?.errs?.[k])return;delete S.gp.errs[k];const b=e.target.closest('[data-bad]');if(b){b.removeAttribute('data-bad');b.querySelector('.bk-err')?.remove();b.querySelector('[aria-invalid]')?.removeAttribute('aria-invalid')}if(!Object.keys(S.gp.errs).length)document.querySelector('.bk-bar .err')?.remove()}));
