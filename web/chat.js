/* XTRA WhatsApp chats (Messages): the list of guests, the conversation and the reply box.
   One venue sees its own guests. An XTRA admin can switch to the whole Xtra number, where
   guests who wrote about the xtratickets website show up too. */
Object.assign(ICON,{
send:'<path d="M4.5 12 20 4.5 15.5 20l-3.6-6.4z"/><path d="M11.9 13.6 20 4.5"/>',
smile:'<circle cx="12" cy="12" r="8.5"/><path d="M8.6 14.2a4.2 4.2 0 0 0 6.8 0M9 9.8v.2M15 9.8v.2"/>',
back:'<path d="M14.5 5.5 8 12l6.5 6.5"/>',
clock:'<circle cx="12" cy="12" r="8.5"/><path d="M12 7.5V12l3 2"/>',
doc:'<path d="M7 3.5h7l4 4V20.5H7z"/><path d="M14 3.5v4h4"/>'});
const CH={vid:null,all:false,q:'',show:'all',limit:100,list:null,unread:0,unreadAll:0,sel:null,thread:null,draft:{},pend:{},emoji:false,sig:'',err:''};
const EMOJI='😀 😂 😊 😍 😘 😎 🤩 🥳 😅 😉 🙂 🤔 😢 😭 🙏 👍 👌 👏 🙌 💪 🤝 👋 ❤️ 🖤 💙 💚 🔥 ✨ 🎉 🎊 🎂 🎁 🎟️ 🎶 🍽️ ☕ 🍹 📍 📅 ⏰ ✅ ❌'.split(' ');
const chUrl=p=>(CH.all&&ME.user.isSuperAdmin?'/admin/inbox':vurl('/inbox'))+p;
const msgUnread=()=>CH.unread;
const chName=c=>c.name||c.phone;
const chKey=()=>[CH.vid,CH.all,CH.q,CH.show,CH.limit,CH.sel].join('|');
/** Another venue was picked: start clean. */
function msgReset(){const id=VENUES[S.vi].id;if(CH.vid!==id){Object.assign(CH,{vid:id,all:false,q:'',show:'all',limit:100,list:null,unread:0,sel:null,thread:null,sig:'',err:''});MSG.log=null}}

/** Loads what the open tab shows. Paints only when something changed, so a voice note keeps playing and nothing jumps. */
async function msgLoad(force){msgReset();
  if(!force&&(MSG.tab==='chats'?CH.list:MSG.log))return;
  const key=chKey(),tab=MSG.tab;if(!force&&CH.loading===key+tab)return;CH.loading=key+tab;
  try{
    if(tab==='log'){const f=MSG.f,q=new URLSearchParams(Object.entries({q:f.q,status:f.status,channel:f.channel}).filter(([,v])=>v)).toString();
      const log=await GET(vurl('/messages'+(q?'?'+q:'')));if(MSG.tab!=='log'||CH.vid!==VENUES[S.vi].id)return;MSG.log=log}
    else{const p=new URLSearchParams(Object.entries({q:CH.q,show:CH.show==='all'?'':CH.show,limit:CH.limit===100?'':CH.limit}).filter(([,v])=>v)).toString(),sel=CH.sel;
      const t=sel?await GET(chUrl('/'+encodeURIComponent(sel))):null;
      const [list]=await Promise.all([GET(chUrl(p?'?'+p:'')),chBadge()]);
      if(key!==chKey())return;CH.list=list;if(sel)CH.thread=t}
    CH.err='';
  }catch(e){if(key!==chKey())return;CH.err=e.message;if(force!=='poll')toast(e.message)}
  finally{if(CH.loading===key+tab)CH.loading=null}
  if(VIEW!=='messages'||S.sheet)return;
  const sig=JSON.stringify([tab,tab==='log'?MSG.log:[CH.list,CH.thread],CH.unread,CH.unreadAll,CH.err]);
  if(sig===CH.sig||(force==='poll'&&[...document.querySelectorAll('#mthread audio,#mthread video')].some(a=>!a.paused)))return;
  CH.sig=sig;msgPaint()}
const chBadge=()=>Promise.all([GET(vurl('/inbox/unread')).then(r=>{CH.unread=r.chats}),ME.user.isSuperAdmin&&VIEW==='messages'&&GET('/admin/inbox/unread').then(r=>{CH.unreadAll=r.chats})]).catch(()=>{});

