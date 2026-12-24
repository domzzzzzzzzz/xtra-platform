/* One vendor's screen at an event, opened from a private link with no account:
   orders as they come in, the menu, and what it sold. Uses lite.js. */
(()=>{
const TOKEN=location.pathname.split('/')[2]||'',page=$('#page'),dock=$('#dock'),U0='/vendor/'+encodeURIComponent(TOKEN);
let D=null,tab=({'#menu':'menu','#sales':'sales'})[location.hash]||'orders',seen=null,late=false;
const U={edit:null,cancel:null,busy:new Set()};
const mins=d=>Math.max(0,Math.floor((Date.now()-new Date(d))/6e4));
const ago=d=>{const m=mins(d);return m<1?'Just now':m<60?`${m} min ago`:time(d)};

/* ---------- orders ---------- */
const NEXT={new:['preparing','Start'],preparing:['ready','Ready'],ready:['done','Handed over']};
const COL=[['new','New','New orders show here with a sound.'],['preparing','Preparing','Nothing on the go.'],['ready','Ready','Nothing waiting to be picked up.']];
const owes=o=>o.pay==='stand'&&!o.paid&&o.total>0;
function card(o){const [to,l]=NEXT[o.status],b=U.busy.has(o.id),m=mins(o.at);
  return `<article class="o ${o.status}"><header><b class="num" aria-label="Order ${esc(o.code)}">#${esc(o.code)}</b><div><b dir="auto">${esc(o.guest)}</b><span class="${o.status!=='ready'&&m>=15?'late':''}">${ago(o.at)}</span></div></header>
  <ul>${o.items.map(i=>`<li><span class="num">${i.qty}×</span><div dir="auto">${esc(i.name)}${i.extras?`<small>${esc(i.extras)}</small>`:''}${i.note?`<small class="nt">${esc(i.note)}</small>`:''}</div></li>`).join('')}</ul>
  ${o.table?`<p class="where">Take it to table ${esc(o.table)}</p>`:''}
  ${owes(o)?`<p class="take">Not paid. Take ${egp(o.total)}</p>`:D.event.free?'':`<p class="paid">${o.total?'Paid online':'Free'}</p>`}
  <footer><button class="btn line" data-a="more" data-v="${o.id}" ${b?'disabled':''}>More</button><button class="btn" data-a="move" data-v="${o.id}:${to}" ${b?'disabled':''}>${to==='done'&&owes(o)?'Paid, handed over':l}</button></footer></article>`}
function ordersView(){const past=D.orders.filter(o=>['done','cancelled'].includes(o.status));
  return `${D.event.open?'':'<div class="note" role="status"><div><b>Orders are closed for the whole event</b><p>The organiser opens them. You can set up your menu now.</p></div></div>'}
  ${D.items.length?'':`<div class="note"><div><b>Your menu is empty</b><p>Add what you sell, so guests can order.</p></div><button class="btn sm" data-a="tab" data-v="menu">Add items</button></div>`}
  <main class="cols">${COL.map(([k,l,none])=>{const L=D.orders.filter(o=>o.status===k);return `<section aria-label="${l}"><h2>${l}<span class="num">${L.length||''}</span></h2>${L.map(card).join('')||`<p class="mt">${none}</p>`}</section>`}).join('')}</main>
  ${past.length?`<section class="past"><h2>Finished</h2>${past.map(o=>`<div class="pr2"><b class="num">#${esc(o.code)}</b><div dir="auto">${esc(o.items.map(i=>`${i.qty}× ${i.name}`).join(', '))}<small class="${o.status==='cancelled'?'bad':''}">${o.status==='cancelled'?`Cancelled${o.reason?`, ${esc(o.reason)}`:''}${o.refundDue?'. The organiser is sorting the refund.':''}`:`Handed over ${time(o.doneAt||o.at)}`}</small></div>${o.status==='done'?`<button class="sw" data-a="move" data-v="${o.id}:ready">Undo</button>`:''}</div>`).join('')}</section>`:''}`}

const REASONS=['Something ran out','Too busy right now','The guest asked','Nobody came for it'];
function moreSheet(){const o=D.orders.find(x=>x.id===U.cancel.id);if(!o)return null;const back={preparing:'new',ready:'preparing'}[o.status],R=U.cancel.reason;
  return sheetHead(`Order #${esc(o.code)}`)+`<div class="sc"><p dir="auto">${esc(o.guest)}, <a href="tel:${esc(o.phone)}" class="num">${esc(nicePhone(o.phone))}</a></p>
  ${back?`<div class="stack"><button class="btn line" data-a="move" data-v="${o.id}:${back}">Move back to ${back==='new'?'New':'Preparing'}</button></div>`:''}
  <p class="payq">Can't make it? Tell the guest why</p><div class="ask" style="margin-top:10px">${REASONS.map(r=>`<label class="opt"><input type="radio" name="why" data-why="${esc(r)}" ${R===r?'checked':''}><span>${r}</span></label>`).join('')}</div>
  ${o.pay==='online'&&o.paid&&o.total?`<p class="mute small">${egp(o.total)} goes back to their card.</p>`:''}</div>
  <div class="sf"><button class="btn" style="background:var(--bad);color:var(--bg)" data-a="cancel" ${R&&!U.cancel.busy?'':'disabled'}>${U.cancel.busy?'Cancelling…':'Cancel this order'}</button></div>`}

/* ---------- menu ---------- */
const KIND={food:'Food',drink:'Drink',dessert:'Dessert'};
const gone=i=>!i.active||i.stock===0;
function menuView(){const C=[...new Set(D.items.map(i=>i.category))];
  return `<main class="pg"><div class="hd"><h1>Menu</h1><button class="btn sm" data-a="edit" data-v="">Add item</button></div>
  ${C.length?'':`<p class="mute" style="margin-top:12px">Add what you sell, with a photo${D.event.free?'':' and a price'}. Guests see it right away.</p>`}
  ${C.map(c=>`<h2 dir="auto">${esc(c)}</h2>${D.items.filter(i=>i.category===c).map(i=>`<div class="mi ${gone(i)?'off':''}"><button class="ed" data-a="edit" data-v="${i.id}"><span class="ph">${i.photoUrl?`<img src="${esc(i.photoUrl)}" alt="" loading="lazy">`:''}</span><span dir="auto"><b>${esc(i.name)}</b><small class="num">${[D.event.free?KIND[i.kind]:i.price?egp(i.price):'Free',i.stock!=null?`${i.stock} left`:''].filter(Boolean).join(', ')}</small></span></button><button class="sw ${gone(i)?'on':''}" data-a="sold" data-v="${i.id}" aria-pressed="${gone(i)}">Sold out</button></div>`).join('')}`).join('')}</main>`}
const egpOf=p=>p==null||p===''?'':String(p/100);
const toP=s=>{const n=Number(String(s).replace(/[,\s]/g,''));return String(s).trim()!==''&&Number.isFinite(n)&&n>=0?Math.round(n*100):null};
function editSheet(){const E=U.edit,C=[...new Set(D.items.map(i=>i.category))];
  return sheetHead(E.id?'Change item':'New item')+`<div class="sc"><div class="up"><span class="ph">${E.photoUrl?`<img src="${esc(E.photoUrl)}" alt="">`:''}</span><label class="btn line sm">${E.up?'Uploading…':E.photoUrl?'Change photo':'Add photo'}<input type="file" id="photo" accept="image/*"></label>${E.photoUrl?'<button class="lnk" data-a="nophoto">Remove</button>':''}</div>
  <label class="fld">Name<input id="e-name" data-e="name" maxlength="80" value="${esc(E.name)}" placeholder="Smash burger" autocomplete="off"></label>
  <div class="fld">Type<div class="seg kinds" role="group" aria-label="Type">${Object.entries(KIND).map(([k,l])=>`<button type="button" data-a="kind" data-v="${k}" class="${E.kind===k?'on':''}" aria-pressed="${E.kind===k}">${l}</button>`).join('')}</div>${D.event.free?'<small>Each guest can have only so many of each type.</small>':''}</div>
  <div class="${D.event.free?'':'duo'}">${D.event.free?'':`<label class="fld">Price (EGP)<input id="e-price" data-e="price" inputmode="decimal" value="${esc(E.price)}" placeholder="180" autocomplete="off"></label>`}<label class="fld">Section<input id="e-category" data-e="category" maxlength="40" value="${esc(E.category)}" list="cats" placeholder="Burgers" autocomplete="off"></label></div><datalist id="cats">${C.map(c=>`<option value="${esc(c)}">`).join('')}</datalist>
  <label class="fld">Description<input id="e-description" data-e="description" maxlength="300" value="${esc(E.description)}" placeholder="Double patty, cheddar, pickles" autocomplete="off"></label>
  <label class="fld">How many do you have?<input id="e-stock" data-e="stock" inputmode="numeric" value="${esc(E.stock)}" placeholder="No limit" autocomplete="off"><small>It sells out by itself at zero. Leave it empty if you don't count.</small></label>
  ${E.options.map((g,gi)=>`<div class="og"><input type="text" id="g${gi}" data-g="${gi}" maxlength="40" value="${esc(g.name)}" placeholder="Size" aria-label="Name of this choice">
    ${g.choices.map((c,ci)=>`<div class="c"><input type="text" id="g${gi}c${ci}" data-g="${gi}" data-c="${ci}" data-k="name" maxlength="40" value="${esc(c.name)}" placeholder="${['Regular','Large'][ci]||'Another one'}" aria-label="Choice">${D.event.free?'':`<input type="text" id="g${gi}p${ci}" data-g="${gi}" data-c="${ci}" data-k="price" inputmode="decimal" value="${esc(c.price)}" placeholder="+ EGP" aria-label="Extra price">`}<button data-a="cdel" data-v="${gi}:${ci}" aria-label="Remove this choice">${ic('x')}</button></div>`).join('')}
    <div class="rowx"><button class="lk" data-a="cadd" data-v="${gi}">Add another</button><button class="lk dgr" data-a="gdel" data-v="${gi}">Remove all</button></div>
    <label class="ck"><input type="checkbox" id="g${gi}r" data-g="${gi}" data-k="required" ${g.required?'checked':''}>The guest must pick</label><label class="ck"><input type="checkbox" id="g${gi}m" data-g="${gi}" data-k="multi" ${g.multi?'checked':''}>They can pick more than one</label></div>`).join('')}
  <div class="stack">${E.options.length<8?`<button class="btn line" data-a="gadd">${E.options.length?'Add more choices':'Add sizes or extras'}</button>`:''}${E.id?`<button class="btn line dgr" data-a="del">${E.sure?'Tap again to delete it':'Delete item'}</button>`:''}</div></div>
  <div class="sf"><button class="btn" data-a="save" ${E.busy||E.up?'disabled':''}>${E.busy?'Saving…':E.id?'Save':'Add to menu'}</button></div>`}

function salesView(){const s=D.sales,due=D.orders.filter(o=>o.status!=='done'&&o.status!=='cancelled'&&owes(o)).reduce((x,o)=>x+o.subtotal,0);
  if(D.event.free)return `<main class="pg"><h1>Totals</h1><p class="big num">${s.items}</p><p class="mute">item${s.items===1?'':'s'} in ${s.orders} order${s.orders===1?'':'s'} at ${esc(D.event.name)}</p><p class="mute small">This event is free for guests, so there is no money to take. Cancelled orders are not counted.</p></main>`;
  return `<main class="pg"><h1>Sales</h1><p class="big num">${egp(s.total)}</p><p class="mute">${s.orders} order${s.orders===1?'':'s'} at ${esc(D.event.name)}</p>
  <div style="margin-top:18px"><div class="kv"><span>Paid at your stand</span><b class="num">${egp(s.stand)}</b></div><div class="kv"><span>Paid online</span><b class="num">${egp(s.online)}</b></div>${due?`<div class="kv"><span>Not collected yet</span><b class="num">${egp(due)}</b></div>`:''}</div><p class="mute small">Your prices only, without the event's service fee. Cancelled orders are not counted.</p></main>`}

/* ---------- painting ---------- */
function paint(force){if(!D)return;const S=D.vendor,n=D.orders.filter(o=>o.status==='new').length;
  put(page,`<header class="top"><div><h1 dir="auto">${esc(S.name)}</h1><p dir="auto">${esc(D.event.name)}</p></div><div class="seg" role="group" aria-label="Your stand is">${[['open','Open'],['busy','Busy'],['closed','Closed']].map(([k,l])=>`<button data-a="status" data-v="${k}" class="${S.status===k?'on '+k:''}" aria-pressed="${S.status===k}">${l}</button>`).join('')}</div></header>
  ${late?'<div class="note bad" role="status"><p>No connection. Orders may be waiting.</p></div>':''}`+{orders:ordersView,menu:menuView,sales:salesView}[tab](),force);
  document.title=(n?`(${n}) `:'')+S.name;dock.hidden=false;
  const h=`<div class="in"><div class="tabs">${[['orders','bell','Orders'],['menu','menu','Menu'],['sales','sales',D.event.free?'Totals':'Sales']].map(([k,i,l])=>`<button data-a="tab" data-v="${k}" class="${tab===k?'on':''}"><span class="wrap">${ic(i)}${k==='orders'&&n&&tab!=='orders'?'<i class="dot"></i>':''}</span>${l}${k==='orders'&&n?` (${n})`:''}</button>`).join('')}</div></div>`;if(dock.innerHTML!==h)dock.innerHTML=h}
let asked=0;
async function load(){const my=++asked;const d=await call('GET',U0);if(my!==asked)return;D=d;late=false;
  const ids=new Set(D.orders.filter(o=>o.status==='new').map(o=>o.id));if(seen&&[...ids].some(i=>!seen.has(i))){ring([660,880,1175]);toast('New order')}seen=new Set([...(seen||[]),...D.orders.map(o=>o.id)]);paint()}
let polling=false;
async function poll(){if(polling||!D)return;polling=true;try{await load()}catch(e){if(e.offline){late=true;paint()}else if(e.status===404)gone404(e)}polling=false}
const gone404=e=>{D=null;closeSheet();dock.hidden=true;lastHtml='';page.innerHTML=`<div class="wait"><h1>${e.offline?'No connection':'This link does not work'}</h1><p>${e.offline?'Check your internet and open it again.':'Ask the organiser to send you a new one.'}</p></div>`};
setInterval(poll,5000);document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'){poll();awake()}});
/* The phone stays on at the stand. */
const awake=()=>navigator.wakeLock?.request('screen').catch(()=>{});

/* ---------- actions ---------- */
const reEdit=()=>reSheet(editSheet());
const ACT={
  close:closeSheet,
  tab:v=>{hush();tab=v;history.replaceState(null,'',v==='orders'?location.pathname:'#'+v);paint(true);scrollTo(0,0)},
  status:async v=>{const was=D.vendor.status;if(v===was)return;D.vendor.status=v;paint();try{await call('POST',U0+'/status',{status:v});toast({open:'You are open',busy:'Guests see that you are busy',closed:"Closed. Guests can't order from you."}[v])}catch(e){D.vendor.status=was;paint();toast(e.message)}},
  move:async v=>{const [id,to]=v.split(':'),o=D.orders.find(x=>x.id===id);if(!o||U.busy.has(id))return;U.busy.add(id);closeSheet();paint();
    try{await call('POST',`${U0}/orders/${id}/move`,{to});if(to==='done')toast(`Order #${o.code} is done`)}catch(e){toast(e.message)}U.busy.delete(id);await load().catch(()=>{});paint()},
  more:v=>{U.cancel={id:v,reason:null};openSheet(moreSheet(),'Order')},
  cancel:async()=>{const C=U.cancel;if(!C?.reason||C.busy)return;C.busy=true;reSheet(moreSheet());try{const r=await call('POST',`${U0}/orders/${C.id}/cancel`,{reason:C.reason});closeSheet();toast(r.refundFailed?'Cancelled. The organiser will sort the refund.':r.refunded?'Cancelled, and the money is on its way back':'Cancelled')}catch(e){C.busy=false;toast(e.message);if(sheet.open)reSheet(moreSheet())}await load().catch(()=>{})},
  sold:async v=>{const i=D.items.find(x=>x.id===v),b=gone(i)?{active:true,...(i.stock===0?{stock:null}:{})}:{active:false};Object.assign(i,b);paint();try{await call('PATCH',`${U0}/items/${v}`,b);toast(b.active?`${i.name} is back`:`${i.name} is sold out`)}catch(e){toast(e.message)}load().catch(()=>{})},
  edit:v=>{const i=D.items.find(x=>x.id===v);U.edit=i?{id:i.id,kind:i.kind,name:i.name,price:egpOf(i.price),category:i.category,description:i.description||'',stock:i.stock??'',stockWas:i.stock??'',photoUrl:i.photoUrl,options:i.options.map(g=>({...g,choices:g.choices.map(c=>({name:c.name,price:c.price?egpOf(c.price):''}))}))}
    :{name:'',kind:D.items.at(-1)?.kind||'food',price:'',category:D.items.at(-1)?.category||'',description:'',stock:'',stockWas:'',photoUrl:null,options:[]};openSheet(editSheet(),i?'Change item':'New item')},
  kind:v=>{U.edit.kind=v;reEdit()},
  nophoto:()=>{U.edit.photoUrl=null;reEdit()},
  gadd:()=>{U.edit.options.push({name:'',required:false,multi:false,choices:[{name:'',price:''},{name:'',price:''}]});reEdit();$(`#g${U.edit.options.length-1}`).focus()},
  gdel:v=>{U.edit.options.splice(+v,1);reEdit()},
  cadd:v=>{const g=U.edit.options[+v];if(g.choices.length>=20)return;g.choices.push({name:'',price:''});reEdit();$(`#g${v}c${g.choices.length-1}`).focus()},
  cdel:v=>{const [g,c]=v.split(':').map(Number);U.edit.options[g].choices.splice(c,1);if(!U.edit.options[g].choices.length)U.edit.options.splice(g,1);reEdit()},
  save:async()=>{const E=U.edit;if(E.busy)return;const price=D.event.free&&E.price===''?0:toP(E.price),stock=String(E.stock).trim();
    if(!E.name.trim())return toast('Add a name'),$('#e-name').focus();if(price==null)return toast('Add a price'),$('#e-price').focus();if(stock&&!/^\d+$/.test(stock))return toast('How many must be a whole number'),$('#e-stock').focus();
    const options=E.options.map(g=>({name:g.name.trim(),required:!!g.required,multi:!!g.multi,choices:g.choices.filter(c=>c.name.trim()).map(c=>({name:c.name.trim(),price:c.price===''?0:toP(c.price)}))})).filter(g=>g.name||g.choices.length);
    for(const g of options){if(!g.name)return toast('Name the choice, like Size');if(!g.choices.length)return toast(`Add what guests can pick under ${g.name}`);if(g.choices.some(c=>c.price==null))return toast('Check the extra prices')}
    const b={name:E.name.trim(),kind:E.kind,price,category:E.category.trim()||'Menu',description:E.description.trim(),photoUrl:E.photoUrl||null,options};
    // The count goes down with every order: send it only when it was changed here.
    if(String(E.stockWas)!==stock)b.stock=stock===''?null:+stock;
    E.busy=true;reEdit();try{await call(E.id?'PATCH':'POST',U0+'/items'+(E.id?'/'+E.id:''),b);closeSheet();toast(E.id?'Saved':`${b.name} is on your menu`);await load().catch(()=>{})}catch(e){E.busy=false;toast(e.message);if(sheet.open)reEdit()}},
  del:async()=>{const E=U.edit;if(!E.sure){E.sure=true;return reEdit()}try{await call('DELETE',`${U0}/items/${E.id}`);closeSheet();toast(`${E.name} is deleted`);await load().catch(()=>{})}catch(e){toast(e.message)}},
};
document.addEventListener('click',e=>{const el=e.target.closest('[data-a]');if(el&&!el.disabled&&D)ACT[el.dataset.a]?.(el.dataset.v,el)});
document.addEventListener('input',e=>{const t=e.target,E=U.edit;if(t.dataset.why){U.cancel.reason=t.dataset.why;return reSheet(moreSheet())}if(!E)return;
  if(t.dataset.e)E[t.dataset.e]=t.value;else if(t.dataset.g){const g=E.options[+t.dataset.g];if(t.dataset.c)g.choices[+t.dataset.c][t.dataset.k]=t.value;else if(t.dataset.k)g[t.dataset.k]=t.checked;else g.name=t.value}});
/** Phone photos are huge: make them small before they go up. */
async function shrink(file,max=1200){const url=URL.createObjectURL(file);try{const im=new Image();await new Promise((ok,no)=>{im.onload=ok;im.onerror=()=>no(new Error('That photo could not be read'));im.src=url});
  const k=Math.min(1,max/Math.max(im.width,im.height)),c=document.createElement('canvas');c.width=Math.round(im.width*k);c.height=Math.round(im.height*k);const x=c.getContext('2d');x.fillStyle='#fff';x.fillRect(0,0,c.width,c.height);x.drawImage(im,0,0,c.width,c.height);return c.toDataURL('image/jpeg',.84)}finally{URL.revokeObjectURL(url)}}
document.addEventListener('change',async e=>{if(e.target.id!=='photo'||!e.target.files[0])return;const E=U.edit;E.up=true;const f=e.target.files[0];reEdit();
  try{E.photoUrl=(await call('POST',U0+'/media',{data:await shrink(f)})).url}catch(x){toast(x.message)}E.up=false;if(sheet.open&&U.edit===E)reEdit()});
onSheetClose=()=>{U.edit=null};
load().then(awake).catch(gone404);
})();
