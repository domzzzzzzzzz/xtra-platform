/* XTRA invites, the two tabs next to the guest list:
   Replies: ask guests Attending / Not attending first, then their +1 and its number, in the venue's own words.
   QR design: the venue's own picture with the QR, the name and the ticket type placed on it by hand.
   Also the reply sheet, for guests who answer by phone. Loaded after invites.js. */

const RV={tab:'list',sel:'qr',d:null,ev:null,reply:null,busy:false};
const RSVP0={on:false,plusMax:1,askName:false,closesAt:null,texts:{},chat:{}};
const rsvpOf=e=>({...RSVP0,...(e?.raw?.rsvp||{}),texts:{...(e?.raw?.rsvp?.texts||{})},chat:{...(e?.raw?.rsvp?.chat||{})}});
const asks=e=>!!e?.raw?.rsvp?.on;
const waWaits=e=>asks(e)&&e.raw.rsvpWhatsapp===false;
const RWORDS=[['ask','The question','Are you coming?'],['plus','The +1 question','Are you bringing a +1?'],['yes','After Attending','See you there.'],['no','After Not attending','Thanks for letting us know.']];

/** What we write in the WhatsApp chat unless the venue writes its own. Same words as src/modules/rsvp-words.ts. */
const CWORDS=[['plus','After Attending','You\'re all set, {first}! Your place is confirmed.\n\nDo you have a plus one?'],
  ['number','After Yes','Please send your guest\'s WhatsApp number, for example 010 1234 5678. You can also share their contact here.'],
  ['pass','With the QR code','Your invitation to *{event}* is confirmed.\n\nThis is your personal pass for {place}. Please show it at the door when you arrive.\n\n{date}\n{venue}\n\nEvent pass: {link}\n\nWe look forward to welcoming you.'],
  ['no','After Not attending','Thank you for letting us know, {first}. We are sorry to miss you.']];
const CVARS=[['first','Guest name'],['event','Event'],['date','Date'],['venue','Venue'],['place','Ticket type'],['link','Pass link']];
const inChat=e=>!!e?.raw?.rsvpInChat;
/** WhatsApp's own marks: *bold*, _italic_. */
const waText=(t,e)=>{const v={first:'Sara',event:e.name,date:e.night.replace('Tonight · ',''),venue:VENUES[S.vi]?.name||'',place:invPlaces(e)[0]?.name||'VIP',link:location.host+'/t/8f2c…'};
  return esc(t.replace(/\{(\w+)\}/g,(a,k)=>k in v?v[k]:a)).replace(/\*([^*\n]+)\*/g,'<b>$1</b>').replace(/(^|\s)_([^_\n]+)_(?=\s|$)/gm,'$1<i>$2</i>').replace(/\n/g,'<br>')};

/** The first time a venue switches it on, the QR goes as a picture in the chat; after that their own choice stays. */
function rsvpSave(e,patch,msg){const fresh=!e.raw.rsvp;e.raw.rsvp={...rsvpOf(e),...patch};const body={rsvp:e.raw.rsvp};if(patch.on&&fresh&&e.qrDelivery==='link'){body.qrDelivery='qr';e.qrDelivery='qr'}
  render();return act(()=>PATCH(vurl(`/events/${e.id}`),body),msg||'Saved')}

const invTabs=e=>`<div class="seg rvtabs" role="tablist">${[['list','Guests'],['reply','Replies'],['design','QR design']].map(([k,l])=>`<button role="tab" aria-selected="${RV.tab===k}" class="${RV.tab===k?'on':''}" data-a="rvtab" data-v="${k}">${l}</button>`).join('')}</div>`;
const rvRow=(t,p,ctl,cls='')=>`<div class="conn rvrow ${cls}"><div><h3>${t}</h3><div class="mute">${p}</div></div>${ctl}</div>`;
const rvTg=(on,a,l)=>`<button class="toggle ${on?'on':''}" data-a="${a}" role="switch" aria-checked="${on}" aria-label="${l}"></button>`;

