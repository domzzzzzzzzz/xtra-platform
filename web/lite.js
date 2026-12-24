/* Small helpers shared by the event F&B pages (food.js for guests, vendor.js for the stand).
   They stand alone, without app.js, so they open fast on a phone at an event. Money is in piastres. */
const $=s=>document.querySelector(s);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
const egp=n=>'EGP\u00a0'+(Math.round(n)/100).toLocaleString('en-US',{minimumFractionDigits:Math.round(n)%100?2:0,maximumFractionDigits:2});
const time=d=>new Date(d).toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit',timeZone:'Africa/Cairo'});
const ICONS={plus:'<path d="M12 5v14M5 12h14"/>',minus:'<path d="M5 12h14"/>',x:'<path d="M6 6l12 12M18 6L6 18"/>',find:'<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>',back:'<path d="M14.5 5.5L8 12l6.5 6.5"/>',
  shop:'<path d="M4.5 10.5V20h15v-9.500M3.500 8L5.500 4h13l2 4a2.800 2.800 0 0 1-5.600 0 2.900 2.900 0 0 1-5.800 0A2.800 2.800 0 0 1 3.500 8zM10 20v-5h4v5"/>',
  bill:'<path d="M6 3.5h12v17l-3-2-3 2-3-2-3 2zM9.5 8.5h5M9.5 12h5"/>',menu:'<path d="M5 4h14v16H5zM9 8.5h6M9 12h6M9 15.5h3"/>',ok:'<path d="M5 12.5l4.5 4.5L19 7.5"/>',bell:'<path d="M5 17h14M6.5 17v-4.5a5.5 5.5 0 0 1 11 0V17M12 7V4.5M10 20h4"/>',
  sales:'<path d="M5 20V11M12 20V4M19 20v-6"/>'};
const ic=k=>`<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${ICONS[k]}</svg>`;
const POWERED='<div class="powered"><span>Powered by</span><img src="/web/brand/xtra-gray.png" alt="XTRA" width="45" height="10"></div>';
const keep={get(k){try{return localStorage.getItem(k)}catch(_){return null}},set(k,v){try{v==null?localStorage.removeItem(k):localStorage.setItem(k,v)}catch(_){}}};
const calm=()=>matchMedia('(prefers-reduced-motion: reduce)').matches;

/** One request. Errors carry the server's own words, its code, and `offline` when nothing answered. */
async function call(method,url,body,headers){let r;
  try{r=await fetch('/api'+url,{method,cache:'no-store',headers:{...(body?{'content-type':'application/json'}:{}),...headers},body:body?JSON.stringify(body):undefined})}
  catch(_){throw Object.assign(new Error('No connection. Try again in a moment.'),{offline:true})}
  const j=await r.json().catch(()=>({}));if(!r.ok)throw Object.assign(new Error(j.message||'Something went wrong. Try again.'),{status:r.status,code:j.error});return j}

/* ---------- a line at the top of the screen ---------- */
const toastEl=$('#toast'),sheet=$('#sheet');let toastT;
function toast(m){(sheet.open?sheet:document.body).append(toastEl);toastEl.textContent=m;toastEl.classList.add('on');clearTimeout(toastT);toastT=setTimeout(()=>toastEl.classList.remove('on'),3400)}

const hush=()=>{clearTimeout(toastT);toastEl.classList.remove('on')};