/** Renders, and puts back the typing, the list's place and the newest message in view. */
function msgPaint(end){const a=document.activeElement,id=['mcompose','chq','msearch'].includes(a?.id)?a.id:null,pos=id&&a.selectionStart,l=$('#chlist')?.scrollTop,box=$('#mthread'),keep=box?.dataset.p===CH.sel&&box.scrollHeight-box.scrollTop-box.clientHeight>60?box.scrollTop:null;
  render();
  const t=id&&$('#'+id);if(t){t.focus({preventScroll:true});try{t.setSelectionRange(pos,pos)}catch(_){}}
  chGrow();if(l&&$('#chlist'))$('#chlist').scrollTop=l;
  const b=$('#mthread');if(b)b.scrollTop=!end&&keep!=null?keep:b.scrollHeight;
  chFiles()}
const chGrow=()=>{const t=$('#mcompose');if(t){t.style.height='auto';t.style.height=Math.min(t.scrollHeight+2,150)+'px'}};

/* ---------- photos, voice notes and files ---------- */
/** Files need our sign-in, so they are fetched here and shown from memory. */
const CHF={};
function chFiles(){for(const el of document.querySelectorAll('#mthread [data-file]')){const id=el.dataset.file,type=el.dataset.type;if(type==='document'&&!CHF[id])continue;chFile(id);chShow(el)}}
function chFile(id){return CHF[id]||=(async()=>{const r=await fetch('/api'+chUrl('/media/'+id),{headers:{authorization:'Bearer '+TOKEN}});if(!r.ok)throw 0;return URL.createObjectURL(await r.blob())})().then(u=>CHF[id]={u},()=>CHF[id]={bad:1}).then(()=>{const el=$(`#mthread [data-file="${id}"]`);if(el)chShow(el)})}
function chShow(el){const f=CHF[el.dataset.file],t=el.dataset.type;if(!f||f.then||t==='document'||el.dataset.done)return;el.dataset.done=1;const box=$('#mthread'),end=box.scrollHeight-box.scrollTop-box.clientHeight<60;
  if(f.bad){el.innerHTML='<span class="nofile">This file is no longer on WhatsApp.</span>';return}
  if(t==='audio')el.innerHTML=`<audio controls preload="metadata" src="${f.u}"></audio>`;
  else if(t==='video')el.innerHTML=`<video controls playsinline preload="metadata" src="${f.u}"></video>`;
  else{el.innerHTML=`<a href="${f.u}" target="_blank" rel="noopener"><img src="${f.u}" alt="${t==='sticker'?'Sticker':'Photo from the guest'}"></a>`;el.querySelector('img').onload=()=>{if(end)box.scrollTop=box.scrollHeight}}
  if(end)box.scrollTop=box.scrollHeight}

/* ---------- screen ---------- */
const chTick=(s,err)=>({failed:`<span class="ctk bad" title="${esc(err||'Failed')}">Not sent</span>`,sending:`<span class="ctk" title="Sending">${ic('clock')}</span>`,logged:'<span class="ctk" title="Saved, not sent (test mode)">Test</span>',
  sent:'<svg class="ctk" viewBox="0 0 18 11" role="img" aria-label="Sent"><path d="m5 5.8 3.2 3.4L15 1.6"/></svg>'}[s]||`<svg class="ctk ${s==='read'?'read':''}" viewBox="0 0 18 11" role="img" aria-label="${s==='read'?'Read':'Delivered'}"><path d="m1 5.8 3.2 3.4L11 1.6M8.4 8.6l.7.6L16 1.6"/></svg>`);
const chAv=c=>{const n=(c.name||'').trim();return `<span class="cav">${/^\p{L}/u.test(n)?esc([...n][0].toUpperCase()):ic('guests')}</span>`};
const chWhen=d=>{const k=x=>new Date(x).toLocaleDateString('en-CA',{timeZone:TZ}),t=k(d);return t===k(Date.now())?tzTime(d):t===k(Date.now()-864e5)?'Yesterday':tzDay(d)};
const chDay=d=>{const w=chWhen(d);return w===tzTime(d)?'Today':w};
const chLeft=t=>{const m=Math.max(0,Math.floor((new Date(t)-Date.now())/6e4));return `${m>=60?`${Math.floor(m/60)}h `:''}${m%60}m left to reply`};
/** WhatsApp's own *bold* and _italic_, and links. Works on text that is escaped already. */
const chText=s=>esc(s).replace(/https?:\/\/[^\s<]+/g,u=>`<a href="${u}" target="_blank" rel="noopener noreferrer">${u}</a>`).replace(/(^|[\s(])\*(\S(?:[^*\n]*\S)?)\*(?=$|[\s).,!?])/gm,'$1<b>$2</b>');
/** Text for a message with a file on it: only the caption, the file speaks for itself. */
const chBody=m=>m.media?m.media.caption||'':m.body;

