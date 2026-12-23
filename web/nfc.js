/* NFC at the door: reading cards and wristbands with an Android phone (Web NFC) or any
   USB / Bluetooth reader that types what it reads, linking a card to a guest, and the
   per-event choice of QR, NFC or both. Loaded after app.js and host.js. */

const NX={ctl:null,last:'',lastAt:0,tag:null,evs:[],ev:null,q:'',list:null};
const nfcOn=()=>!!S&&S.events.some(e=>e.entry!=='qr'&&(e.status==='live'||e.status==='on sale'));
const webNfc=()=>'NDEFReader' in window;
const NFCICON=`<svg class="nfci" viewBox="0 0 48 48" fill="none" stroke="currentColor" stroke-width="4" stroke-linecap="round" aria-hidden="true"><path d="M13 17c3 4.500 3 9.500 0 14M21 12.500c5 7.500 5 15.500 0 23M29 8c7 10.500 7 21.500 0 32"/></svg>`;

/* ---------- reading ---------- */
/** One scan or tap, from any reader, while the Door screen is open. */
function doorRead(token){token=String(token||'').trim().split('/').pop();if(token.length<8)return;
  const now=Date.now();if(token===NX.last&&now-NX.lastAt<2500)return;NX.last=token;NX.lastAt=now;
  if(S.sheet?.res?.needsId||S.sheet?.away!==undefined){toast('Finish this guest first');return}
  if(S.sheet?.k==='scan'&&S.sheet.res?.reason==='tag_unlinked'&&NX.q){toast('Finish linking this one first');return}
  S.sheet={k:'scan'};navigator.vibrate?.(60);doScan(token)}
/** Android Chrome reads cards and wristbands itself. Must start from a tap on the screen. */
async function nfcStart(){if(inApp()||!webNfc()||NX.ctl||!nfcOn())return;
  const ctl=NX.ctl=new AbortController();
  try{const r=new NDEFReader();
    const got=ev=>{if(VIEW==='door'&&S?.sheet?.k==='scan'&&ev.serialNumber)doorRead(ev.serialNumber)};
    r.onreading=got;r.onreadingerror=()=>toast('Could not read it. Hold it still for a second.');
    await r.scan({signal:ctl.signal})}
  catch(e){NX.ctl=null;const h=$('#nfchint');if(h)h.textContent=e.name==='NotAllowedError'?'NFC is blocked for this site. Allow it in Chrome, then scan again.':'Turn on NFC in the phone settings, then scan again.'}}
function nfcStop(){NX.ctl?.abort();NX.ctl=null}
/** Under the camera: what this device can read. */
function nfcHint(){if(!nfcOn())return '';
  if(inApp()){const n=XtraReader.nfc();
    return `<div class="nfcline">${NFCICON}<span id="nfchint">${n==='on'?'Or hold their phone, card or wristband to the back of this phone':n==='off'?'NFC is off on this phone.':'This phone has no NFC. It reads QR only.'}</span>${n==='off'?'<button class="btn sm" data-a="nfcset">Turn on</button>':''}</div>`}
  return `<div class="nfcline">${NFCICON}<span id="nfchint">${webNfc()?'Or hold the card or wristband to the back of this phone':'This device reads QR only. For NFC use an Android phone with the XTRA Door app, or connect an NFC reader.'}</span></div>`}

/* Readers type the code very fast and press Enter. The physical key is used, so the keyboard language does not matter. */
const wedge={buf:'',at:0};
const US={Minus:['-','_'],Period:['.','>'],Slash:['/','?'],Semicolon:[';',':'],Space:[' ',' ']};
function keyChar(e){const c=e.code||'';let m;
  if(m=/^Key([A-Z])$/.exec(c))return e.shiftKey?m[1]:m[1].toLowerCase();
  if((m=/^Digit(\d)$/.exec(c))&&!e.shiftKey)return m[1];
  if(m=/^Numpad(\d)$/.exec(c))return m[1];
  if(US[c])return US[c][e.shiftKey?1:0];
  return e.key.length===1?e.key:''}
document.addEventListener('keydown',e=>{
  if(!S||!ME||VIEW!=='door'||e.ctrlKey||e.metaKey||e.altKey||e.target.id==='scancode')return;
  const now=performance.now(),fast=now-wedge.at<60;
  if(e.key==='Enter'){const t=wedge.buf;wedge.buf='';
    if(fast&&t.length>=8){e.preventDefault();e.stopImmediatePropagation();
      // Typed into a search box by the reader: take it out again.
      const i=e.target;if(i.tagName==='INPUT'&&i.id==='dsearch'){S.dsearch='';i.value=''}
      if(i.id==='nfcq'){NX.q='';i.value=''}
      doorRead(t)}
    return}
  const ch=keyChar(e);if(!ch)return;
  wedge.buf=(fast?wedge.buf:'')+ch;wedge.at=now},true);

/* ---------- XTRA Door, the Android app (android/) ----------
   The app shows this website and adds window.XtraReader. It calls xtraTap for everything held to the phone. */