/* ---------- sheets. The phone's back button closes them instead of leaving the page ---------- */
const at=el=>el?.dataset?.a?`[data-a="${el.dataset.a}"][data-v="${CSS.escape(el.dataset.v||'')}"]`:el?.id?'#'+CSS.escape(el.id):null;
function openSheet(html,label){const fresh=!sheet.open;document.body.append(toastEl);sheet.innerHTML=html;sheet.setAttribute('aria-label',label);if(fresh){sheet.showModal();history.pushState({sheet:1},'')}}
function reSheet(html){const s=sheet.querySelector('.sc')?.scrollTop||0,a=document.activeElement,k=sheet.contains(a)?at(a):null;sheet.innerHTML=html;if(toastEl.classList.contains('on'))sheet.append(toastEl);const c=sheet.querySelector('.sc');if(c)c.scrollTop=s;if(k)sheet.querySelector(k)?.focus()}
const closeSheet=()=>{if(sheet.open)sheet.close()};
/** Closes the sheet and waits until its step in the history is gone. A new page added before that would be undone with it. */
const sheetGone=()=>new Promise(ok=>{if(!sheet.open||!history.state?.sheet){closeSheet();return ok()}const t=setTimeout(ok,600);addEventListener('popstate',()=>{clearTimeout(t);ok()},{once:true});closeSheet()});
const sheetHead=t=>`<div class="sh"><h2>${t}</h2><button class="close" data-a="close" aria-label="Close">${ic('x')}</button></div>`;
let onSheetClose=()=>{};
sheet.addEventListener('close',()=>{document.body.append(toastEl);sheet.innerHTML='';onSheetClose();if(history.state?.sheet)history.back()});
addEventListener('popstate',()=>{if(sheet.open)sheet.close()});
sheet.addEventListener('click',e=>{if(e.target===sheet)closeSheet()});

/* ---------- the venue's colour, readable on this background ---------- */
function paintBrand(color){const hex=/^#[0-9a-f]{6}$/i.test(color||'')?color:'#12153f';
  const lum=h=>{const c=[1,3,5].map(i=>parseInt(h.substr(i,2),16)/255).map(v=>v<=.03928?v/12.92:((v+.055)/1.055)**2.4);return .2126*c[0]+.7152*c[1]+.0722*c[2]};
  const con=(a,b)=>{const [x,y]=[lum(a),lum(b)].sort((p,q)=>q-p);return (x+.05)/(y+.05)},on=h=>con(h,'#ffffff')>=con(h,'#15161a')?'#ffffff':'#15161a';
  const dark=matchMedia('(prefers-color-scheme: dark)').matches,s=document.documentElement.style;
  s.setProperty('--brand',hex);s.setProperty('--onbrand',on(hex));
  // Too close to the page colour: use the ink instead, so buttons never disappear.
  if(con(hex,dark?'#101114':'#ffffff')>=4.5){s.setProperty('--act',hex);s.setProperty('--onact',on(hex))}else{s.removeProperty('--act');s.removeProperty('--onact')}}

/** Egyptian mobiles the way people write them, others as they are. */
const nicePhone=p=>{const d=String(p||'').replace(/\D/g,'');return d.startsWith('20')&&d.length===12?`0${d.slice(2,4)} ${d.slice(4,8)} ${d.slice(8)}`:p||''};

/* ---------- a sound. Phones allow it only after the first tap ---------- */
let audio=null;
document.addEventListener('pointerdown',()=>{try{audio=audio||new (window.AudioContext||window.webkitAudioContext)();audio.resume()}catch(_){}});
function ring(notes=[660,880]){navigator.vibrate?.([120,60,120]);if(!audio||audio.state!=='running')return;
  notes.forEach((f,i)=>{const o=audio.createOscillator(),g=audio.createGain(),t=audio.currentTime+i*.17;o.frequency.value=f;g.gain.setValueAtTime(.0001,t);g.gain.exponentialRampToValueAtTime(.3,t+.02);g.gain.exponentialRampToValueAtTime(.0001,t+.4);o.connect(g).connect(audio.destination);o.start(t);o.stop(t+.45)})}

/** Repaints only when something changed, and keeps focus, the caret and sideways scroll. */
let lastHtml='';
function put(page,h,force){if(!force&&h===lastHtml)return;lastHtml=h;
  const side=[...page.querySelectorAll('[data-side]')].map(e=>[e.dataset.side,e.scrollLeft]),a=document.activeElement,k=page.contains(a)?at(a):null,typing=a?.matches?.('input,textarea'),pos=typing&&a.type!=='number'?a.selectionStart:null;
  page.innerHTML=h;side.forEach(([s,x])=>{const e=page.querySelector(`[data-side="${s}"]`);if(e)e.scrollLeft=x});
  const f=k&&page.querySelector(k);if(f){f.focus({preventScroll:true});if(pos!=null)try{f.setSelectionRange(pos,pos)}catch(_){}}}