/* ================= Replies ================= */
function vReplies(e){const r=rsvpOf(e),at=r.closesAt;
  const how={link:inChat(e)?'The pass message with a link, without the picture.':'A link that opens only with the guest\'s WhatsApp number.',qr:'The QR code as a picture in the WhatsApp chat.',both:'The link and the QR picture.'}[e.qrDelivery];
  return `<div class="rvgrid"><div class="bigbox">
    ${rvRow('Ask guests to reply first',r.on?'On. New invitations have two buttons: Attending and Not attending. The QR code goes out after a guest says yes.':'Off. Every guest gets their QR code with the invitation.',rvTg(r.on,'rvon','Ask guests to reply first'))}
    ${waWaits(e)?'<p class="rvwait"><b>By email for now.</b> WhatsApp still has to approve the message with the two buttons.</p>':''}
    ${r.on?`${rvRow('+1s',r.plusMax?`After Attending we ask if they bring someone and take the number. Each +1 gets their own QR code on that number.`:'Off. Each invitation is for one person.',`<div class="seg">${[0,1,2,3,4,5].map(n=>`<button class="${r.plusMax===n?'on':''}" data-a="rvmax" data-v="${n}" aria-label="${n?`Up to ${n}`:'No +1'}">${n||'None'}</button>`).join('')}</div>`,'wrap')}
    ${r.plusMax?rvRow('Ask for the +1\'s name',r.askName?'On. The door sees their name.':'Off. Only the number. The door sees "Guest of Sara".',rvTg(r.askName,'rvname','Ask for the name of the +1')):''}
    ${rvRow('Reply by',at?'After this the page says replies are closed.':'No limit. Guests can reply until the event starts.',`<div class="rvby"><input type="date" data-rvby="d" value="${at?tzYmd(at):''}" aria-label="Last day to reply"><input type="time" data-rvby="t" value="${at?tzHm(at):''}" aria-label="Last hour to reply">${at?'<button class="chip" data-a="rvnoby">Clear</button>':''}</div>`,'wrap')}
    ${e.entry==='nfc'?'':rvRow('How the QR code arrives',how,`<div class="seg">${[['link','Link'],['qr','QR in chat'],['both','Both']].map(([k,l])=>`<button class="${e.qrDelivery===k?'on':''}" data-a="evqr" data-v="${e.id}:${k}">${l}</button>`).join('')}</div>`,'wrap')}
    ${inChat(e)?'':'<p class="rvwait"><b>Guests answer on a page for now.</b> Once an XTRA admin connects WhatsApp replies, they answer inside the chat with the messages below.</p>'}
    <div class="rvwords"><h3>Messages in the chat</h3><p class="mute">Write your own, or leave them as they are. *Stars* make text bold.</p>${CWORDS.filter(([k])=>r.plusMax||(k!=='plus'&&k!=='number')).map(([k,l,d])=>`<div class="rvmsg"><label class="f">${l}<textarea data-rvc="${k}" maxlength="800" rows="${Math.min(12,(r.chat[k]||d).split('\n').length+1)}">${esc(r.chat[k]||d)}</textarea></label><div class="rvvars">${CVARS.filter(([v])=>k==='pass'||(v!=='place'&&v!=='link')).map(([v,n])=>`<button class="chip" data-a="rvvar" data-v="${k}:${v}">${n}</button>`).join('')}${r.chat[k]?`<button class="linkbtn" data-a="rvours" data-v="${k}">Use the standard text</button>`:''}</div></div>`).join('')}</div>
    <details class="rvpage"><summary>Reply page for email invitations</summary><div class="rvwords"><p class="mute">Guests invited by email answer on a page. Leave one empty to use ours.</p>${RWORDS.filter(([k])=>k!=='plus'||r.plusMax).map(([k,l,d])=>`<label class="f">${l}<input data-rvw="${k}" maxlength="200" value="${esc(r.texts[k]||'')}" placeholder="${esc(d)}" autocomplete="off"></label>`).join('')}</div></details>`:''}</div>
    ${r.on?`<div class="rvflow" aria-hidden="true">${rvFlow(e,r)}</div>`:''}</div>`}