const inApp=()=>!!window.XtraReader;
/** Gives the app the reader key of the signed-in venue, so it can read tickets in Google Wallet. */
async function readerSetup(){if(!inApp())return;XtraReader.clearReader();if(!CAN('door'))return;
  try{const {google:g}=await GET(vurl('/door/reader'));if(g)XtraReader.setReader(g.collectorId,g.keyVersion,g.key)}catch(_){}}
window.xtraTap=(what,value)=>{if(!S||!ME)return toast('Sign in first');
  if(!CAN('door'))return toast('Your account cannot check guests in');
  if(what==='read'){if(VIEW!=='door')ACT.go('door');return doorRead(value)}
  navigator.vibrate?.([60,60,60]);
  toast({unlock:'Ask them to unlock their phone and open the ticket, then tap again',again:'Could not read it. Hold both phones back to back for a second.',
    refused:'Google Wallet refused this reader. Use the QR or find them by name.',setup:'Phone taps are not set up yet. Use the QR or find them by name.'}[what]||'Tap again')};
window.xtraNfcState=()=>{if(S?.sheet?.k==='scan'&&!S.sheet.res){const h=$('#nfchint')?.parentElement;if(h)h.outerHTML=nfcHint()}};
window.xtraBack=()=>{if(S?.sheet){ACT.close();return true}if(S&&VIEW!=='door'&&CAN('door')){ACT.go('door');return true}return false};
ACT.nfcset=()=>XtraReader.nfcSettings();

const scan0=ACT.scan;
ACT.scan=()=>{NX.last='';scan0();nfcStart()};
const close0=ACT.close;
ACT.close=(...a)=>{nfcStop();return close0(...a)};

/* ---------- giving a card or wristband to a guest ---------- */
async function linkLoad(){const id=NX.ev;NX.list=null;paintLink();
  try{const l=await GET(vurl(`/events/${id}/tickets`));if(NX.ev!==id)return;NX.list=l.filter(t=>!t.checkedInAt).map(t=>({id:t.id,name:`${t.firstName} ${t.lastName}`.trim()||'Guest',zone:t.zone,code:t.orderCode,phone:t.phone||''}))}
  catch(e){NX.list=[];toast(e.message)}paintLink()}
function linkRows(){if(!NX.list)return '<div class="empty">Loading guests…</div>';
  const q=NX.q.trim().toLowerCase(),d=q.replace(/\D/g,''),L=NX.list.filter(t=>!q||t.name.toLowerCase().includes(q)||t.code.toLowerCase().includes(q)||(d.length>2&&t.phone.replace(/\D/g,'').includes(d.replace(/^0/,''))));
  return L.slice(0,40).map(t=>`<button class="lkrow" data-a="taglink" data-v="${t.id}"><span><b>${esc(t.name)}</b><small>${esc(t.zone)} · ${esc(t.code)}</small></span><i>Link</i></button>`).join('')||'<div class="empty">No one by that name who is still outside.</div>'}
function paintLink(){const el=$('#lklist');if(el)el.innerHTML=linkRows()}
function linkView(r){const tok=S.sheet.tok;
  if(NX.tag!==tok){NX.tag=tok;NX.evs=r.events;NX.ev=r.events[0].id;NX.q='';setTimeout(linkLoad)}
  return `<div class="lkhead">${NFCICON}<div><h2>New card or wristband</h2><p>Who is it for?</p></div></div>
  ${NX.evs.length>1?`<label class="f">Event<select id="nfcev">${NX.evs.map(e=>`<option value="${e.id}" ${e.id===NX.ev?'selected':''}>${esc(e.title)} · ${new Date(e.startsAt).toLocaleDateString('en-GB',{day:'numeric',month:'short',timeZone:TZ})}</option>`).join('')}</select></label>`:`<p class="mute" style="margin:0 0 10px">${esc(NX.evs[0].title)}</p>`}
  <input class="search" id="nfcq" type="search" placeholder="Search name, phone or code" value="${esc(NX.q)}" autocomplete="off"><div id="lklist">${linkRows()}</div>
  <div class="stack"><button class="btn ghost" data-a="scan">Skip, scan next</button></div>`}
function linkedView(l){return `<div class="welcome lkdone">${BIGX('bx')}<span style="font-weight:700">Linked</span><h2 style="margin:6px 0 8px">${esc(l.name)}</h2><div style="font-size:16px;font-weight:600">${l.tonight?'This card or wristband now opens the door for them, once.':`It will work at the door on the night of ${esc(l.event)}.`}</div></div>
  <div class="stack">${l.tonight?'<button class="btn teal" data-a="taggo">Let in now</button>':''}<button class="btn ${l.tonight?'ghost':'teal'}" data-a="scan">Link or scan next</button><button class="btn ghost" data-a="tagundo" data-v="${l.ticketId}">Wrong guest, undo</button></div>`}
