/* The menu website behind the QR on each table: browse, order, follow the order, call a waiter, pay.
   Stands alone (app.js is not loaded here) so it opens fast on a phone. Money is in piastres. */
(()=>{
const TOK=location.pathname.split('/')[2]||'',API='/api/public/table/'+encodeURIComponent(TOK);
const $=s=>document.querySelector(s),page=$('#page'),dock=$('#dock'),sheet=$('#sheet');
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>'&#'+c.charCodeAt(0)+';');
const egp=n=>'EGP\u00a0'+(Math.round(n)/100).toLocaleString('en-US',{minimumFractionDigits:Math.round(n)%100?2:0,maximumFractionDigits:2});
const time=d=>new Date(d).toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit',timeZone:'Africa/Cairo'});
const I={plus:'<path d="M12 5v14M5 12h14"/>',minus:'<path d="M5 12h14"/>',x:'<path d="M6 6l12 12M18 6L6 18"/>',find:'<circle cx="11" cy="11" r="6.5"/><path d="M16 16l4.5 4.5"/>',
  menu:'<path d="M5 4h14v16H5zM9 8.5h6M9 12h6M9 15.5h3"/>',bill:'<path d="M6 3.5h12v17l-3-2-3 2-3-2-3 2zM9.5 8.5h5M9.5 12h5"/>',bell:'<path d="M5 17h14M6.5 17v-4.5a5.5 5.5 0 0 1 11 0V17M12 7V4.5M10 20h4"/>',ok:'<path d="M5 12.5l4.5 4.5L19 7.5"/>'};
const ic=k=>`<svg class="i" viewBox="0 0 24 24" aria-hidden="true">${I[k]}</svg>`;
const POWERED='<div class="powered"><span>Powered by</span><img src="/web/brand/xtra-gray.png" alt="XTRA" width="45" height="10"></div>';
const TAG={recommended:'Recommended',new:'New',spicy:'Spicy',vegetarian:'Vegetarian',vegan:'Vegan',nuts:'Contains nuts',gluten_free:'Gluten free'};
const mem={get(k){try{return JSON.parse(sessionStorage.getItem(k+TOK))}catch(_){return null}},set(k,v){try{v==null?sessionStorage.removeItem(k+TOK):sessionStorage.setItem(k+TOK,JSON.stringify(v))}catch(_){}}};

let D=null;                 // what the server sent: venue, menu, and the live part
let cart=mem.get('cart')||[]; // {id,qty,opts:[{group,name,price}],note}
const U={view:'menu',vendor:null,q:null,cat:null,open:null,tip:0,split:'all',people:2,amount:'',busy:false,key:mem.get('key'),paying:null,flash:null,ready:0};
if(!Array.isArray(cart))cart=[];

/* ---------- server ---------- */
async function api(path,body,headers){let r;
  try{r=await fetch(API+path,body?{method:'POST',headers:{'content-type':'application/json',...headers},body:JSON.stringify(body)}:{cache:'no-store'})}
  catch(_){throw Object.assign(new Error('No connection. Try again in a moment.'),{offline:true})}
  const j=await r.json().catch(()=>({}));if(!r.ok)throw Object.assign(new Error(j.message||'Something went wrong. Try again.'),{status:r.status,code:j.error});return j}
const toastEl=$('#toast');let toastT;history.scrollRestoration='manual';
function toast(m){const el=toastEl;(sheet.open?sheet:document.body).append(el);el.textContent=m;el.classList.add('on');clearTimeout(toastT);toastT=setTimeout(()=>el.classList.remove('on'),3200)}

/* ---------- the venue's colour, readable on this background ---------- */
function paintBrand(){const hex=/^#[0-9a-f]{6}$/i.test(D.venue.color||'')?D.venue.color:'#12153f';
  const lum=h=>{const c=[1,3,5].map(i=>parseInt(h.substr(i,2),16)/255).map(v=>v<=.03928?v/12.92:((v+.055)/1.055)**2.4);return .2126*c[0]+.7152*c[1]+.0722*c[2]};
  const con=(a,b)=>{const [x,y]=[lum(a),lum(b)].sort((p,q)=>q-p);return (x+.05)/(y+.05)},on=h=>con(h,'#ffffff')>=con(h,'#15161a')?'#ffffff':'#15161a';
  const dark=matchMedia('(prefers-color-scheme: dark)').matches,s=document.documentElement.style;
  s.setProperty('--brand',hex);s.setProperty('--onbrand',on(hex));
  // Too close to the page colour: use the ink instead, so buttons never disappear.
  if(con(hex,dark?'#101114':'#ffffff')>=4.5){s.setProperty('--act',hex);s.setProperty('--onact',on(hex))}else{s.removeProperty('--act');s.removeProperty('--onact')}}
matchMedia('(prefers-color-scheme: dark)').addEventListener('change',()=>D&&paintBrand());

/* ---------- cart ---------- */
const item=id=>D.menu.find(m=>m.id===id);
const unit=c=>item(c.id).price+c.opts.reduce((s,o)=>s+(o.price||0),0);
const count=()=>cart.reduce((s,c)=>s+c.qty,0),subtotal=()=>cart.reduce((s,c)=>s+unit(c)*c.qty,0);
const inCart=id=>cart.filter(c=>c.id===id).reduce((s,c)=>s+c.qty,0);
const shut=m=>m.vendorId&&D.vendorStatus[m.vendorId]==='closed';
const canAdd=m=>D.on&&!D.soldOut.includes(m.id)&&!shut(m);
const vendorOf=m=>D.vendors.find(v=>v.id===m.vendorId);
function saveCart(){mem.set('cart',cart.length?cart:null);U.key=null;mem.set('key',null)}
/** Drop what left the menu, and picks or prices that changed since. */
function tidyCart(){const n=cart.length;cart=cart.filter(c=>{const m=item(c.id);if(!m||!Array.isArray(c.opts))return false;
    c.opts=c.opts.flatMap(o=>{const ch=m.options.find(g=>g.name===o.group)?.choices.find(x=>x.name===o.name);return ch?[{group:o.group,name:o.name,price:ch.price}]:[]});
    return m.options.every(g=>!g.required||c.opts.some(o=>o.group===g.name))});
  if(cart.length!==n)saveCart()}
const sameLine=(a,b)=>a.id===b.id&&a.note===b.note&&JSON.stringify(a.opts)===JSON.stringify(b.opts);
function put(line){const left=D.left[line.id];if(left!=null&&inCart(line.id)+line.qty>left){toast(`Only ${left} left`);return false}
  const had=cart.find(c=>sameLine(c,line));if((had?.qty||0)+line.qty>20){toast('That is the most for one order');return false}
  if(had)had.qty+=line.qty;else cart.push(line);saveCart();return true}

/* ---------- menu ---------- */
function cover(){const v=D.venue;return `<header class="cover ${v.photoUrl?'pic':''}">${v.photoUrl?`<img src="${esc(v.photoUrl)}" alt="">`:''}<div class="in"><div class="who">${v.logoUrl?`<img class="logo" src="${esc(v.logoUrl)}" alt="">`:''}<h1 dir="auto">${esc(v.name)}</h1>${v.where?`<p dir="auto">${esc(v.where)}</p>`:''}</div><div class="plate"><span>Table</span><b>${esc(D.table.name)}</b></div></div></header>`}
const called=k=>D.calls.find(c=>c.kind===k);
function seatNote(){if(!D.on)return `<div class="note"><p>Your waiter takes the orders tonight. Have a look at the menu.</p></div>`;if(D.seated)return '';
  return called('seat')?`<div class="note" role="status"><div><b>A waiter is coming</b><p>Pick what you like meanwhile. You can send it once your table is open.</p></div></div>`
    :`<div class="note"><div><b>Just sat down?</b><p>Let us know and a waiter opens your table.</p></div><button class="btn sm" data-a="seat">We're here</button></div>`}
const stText={busy:'Busy, takes a bit longer',closed:'Closed right now'};
function vendorsRow(){if(D.vendors.length<2)return '';
  return `<div class="vendors" role="group" aria-label="Vendors">${D.vendors.map(v=>{const st=D.vendorStatus[v.id];return `<button class="vendor ${U.vendor===v.id?'on':''} ${st==='closed'?'shut':''}" data-a="vendor" data-v="${v.id}" aria-pressed="${U.vendor===v.id}"><span class="ph">${v.photoUrl||v.logoUrl?`<img src="${esc(v.photoUrl||v.logoUrl)}" alt="" loading="lazy">`:esc([...v.name][0])}</span><span class="tx"><b dir="auto">${esc(v.name)}</b>${stText[st]?`<span class="st ${st}">${stText[st]}</span>`:v.about?`<small dir="auto">${esc(v.about)}</small>`:''}</span></button>`}).join('')}</div>`}
const addBtn=m=>{const n=inCart(m.id);return canAdd(m)?`<button class="add ${n?'has':''}" data-a="add" data-v="${m.id}" aria-label="Add ${esc(m.name)}${n?`, ${n} in your order`:''}">${n||ic('plus')}</button>`:''};
function row(m){const out=D.soldOut.includes(m.id),v=!U.vendor&&D.vendors.length>1&&vendorOf(m),left=D.left[m.id],tags=m.tags.filter(t=>TAG[t]);
  return `<div class="it ${out||shut(m)?'out':''}"><button class="open" dir="auto" data-a="item" data-v="${m.id}"><b>${esc(m.name)}</b>${m.description?`<p>${esc(m.description)}</p>`:''}${tags.length?`<span class="tags">${tags.map(t=>t==='recommended'?`<span class="hi">${TAG[t]}</span>`:TAG[t]).join(', ')}</span>`:''}<span class="pr"><span class="num">${m.price?egp(m.price):'Free'}</span>${out?'<span class="low">Sold out</span>':shut(m)?'<span class="low">Closed right now</span>':left!=null?`<span class="low">${left} left</span>`:''}${v?`<span class="mute" dir="auto">${esc(v.name)}</span>`:''}</span></button>
  ${m.photoUrl||canAdd(m)?`<div class="side">${m.photoUrl?`<div class="ph"><img src="${esc(m.photoUrl)}" alt="" loading="lazy"></div>`:''}${addBtn(m)}</div>`:''}</div>`}
const shown=()=>D.menu.filter(m=>!U.vendor||m.vendorId===U.vendor);
const cats=()=>[...new Set(shown().map(m=>m.category))];
const norm=s=>s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f\u064b-\u065f]/g,'').replace(/[أإآ]/g,'ا');
function list(){
  if(U.q!=null&&U.q.trim()){const q=norm(U.q.trim()).split(/\s+/),L=shown().filter(m=>{const t=norm([m.name,m.description,m.category,vendorOf(m)?.name||'',...m.tags.map(x=>TAG[x]||'')].join(' '));return q.every(w=>t.includes(w))});
    return L.length?`<section class="sec"><div class="items">${L.map(row).join('')}</div></section>`:`<p class="none">Nothing on the menu matches "${esc(U.q.trim())}".</p>`}
  if(!D.menu.length)return '<p class="none">The menu is not up yet. Ask your waiter.</p>';
  const pop=U.vendor?[]:D.popular.map(item).filter(m=>m&&m.photoUrl&&!D.soldOut.includes(m.id)&&!shut(m));
  return (pop.length>2?`<section class="sec"><h2>Most ordered</h2><div class="top6">${pop.map(m=>`<button class="pick" data-a="item" data-v="${m.id}"><span class="ph"><img src="${esc(m.photoUrl)}" alt="" loading="lazy"></span><b dir="auto">${esc(m.name)}</b><span class="num mute">${egp(m.price)}</span></button>`).join('')}</div></section>`:'')
    +cats().map((c,i)=>`<section class="sec" id="c${i}"><h2 dir="auto">${esc(c)}</h2><div class="items">${shown().filter(m=>m.category===c).map(row).join('')}</div></section>`).join('')}