/** The approved invitation, as WhatsApp shows it. */
const chatInvite=(e,first,note)=>{const at=new Date(e.startsAt).toLocaleTimeString('en-GB',{timeZone:'Africa/Cairo',hour:'numeric',minute:'2-digit',hour12:true}),V=VENUES[S.vi];
  return waText(`Dear \u0001,\n\n*{venue}* reserved a place for you at *{event}*.\n\nWhen: {date}, ${at}\nWhere: \u0002\n\n\u0003\n\nPlease let us know if you are attending.`,e).replace('\u0001',()=>esc(first)).replace('\u0002',()=>esc(V?.raw?.address||V?.address||V?.name||'')).replace('\u0003',()=>esc((note||'').trim().replace(/\s*\n+\s*/g,' ')||'We would love to see you there.'))};
/** The whole chat as the guest sees it, with the venue's messages in place. */
function rvFlow(e,r){const w=k=>waText(r.chat[k]||CWORDS.find(x=>x[0]===k)[2],e),bot=(h,b=[])=>`<div class="wab">${h}${b.map(x=>`<span class="wabtn">${x}</span>`).join('')}</div>`,me=t=>`<div class="wame">${t}</div>`;
  const pic=e.poster?`<img src="${esc(e.poster)}" alt="">`:'';
  return `<div class="wapv rvchat"><small>What the guest sees</small>
  ${bot(`${pic}<p>${chatInvite(e,'Sara')}</p>`,['Attending','Not attending'])}${me('Attending')}
  ${r.plusMax?`${bot(`<p>${w('plus')}</p>`,['Yes','No'])}${me('Yes')}${bot(`<p>${w('number')}</p>`)}${me('010 9876 5432')}${r.askName?bot('<p>What is their name?</p>')+me('Omar Nabil'):''}`:''}
  ${bot(`${e.entry==='nfc'||e.qrDelivery==='link'?'':qrShot(e,'Sara Hassan')}<p>${w('pass')}</p>`)}${r.plusMax?`<p class="rvnote">The +1 gets their own QR code on their number.</p>`:''}</div>`}
const qrShot=(e,name)=>{const d=e.raw.ticketDesign;return d?dzArt(d,{name,type:invPlaces(e)[0]?.name||'VIP'}):`<div class="rvqr">${qrSVG('XTRA sample')}</div>`};

/* ================= QR design ================= */
const DZMIN=.2;
/** The picture with everything on it. Sizes are shares of its width, the same numbers the server draws with. */
function dzArt(d,s,on=''){const at=t=>`left:${t.x*100}%;top:${t.y*100}%`,cls=k=>`dz ${k}${on===k?' on':''}`,bind=k=>on?`data-dz="${k}" tabindex="0" role="button" aria-label="Move the ${{qr:'QR code',name:'guest name',type:'ticket type'}[k]}"`:'';
  const tx=k=>d[k].on?`<span class="${cls(k)}" ${bind(k)} style="${at(d[k])};font-size:${d[k].size*100}cqw;color:${d[k].color}">${esc(s[k])}</span>`:'';
  return `<div class="dzart"><img src="${esc(d.image)}" alt="" draggable="false"><span class="${cls('qr')}" ${bind('qr')} style="${at(d.qr)};width:${d.qr.size*100}%">${qrSVG('XTRA sample')}</span>${tx('type')}${tx('name')}</div>`}
