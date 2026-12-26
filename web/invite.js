/* The guest's reply to an invitation (/i/<token>). The WhatsApp buttons open /yes and /no, which answer straight away.
   Then: bringing someone? their number, and the QR codes go out. Uses lite.js. */
const [,,TOKEN,TAP]=location.pathname.split('/');
/** Email links only open the question: mail scanners follow every link, and must not answer for the guest. */
const MAIL=new URLSearchParams(location.search).has('m');
let D=null,busy=false,adding=false,edit=false,rows=[];
const page=$('#page'),url=`/public/invite/${encodeURIComponent(TOKEN)}`;
const W=(k,d)=>esc(D.texts?.[k]?.trim()||d);
const night=()=>new Date(D.event.startsAt).toLocaleDateString('en-GB',{weekday:'long',day:'numeric',month:'long',timeZone:D.venue.timezone});
const hour=()=>new Date(D.event.startsAt).toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit',timeZone:D.venue.timezone});
/** A seat at a host's table opens a pass; an event invitation, a ticket with its QR code. */
const SEAT=()=>D.kind==='table',QR=()=>SEAT()?'pass':'QR code';
const blank=()=>({name:'',phone:''});
const left=()=>D.plusMax-(edit?D.plus.length:0);

function art(){const img=D.media||D.event.posterUrl;return `<div class="art">${img?`<img src="${esc(img)}" alt="">`:`<div class="word" aria-hidden="true">${esc(D.event.title)}</div>`}</div>`}
function facts(){const v=D.venue;return `<div class="facts"><b>${esc(night())}, ${esc(hour())}</b><span>${v.mapUrl?`<a href="${esc(v.mapUrl)}" target="_blank" rel="noopener">${esc(v.name)}</a>`:esc(v.name)}${v.address?`, ${esc(v.address)}`:''}</span>${D.place?`<span>${esc(D.place)}</span>`:''}</div>`}
const q=(h,p,b='')=>`<section class="q"><h2>${h}</h2>${p?`<p>${p}</p>`:''}${b}</section>`;
const btn=(a,l,line,v='')=>`<button class="btn ${line?'line':''}" data-a="${a}" data-v="${v}" ${busy?'disabled':''}>${l}</button>`;

function ask(){const no=MAIL&&TAP==='no',by=D.closesAt?`Please reply by ${esc(new Date(D.closesAt).toLocaleString('en-GB',{weekday:'short',day:'numeric',month:'short',hour:'numeric',minute:'2-digit',hour12:true,timeZone:D.venue.timezone}))}.`:'';
  return q(W('ask','Are you coming?'),by,`<div class="two">${btn('yes','Attending',no)}${btn('no','Not attending',!no)}</div>`)}
function form(){const many=D.plusMax>1;return `<form id="pf" class="who2" novalidate>${rows.map((r,i)=>`<div class="p1">${rows.length>1?`<h3>Guest ${i+1}<button type="button" class="lnk" data-a="less" data-v="${i}">Remove</button></h3>`:''}
  ${D.askName?`<label class="fld">Their name<input id="n${i}" data-r="${i}:name" value="${esc(r.name)}" maxlength="80" autocomplete="off"></label>`:''}
  <label class="fld">Their WhatsApp number<input id="t${i}" data-r="${i}:phone" type="tel" inputmode="tel" value="${esc(r.phone)}" placeholder="010 1234 5678" autocomplete="off"><small>${i?'':`We send their ${QR()} to this number. `}Outside Egypt, start with + and the country code.</small></label></div>`).join('')}
  ${rows.length<left()?`<button type="button" class="more" data-a="more">${ic('plus')}Add another person</button>`:''}
  <div class="two" style="margin-top:0"><button class="btn" ${busy?'disabled':''}>${busy?'Sending':edit?`Send their ${QR()}`:many&&rows.length>1?`Send the ${SEAT()?'passes':'QR codes'}`:`Send our ${SEAT()?'passes':'QR codes'}`}</button>${btn('back','Back',true)}</div></form>`}
function plus(){const n=D.plusMax;
  return adding?q(n>1?'Who is coming with you?':'Who is your +1?','',form())
  :q(W('plus',n>1?`Are you bringing anyone? You can bring up to ${n}.`:'Are you bringing a +1?'),'',`<div class="two">${btn('bring','Yes')}${btn('alone','No, just me',true)}</div>`)}
