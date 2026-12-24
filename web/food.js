/* Event F&B for guests: WhatsApp number first, then every vendor at the event, one order across
   them, and the order's way from "sent" to "ready". Uses lite.js. */
(()=>{
const SLUG=location.pathname.split('/')[2]||'',Q=new URLSearchParams(location.search),page=$('#page'),dock=$('#dock');
const LINK=Q.get('o'),mk=k=>`xtra.food.${SLUG}.${k}`;
const read=k=>{try{return JSON.parse(keep.get(mk(k)))}catch(_){return null}},write=(k,v)=>keep.set(mk(k),v==null?null:JSON.stringify(v));
let D=null,TOKEN=keep.get('xtra.guest'),ORD=null,ONE=null; // ORD: all my orders, ONE: the one a WhatsApp link opened
let cart=read('cart');if(!Array.isArray(cart))cart=[];      // {id,qty,opts:[{group,name,price}],note}
const J={phone:keep.get('xtra.food.phone')||'',name:keep.get('xtra.food.name')||'',sent:false,test:null,busy:false,change:false};
const U={cat:null,q:null,open:null,pay:null,to:read('to')||'pick',table:read('table')||'',busy:false,key:read('key'),flash:null,paying:null,sheet:null};
// Paymob comes back here with its answer in the address.
if(LINK&&Q.get('success')){U.paying=Q.get('success')==='false'?{failed:true,o:LINK}:{o:LINK,at:Date.now()}}
if(LINK)history.replaceState(null,'',location.pathname+'?o='+encodeURIComponent(LINK)+(location.hash||'#orders'));

const auth=()=>TOKEN?{authorization:'Bearer '+TOKEN}:{};
const view=()=>{const h=location.hash;return h.startsWith('#v-')&&D.vendors.some(v=>v.id===h.slice(3))?{k:'vendor',id:h.slice(3)}:h==='#orders'?{k:'orders'}:{k:'home'}};
const vend=id=>D.vendors.find(v=>v.id===id),item=id=>D.menu.find(m=>m.id===id);
const shut=v=>v.status==='closed'||!D.event.open;
const canAdd=m=>!m.soldOut&&!shut(vend(m.vendorId));

/* ---------- cart ---------- */
const unit=c=>item(c.id).price+c.opts.reduce((s,o)=>s+(o.price||0),0);
const count=()=>cart.reduce((s,c)=>s+c.qty,0),subtotal=()=>cart.reduce((s,c)=>s+unit(c)*c.qty,0);
/** Rounded per vendor, the same as the server: each vendor's part is its own order. */
const fee=()=>cartVendors().reduce((s,v)=>s+Math.round(cart.filter(c=>item(c.id).vendorId===v.id).reduce((x,c)=>x+unit(c)*c.qty,0)*D.event.feeBps/1e4),0);
const cartVendors=()=>D.vendors.filter(v=>cart.some(c=>item(c.id).vendorId===v.id));
const inCart=id=>cart.filter(c=>c.id===id).reduce((s,c)=>s+c.qty,0);
const saveCart=()=>{write('cart',cart.length?cart:null);U.key=null;write('key',null)};
/* On a free event: what this guest can still have, after the orders sent and what is in the cart now.
   A limit is for the whole event (by type or in total), for one vendor, or for one section of its menu. */
const KINDS={food:['food item','food items'],drink:['drink','drinks'],dessert:['dessert','desserts'],total:['item','items']};
const isFree=()=>D.event.free;
const eventCaps=()=>isFree()?Object.entries(D.event.limits||{}).filter(([k])=>k==='total'||D.menu.some(m=>m.kind===k)).map(([k,max])=>({k,max})):[];
const vendorCap=v=>isFree()&&v.limits.total!=null?{v:v.id,max:v.limits.total}:null,catCap=(v,c)=>isFree()&&v.limits.categories?.[c]!=null?{v:v.id,c,max:v.limits.categories[c]}:null;
const caps=()=>[...eventCaps(),...D.vendors.flatMap(v=>[vendorCap(v),...Object.keys(v.limits?.categories||{}).map(c=>catCap(v,c))].filter(Boolean))];
const hits=(L,m)=>(!L.k||L.k==='total'||L.k===m.kind)&&(!L.v||L.v===m.vendorId)&&(L.c==null||L.c===m.category);
const had=L=>(ORD||[]).filter(c=>!c.total).flatMap(c=>c.orders).filter(o=>o.status!=='cancelled').flatMap(o=>o.items.map(i=>({qty:i.qty,kind:i.kind,vendorId:o.vendorId,category:item(i.itemId)?.category??i.category}))).reduce((s,i)=>s+(hits(L,i)?i.qty:0),0);
const picked=L=>cart.reduce((s,c)=>s+(hits(L,item(c.id))?c.qty:0),0);
const leftOf=L=>L.max-had(L)-picked(L);
const capWord=(L,n)=>L.c!=null?`from ${L.c} at ${vend(L.v).name}`:L.v?`item${n===1?'':'s'} from ${vend(L.v).name}`:KINDS[L.k][n===1?0:1];
/** The limit that stops one more of this item, if any. */
const full=(m,n=1)=>caps().find(L=>hits(L,m)&&leftOf(L)<n);
const sayFull=L=>{const l=leftOf(L);return !L.max?`You can't order ${capWord(L,2)} at this event`:l>0?`You can have ${l} more ${capWord(L,l)}`:`Each guest can have ${L.max} ${capWord(L,L.max)}`};
const over=()=>caps().filter(L=>picked(L)&&leftOf(L)<0);
function allowance(v){if(!isFree())return '';const E=eventCaps().filter(L=>L.max),V=v&&vendorCap(v),L=V?[...E,V]:E,own=!v&&D.vendors.some(x=>vendorCap(x)||Object.keys(x.limits.categories||{}).length);
  return `<section class="allow" aria-label="What you can still have"><p><b>It's all free.</b>${L.length?` ${L.some(l=>(l.k==='total'||l.v)&&leftOf(l)<=0)||L.every(l=>leftOf(l)<=0)?`You have picked everything you can have${V&&leftOf(V)<=0?' here':''}.`:'You can still have:'}`:own?' Each stand shows how much you can have.':' Pick what you like.'}</p>${L.length?`<div>${L.map(l=>{const n=Math.max(0,leftOf(l));return `<span class="${n?'':'nil'}"><b class="num">${n}</b>${l.v?`item${n===1?'':'s'} here`:KINDS[l.k][n===1?0:1]+(l.k==='total'&&L.length>1?' in total':'')}</span>`}).join('')}</div>`:''}</section>`}
const leftTag=(L,w='')=>{if(!L)return '';const n=Math.max(0,leftOf(L));return `<span class="cap ${n?'':'nil'}">${n?`${n} left${w}`:L.max?'None left'+w:'Not included'}</span>`};
/** Drop what left the menu, and picks or prices that changed since. */
function tidyCart(){const was=JSON.stringify(cart);cart=cart.filter(c=>{const m=item(c.id);if(!m||!Array.isArray(c.opts))return false;
    c.opts=c.opts.flatMap(o=>{const ch=m.options.find(g=>g.name===o.group)?.choices.find(x=>x.name===o.name);return ch?[{group:o.group,name:o.name,price:ch.price}]:[]});
    return m.options.every(g=>!g.required||c.opts.some(o=>o.group===g.name))});if(JSON.stringify(cart)!==was)saveCart()}
function putIn(l){const m=item(l.id),f=full(m,l.qty);if(f){toast(sayFull(f));return false}if(m.left!=null&&inCart(l.id)+l.qty>m.left){toast(`Only ${m.left} left`);return false}
  const had=cart.find(c=>c.id===l.id&&c.note===l.note&&JSON.stringify(c.opts)===JSON.stringify(l.opts));
  if((had?.qty||0)+l.qty>20){toast('That is the most for one order');return false}
  if(had)had.qty+=l.qty;else cart.push(l);saveCart();return true}

/* ---------- 1. your number ---------- */
const pic=(e,cls='')=>e.photoUrl?`<img ${cls} src="${esc(e.photoUrl)}" alt="">`:'';
function cover(small){const e=D.event,v=D.venue;return `<header class="cover ${e.photoUrl?'pic':''} ${small?'':'tall'}">${pic(e)}<div class="in"><div class="who">${v.logoUrl?`<img class="logo" src="${esc(v.logoUrl)}" alt="">`:''}<h1 dir="auto">${esc(e.name)}</h1><p dir="auto">${esc(v.name)}, ${new Date(e.startsAt).toLocaleDateString('en-GB',{weekday:'long',day:'numeric',month:'long',timeZone:'Africa/Cairo'})}</p></div></div></header>`}
function joinView(){return cover()+`<div class="join">${J.sent?`<h2>Check your WhatsApp</h2><p class="mute">We sent a 6-digit code to ${esc(nicePhone(J.phone))}.</p>
  <form id="codef"><label class="fld">Code<input id="code" class="code" inputmode="numeric" autocomplete="one-time-code" maxlength="6" placeholder="000000" enterkeyhint="go"></label>${J.test?`<p class="mute test">Test mode, your code is ${esc(J.test)}</p>`:''}
  <div class="stack"><button class="btn" type="submit" ${J.busy?'disabled':''}>${J.busy?'Checking…':'See the food'}</button><button class="btn line" type="button" data-a="renum">Change my number</button></div></form>`
  :`<h2>Skip the queue</h2><p class="mute">Order from your phone. ${D.whatsapp?'We send you a WhatsApp when your food is ready.':'This page tells you when your food is ready.'}</p>
  <form id="numf"><label class="fld">Your WhatsApp number<input id="phone" type="tel" inputmode="tel" autocomplete="tel" placeholder="010 1234 5678" value="${esc(J.phone?nicePhone(J.phone):'')}"><small>Not an Egyptian number? Start with + and your country code.</small></label>
  <label class="fld">Your name<input id="name" autocomplete="name" maxlength="60" placeholder="Nour Adel" value="${esc(J.name)}" enterkeyhint="go"></label>
  <div class="stack"><button class="btn" type="submit" ${J.busy?'disabled':''}>${J.busy?'Sending…':'Send me a code'}</button></div></form>`}</div><footer class="foot">${POWERED}</footer>`}
const phoneOf=raw=>{let d=raw.replace(/[^\d+]/g,'');if(d.startsWith('00'))d='+'+d.slice(2);if(d.startsWith('+'))return /^\+20/.test(d)?(/^\+200?1\d{9}$/.test(d)?d.replace('+200','+20'):null):/^\+\d{8,15}$/.test(d)?d:null;
  d=d.replace(/^20(?=1\d{9}$)/,'').replace(/^0/,'');return /^1\d{9}$/.test(d)?'+20'+d:null};

/* ---------- 2. the vendors ---------- */
const WORD={busy:'Busy, takes a bit longer',closed:'Closed right now'};
function liveBar(){const L=(ORD||[]).flatMap(c=>c.orders).filter(o=>['new','preparing','ready','unpaid'].includes(o.status));if(!L.length)return '';
  const r=L.filter(o=>o.status==='ready');return `<button class="live ${r.length?'ready':''}" data-a="go" data-v="orders"><span>${r.length?`<b>${r.length>1?`${r.length} orders are ready`:`Order #${esc(r[0].code)} is ready`}</b><small dir="auto">${esc([...new Set(r.map(o=>o.vendor))].join(', '))}</small>`:`<b>${L.length>1?`${L.length} orders`:`Order #${esc(L[0].code)}`} on the way</b><small dir="auto">${esc([...new Set(L.map(o=>o.vendor))].join(', '))}</small>`}</span><em>See</em></button>`}
const notOpen=()=>D.event.open?'':`<div class="note" role="status"><div><b>Orders are closed right now</b><p>You can look at the menus until they open.</p></div></div>`;
function homeView(){const L=D.vendors.filter(v=>D.menu.some(m=>m.vendorId===v.id));
  return cover(1)+liveBar()+notOpen()+allowance()+`<main class="stands">${L.map(v=>{const n=cart.filter(c=>item(c.id).vendorId===v.id).reduce((s,c)=>s+c.qty,0),M=D.menu.filter(m=>m.vendorId===v.id),img=v.photoUrl||M.find(m=>m.photoUrl)?.photoUrl;
    return `<button class="stand ${v.status}" data-a="go" data-v="v-${v.id}"><span class="ph">${img?`<img src="${esc(img)}" alt="" loading="lazy">`:esc([...v.name][0].toUpperCase())}</span><span class="tx"><b dir="auto">${esc(v.name)}</b>${WORD[v.status]?`<span class="st ${v.status}">${WORD[v.status]}</span>`:''}<small dir="auto">${esc(v.about||[...new Set(M.map(m=>m.category))].slice(0,3).join(', '))}</small>${leftTag(vendorCap(v),' for you')}</span>${n?`<span class="n num" aria-label="${n} in your order">${n}</span>`:''}</button>`}).join('')||'<p class="none">The vendors are still setting up. Come back in a little while.</p>'}</main>
  <footer class="foot">Allergies? Ask at the stand before you order.<br>${J.phone?`Ordering as ${esc(J.name||'you')}, ${esc(nicePhone(J.phone))}. <button class="lnk" data-a="out">Not you?</button>`:''}${POWERED}</footer>`}

/* ---------- 3. one vendor's menu ---------- */
const norm=s=>s.toLowerCase().normalize('NFKD').replace(/[\u0300-\u036f\u064b-\u065f]/g,'').replace(/[أإآ]/g,'ا');
const mine=v=>D.menu.filter(m=>m.vendorId===v.id),cats=v=>[...new Set(mine(v).map(m=>m.category))];
function row(m){const n=inCart(m.id),ok=canAdd(m);
  return `<div class="it ${m.soldOut?'out':''}"><button class="open" dir="auto" data-a="item" data-v="${m.id}"><b>${esc(m.name)}</b>${m.description?`<p>${esc(m.description)}</p>`:''}<span class="pr">${isFree()?'':`<span class="num">${m.price?egp(m.price):'Free'}</span>`}${m.soldOut?'<span class="low">Sold out</span>':m.left!=null&&m.left<=5?`<span class="low">${m.left} left</span>`:''}</span></button>
  ${m.photoUrl||ok?`<div class="side">${m.photoUrl?`<div class="ph"><img src="${esc(m.photoUrl)}" alt="" loading="lazy"></div>`:''}${ok?`<button class="add ${n?'has':full(m)?'full':''}" data-a="add" data-v="${m.id}" aria-label="Add ${esc(m.name)}${n?`, ${n} in your order`:''}">${n||ic('plus')}</button>`:''}</div>`:''}</div>`}
function listOf(v){if(U.q?.trim()){const q=norm(U.q.trim()).split(/\s+/),L=mine(v).filter(m=>{const t=norm([m.name,m.description,m.category].join(' '));return q.every(w=>t.includes(w))});
    return L.length?`<section class="sec"><div class="items">${L.map(row).join('')}</div></section>`:`<p class="none">Nothing here matches "${esc(U.q.trim())}".</p>`}
  return cats(v).map((c,i)=>`<section class="sec" id="c${i}"><h2 dir="auto">${esc(c)}${leftTag(catCap(v,c))}</h2><div class="items">${mine(v).filter(m=>m.category===c).map(row).join('')}</div></section>`).join('')}
function vendorView(v){const C=cats(v);
  return `<header class="vtop ${v.photoUrl?'pic':''}">${v.photoUrl?`<img src="${esc(v.photoUrl)}" alt="">`:''}<button class="round" data-a="go" data-v="home" aria-label="All vendors">${ic('back')}</button><div><h1 dir="auto">${esc(v.name)}</h1>${v.about?`<p dir="auto">${esc(v.about)}</p>`:''}</div></header>
  ${notOpen()||(WORD[v.status]?`<div class="note" role="status"><p>${esc(v.name)} is ${v.status==='busy'?'busy. Orders take a bit longer.':'closed right now.'}</p></div>`:'')}${allowance(v)}
  ${U.q!=null?`<div class="bar"><span class="find">${ic('find')}</span><input id="q" type="search" placeholder="Search ${esc(v.name)}" aria-label="Search this menu" value="${esc(U.q)}" autocomplete="off" enterkeyhint="search"><button class="x" data-a="unfind">Cancel</button></div>`
  :`<div class="bar"><button class="find" data-a="find" aria-label="Search this menu">${ic('find')}</button><div class="chips" data-side="chips">${C.map((c,i)=>`<button data-a="cat" data-v="${i}" class="${U.cat===i?'on':''}" dir="auto">${esc(c)}</button>`).join('')}</div></div>`}
  <main id="list">${listOf(v)}</main>`}

/* ---------- 4. orders ---------- */
const LABEL={new:'Sent',preparing:'Being prepared',ready:'Ready',done:'Picked up',cancelled:'Cancelled',unpaid:'Not paid yet'};
function ticket(o){const k={new:0,preparing:1,ready:2}[o.status],lines=`<ul>${o.items.map(i=>`<li><span class="num">${i.qty}×</span><div dir="auto">${esc(i.name)}${i.extras||i.note?`<small>${esc([i.extras,i.note].filter(Boolean).join(', '))}</small>`:''}</div></li>`).join('')}</ul>`;
  const how=o.status==='ready'?(o.table?`On its way to table ${esc(o.table)}`:`Show this number at ${esc(o.vendor)}`):o.status==='cancelled'?`${esc(o.reason||'The stand could not make it.')}${o.refunded?` ${egp(o.total)} is on its way back to your card.`:o.refundDue?` ${egp(o.total)} goes back to your card.`:''}`:'';
  const due=k!=null&&!o.paid&&o.total&&o.pay==='stand'?`Pay ${egp(o.total)} ${o.table?'when it arrives':'when you pick it up'}`:k!=null&&o.paid&&o.total?`Paid${o.table?`. It comes to table ${esc(o.table)}`:''}`:'';
  return `<article class="tkt ${o.status}"><div class="no"><b class="num" aria-label="Order number ${esc(o.code)}">#${esc(o.code)}</b><span dir="auto">${esc(o.vendor)}</span></div><div class="bd"><p class="stt">${o.status==='done'&&o.table?'Delivered':LABEL[o.status]}<small class="num">${time(o.readyAt&&o.status==='ready'?o.readyAt:o.at)}</small></p>${how?`<p class="how">${how}</p>`:''}${k!=null?`<div class="track ${o.status}" aria-hidden="true">${[0,1,2].map(i=>`<i class="${i<=k?'on':''} ${i===k&&k<2?'now':''}"></i>`).join('')}</div>`:''}${lines}${due?`<p class="due">${due}</p>`:''}</div></article>`}
function payNote(c){const waiting=c.orders.some(o=>o.status==='unpaid');if(!waiting)return '';const P=U.paying?.o===c.token?U.paying:null;
  if(P&&!P.failed&&Date.now()-P.at<90e3)return `<div class="note" role="status"><div><b>Confirming your payment</b><p>This takes a few seconds.</p></div></div>`;
  return `<div class="note ${P?.failed?'bad':''}"><div><b>${P?.failed?'The payment did not go through':'Pay to send this order'}</b><p>${P?.failed?'You were not charged. Try again.':'The stand starts once it is paid.'}</p></div><button class="btn sm" data-a="pay" data-v="${c.token}">Pay ${egp(c.total)}</button></div>`}
function ordersView(){const L=TOKEN?ORD:ONE?[ONE]:null;
  if(!L)return `<div class="tbl"><h1>Your orders</h1><p class="mute">Loading…</p></div>`;
  const live=c=>c.orders.some(o=>['unpaid','new','preparing','ready'].includes(o.status)),now=L.filter(live),old=L.filter(c=>!live(c));
  const rank={ready:0,unpaid:1,preparing:2,new:3,done:4,cancelled:5},set=c=>payNote(c)+[...c.orders].sort((a,b)=>rank[a.status]-rank[b.status]).map(ticket).join('');
  return `<div class="tbl ord"><h1>Your orders</h1>${U.flash?`<div class="note ok" role="status"><div><b>${esc(U.flash[0])}</b><p>${esc(U.flash[1])}</p></div></div>`:''}
  ${L.length?'':'<p class="mute">Nothing yet. Pick something from the stands.</p>'}${now.map(set).join('')}${old.length?`<h2>${now.length?'Earlier':'Done'}</h2>${old.map(set).join('')}`:''}
  <div class="stack"><button class="btn ${now.length?'line':''}" data-a="go" data-v="home">${L.length?'Order more':'See the vendors'}</button></div></div>`}

/* ---------- painting ---------- */
function paint(force){const v=view();let h,d=false;
  if(!TOKEN&&!(ONE&&v.k==='orders'))h=joinView();else{d=!!TOKEN;h=v.k==='vendor'?vendorView(vend(v.id)):v.k==='orders'?ordersView():homeView()}
  put(page,h,force);
  dock.hidden=!d;if(!d)return;const n=v.k==='orders'?0:count(),ready=(ORD||[]).some(c=>c.orders.some(o=>o.status==='ready'));
  dock.innerHTML=`<div class="in">${n?`<div class="cart"><button class="btn wide sp" data-a="cart"><span>See your order (${n})</span>${isFree()?'':`<span class="num">${egp(subtotal())}</span>`}</button></div>`:''}<div class="tabs two"><button data-a="go" data-v="home" class="${v.k!=='orders'?'on':''}">${ic('shop')}Vendors</button><button data-a="go" data-v="orders" class="${v.k==='orders'?'on':''}"><span class="wrap">${ic('bill')}${ready&&v.k!=='orders'?'<i class="dot"></i>':''}</span>My orders</button></div></div>`}

/* ---------- sheets ---------- */
function itemSheet(){const P=U.open,m=item(P.id),v=vend(m.vendorId),can=canAdd(m),each=m.price+P.opts.reduce((s,o)=>s+o.price,0);
  return `<button class="close over" data-a="close" aria-label="Close">${ic('x')}</button><div class="sc" ${m.photoUrl?'':'style="padding-top:22px"'}>${m.photoUrl?`<img class="hero" src="${esc(m.photoUrl)}" alt="">`:''}<h2 dir="auto" ${m.photoUrl?'':'style="padding-right:44px"'}>${esc(m.name)}</h2>${m.description?`<p class="desc" dir="auto">${esc(m.description)}</p>`:''}${isFree()?'':`<p class="price num">${m.price?egp(m.price):'Free'}</p>`}
  ${m.options.map((g,gi)=>`<fieldset class="grp"><legend dir="auto">${esc(g.name)}<span class="${P.miss===g.name?'need':''}">${g.required?(g.multi?'Pick at least one':'Pick one'):g.multi?'Pick any':'Optional'}</span></legend>${g.choices.map((c,ci)=>{const on=P.opts.some(o=>o.group===g.name&&o.name===c.name);return `<label class="opt"><input type="${g.multi||!g.required?'checkbox':'radio'}" id="o${gi}-${ci}" name="g${gi}" data-g="${gi}" data-c="${ci}" ${on?'checked':''} ${can?'':'disabled'}><span dir="auto">${esc(c.name)}</span>${c.price?`<span class="num mute">+${egp(c.price)}</span>`:''}</label>`}).join('')}</fieldset>`).join('')}
  ${can?`<label class="fld">Anything to tell the stand?<input id="note" maxlength="200" placeholder="No onions" value="${esc(P.note)}" autocomplete="off"></label>`:''}</div>
  <div class="sf">${can?`<div class="step"><button data-a="qty" data-v="-1" aria-label="One less">${ic('minus')}</button><b class="num">${P.qty}</b><button data-a="qty" data-v="1" aria-label="One more">${ic('plus')}</button></div><button class="btn sp" data-a="put"><span>Add to order</span>${isFree()?'':`<span class="num">${egp(each*P.qty)}</span>`}</button>`:`<button class="btn" disabled>${m.soldOut?'Sold out':D.event.open?`${esc(v.name)} is closed right now`:'Orders are closed right now'}</button>`}</div>`}
function cartSheet(){const e=D.event,F=fee(),tot=subtotal()+F,V=cartVendors(),much=over().length>0,bad=much||cart.some(c=>!canAdd(item(c.id))),both=!e.free&&e.payStand&&e.payOnline;
  U.pay=both?U.pay||'stand':e.payOnline&&!e.free?'online':'stand';
  return sheetHead('Your order')+`<div class="sc">${V.map(v=>`<h3 class="vh" dir="auto">${esc(v.name)}</h3>${cart.map((c,i)=>{const m=item(c.id);if(m.vendorId!==v.id)return '';const ex=[c.opts.map(o=>o.name).join(', '),c.note].filter(Boolean).join(', ');return `<div class="ln"><div dir="auto"><b>${esc(m.name)}</b>${ex?`<small>${esc(ex)}</small>`:''}${canAdd(m)?'':`<small class="low">${m.soldOut?'Sold out':'Closed right now'}, take it off to order</small>`}</div><div class="step sm"><button data-a="line" data-v="${i}:-1" aria-label="One less ${esc(m.name)}">${ic('minus')}</button><b class="num">${c.qty}</b><button data-a="line" data-v="${i}:1" aria-label="One more ${esc(m.name)}">${ic('plus')}</button></div>${e.free?'':`<span class="num">${egp(unit(c)*c.qty)}</span>`}</div>`}).join('')}`).join('')}
  ${e.toTable?`<p class="payq">Where do you want it?</p><div class="seg">${[['pick','I pick it up'],['table','To my table']].map(([k,l])=>`<button data-a="to" data-v="${k}" class="${U.to===k?'on':''}" aria-pressed="${U.to===k}">${l}</button>`).join('')}</div>${U.to==='table'?`<label class="fld">Table number<input id="table" maxlength="12" value="${esc(U.table)}" placeholder="12" autocomplete="off"></label>`:''}`:''}
  ${both&&tot?`<p class="payq">How do you want to pay?</p><div class="seg">${[['stand','At the stand'],['online','Online now']].map(([k,l])=>`<button data-a="how" data-v="${k}" class="${U.pay===k?'on':''}" aria-pressed="${U.pay===k}">${l}</button>`).join('')}</div>`:''}
  ${e.free?(much?`<div class="note bad"><p>${esc(over().map(L=>`Take off ${-leftOf(L)} ${capWord(L,-leftOf(L))}`).join('. '))}. That is over what you can have.</p></div>`:'<p class="mute small">Nothing to pay.</p>'):`<div class="sums">${F?`<div class="sum"><span>Items</span><span class="num">${egp(subtotal())}</span></div><div class="sum"><span>Service fee ${e.feeBps/100}%</span><span class="num">${egp(F)}</span></div>`:''}<div class="sum tot"><span>Total</span><span class="num">${egp(tot)}</span></div></div>`}
  ${V.length>1?`<p class="mute small">${V.length} stands make this. Each one gives you its own number.</p>`:''}</div>
  <div class="sf"><button class="btn" data-a="send" ${U.busy||bad||!e.open?'disabled':''}>${U.busy?'Sending…':!e.open?'Orders are closed right now':U.pay==='online'&&tot?`Pay ${egp(tot)}`:'Send order'}</button></div>`}
onSheetClose=()=>{U.open=null;U.sheet=null};

/* ---------- server ---------- */
let knownReady=null;
async function loadMenu(){D=await call('GET','/public/food/'+encodeURIComponent(SLUG));tidyCart()}
async function loadOrders(){
  if(TOKEN){try{ORD=await call('GET',`/public/food/${encodeURIComponent(SLUG)}/orders`,null,auth())}catch(e){if(e.status!==401)throw e;TOKEN=null;ORD=null;keep.set('xtra.guest',null)}}
  if(!TOKEN&&LINK)ONE=await call('GET','/public/food-order/'+encodeURIComponent(LINK));
  const all=(TOKEN?ORD:ONE?[ONE]:[]).flatMap(c=>c.orders),r=new Set(all.filter(o=>o.status==='ready').map(o=>o.id));
  if(knownReady&&[...r].some(id=>!knownReady.has(id))){U.flash=null;ring();const o=all.find(o=>r.has(o.id)&&!knownReady.has(o.id));toast(`Order #${o.code} from ${o.vendor} is ready`)}
  knownReady=r}
let ticks=0,polling=false;
async function poll(){if(polling||document.visibilityState!=='visible'||!D)return;polling=true;ticks++;
  try{const waits=(TOKEN?ORD||[]:ONE?[ONE]:[]).some(c=>c.orders.some(o=>['unpaid','new','preparing','ready'].includes(o.status)));
    if((TOKEN||ONE)&&(waits||ticks%5===0))await loadOrders();if(ticks%4===0){await loadMenu();if(sheet.open&&U.sheet==='cart'&&!document.activeElement?.matches('#sheet input'))cart.length?reSheet(cartSheet()):closeSheet()}
    if(!document.activeElement?.matches('#page input'))paint()}catch(_){}polling=false}
setInterval(poll,5000);document.addEventListener('visibilitychange',poll);

/* ---------- actions ---------- */
const jump=v=>{hush();U.q=null;U.cat=null;const h=v==='home'?'':'#'+v;if(location.hash!==h){history.pushState(null,'',location.pathname+location.search+h)}paint(true);scrollTo(0,0);spy()};
const ACT={
  close:closeSheet,
  go:v=>{jump(v);if(v==='orders')loadOrders().then(()=>paint()).catch(()=>{})},
  renum:()=>{J.sent=false;J.test=null;paint(true);$('#phone').focus()},
  out:()=>{TOKEN=null;ORD=null;keep.set('xtra.guest',null);keep.set('xtra.food.phone',null);keep.set('xtra.food.name',null);Object.assign(J,{phone:'',name:'',sent:false});jump('home')},
  find:()=>{U.q='';paint(true);$('#q').focus()},unfind:()=>{U.q=null;paint(true);spy()},
  cat:v=>{U.cat=+v;U.jump=Date.now();document.getElementById('c'+v)?.scrollIntoView({behavior:calm()?'auto':'smooth'});mark()},
  item:v=>{U.open={id:v,qty:1,opts:[],note:''};openSheet(itemSheet(),item(v).name)},
  add:v=>{if(item(v).options.length)return ACT.item(v);if(putIn({id:v,qty:1,opts:[],note:''}))paint(true)},
  qty:v=>{const m=item(U.open.id),q=Math.max(1,Math.min(20,m.left??20,U.open.qty+ +v)),f=+v>0&&full(m,q);if(f)return toast(sayFull(f));U.open.qty=q;reSheet(itemSheet())},
  put:()=>{const P=U.open,m=item(P.id),miss=m.options.find(g=>g.required&&!P.opts.some(o=>o.group===g.name));
    if(miss){P.miss=miss.name;reSheet(itemSheet());sheet.querySelector('.need')?.scrollIntoView({block:'center'});return toast(`Pick one: ${miss.name}`)}
    if(putIn({id:P.id,qty:P.qty,opts:P.opts,note:P.note.trim()})){hush();closeSheet();paint(true)}},
  cart:()=>{openSheet(cartSheet(),'Your order');U.sheet='cart'},
  line:v=>{const [i,d]=v.split(':').map(Number),c=cart[i];if(!c)return;const left=item(c.id).left;if(d>0&&(c.qty>=20||left!=null&&inCart(c.id)>=left))return toast(left!=null?`Only ${left} left`:'That is the most for one order');const f=d>0&&full(item(c.id));if(f)return toast(sayFull(f));
    c.qty+=d;if(c.qty<1)cart.splice(i,1);saveCart();paint();cart.length?reSheet(cartSheet()):closeSheet()},
  to:v=>{U.to=v;write('to',v);reSheet(cartSheet());if(v==='table')$('#table').focus()},
  how:v=>{U.pay=v;reSheet(cartSheet())},
  send:async()=>{if(U.busy||!cart.length)return;const table=D.event.toTable&&U.to==='table'?U.table.trim():'';if(D.event.toTable&&U.to==='table'&&!table){toast('Type your table number');return $('#table').focus()}
    U.busy=true;reSheet(cartSheet());
    // One key per order, kept until it is through, so a lost connection never orders twice.
    if(!U.key){U.key='f'+Date.now().toString(36)+Math.random().toString(36).slice(2,10);write('key',U.key)}
    try{const r=await call('POST',`/public/food/${encodeURIComponent(SLUG)}/orders`,{name:J.name||'Guest',pay:U.pay,...(table?{table}:{}),items:cart.map(c=>({itemId:c.id,qty:c.qty,note:c.note,options:c.opts.map(o=>({group:o.group,name:o.name}))}))},{...auth(),'idempotency-key':U.key});
      cart=[];saveCart();U.busy=false;
      if(r.checkoutUrl){location.href=r.checkoutUrl;return}
      const online=U.pay==='online';await sheetGone();
      U.flash=online?null:['Order sent',D.whatsapp?'We send you a WhatsApp when it is ready.':'Keep this page open. It tells you when it is ready.'];
      await loadOrders().catch(()=>{});jump('orders');setTimeout(()=>{U.flash=null;paint()},15000)}
    catch(e){U.busy=false;if(e.status===401){TOKEN=null;keep.set('xtra.guest',null);closeSheet();paint(true);return toast('Please sign in again. Your order is kept.')}
      toast(e.offline?'No connection. Your order is kept, try again in a moment.':e.message);if(!e.offline)await loadMenu().catch(()=>{});if(sheet.open)cart.length?reSheet(cartSheet()):closeSheet();paint()}},
  pay:async(v,el)=>{el.disabled=true;try{const r=await call('POST',`/public/food-order/${encodeURIComponent(v)}/pay`,{});location.href=r.checkoutUrl}catch(e){toast(e.message);el.disabled=false;loadOrders().then(()=>paint(true)).catch(()=>{})}},
};
document.addEventListener('click',e=>{const el=e.target.closest('[data-a]');if(el&&!el.disabled&&D)ACT[el.dataset.a]?.(el.dataset.v,el)});
document.addEventListener('input',e=>{const t=e.target;
  if(t.id==='q'){U.q=t.value;$('#list').innerHTML=listOf(vend(view().id));lastHtml=''}
  else if(t.id==='note')U.open.note=t.value;else if(t.id==='table'){U.table=t.value;write('table',t.value)}
  else if(t.id==='name')J.name=t.value;
  else if(t.id==='code'&&/^\d{6}$/.test(t.value))t.form.requestSubmit();
  else if(t.dataset.g){const P=U.open,g=item(P.id).options[+t.dataset.g],c=g.choices[+t.dataset.c];
    P.opts=P.opts.filter(o=>o.group!==g.name||g.multi&&o.name!==c.name);if(t.checked)P.opts.push({group:g.name,name:c.name,price:c.price});if(P.miss===g.name)P.miss=null;reSheet(itemSheet())}});
document.addEventListener('submit',async e=>{e.preventDefault();if(J.busy)return;
  if(e.target.id==='numf'){const p=phoneOf($('#phone').value);J.name=$('#name').value.trim();if(!p){J.phone='';toast('Check your number. Egyptian mobiles are 11 digits, like 010 1234 5678.');return $('#phone').focus()}
    J.phone=p;if(!J.name){toast('Type your name, so the stand can call you');return $('#name').focus()}J.busy=true;paint(true);
    try{const r=await call('POST','/guest/otp',{phone:p,food:SLUG});J.sent=true;J.test=r.testMode?r.code:null;hush()}catch(x){toast(x.message)}J.busy=false;paint(true);$('#code')?.focus()}
  if(e.target.id==='codef'){const code=$('#code').value.trim();if(!/^\d{6}$/.test(code))return toast('The code is 6 digits');J.busy=true;paint(true);
    try{const r=await call('POST','/guest/verify',{phone:J.phone,code,firstName:J.name.split(' ')[0],food:SLUG});TOKEN=r.token;keep.set('xtra.guest',TOKEN);keep.set('xtra.food.phone',J.phone);keep.set('xtra.food.name',J.name);J.sent=false;J.busy=false;hush();await loadOrders().catch(()=>{});paint(true);scrollTo(0,0)}
    catch(x){J.busy=false;paint(true);toast(x.message);$('#code')?.focus()}}});
addEventListener('popstate',()=>{if(D){U.q=null;U.cat=null;paint();spy()}});

/* The category on screen lights up in the bar. */
function mark(){document.querySelectorAll('.chips button').forEach((b,i)=>{const on=i===U.cat;if(on&&!b.classList.contains('on')){const p=b.parentElement;p.scrollTo({left:b.offsetLeft-p.offsetLeft-16,behavior:calm()?'auto':'smooth'})}b.classList.toggle('on',on)})}
function spy(){if(U.q!=null||Date.now()-(U.jump||0)<700)return;const S=[...document.querySelectorAll('section[id^=c]')];if(!S.length)return;let k=0;for(const s of S)if(s.getBoundingClientRect().top<140)k=+s.id.slice(1);if(U.cat!==k){U.cat=k;mark()}}
let spyT;addEventListener('scroll',()=>{if(!spyT)spyT=setTimeout(()=>{spyT=0;spy()},90)},{passive:true});
matchMedia('(prefers-color-scheme: dark)').addEventListener('change',()=>D&&paintBrand(D.venue.color));

(async()=>{try{await loadMenu();paintBrand(D.venue.color);
    if(TOKEN&&!J.name){const g=await call('GET','/guest/me',null,auth()).catch(()=>null);if(g?.guest){J.name=[g.guest.firstName,g.guest.lastName].filter(x=>x&&x!=='Guest').join(' ');J.phone=g.guest.phone||''}else if(!g)TOKEN=null}
    if(TOKEN&&!J.name)TOKEN=null;
    if(TOKEN||LINK)await loadOrders().catch(()=>{});paint(true);spy()}
  catch(e){page.innerHTML=`<div class="wait"><h1>${e.offline?'No connection':'This page is not available'}</h1><p>${e.offline?'Check your internet and open it again.':'Ask the event team for the right QR code.'}</p></div>`}})();
})();