const dzDraft=e=>{if(RV.ev!==e.id){RV.ev=e.id;RV.d=e.raw.ticketDesign?JSON.parse(JSON.stringify(e.raw.ticketDesign)):null;RV.sel='qr'}return RV.d};
const ownPic=u=>/^\/media\/[0-9a-f-]{36}$/.test(u||'');
function vDesign(e){const d=dzDraft(e),up=l=>`<label class="btn ${d?'ghost sm':''}" style="cursor:pointer">${RV.busy?'Uploading…':l}<input type="file" data-dzfile="1" accept="image/jpeg,image/png,image/webp" hidden ${RV.busy?'disabled':''}></label>`;
  if(e.entry==='nfc')return `<div class="bigbox"><h3>This event has no QR codes</h3><p class="mute" style="margin:6px 0 0">Guests get in by NFC. Change that on the event page, under Entry at the door.</p></div>`;
  if(!d)return `<div class="bigbox dzempty"><div class="rvqr">${qrSVG('XTRA sample')}</div><div><h3>Guests get a plain QR code now</h3><p class="mute">Put it on your own picture instead. Upload the invitation you designed, then drag the QR code to its place. Portrait pictures look best on a phone.</p><div class="logorow" style="margin:0">${up('Upload a picture')}${ownPic(e.poster)?'<button class="btn ghost" data-a="dzposter">Use the event cover</button>':''}</div></div></div>`;
  const T={qr:'QR code',name:'Guest name',type:'Ticket type'},s=d[RV.sel],text=RV.sel!=='qr',dirty=JSON.stringify(d)!==JSON.stringify(e.raw.ticketDesign||null);
  return `<div class="dzgrid"><div class="dzstage" id="dzstage">${dzArt(d,{name:'Sara Hassan',type:invPlaces(e)[0]?.name||'VIP'},RV.sel)}</div>
  <div class="bigbox dzside"><div><h3>Place each part</h3><p class="mute">Drag it on the picture, or pick it here and use the arrow keys.</p></div>
    <div class="seg">${Object.entries(T).map(([k,l])=>`<button class="${RV.sel===k?'on':''}" data-a="dzsel" data-v="${k}">${l}</button>`).join('')}</div>
    ${text?`<div class="conn" style="border:0;padding:0"><b>Show the ${T[RV.sel].toLowerCase()}</b>${rvTg(s.on,'dzshow','Show the '+T[RV.sel].toLowerCase())}</div>`:''}
    ${!text||s.on?`<label class="f">Size<input type="range" data-dzsize="1" min="${text?.02:DZMIN}" max="${text?.15:.9}" step="0.005" value="${s.size}"></label>`:''}
    ${text&&s.on?`<label class="f">Colour<input type="color" data-dzcol="1" value="${s.color}"></label>`:''}
    ${!text?'<p class="hint" style="margin:0">The white edge stays, so every scanner can read it.</p>':''}
    <div class="dzacts"><button class="btn" data-a="dzsave" ${dirty&&!RV.busy?'':'disabled'}>${dirty?'Save design':'Saved'}</button>${up('Change picture')}<button class="btn ghost sm" data-a="dzoff">Back to a plain QR</button></div>
    ${e.qrDelivery==='link'?`<p class="rvwait">Guests get a link for this event, so they see this picture after they open it. <button class="linkbtn" data-a="evqr" data-v="${e.id}:qr">Send it in the chat</button></p>`:''}</div></div>`}