function done(){if(adding)return plus();const to=D.sentTo,sent=SEAT()?'Pass':'QR code',mine=to.phone?`${sent} sent to ${esc(to.phone)}`:to.email?`${sent} sent to your email`:'';
  return q(W('yes',`See you there${D.name?`, ${esc(D.name)}`:''}.`),SEAT()?`${D.place?`You sit at <b>${esc(D.place.replace(/^T/,'t'))}</b>. `:''}${D.plus.length?'Each of you has your own pass for the door.':'Show your pass at the door.'}`:D.entry==='nfc'?'Your tickets are on their way.':D.plus.length?'Each of you has your own QR code for the door.':'Show your QR code at the door.',
  `<ul class="list"><li><div><b>${esc(D.name||'You')}</b><small>${D.entry==='nfc'?mine.replace('QR code','Ticket'):mine}</small></div>${D.ticketUrl?`<a class="btn sm" href="${esc(D.ticketUrl)}" style="text-decoration:none">Open ${SEAT()?'pass':'ticket'}</a>`:''}</li>
  ${D.plus.map(p=>`<li><div><b>${esc(p.name)}</b><small>${p.table?`Table ${esc(p.table)}. `:''}${D.entry==='nfc'?'Ticket':sent} sent to ${esc(p.phone)}</small></div>${D.open&&!p.in?`<button class="lnk" data-a="drop" data-v="${p.id}">Remove</button>`:''}</li>`).join('')}</ul>
  ${D.open?`<div class="two">${D.plus.length<D.plusMax?btn('add',D.plus.length?'Add another person':'Add a +1',true):''}</div><button class="lnk" data-a="cant">I can't come any more</button>`:''}`)}
const VIEWS={ask,plus,done,
  no:()=>q(W('no','Thanks for letting us know.'),'We are sorry to miss you.',D.open?`<div class="two">${btn('yes','I can come after all',true)}</div>`:''),
  closed:()=>q('Replies are closed.',`Please contact ${esc(D.venue.name)} if you would like to come.`),
  cancelled:()=>q('This invitation is no longer active.',`Please contact ${esc(D.venue.name)} if you think this is a mistake.`),
  over:()=>q('This event is over.','')};
function paint(){put(page,`${art()}<main class="main"><h1>${D.name&&['ask','plus'].includes(D.state)?`${esc(D.name)}, you're invited to ${esc(D.event.title)}`:esc(D.event.title)}</h1>${facts()}${D.note&&D.state==='ask'?`<p class="say">${esc(D.note)}</p>`:''}${VIEWS[D.state]()}<p class="foot">Powered by XTRA</p></main>`,true)}

async function answer(body){if(busy)return false;busy=true;if(D)paint();
  try{D=await call('POST',url+'/answer',body);busy=false;adding=edit=false;rows=[];hush();paint();$('.q')?.scrollIntoView({block:'nearest',behavior:calm()?'auto':'smooth'});return true}
  catch(x){busy=false;toast(x.message);paint();return false}}
const kept=()=>D.plus.map(p=>({id:p.id}));
const ask2=(t,p,a,l,v='')=>openSheet(`${sheetHead(t)}<div class="sc" style="padding:0 var(--gut) 24px"><p class="mute">${p}</p><div class="two">${btn(a,l,false,v)}</div></div>`,t);
const ACT={close:closeSheet,yes:()=>answer({answer:'yes'}),no:()=>answer({answer:'no'}),alone:()=>answer({answer:'yes',plus:[]}),
  bring:()=>{adding=true;rows=[blank()];paint();$(D.askName?'#n0':'#t0')?.focus()},add:()=>{edit=true;ACT.bring()},
  back:()=>{adding=edit=false;rows=[];paint()},more:()=>{rows.push(blank());paint();$(D.askName?`#n${rows.length-1}`:`#t${rows.length-1}`)?.focus()},less:v=>{rows.splice(+v,1);paint()},
  drop:v=>{const p=D.plus.find(x=>x.id===v);ask2(`Remove ${esc(p.name)}?`,`Their ${QR()} stops working at the door.`,'dropok','Remove',v)},
  dropok:v=>{const plus=D.plus.filter(p=>p.id!==v).map(p=>({id:p.id}));closeSheet();answer({answer:'yes',plus})},
  cant:()=>ask2('Not coming any more?',`${D.plus.length?`All your ${SEAT()?'passes':'QR codes'} stop`:`Your ${QR()} stops`} working and your place goes to someone else.`,'cantok','I can\'t come'),
  cantok:()=>{closeSheet();answer({answer:'no'})}};
document.addEventListener('click',e=>{const b=e.target.closest('[data-a]');if(b&&!b.disabled)ACT[b.dataset.a]?.(b.dataset.v)});
document.addEventListener('input',e=>{const k=e.target.dataset?.r;if(k){const [i,f]=k.split(':');rows[+i][f]=e.target.value}});
document.addEventListener('submit',e=>{if(e.target.id!=='pf')return;e.preventDefault();
  for(const [i,r] of rows.entries()){if(D.askName&&!r.name.trim()){toast('Type their name');return $(`#n${i}`).focus()}if(r.phone.replace(/\D/g,'').length<8){toast('Type their WhatsApp number');return $(`#t${i}`).focus()}}
  answer({answer:'yes',plus:[...(edit?kept():[]),...rows.map(r=>({phone:r.phone,...(r.name.trim()?{name:r.name.trim()}:{})}))]})});

(async()=>{try{
  D=await call('GET',url);paintBrand(D.event.color||D.venue.color);document.title=`${D.event.title} · ${D.venue.name}`;
  const go=!MAIL&&D.open&&['yes','no'].includes(TAP);
  // The tap in WhatsApp is the answer. Saying no after the QR is out asks once more.
  if(go&&D.state==='ask'||go&&D.state==='no'&&TAP==='yes')await answer({answer:TAP});else paint();
  if(go&&['plus','done'].includes(D.state)&&TAP==='no')ACT.cant();
  if(TAP&&!MAIL)history.replaceState(history.state,'',`/i/${TOKEN}`);
}catch(x){page.innerHTML=`<div class="wait"><h1>${x.offline?'No connection':'This invitation does not open'}</h1><p>${esc(x.offline?x.message:'Check the link in your message, or contact the venue.')}</p></div>`}})();