document.addEventListener('input',e=>{if(e.target.id==='nfcq'){NX.q=e.target.value;paintLink()}});
document.addEventListener('change',e=>{if(e.target.id==='nfcev'){NX.ev=e.target.value;linkLoad()}});
Object.assign(ACT,{
taglink:async id=>{const s=S.sheet;try{const r=await POST(vurl('/checkin/tag'),{tag:NX.tag,ticketId:id});if(S.sheet===s){s.linked=r;openSheet(s,true)}NX.q=''}catch(e){toast(e.message)}},
tagundo:async id=>{try{await DEL(vurl('/checkin/tag/'+id));const tok=S.sheet.tok;NX.tag=null;S.sheet={k:'scan'};doScan(tok)}catch(e){toast(e.message)}},
taggo:()=>{const tok=S.sheet.tok;S.sheet={k:'scan'};doScan(tok)},
eventry:v=>{const [id,k]=v.split(':'),e=EVL(id);if(e.entry===k)return;e.entry=k;render();act(()=>PATCH(vurl(`/events/${id}`),{entry:k}),{qr:'Guests get in with their QR',nfc:'Guests get in with NFC only',both:'Guests get in with QR or NFC'}[k])}
});

/* ---------- event setting ---------- */
function entryBox(e){const a=LIVE_INT.appleNfc,g=LIVE_INT.googleNfc,phones=a&&g?'iPhone and Android phones':a?'iPhones':g?'Android phones':'';
  const txt={qr:'Guests show the QR on their ticket.',nfc:'Guests tap to get in. Tickets show no QR, so there is nothing to screenshot.',both:'Guests show the QR or tap, whichever is faster for them.'}[e.entry];
  const how=e.entry==='qr'?'':`<div class="entrynote">${NFCICON}<div><b>What guests can tap</b><ul><li>A card or wristband. Tap it on the Door screen once to link it to a guest.</li><li>${phones?`${phones}, with the ticket saved in the wallet.`:'Phones: not yet. Apple and Google have to switch it on for XTRA first.'}</li></ul>${e.entry==='nfc'?`<p>${phones?'Guests without a phone that taps':'Every guest'} will need a card or wristband, or you find them by name on the Door screen.</p>`:''}</div></div>`;
  return `<div class="conn entrybox"><div style="flex:1;min-width:240px"><h3>Entry at the door</h3><div class="mute" style="font-size:14px">${txt}</div></div><div class="seg">${[['qr','QR'],['nfc','NFC'],['both','Both']].map(([k,l])=>`<button type="button" class="${e.entry===k?'on':''}" aria-pressed="${e.entry===k}" data-a="eventry" data-v="${e.id}:${k}">${l}</button>`).join('')}</div>${how}</div>`}

/* ---------- guest ticket ---------- */
/** iPhone, Android or neither: which wallet this guest would tap with. */
const tapsHere=p=>{const ua=navigator.userAgent,ios=/iPhone/.test(ua),and=/Android/.test(ua);return ios?!!p.nfc?.apple:and?!!p.nfc?.google:!!(p.nfc?.apple||p.nfc?.google)};
function passEntry(p,qr){const tap=p.type==='ticket'&&p.entry&&p.entry!=='qr',phone=tap&&tapsHere(p);
  if(p.qr)return `<div class="pq"><span>${qrSVG(qr)}</span><small>${phone?'Show this at the door, or add it to your wallet and tap':'Show this at the door'}</small></div>`;
  return `<div class="ptap">${NFCICON}<b>${phone?'Tap to get in':'Card or wristband entry'}</b><small>${phone?'Add this ticket to your wallet, then hold your phone near the reader at the door.':'Tap the one you were given at the door. If you do not have one yet, give your name and the team will find your ticket.'}</small></div>`}
const passFoot=p=>p.qr?(p.mine?'This QR is yours only and works once. Only your WhatsApp number opens this page.':'This QR works once at the door.'):'This ticket works once. Only your WhatsApp number opens this page.';

/* ---------- /w/<ticket>: the "Add to Wallet" button of the WhatsApp message ---------- */
const phoneOS=()=>{const u=navigator.userAgent;return /iPhone|iPad|iPod/.test(u)?'ios':/Android/.test(u)?'android':''};
/** The wallet this phone uses, when it is set up. */
function walletHere(p){const os=phoneOS(),a=p.appleWallet?.configured&&p.appleWallet.url,g=p.googleWalletUrl;
  return os==='ios'&&a?{name:'Apple Wallet',url:a}:os==='android'&&g?{name:'Google Wallet',url:g}:null}
/** Opens the wallet once, as soon as the ticket is unlocked. */
function walletOpen(){const p=GUEST.pass;if(!GUEST.wallet||GUEST.walletDone||!p||p.locked||p.transferred||p.used)return;
  const w=walletHere(p);if(!w)return;GUEST.walletDone=true;setTimeout(()=>{location.href=w.url},400)}
/** The big button on top, in case the wallet did not open by itself. */
function walletFirst(p){const w=GUEST?.wallet&&!p.used&&walletHere(p);if(!w)return '';
  const tap=p.entry&&p.entry!=='qr'&&tapsHere(p);
  return `<div class="wfirst"><h2>Save your ticket</h2><p>${tap?'Then hold your phone near the reader at the door.':'Then it is one tap away at the door, even with no signal.'}</p><a class="gbtn" href="${esc(w.url)}">Add to ${w.name}</a></div>`}