/** White or black text, whichever reads better on that part of the picture. */
function dzInk(img,x,y){try{const c=document.createElement('canvas');c.width=c.height=40;const g=c.getContext('2d');g.drawImage(img,0,0,40,40);const p=g.getImageData(Math.max(0,Math.min(28,x*40-6)),Math.max(0,Math.min(36,y*40-2)),12,4).data;let l=0;for(let i=0;i<p.length;i+=4)l+=.2126*p[i]+.7152*p[i+1]+.0722*p[i+2];return l/(p.length/4)>140?'#111114':'#ffffff'}catch(_){return '#ffffff'}}
async function dzStart(url){const img=await new Promise((ok,no)=>{const i=new Image();i.onload=()=>ok(i);i.onerror=()=>no(new Error('That picture did not open'));i.src=url});
  if(RV.d){RV.d.image=url;return}
  const wide=img.height/img.width<.9,q=wide?{x:.82,y:.4,size:.26}:{x:.5,y:.66,size:.46},t=wide?[.82,.78,.9]:[.5,.88,.94];
  RV.d={image:url,qr:q,name:{on:true,x:t[0],y:t[1],size:wide?.034:.056,color:dzInk(img,t[0],t[1])},type:{on:false,x:t[0],y:t[2],size:wide?.024:.036,color:dzInk(img,t[0],t[2])}}}
const clamp01=v=>Math.round(Math.max(0,Math.min(1,v))*1000)/1000;
/** Keeps a part fully on the picture, like the server does. */
function dzMove(k,x,y){const el=document.querySelector(`#dzstage [data-dz="${k}"]`),box=document.querySelector('#dzstage .dzart');if(!el||!box)return;
  const w=el.offsetWidth/2/box.offsetWidth,h=el.offsetHeight/2/box.offsetHeight,in1=(v,m)=>m>=.5?.5:clamp01(Math.max(m,Math.min(1-m,v)));
  RV.d[k].x=in1(x,w);RV.d[k].y=in1(y,h);el.style.left=RV.d[k].x*100+'%';el.style.top=RV.d[k].y*100+'%'}
let dzDrag=null;
document.addEventListener('pointerdown',ev=>{const el=ev.target.closest?.('#dzstage [data-dz]');if(!el||!RV.d)return;ev.preventDefault();const k=el.dataset.dz,box=el.closest('.dzart').getBoundingClientRect(),s=RV.d[k];
  dzDrag={k,box,dx:s.x-(ev.clientX-box.left)/box.width,dy:s.y-(ev.clientY-box.top)/box.height,was:RV.sel};document.querySelectorAll('#dzstage .dz').forEach(x=>x.classList.toggle('on',x===el));RV.sel=k});
document.addEventListener('pointermove',ev=>{if(!dzDrag)return;const {k,box,dx,dy}=dzDrag;dzMove(k,(ev.clientX-box.left)/box.width+dx,(ev.clientY-box.top)/box.height+dy)});
['pointerup','pointercancel'].forEach(t=>document.addEventListener(t,()=>{if(!dzDrag)return;dzDrag=null;render()}));
document.addEventListener('keydown',ev=>{const el=ev.target.closest?.('#dzstage [data-dz]');const v={ArrowLeft:[-1,0],ArrowRight:[1,0],ArrowUp:[0,-1],ArrowDown:[0,1]}[ev.key];if(!el||!v||!RV.d)return;ev.preventDefault();const k=el.dataset.dz,s=RV.d[k];RV.sel=k;dzMove(k,s.x+v[0]*.01,s.y+v[1]*.01);render();document.querySelector(`#dzstage [data-dz="${k}"]`)?.focus()});
async function dzUpload(file){RV.busy=true;render();try{await dzStart(await upImage(file,1600))}catch(x){toast(x.message)}RV.busy=false;render()}

/* ================= replies in the guest list ================= */
const declined=x=>x.rsvp==='no';
const RFILT={waiting:x=>x.status==='active'&&x.rsvp==='pending',yes:x=>x.status==='active'&&x.rsvp==='yes',no:declined};
function replyPill(x){if(!x.rsvp)return '<span class="mute">Not asked</span>';if(x.status==='cancelled'&&!declined(x))return '<span class="mute">–</span>';
  return `<button class="pill rvp ${{yes:'read',no:'failed'}[x.rsvp]||''}" data-a="rvopen" data-v="${x.id}">${{pending:'No reply yet',yes:'Attending'+(x.plus.length?` +${x.plus.length}`:''),no:'Not attending'}[x.rsvp]}</button>`}