function bar(){if(!D.menu.length)return '';if(U.q!=null)return `<div class="bar"><span class="find">${ic('find')}</span><input id="q" type="search" placeholder="Search the menu" aria-label="Search the menu" value="${esc(U.q)}" autocomplete="off" enterkeyhint="search"><button class="x" data-a="unfind">Cancel</button></div>`;
  return `<div class="bar"><button class="find" data-a="find" aria-label="Search the menu">${ic('find')}</button><div class="chips">${cats().map((c,i)=>`<button data-a="cat" data-v="${i}" class="${U.cat===i?'on':''}" dir="auto">${esc(c)}</button>`).join('')}</div></div>`}
function foot(){return `<footer class="foot">${D.venue.serviceRate||D.venue.vatRate?`Prices are before ${[D.venue.serviceRate?`${D.venue.serviceRate}% service`:'',D.venue.vatRate?`${D.venue.vatRate}% VAT`:''].filter(Boolean).join(' and ')}.<br>`:''}Allergies? Tell your waiter before you order.${POWERED}</footer>`}
const menuView=()=>cover()+seatNote()+flash()+vendorsRow()+bar()+`<main id="list">${list()}</main>`+foot();

/* ---------- orders and bill ---------- */
const LABEL={waiting:'With your waiter',preparing:'Being prepared',ready:'Ready'};
function ticket(o){const k={waiting:0,preparing:1,ready:2}[o.status],mixed=o.status==='preparing'&&o.items.some(i=>i.status==='ready');
  return `<article class="tk"><header><b class="s-${o.status}">${LABEL[o.status]}</b><span class="mute num">${o.no?`#${o.no}, `:''}${time(o.at)}</span></header><div class="track ${o.status}" aria-hidden="true">${[0,1,2].map(i=>`<i class="${i<=k?'on':''} ${i===k&&k<2?'now':''}"></i>`).join('')}</div>
  <ul>${o.items.map(i=>`<li><span class="num">${i.qty}×</span><div dir="auto">${esc(i.name)}${i.extras||i.note?`<small>${esc([i.extras,i.note].filter(Boolean).join(' · '))}</small>`:''}</div>${mixed&&i.status==='ready'?'<span class="ok">Ready</span>':''}</li>`).join('')}</ul></article>`}
function share(left){if(U.split==='even')return Math.min(left,Math.ceil(D.bill.bill.total/U.people));if(U.split==='some'){const n=Math.round(parseFloat(U.amount)*100);return n>0?Math.min(left,n):0}return left}
function tableView(){
  if(U.paying&&!D.seated)return thanks();
  if(!D.seated)return `<div class="tbl"><h1>Table ${esc(D.table.name)}</h1></div>${seatNote()}`;
  const B=D.bill,b=B.bill;
  if(!B.lines.length)return `<div class="tbl"><h1>Table ${esc(D.table.name)}</h1><p class="mute">Nothing ordered yet.</p><div class="stack"><button class="btn" data-a="view" data-v="menu">See the menu</button></div></div>`;
  const left=b.remaining,sh=share(left),tip=Math.round(sh*U.tip/100),asked=B.billAsked;
  const S=(l,v,m)=>v?`<div class="sum"><span>${l}</span><span class="num">${m?'−':''}${egp(v)}</span></div>`:'';
  return `${flash()}<div class="tbl"><h1>Your orders</h1>${B.orders.map(ticket).join('')}
  <h2>Your bill</h2>${B.lines.map(l=>`<div class="ln two"><div dir="auto"><b>${l.qty} × ${esc(l.name)}</b>${l.extras||l.note?`<small>${esc([l.extras,l.note].filter(Boolean).join(' · '))}</small>`:''}</div><span class="num">${egp(l.total)}</span></div>`).join('')}
  ${b.minSpend?`<div class="min"><span>${b.minSpendTopUp?`${egp(b.minSpendTopUp)} left to reach the table minimum of ${egp(b.minSpend)}`:`Table minimum of ${egp(b.minSpend)} reached`}</span><div><i style="width:${Math.min(100,b.subtotal/b.minSpend*100)}%"></i></div></div>`:''}
  <div class="sums">${S('Items',b.subtotal)}${S('Up to the table minimum',b.minSpendTopUp)}${S(b.discountPercent?`Discount ${b.discountPercent}%`:'Discount',b.discount,1)}${S(`Service ${D.venue.serviceRate}%`,b.service)}${S(`VAT ${D.venue.vatRate}%`,b.vat)}${S('Deposit you paid',b.depositCredit,1)}${S('Paid so far',b.paid,1)}<div class="sum tot"><span>${b.paid?'Left to pay':'Total'}</span><span class="num">${egp(left)}</span></div></div>
  ${left>0&&D.pay?`<p class="payq">How much are you paying?</p><div class="seg">${[['all','All of it'],['even','Split evenly'],['some','An amount']].map(([k,l])=>`<button data-a="split" data-v="${k}" class="${U.split===k?'on':''}" aria-pressed="${U.split===k}">${l}</button>`).join('')}</div>
  ${U.split==='even'?`<div class="row"><span>Between how many people?</span><div class="step"><button data-a="people" data-v="-1" aria-label="Fewer people">${ic('minus')}</button><b class="num">${U.people}</b><button data-a="people" data-v="1" aria-label="More people">${ic('plus')}</button></div></div>`:''}
  ${U.split==='some'?`<label class="egp"><span class="mute">EGP</span><input id="amt" inputmode="decimal" value="${esc(U.amount)}" placeholder="0" aria-label="Amount you are paying" autocomplete="off"></label>`:''}
  <p class="payq">Tip for your waiter</p><div class="seg">${[0,5,10,15].map(p=>`<button data-a="tip" data-v="${p}" class="${U.tip===p?'on':''}" aria-pressed="${U.tip===p}">${p?p+'%':'No tip'}</button>`).join('')}</div>`:''}
  ${left>0?`<div class="stack">${D.pay?`<button class="btn" id="paybtn" data-a="pay" ${U.busy||!sh?'disabled':''}>${payLabel(sh,tip)}</button>`:''}<button class="btn ${D.pay?'line':''}" data-a="bill" ${asked&&called('bill')?'disabled':''}>${asked&&called('bill')?'Your waiter is bringing the bill':D.pay?'Pay the waiter instead':'Ask for the bill'}</button></div>`:''}</div>`}
const payLabel=(sh,tip)=>U.busy?'Opening payment…':sh?`Pay ${egp(sh+tip)}${tip?' with tip':''}`:'Type an amount';
const thanks=()=>`<div class="tbl done"><span class="tick">${ic('ok')}</span><h1>All paid. Thank you.</h1><p class="mute">Enjoy the rest of your time at ${esc(D.venue.name)}.</p></div>`;
function flash(){
  if(U.paying&&D.seated){if(U.paying.failed)return `<div class="note bad" role="alert"><div><b>The payment did not go through</b><p>Nothing was taken off the bill. Try again, or pay the waiter.</p></div></div>`;
    if((D.bill?.bill.paid||0)>U.paying.before)return `<div class="note ok" role="status"><div><b>Your payment is in</b><p>${egp(D.bill.bill.remaining)} is left on the bill.</p></div></div>`;
    return `<div class="note" role="status"><div><b>Confirming your payment</b><p>This takes a few seconds. The bill updates by itself.</p></div></div>`}
  return U.flash?`<div class="note ok" role="status"><div><b>${esc(U.flash[0])}</b><p>${esc(U.flash[1])}</p></div></div>`:''}

/* ---------- dock ---------- */
function paintDock(){dock.hidden=!D.on;if(!D.on)return;const n=U.view==='menu'?count():0;
  dock.innerHTML=`<div class="in">${n?`<div class="cart"><button class="btn wide sp" data-a="cart"><span>See your order (${n})</span><span class="num">${egp(subtotal())}</span></button></div>`:''}<div class="tabs"><button data-a="view" data-v="menu" class="${U.view==='menu'?'on':''}">${ic('menu')}Menu</button><button data-a="view" data-v="table" class="${U.view==='table'?'on':''}"><span class="wrap">${ic('bill')}${U.ready?'<i class="dot"></i>':''}</span>Orders and bill</button><button data-a="call">${ic('bell')}Call waiter</button></div></div>`}
let lastHtml='';
function paint(force){const h=U.view==='menu'?menuView():tableView();if(force||h!==lastHtml){lastHtml=h;
    const chips=$('.chips')?.scrollLeft,vs=$('.vendors')?.scrollLeft,tp=$('.top6')?.scrollLeft,act=document.activeElement,id=act?.id,sel=id==='q'||id==='amt'?act.selectionStart:null,key=act?.dataset?.a?`[data-a="${act.dataset.a}"][data-v="${CSS.escape(act.dataset.v||'')}"]`:null;
    page.innerHTML=h;if(chips&&$('.chips'))$('.chips').scrollLeft=chips;if(vs&&$('.vendors'))$('.vendors').scrollLeft=vs;if(tp&&$('.top6'))$('.top6').scrollLeft=tp;
    if(sel!=null&&$('#'+id)){$('#'+id).focus();$('#'+id).setSelectionRange(sel,sel)}else if(key)page.querySelector(key)?.focus({preventScroll:true})}
  paintDock()}

/* ---------- sheets ---------- */
/* The phone's back button closes the sheet instead of leaving the menu. */
function openSheet(html,label){const fresh=!sheet.open;document.body.append(toastEl);sheet.innerHTML=html;sheet.setAttribute('aria-label',label);if(fresh){sheet.showModal();history.pushState({sheet:1},'')}}
function reSheet(html){const s=sheet.querySelector('.sc')?.scrollTop||0,a=document.activeElement,k=sheet.contains(a)&&a.dataset.a?`[data-a="${a.dataset.a}"][data-v="${CSS.escape(a.dataset.v||'')}"]`:null;sheet.innerHTML=html;if(toastEl.classList.contains('on'))sheet.append(toastEl);const c=sheet.querySelector('.sc');if(c)c.scrollTop=s;if(k)sheet.querySelector(k)?.focus()}
function closeSheet(){if(sheet.open)sheet.close()}
sheet.addEventListener('close',()=>{document.body.append(toastEl);U.open=null;U.sheet=null;sheet.innerHTML='';if(history.state?.sheet)history.back()});
addEventListener('popstate',()=>{if(sheet.open)sheet.close()});
sheet.addEventListener('click',e=>{if(e.target===sheet)closeSheet()});
const head=t=>`<div class="sh"><h2>${t}</h2><button class="close" data-a="close" aria-label="Close">${ic('x')}</button></div>`;

function itemSheet(){const P=U.open,m=item(P.id),can=canAdd(m),v=vendorOf(m),tags=m.tags.filter(t=>TAG[t]).map(t=>TAG[t]);
  const each=m.price+P.opts.reduce((s,o)=>s+o.price,0);
  return `<button class="close over" data-a="close" aria-label="Close">${ic('x')}</button><div class="sc" ${m.photoUrl?'':'style="padding-top:22px"'}>${m.photoUrl?`<img class="hero" src="${esc(m.photoUrl)}" alt="">`:''}<h2 dir="auto" ${m.photoUrl?'':'style="padding-right:44px"'}>${esc(m.name)}</h2>${m.description?`<p class="desc" dir="auto">${esc(m.description)}</p>`:''}<p class="price num">${m.price?egp(m.price):'Free'}</p>${tags.length||v?`<p class="tags">${[v?esc(v.name):'',...tags].filter(Boolean).join(', ')}</p>`:''}
  ${m.options.map((g,gi)=>`<fieldset class="grp"><legend dir="auto">${esc(g.name)}<span class="${P.miss===g.name?'need':''}">${g.required?'Pick one':g.multi?'Pick any':'Optional'}</span></legend>${g.choices.map((c,ci)=>{const on=P.opts.some(o=>o.group===g.name&&o.name===c.name);return `<label class="opt"><input type="${g.multi?'checkbox':'radio'}" name="g${gi}" data-g="${gi}" data-c="${ci}" ${on?'checked':''} ${can?'':'disabled'}><span dir="auto">${esc(c.name)}</span>${c.price?`<span class="num mute">+${egp(c.price)}</span>`:''}</label>`}).join('')}</fieldset>`).join('')}
  ${can?`<label class="fld">Anything to tell the kitchen?<input id="note" maxlength="200" placeholder="No onions, extra ice" value="${esc(P.note)}" autocomplete="off"></label>`:''}</div>
  ${can?`<div class="sf"><div class="step"><button data-a="qty" data-v="-1" aria-label="One less">${ic('minus')}</button><b class="num">${P.qty}</b><button data-a="qty" data-v="1" aria-label="One more">${ic('plus')}</button></div><button class="btn sp" data-a="put"><span>Add to order</span><span class="num">${egp(each*P.qty)}</span></button></div>`
    :D.on?`<div class="sf"><button class="btn" disabled>${shut(m)?`${esc(v.name)} is closed right now`:'Sold out'}</button></div>`:''}`}
function cartSheet(){const sub=subtotal(),svc=Math.round(sub*D.venue.serviceRate/100),vat=Math.round((sub+svc)*D.venue.vatRate/100);
  const bad=cart.find(c=>!canAdd(item(c.id)));
  return head('Your order')+`<div class="sc">${cart.map((c,i)=>{const m=item(c.id),ex=[c.opts.map(o=>o.name).join(', '),c.note].filter(Boolean).join(' · ');return `<div class="ln"><div dir="auto"><b>${esc(m.name)}</b>${ex?`<small>${esc(ex)}</small>`:''}${canAdd(m)?'':`<small class="low">${shut(m)?'Closed right now':'Sold out'}, take it off to send</small>`}</div><div class="step sm"><button data-a="line" data-v="${i}:-1" aria-label="One less ${esc(m.name)}">${ic('minus')}</button><b class="num">${c.qty}</b><button data-a="line" data-v="${i}:1" aria-label="One more ${esc(m.name)}">${ic('plus')}</button></div><span class="num">${egp(unit(c)*c.qty)}</span></div>`}).join('')}
  <div class="sums"><div class="sum"><span>Items</span><span class="num">${egp(sub)}</span></div>${svc?`<div class="sum"><span>Service ${D.venue.serviceRate}%</span><span class="num">${egp(svc)}</span></div>`:''}${vat?`<div class="sum"><span>VAT ${D.venue.vatRate}%</span><span class="num">${egp(vat)}</span></div>`:''}<div class="sum tot"><span>This order</span><span class="num">${egp(sub+svc+vat)}</span></div></div>
  <p class="mute" style="font-size:15px;margin-top:8px">${D.confirm?'Your waiter confirms it, then it goes to the kitchen.':'It goes straight to the kitchen.'} You pay at the end.</p></div>
  <div class="sf">${D.seated?`<button class="btn" data-a="send" ${U.busy||bad?'disabled':''}>${U.busy?'Sending…':'Send order'}</button>`:called('seat')?'<button class="btn" disabled>Waiting for a waiter to open your table</button>':'<button class="btn" data-a="seat">Ask a waiter to open your table</button>'}</div>`}
function callSheet(){const w=called('waiter');return head('Call your waiter')+`<div class="sc">${w?`<p class="mute" style="margin-bottom:14px" role="status">On the way${w.note?` for: ${esc(w.note)}`:''}. Need something else?</p>`:''}<div class="ask">${['Come to our table','Water','Napkins and cutlery','Clear the table','Something is wrong with our order'].map(t=>`<button class="btn line" data-a="ask" data-v="${esc(t)}">${t}</button>`).join('')}</div>
  <form id="askf"><label class="fld">Something else<input id="askt" maxlength="120" placeholder="A high chair" autocomplete="off" enterkeyhint="send"></label><div class="stack"><button class="btn" type="submit">Call</button></div></form></div>`}
const billSheet=()=>head('How will you pay?')+`<div class="sc"><div class="ask">${[['card','Card, bring the machine'],['cash','Cash'],['instapay','InstaPay']].map(([k,l])=>`<button class="btn line" data-a="billby" data-v="${k}">${l}</button>`).join('')}</div></div>`;

/* ---------- actions ---------- */
const go=(v,o)=>{U.view=v;if(v==='table')U.ready=0;paint(true);scrollTo({top:0,behavior:o?.smooth?'smooth':'auto'});spy()};
async function live(quiet){try{const n=await api('/live'),was=D.bill?.orders||[];const wasSeated=D.seated;Object.assign(D,n);
    const ready=(n.bill?.orders||[]).filter(o=>o.status==='ready'&&was.some(w=>w.no===o.no&&w.status!=='ready'));
    if(ready.length){U.flash=['Your order is ready','It is on its way to your table.'];if(U.view!=='table')U.ready=1;navigator.vibrate?.([120,60,120]);setTimeout(()=>{U.flash=null;paint()},20000)}
    else if(!wasSeated&&D.seated)toast('Your table is open. You can order now.');
    if(U.paying&&D.seated&&!U.paying.failed&&(D.bill?.bill.paid||0)>U.paying.before)mem.set('paying',null);
    if(sheet.open&&U.sheet==='cart')reSheet(cartSheet())}
  catch(e){if(!quiet)toast(e.message)}paint()}
const ACT={
  view:v=>{U.q=null;if(v!==U.view)go(v);else scrollTo({top:0,behavior:'smooth'});if(v==='table')live(true)},
  vendor:v=>{U.vendor=U.vendor===v?null:v;U.cat=null;paint(true);spy()},
  cat:v=>{U.cat=+v;U.jump=Date.now();document.getElementById('c'+v)?.scrollIntoView({behavior:matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth'});mark()},
  find:()=>{U.q='';paint(true);$('#q').focus();const top=$('.bar').offsetTop;if(scrollY<top)scrollTo(0,top)},
  unfind:()=>{U.q=null;paint(true);spy()},
  item:v=>{U.open={id:v,qty:1,opts:[],note:''};openSheet(itemSheet(),item(v).name)},
  add:v=>{const m=item(v);if(m.options.length)return ACT.item(v);if(put({id:v,qty:1,opts:[],note:''})){U.flash=null;paint(true)}},
  qty:v=>{const left=D.left[U.open.id]??20;U.open.qty=Math.max(1,Math.min(20,left,U.open.qty+ +v));reSheet(itemSheet())},
  put:()=>{const P=U.open,m=item(P.id),miss=m.options.find(g=>g.required&&!P.opts.some(o=>o.group===g.name));
    if(miss){P.miss=miss.name;reSheet(itemSheet());sheet.querySelector('.need')?.scrollIntoView({block:'center'});return toast(`Pick one: ${miss.name}`)}
    if(put({id:P.id,qty:P.qty,opts:P.opts,note:P.note.trim()})){U.flash=null;closeSheet();paint(true)}},
  cart:()=>{openSheet(cartSheet(),'Your order');U.sheet='cart'},
  line:v=>{const [i,d]=v.split(':').map(Number),c=cart[i];if(!c)return;if(d>0&&(D.left[c.id]!=null&&inCart(c.id)>=D.left[c.id]||c.qty>=20))return toast(D.left[c.id]!=null?`Only ${D.left[c.id]} left`:'That is the most for one order');
    c.qty+=d;if(c.qty<1)cart.splice(i,1);saveCart();paint();if(cart.length)reSheet(cartSheet());else closeSheet()},
  close:closeSheet,
  send:async()=>{if(U.busy||!cart.length)return;U.busy=true;reSheet(cartSheet());
    // One key per order, kept until it is through, so a lost connection never orders twice.
    if(!U.key){U.key='g'+Date.now().toString(36)+Math.random().toString(36).slice(2,10);mem.set('key',U.key)}
    try{const r=await api('/order',{items:cart.map(c=>({menuItemId:c.id,qty:c.qty,note:c.note,options:c.opts.map(o=>({group:o.group,name:o.name}))}))},{'idempotency-key':U.key});
      cart=[];saveCart();D.bill=r.bill;U.busy=false;U.flash=r.confirm?['Sent to your waiter','They confirm it, then it goes to the kitchen.']:['Order sent','We are preparing it. You can add more any time.'];closeSheet();go('table');live(true);setTimeout(()=>{U.flash=null;paint()},12000)}
    catch(e){U.busy=false;toast(e.offline?'No connection. Your order is kept, try again in a moment.':e.message);if(!e.offline)await live(true);if(sheet.open)reSheet(cartSheet())}},
  seat:async()=>{try{Object.assign(D,await api('/call',{kind:'seat'}))}catch(e){toast(e.message);if(e.code==='seated')await live(true)}paint();if(sheet.open)reSheet(cartSheet())},
  call:()=>openSheet(callSheet(),'Call your waiter'),
  ask:async v=>{try{Object.assign(D,await api('/call',{kind:'waiter',note:v==='Come to our table'?'':v}));closeSheet();toast('Your waiter is on the way')}catch(e){toast(e.message)}paint()},
  bill:()=>openSheet(billSheet(),'How will you pay?'),
  billby:async v=>{try{await api('/bill',{method:v});closeSheet();toast('Your waiter is bringing the bill');await live(true)}catch(e){toast(e.message)}},
  split:v=>{U.split=v;paint();if(v==='some')$('#amt').focus()},
  people:v=>{U.people=Math.max(2,Math.min(30,U.people+ +v));paint()},
  tip:v=>{U.tip=+v;paint()},
  pay:async()=>{if(U.busy)return;const left=D.bill.bill.remaining,sh=share(left);if(!sh)return;U.busy=true;paint();
    try{const r=await api('/pay',{tip:Math.round(sh*U.tip/100),...(sh<left?{amount:sh}:{})});mem.set('paying',{before:D.bill.bill.paid||0});location.href=r.checkoutUrl}
    catch(e){U.busy=false;toast(e.message);await live(true)}},
};
document.addEventListener('click',e=>{const el=e.target.closest('[data-a]');if(el&&!el.disabled&&D)ACT[el.dataset.a]?.(el.dataset.v)});
document.addEventListener('input',e=>{const t=e.target;
  if(t.id==='q'){U.q=t.value;$('#list').innerHTML=list();lastHtml=''}
  else if(t.id==='note')U.open.note=t.value;
  else if(t.id==='amt'){U.amount=t.value.replace(',','.');const sh=share(D.bill.bill.remaining),b=$('#paybtn');b.disabled=!sh;b.textContent=payLabel(sh,Math.round(sh*U.tip/100));lastHtml=''}
  else if(t.dataset.g){const P=U.open,g=item(P.id).options[+t.dataset.g],c=g.choices[+t.dataset.c];
    P.opts=P.opts.filter(o=>o.group!==g.name||g.multi&&o.name!==c.name);if(t.checked)P.opts.push({group:g.name,name:c.name,price:c.price});
    if(P.miss===g.name)P.miss=null;const st=`[data-g="${t.dataset.g}"][data-c="${t.dataset.c}"]`;reSheet(itemSheet());sheet.querySelector(st)?.focus()}});
/* A picked optional choice can be taken off by tapping it again. */
sheet.addEventListener('click',e=>{const t=e.target;if(t.type!=='radio'||!U.open)return;const g=item(U.open.id).options[+t.dataset.g],c=g.choices[+t.dataset.c];
  if(!g.required&&U.open.was===t.dataset.g+':'+t.dataset.c){U.open.opts=U.open.opts.filter(o=>o.group!==g.name);U.open.was=null;reSheet(itemSheet())}else U.open.was=U.open.opts.some(o=>o.group===g.name&&o.name===c.name)||t.checked?t.dataset.g+':'+t.dataset.c:null});
document.addEventListener('submit',e=>{e.preventDefault();if(e.target.id==='askf'){const v=$('#askt').value.trim();ACT.ask(v||'Come to our table')}});

/* The category on screen lights up in the bar. */
function mark(){document.querySelectorAll('.chips button').forEach((b,i)=>{const on=i===U.cat;if(on&&!b.classList.contains('on')){const p=b.parentElement;p.scrollTo({left:b.offsetLeft-p.offsetLeft-16,behavior:'smooth'})}b.classList.toggle('on',on)})}
function spy(){if(U.view!=='menu'||U.q!=null||Date.now()-(U.jump||0)<700)return;const S=[...document.querySelectorAll('section[id^=c]')];let k=0;for(const s of S)if(s.getBoundingClientRect().top<140)k=+s.id.slice(1);if(S.length&&U.cat!==k){U.cat=k;mark()}}
let spyT;addEventListener('scroll',()=>{if(!spyT)spyT=requestAnimationFrame(()=>{spyT=null;spy()})},{passive:true});addEventListener('scrollend',()=>{U.jump=0;spy()});

/* ---------- start ---------- */
(async()=>{
  try{D=await api('')}catch(e){page.innerHTML=`<div class="wait"><h1>${e.status===404?'This code does not work any more':'The menu did not open'}</h1><p>${e.status===404?'Ask your waiter for the menu.':esc(e.message)}</p>${e.status===404?'':'<button class="btn" onclick="location.reload()">Try again</button>'}</div>`;return}
  document.title=`${D.venue.name} · Table ${D.table.name}`;paintBrand();tidyCart();
  const back=new URLSearchParams(location.search);
  if(back.has('paid')){U.paying={before:0,...mem.get('paying'),failed:back.get('success')==='false'};U.view='table';history.replaceState(null,'',location.pathname)}
  paint(true);spy();
  let fast=U.paying?20:0;
  const tick=async()=>{if(document.visibilityState==='visible'&&!U.busy)await live(true);fast=Math.max(0,fast-1);setTimeout(tick,fast?3000:8000)};
  setTimeout(tick,U.paying?1500:8000);
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'&&!U.busy)live(true)});
})();
})();