function chMsg(m){const out=m.direction==='out',f=m.media,label=out?(m.sentBy?`Sent by ${esc(m.sentBy)}`:m.kind!=='reply'?esc(kindName(m.kind)):''):'',b=chBody(m);
  return `<div class="wm ${out?'out':'in'}${m.status==='failed'?' fail':''}">${label?`<div class="wl">${label}</div>`:''}${f?f.type==='document'?`<button class="wfile" data-a="chdoc" data-v="${m.id}" data-file="${m.id}" data-type="document" data-name="${esc(f.name||'File')}">${ic('doc')}<span>${esc(f.name||'File')}</span></button>`:`<div class="wmedia ${f.type}" data-file="${m.id}" data-type="${f.type}"><span class="nofile">Loading…</span></div>`:''}${b?`<div class="wt" dir="auto">${chText(b)}</div>`:''}<div class="wb">${esc(tzTime(m.createdAt))}${out?chTick(m.status,m.error):''}</div></div>`}

function chPane(){const T=CH.thread?.phone===CH.sel?CH.thread:null,row=(CH.list||[]).find(c=>c.phone===CH.sel);
  if(!CH.sel)return `<section class="cpane none">${ic('messages')}<b>Pick a chat</b><span>Read what your guest wrote and answer from here.</span></section>`;
  const who={name:T?.guest?.name||row?.name||T?.profile,phone:CH.sel},msgs=[...(T?.messages||[]),...(CH.pend[CH.sel]||[])];let day='';
  const prof=T?.guest&&S.guests?.some(x=>x.id===T.guest.id),name=esc(chName(who)),sub=[who.name?esc(CH.sel):'',CH.all&&T?esc(T.venue||'Not linked to a venue'):''].filter(Boolean).join(' · ');
  return `<section class="cpane"><header class="chd"><button class="cib back" data-a="mback" aria-label="Back to chats">${ic('back')}</button>${chAv(who)}<div class="cwho">${prof?`<button data-a="guest" data-v="${T.guest.id}" title="Open guest profile">${name}</button>`:`<b>${name}</b>`}${sub?`<small>${sub}</small>`:''}</div>${T?.open?`<span class="cleft">${ic('clock')}<span data-closes="${esc(T.closesAt)}">${chLeft(T.closesAt)}</span></span>`:''}</header>
  <div class="cthread" id="mthread" data-p="${esc(CH.sel)}">${T?msgs.map(m=>{const d=chDay(m.createdAt),h=d===day?'':`<div class="cday"><span>${esc(d)}</span></div>`;day=d;return h+chMsg(m)}).join(''):'<div class="loading">Loading…</div>'}</div>
  ${!T?'':T.open?`${CH.emoji?`<div class="cemoji">${EMOJI.map(e=>`<button type="button" data-a="chemo" data-v="${e}">${e}</button>`).join('')}</div>`:''}<form class="ccomp" data-f="mreply"><button type="button" class="cib ${CH.emoji?'on':''}" data-a="chemoji" aria-label="Emoji" aria-expanded="${CH.emoji}">${ic('smile')}</button><textarea id="mcompose" rows="1" dir="auto" placeholder="Type a message" aria-label="Type a message" maxlength="4000">${esc(CH.draft[CH.sel]||'')}</textarea><button class="csend" aria-label="Send">${ic('send')}</button></form>`
    :`<div class="cclosed">${msgs.some(m=>m.direction==='in')?'WhatsApp allows replies for 24 hours after the guest\'s last message. This chat opens again when they write.':'You can reply here once this guest writes to you.'}</div>`}</section>`}

function vChats(){const L=CH.list,f=CH.q||CH.show!=='all';
  const none=f?'<b>No chats found.</b>':'<b>No chats yet.</b><br>Every WhatsApp message to a guest, and every answer, shows up here.';
  const rows=!L?`<div class="loading">${CH.err?esc(CH.err):'Loading…'}</div>`:L.map(c=>`<button class="crow ${CH.sel===c.phone?'on':''}" data-a="mchat" data-v="${esc(c.phone)}" ${CH.sel===c.phone?'aria-current="true"':''}>${chAv(c)}<span class="ctx"><span class="cl1"><b dir="auto">${esc(chName(c))}</b><time class="${c.unread?'new':''}">${esc(chWhen(c.lastAt))}</time></span><span class="cl2"><span class="snip">${c.lastFromGuest?'':chTick(c.lastStatus)}${esc(!c.lastFromGuest&&c.lastKind!=='reply'?kindName(c.lastKind):c.lastBody)}</span>${c.unread?`<span class="cun">${c.unread}</span>`:''}</span>${CH.all?`<span class="cven">${esc(c.venue||'Not linked to a venue')}</span>`:''}</span></button>`).join('')||`<div class="empty">${none}</div>`;
  return `<div class="chat ${CH.sel?'has':''}"><aside class="clist">
    ${ME.user.isSuperAdmin?`<div class="cscope" role="group" aria-label="Which chats"><button class="${CH.all?'':'on'}" data-a="chall" data-v="">${esc(VENUES[S.vi].name)}</button><button class="${CH.all?'on':''}" data-a="chall" data-v="1">Whole Xtra number${CH.unreadAll?` <span class="cun">${CH.unreadAll}</span>`:''}</button></div>`:''}
    <label class="csearch">${ic('search')}<input id="chq" type="search" placeholder="Search name or number" aria-label="Search name or number" value="${esc(CH.q)}"></label>
    <div class="cchips">${[['all','All'],['unread','Unread'],['open','Can reply']].map(([k,l])=>`<button class="${CH.show===k?'on':''}" data-a="chshow" data-v="${k}" aria-pressed="${CH.show===k}">${l}</button>`).join('')}</div>
    <div class="crows" id="chlist">${rows}${L?.length>=CH.limit&&CH.limit<1000?'<button class="cmore" data-a="chmore">Show older chats</button>':''}</div></aside>${chPane()}</div>`}