function replySheet(){const R=RV.reply,x=S.invites?.[R.ev]?.find(i=>i.id===R.id),e=EVL(R.ev);if(!x||!e)return ['Reply','<div class="empty">Invitation not found.</div>'];
  const rows=R.plus.map((p,i)=>`<div class="conn"><div><b>${esc(p.name||'Guest')}</b><div class="mute num" style="font-size:14px">${esc(fmtPhone(p.phone))}${p.id?'':' · new'}</div></div>${p.checkedIn?'<span class="pill read">Came</span>':`<button class="chip" data-a="rvless" data-v="${i}">Remove</button>`}</div>`).join('');
  return [`Reply from ${esc(x.name||'guest')}`,`<form id="rvform" class="stack" style="margin-top:0"><p class="mute" style="margin:0;font-size:14px">${x.rsvp==='pending'?'No reply yet. If they told you by phone, answer for them here.':x.rsvpAt?`${x.rsvp==='yes'?'Said yes':'Said no'} ${esc(when(x.rsvpAt))}.`:''}</p>
    <div class="seg" style="align-self:flex-start">${[['yes','Attending'],['no','Not attending']].map(([k,l])=>`<button type="button" class="${R.answer===k?'on':''}" data-a="rvans" data-v="${k}">${l}</button>`).join('')}</div>
    ${R.answer==='yes'?`<div><h3>Coming with them</h3>${rows||'<p class="mute" style="margin:4px 0 0;font-size:14px">Nobody yet.</p>'}</div>
    <div class="two"><label class="f">+1's name<input data-rvn="name" value="${esc(R.name)}" maxlength="80" autocomplete="off" placeholder="Optional"></label><label class="f">+1's WhatsApp number<input data-rvn="phone" type="tel" value="${esc(R.phone)}" autocomplete="off" placeholder="010 1234 5678"></label></div>
    <button type="button" class="btn ghost sm" style="align-self:flex-start" data-a="rvplus">Add this +1</button>`:'<p class="hint" style="margin:0">Their place goes back, and any QR code they have stops working.</p>'}
    <button class="btn" type="submit" ${R.busy||!R.answer?'disabled':''}>${R.busy?'Saving…':R.answer==='yes'?(x.rsvp==='yes'?'Save':'Save and send the QR codes'):'Save'}</button></form>`]}
const rvPaint=()=>openSheet({k:'reply'},true);
function rvTake(){const R=RV.reply,p=sheetPhone(R.phone);if(p.empty)return true;if(!p.ok){toast('Check the +1\'s number');return false}R.plus.push({name:R.name.trim(),phone:p.v});R.name=R.phone='';return true}