/* ---------- actions ---------- */
const chOpen=v=>{Object.assign(CH,{sel:v,thread:null,emoji:false});msgPaint(true);msgLoad(true)};
Object.assign(ACT,{
  mtab:v=>{MSG.tab=v;render();msgLoad(true)},
  mchat:chOpen,
  mopen:v=>{MSG.tab='chats';chOpen(v)},
  mback:()=>{CH.sel=null;CH.thread=null;msgPaint()},
  chall:v=>{Object.assign(CH,{all:!!v,list:null,sel:null,thread:null,limit:100});render();msgLoad(true)},
  chshow:v=>{Object.assign(CH,{show:v,list:null,limit:100});msgPaint();msgLoad(true)},
  chmore:()=>{CH.limit=Math.min(1000,CH.limit+200);msgLoad(true)},
  chemoji:()=>{CH.emoji=!CH.emoji;msgPaint();$('#mcompose')?.focus()},
  chemo:v=>{const t=$('#mcompose');if(!t)return;t.setRangeText(v,t.selectionStart,t.selectionEnd,'end');CH.draft[CH.sel]=t.value;t.focus();chGrow()},
  chdoc:async(v,b)=>{const name=b.dataset.name;await chFile(v);const f=CHF[v];if(!f?.u){delete CHF[v];toast('This file is no longer on WhatsApp.');return}const a=document.createElement('a');a.href=f.u;a.download=name;a.click()},
});
document.addEventListener('input',e=>{const el=e.target;if(!S||VIEW!=='messages')return;
  if(el.id==='mcompose'&&CH.sel){CH.draft[CH.sel]=el.value;chGrow()}
  if(el.id==='chq'){CH.q=el.value.trim();CH.limit=100;later('chq',()=>msgLoad(true))}});
document.addEventListener('keydown',e=>{if(e.target.id==='mcompose'&&e.key==='Enter'&&!e.shiftKey&&!e.isComposing&&matchMedia('(hover:hover)').matches){e.preventDefault();e.target.form?.requestSubmit()}});
document.addEventListener('submit',async e=>{if(!S||e.target.dataset.f!=='mreply')return;e.preventDefault();
  const phone=CH.sel,text=(CH.draft[phone]||'').trim(),url=chUrl('/'+encodeURIComponent(phone));if(!text)return;
  // Shown at once with a clock on it, until WhatsApp has it.
  const tmp={id:'tmp'+Date.now(),direction:'out',kind:'reply',body:text,status:'sending',createdAt:new Date().toISOString(),sentBy:ME.user.name};
  (CH.pend[phone]||=[]).push(tmp);CH.draft[phone]='';CH.emoji=false;msgPaint(true);
  let m;try{m=await POST(url,{text});if(m.status==='failed')toast(`Not sent: ${m.error||''}`.slice(0,160))}
  catch(err){toast(err.message);if(!CH.draft[phone])CH.draft[phone]=text}
  CH.pend[phone]=CH.pend[phone].filter(x=>x!==tmp);if(m&&CH.thread?.phone===phone&&!CH.thread.messages.some(x=>x.id===m.id))CH.thread.messages.push(m);
  if(VIEW==='messages'&&!S.sheet)msgPaint(CH.sel===phone);msgLoad(true)});
// New guest messages: often while Messages is open, now and then elsewhere for the badge.
let chBeat=0;
setInterval(()=>{if(!S||!ME||GUEST||!CAN('messages')||document.visibilityState!=='visible')return;
  for(const el of document.querySelectorAll('[data-closes]'))el.textContent=chLeft(el.dataset.closes);
  if(VIEW==='messages'){if(!S.sheet)msgLoad('poll');return}
  if(++chBeat%3)return;msgReset();const was=CH.unread;chBadge().then(()=>{if(CH.unread!==was&&!S.sheet&&!document.activeElement?.matches('input,textarea,select'))render()})},4000);