Object.assign(ACT,{
  rvtab:v=>{RV.tab=v;render()},
  rvon:()=>{const e=invEv(),on=!asks(e);rsvpSave(e,{on},on?'New invitations now ask for a reply first':'Guests get their QR code with the invitation')},
  rvmax:v=>rsvpSave(invEv(),{plusMax:+v},+v?`Guests can bring up to ${v}`:'Each invitation is for one person'),
  rvname:()=>{const e=invEv();rsvpSave(e,{askName:!rsvpOf(e).askName})},
  rvours:k=>{const e=invEv(),c={...rsvpOf(e).chat};delete c[k];rsvpSave(e,{chat:c},'Back to the standard text')},
  rvvar:v=>{const [k,n]=v.split(':'),t=$(`[data-rvc="${k}"]`);if(document.activeElement!==t)t.setSelectionRange(t.value.length,t.value.length);t.setRangeText(`{${n}}`,t.selectionStart,t.selectionEnd,'end');t.focus();t.dispatchEvent(new Event('change',{bubbles:true}))},
  rvnoby:()=>rsvpSave(invEv(),{closesAt:null},'No reply limit'),
  rvremind:async()=>{INV.busy=true;render();await act(()=>POST(vurl(`/events/${INV.ev}/invites/remind`),{}),r=>r.sent?`Asking ${r.sent} again`:'Nobody to ask',{reload:false});INV.busy=false;await loadInvites(INV.ev)},
  rvopen:v=>{const x=S.invites?.[INV.ev]?.find(i=>i.id===v);if(!x)return;RV.reply={ev:INV.ev,id:v,answer:x.rsvp==='pending'?'':x.rsvp,plus:x.plus.map(p=>({...p})),name:'',phone:'',busy:false};openSheet({k:'reply'})},
  rvans:v=>{RV.reply.answer=v;rvPaint()},rvless:v=>{RV.reply.plus.splice(+v,1);rvPaint()},
  rvplus:()=>{if(!RV.reply.phone.trim())return toast('Type the +1\'s WhatsApp number');if(rvTake())rvPaint()},
  dzsel:v=>{RV.sel=v;render()},dzshow:()=>{const t=RV.d[RV.sel];t.on=!t.on;render()},
  dzposter:async()=>{try{await dzStart(invEv().poster)}catch(x){toast(x.message)}render()},
  dzsave:async()=>{const e=invEv();RV.busy=true;render();const r=await act(()=>PATCH(vurl(`/events/${e.id}`),{ticketDesign:RV.d}),'Design saved. New QR codes go out on it.');RV.busy=false;if(r)RV.ev=null;render()},
  dzoff:async()=>{const e=invEv();if(!e.raw.ticketDesign){RV.d=null;return render()}if(await act(()=>PATCH(vurl(`/events/${e.id}`),{ticketDesign:null}),'Back to a plain QR code'))RV.ev=null;render()},
});
document.addEventListener('change',ev=>{const el=ev.target;if(!S||VIEW!=='invites')return;const e=invEv();if(!e)return;
  if(el.dataset.rvw){const r=rsvpOf(e);rsvpSave(e,{texts:{...r.texts,[el.dataset.rvw]:el.value.trim()}})}
  if(el.dataset.rvc){const k=el.dataset.rvc,r=rsvpOf(e),c={...r.chat},v=el.value.trim();if(!v||v===CWORDS.find(x=>x[0]===k)[2])delete c[k];else c[k]=v;if((r.chat[k]||'')!==(c[k]||''))rsvpSave(e,{chat:c})}
  if(el.dataset.rvby){const d=$('[data-rvby="d"]').value,t=$('[data-rvby="t"]').value;if(!d)return;const at=cairoISO(d,hmMin(t||'23:59'));if(at!==rsvpOf(e).closesAt)rsvpSave(e,{closesAt:at},'Reply limit saved')}
  if(el.dataset.dzfile&&el.files[0])dzUpload(el.files[0]);
  if(el.dataset.dzsize||el.dataset.dzcol)render()});
document.addEventListener('input',ev=>{const el=ev.target;if(!S)return;if(el.dataset.rvn&&RV.reply)RV.reply[el.dataset.rvn]=el.value;
  const at=document.querySelector(`#dzstage [data-dz="${RV.sel}"]`);if(!at||!RV.d)return;
  if(el.dataset.dzsize){const v=+el.value,s=RV.d[RV.sel];s.size=v;if(RV.sel==='qr')at.style.width=v*100+'%';else at.style.fontSize=v*100+'cqw';dzMove(RV.sel,s.x,s.y)}
  if(el.dataset.dzcol){RV.d[RV.sel].color=el.value;at.style.color=el.value}});
document.addEventListener('submit',async ev=>{if(ev.target.id!=='rvform')return;ev.preventDefault();const R=RV.reply;if(R.busy||!R.answer||(R.answer==='yes'&&!rvTake()))return;R.busy=true;rvPaint();
  const plus=R.plus.map(p=>p.id?{id:p.id}:{phone:p.phone,...(p.name?{name:p.name}:{})});
  const r=await act(()=>POST(vurl(`/events/${R.ev}/invites/${R.id}/reply`),R.answer==='yes'?{answer:'yes',plus}:{answer:'no'}),R.answer==='yes'?'Saved. QR codes are on the way.':'Saved. Their place is free again.');
  R.busy=false;if(r){closeSheet();loadInvites(R.ev)}else rvPaint()});

/** Tapping a word keeps the place in the text where it goes. */
document.addEventListener('mousedown',x=>{if(x.target.closest('[data-a=rvvar]'))x.preventDefault()});

/* ================= WhatsApp replies (XTRA admin) ================= */
const WR={d:null,loading:false,busy:false,ask:false};
const wrLoad=()=>GET('/admin/whatsapp-replies').then(d=>{WR.d=d;if(VIEW==='admin'&&!S.sheet)render()}).catch(()=>{});
const wrHost=u=>{try{return new URL(u).host}catch(_){return u||''}};
/** Where guests' replies on our number go, and the one button that brings them here. */
function waReplyBox(){const d=WR.d;if(!d){if(!WR.loading){WR.loading=true;wrLoad().finally(()=>{WR.loading=false})}return ''}
  if(!d.ready)return '';
  const row=(t,p,c='')=>`<div class="conn rvrow wrap"><div><h3>${t}</h3><div class="mute">${p}</div></div>${c}</div>`,num=esc([d.name,d.number].filter(Boolean).join(' '));
  let body;
  if(d.error)body=row('WhatsApp replies',`Meta did not answer: ${esc(d.error)}`,'<button class="btn ghost sm" data-a="wrload">Try again</button>');
  else if(d.connected)body=row('WhatsApp replies are connected',`Guests who write to ${num} are answered here.${d.forwardTo?` Everything that is not about our invitations is passed on to ${esc(wrHost(d.forwardTo))}, as before.`:''}${d.lastReplyAt?` Last message ${esc(when(d.lastReplyAt))}.`:' No message has come in yet.'}`,`<button class="btn ghost sm" data-a="wroff" ${WR.busy?'disabled':''}>${WR.ask?'Tap again to disconnect':'Disconnect'}</button>`)
    +(d.relay&&!d.relay.ok?`<p class="rvwait"><b>${esc(wrHost(d.forwardTo))} did not accept the last message</b> (${esc(d.relay.note)}, ${esc(when(d.relay.at))}). Check that system, or disconnect.</p>`:'')
    +(d.template?'':'<p class="rvwait"><b>One step left.</b> The invitation with reply buttons is not switched on yet, so guests still answer on a page.</p>');
  else body=row('Answer invitations inside WhatsApp',d.now?`Replies to ${num} go to <b>${esc(wrHost(d.now))}</b> now. After you connect, they come here first, and everything that is not about our invitations is passed on to ${esc(wrHost(d.now))}.`:`Replies to ${num} go nowhere now. Connect them so guests can answer inside the chat.`,`<button class="btn sm" data-a="wron" ${WR.busy?'disabled':''}>${WR.busy?'Connecting…':'Connect replies'}</button>`)
    +(d.ownAddress?`<p class="rvwait">${esc(wrHost(d.now))} set this address for the number itself. If you disconnect later, they have to set it again.</p>`:'');
  return `<div class="bigbox wrbox">${body}</div>`}
Object.assign(ACT,{
  wrload:()=>{WR.d=null;render()},
  wron:async()=>{WR.busy=true;render();const r=await act(()=>POST('/admin/whatsapp-replies',{}),'WhatsApp replies are connected',{reload:false});WR.busy=false;if(r)WR.d=r;render()},
  wroff:async()=>{if(!WR.ask){WR.ask=true;render();return}WR.ask=false;WR.busy=true;render();const r=await act(()=>DEL('/admin/whatsapp-replies'),'Disconnected. Replies go where they went before.',{reload:false});WR.busy=false;if(r)WR.d=r;render()},
});
