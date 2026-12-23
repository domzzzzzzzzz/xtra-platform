/* Service on the floor: past bills and reprints, auto print, tips, waiters and their tables,
   the team report, stock and the bottles report, table QR ordering, and offline mode.
   Loaded after app.js and uses its helpers. */

/* ================= waiters and their tables ================= */
const _tabToOrder=tabToOrder;
tabToOrder=t=>({..._tabToOrder(t),waiterId:t.waiterId||null,waiter:t.waiterName||null,mine:t.mine!==false});
const ordersBtns=()=>`<div class="obtns"><button class="btn ghost" data-a="bills">${ic('print')}Bills</button><button class="btn ghost" data-a="team">${CAN('reports')?'Team':'My night'}</button>${shiftBtn()}</div>`;
function waiterLine(b,o){if(!o?.tabId)return '';const me=o.waiterId&&o.waiterId===ME.user.id;
  const who=o.waiterId?(me?'You':esc(o.waiter||'A waiter')):'Nobody yet';
  return `<div class="wline"><span class="mute">Waiter</span><b>${who}</b>${CAN('alltables')&&(S.staff||[]).length?`<button class="chip sm" data-a="wpick" data-v="${b.id}">Change</button>`:!o.waiterId?`<button class="chip sm" data-a="wtake" data-v="${b.id}">Take this table</button>`:''}</div>`}
const waiterStaff=()=>(S.staff||[]).filter(m=>m.role!=='door');
Object.assign(ACT,{
wpick:v=>openSheet({k:'wpick',id:v}),
wtake:async v=>{const id=tabOf(v);if(!id)return;await act(()=>POST(vurl(`/tabs/${id}/waiter`),{userId:ME.user.id}),'This table is yours')},
wset:async v=>{const [bid,uid]=v.split('|'),id=tabOf(bid);if(!id)return;closeSheet();
  await act(()=>POST(vurl(`/tabs/${id}/waiter`),{userId:uid||null}),uid?`Table ${TN(B(bid).table)} moved to ${(S.staff.find(m=>m.userId===uid)||{}).name||'them'}`:'Nobody looks after this table now')},
});

/* ================= tips ================= */
/** The tip typed for the person paying now, in piastres. */
function tipNow(o,amt){const T=S.tip;if(!T||T.tab!==o?.tabId)return 0;if(T.amt!=null)return Math.max(0,T.amt);return Math.round(amt*(T.pct||0)/100)}
function tipBox(o,amt){if(!S.tip||S.tip.tab!==o?.tabId)S.tip={tab:o?.tabId,pct:0,amt:null};const T=S.tip,cur=tipNow(o,amt);
  return `<h3 style="margin-top:14px">Tip <span class="mute" style="font-weight:600;font-size:14px">for ${esc(o?.waiter&&o.waiterId!==ME.user.id?o.waiter:'the waiter')}, on top of the bill</span></h3>
  <div class="tipr">${[0,5,10,15].map(p=>`<button type="button" class="chip ${T.amt==null&&T.pct===p?'on':''}" data-a="tippct" data-v="${p}">${p?p+'%':'No tip'}</button>`).join('')}
  <label class="tipin">EGP<input id="tipamt" type="number" min="0" step="1" inputmode="decimal" placeholder="Other" value="${T.amt!=null?P2E(T.amt):''}" aria-label="Tip amount"></label></div>
  ${cur?`<p class="mute tipsum">Tip ${egp2(cur/100)} · the guest pays ${egp2((amt+cur)/100)}</p>`:''}`}
Object.assign(ACT,{tippct:v=>{S.tip.pct=+v;S.tip.amt=null;openSheet(S.sheet,true)}});
document.addEventListener('change',e=>{if(e.target.id==='tipamt'&&S?.tip){const n=e.target.value===''?null:E2P(e.target.value);S.tip.amt=n;S.tip.pct=0;openSheet(S.sheet,true)}});

/* ================= past bills: print any receipt again ================= */
const RCA={get on(){return store.get('xtra.rcauto')==='1'},set on(v){store.set('xtra.rcauto',v?'1':null)}};
const BL={night:null,q:'',list:null,busy:false};
const rcAutoRow=()=>`<label class="conn rcauto"><span><b>Print after every payment</b><br><span class="mute" style="font-size:14px">On this device. Guests who pay from their phone print too, while this screen is open.</span></span><button type="button" class="toggle ${RCA.on?'on':''}" data-a="rcauto" role="switch" aria-checked="${RCA.on}" aria-label="Print after every payment"></button></label>`;
async function blLoad(){BL.busy=true;const q=BL.q.trim();try{BL.list=await GET(vurl(`/tabs/history?${q?'q='+encodeURIComponent(q):'night='+(BL.night||nightYmd())}`))}catch(e){toast(e.message);BL.list=BL.list||[]}BL.busy=false;if(S.sheet?.k==='bills')openSheet(S.sheet,true)}
const MLAB={card:'Card',cash:'Cash',instapay:'InstaPay',wallet:'Wallet',paymob:'Online',free:'Free',mixed:'Mixed'};
const tm=iso=>new Date(iso).toLocaleTimeString('en-US',{hour:'numeric',minute:'2-digit',timeZone:TZ});
function billsSheet(){const n=BL.night||nightYmd(),today=nightYmd(),L=BL.list;
  const days=[[today,'Tonight'],[addDays(today,-1),'Last night']];
  return ['Bills',`<p class="mute" style="margin:0 0 12px">Every bill paid, newest first. Tap Print to give the guest a copy.</p>
  <div class="blbar"><div class="seg">${days.map(([d,l])=>`<button type="button" class="${!BL.q&&n===d?'on':''}" data-a="blnight" data-v="${d}">${l}</button>`).join('')}</div>
  <input type="date" class="blday" id="blday" value="${n}" max="${today}" aria-label="Pick a night"></div>
  <input class="search" id="blq" placeholder="Search table, guest, waiter or receipt number" value="${esc(BL.q)}" autocomplete="off">
  ${!L?'<div class="loading">Loading…</div>':!L.length?`<div class="empty">${BL.q?'No bill matches.':'No bills paid this night yet.'}</div>`:
  `<div class="bllist">${L.map(r=>`<div class="blrow"><div class="bln">#${r.number}</div><div><b>${r.table?'Table '+esc(r.table):esc(r.guest||'Walk-in')}${r.table&&r.guest?` <span class="mute">· ${esc(r.guest)}</span>`:''}</b><span class="mute">${BL.q?new Date(r.paidAt).toLocaleDateString('en-GB',{day:'numeric',month:'short',timeZone:TZ})+' · ':''}${tm(r.paidAt)} · ${esc(MLAB[r.payMethod]||r.payMethod||'')}${r.waiter?' · '+esc(r.waiter):''}${r.tip?' · tip '+egp2(r.tip/100):''}</span></div><span class="num">${egp2(r.total/100)}</span><button class="btn sm ghost" data-a="rcprint" data-v="${r.id}" aria-label="Print receipt ${r.number}">${ic('print')}Print</button></div>`).join('')}</div>
  <div class="sum tot" style="margin-top:8px"><span>${L.length} bill${L.length===1?'':'s'}</span><span class="num">${egp2(L.reduce((s,r)=>s+r.total,0)/100)}</span></div>`}
  ${rcAutoRow()}`]}
Object.assign(ACT,{
bills:()=>{BL.list=null;BL.q='';BL.night=nightYmd();openSheet({k:'bills'});blLoad()},
blnight:v=>{BL.night=v;BL.q='';BL.list=null;openSheet(S.sheet,true);blLoad()},
rcauto:()=>{RCA.on=!RCA.on;toast(RCA.on?'Receipts print after every payment on this device':'Receipts print only when you tap Print');if(S.sheet)openSheet(S.sheet,true);seenPaid=null},
});
document.addEventListener('change',e=>{if(e.target.id==='blday'&&e.target.value){ACT.blnight(e.target.value)}});
document.addEventListener('input',e=>{if(e.target.id==='blq'){BL.q=e.target.value;clearTimeout(BL.t);BL.t=setTimeout(()=>{blLoad().then(()=>{const i=$('#blq');if(i){i.focus();i.setSelectionRange(i.value.length,i.value.length)}})},350)}});

/* Auto print: right after this device takes the payment, and for bills guests pay from their phone. */
let lastAuto=null,seenPaid=null;
const _paid=ACT.paid;
ACT.paid=async v=>{await _paid(v);S.tip=null;if(RCA.on&&S.sheet?.k==='paid'&&S.sheet.tab!==lastAuto){lastAuto=S.sheet.tab;seenPaid?.add(lastAuto);ACT.rcprint(S.sheet.tab)}};
setInterval(async()=>{if(!RCA.on||!S||!ME||OFF.on||!HAS('ordering')||!['floor','orders'].includes(VIEW)||document.visibilityState!=='visible')return;
  try{const L=await GET(vurl(`/tabs/history?night=${nightYmd()}`));if(!seenPaid){seenPaid=new Set(L.map(r=>r.id));return}
    for(const r of L)if(!seenPaid.has(r.id)){seenPaid.add(r.id);if(r.payMethod==='paymob'){toast(`Table ${r.table||''} paid from their phone. Printing the receipt.`);ACT.rcprint(r.id)}}}catch(_){}},20000);

/* ================= team: sales and tips per waiter ================= */
const TM={range:'today',data:null};
const tmRange=k=>{const t=nightYmd();return k==='yesterday'?[addDays(t,-1),addDays(t,-1)]:k==='7'?[addDays(t,-6),t]:k==='30'?[addDays(t,-29),t]:[t,t]};
async function tmLoad(){const [f,t]=tmRange(TM.range);TM.data=null;try{TM.data=await GET(vurl(`/team?from=${f}&to=${t}`))}catch(e){toast(e.message);TM.data={rows:[],totals:{bills:0,sales:0,tips:0},everyone:false}}if(S.sheet?.k==='team')openSheet(S.sheet,true)}
const mins=m=>m?(m<60?m+' min':Math.floor(m/60)+'h '+String(m%60).padStart(2,'0')):'—';
function teamSheet(){const D=TM.data,all=CAN('reports');
  const seg=`<div class="seg" style="margin-bottom:14px">${[['today','Tonight'],['yesterday','Last night'],['7','7 days'],['30','30 days']].map(([k,l])=>`<button type="button" class="${TM.range===k?'on':''}" data-a="tmr" data-v="${k}">${l}</button>`).join('')}</div>`;
  if(!D)return [all?'Team':'My night',seg+'<div class="loading">Adding up…</div>'];
  if(!all){const r=D.rows[0]||{bills:0,sales:0,tips:0,guests:0,avgBill:0,avgMinutes:0};
    return ['My night',seg+`<div class="mytips"><span>Your tips</span><b class="num">${egp2(r.tips/100)}</b></div><div class="facts"><div><span>Bills closed</span><b>${r.bills}</b></div><div><span>Sales</span><b class="num">${egp(r.sales/100)}</b></div><div><span>Guests served</span><b>${r.guests}</b></div><div><span>Average bill</span><b class="num">${egp(r.avgBill/100)}</b></div></div><p class="mute" style="font-size:14px;margin:0">Counted from bills that are paid. A table you served counts when its bill closes.</p>`]}
  return ['Team',seg+`<div class="facts tmt"><div><span>Bills</span><b>${D.totals.bills}</b></div><div><span>Sales</span><b class="num">${egp(D.totals.sales/100)}</b></div><div><span>Tips</span><b class="num">${egp2(D.totals.tips/100)}</b></div></div>
  ${D.rows.length?`<div class="tmlist"><div class="tmh"><span>Waiter</span><span>Bills</span><span>Sales</span><span>Tips</span></div>${D.rows.map(r=>`<div class="tmr"><div><b>${esc(r.name)}</b><span class="mute">${esc(r.role?ROLE_NAME[r.role]||r.role:'')}${r.guests?' · '+r.guests+' guests':''} · avg ${egp(r.avgBill/100)}${r.avgMinutes?' · '+mins(r.avgMinutes)+' a table':''}${r.voids?` · <span class="neg">${r.voids} removed after sending</span>`:''}</span></div><span class="num">${r.bills}</span><span class="num">${egp(r.sales/100)}</span><span class="num"><b>${egp2(r.tips/100)}</b></span></div>`).join('')}</div>
  <div class="stack"><button class="btn ghost" data-a="tmprint">${ic('print')}Print</button></div>`:'<div class="empty">No bills paid in these days yet.</div>'}`]}
Object.assign(ACT,{
team:()=>{openSheet({k:'team'});tmLoad()},
tmr:v=>{TM.range=v;openSheet(S.sheet,true);tmLoad()},
tmprint:()=>{const D=TM.data;if(!D)return;const [f,t]=tmRange(TM.range),when=f===t?prettyNight(f):`${prettyNight(f)} to ${prettyNight(t)}`;
  printPaper('Team',`<div class="rc"><header class="rc-h"><h1 class="rc-name">${esc(VENUES[S.vi].name)}</h1></header><div class="rc-band"><b>Team</b><span>${esc(when)}</span></div><div class="slip">
  ${D.rows.map(r=>`<div class="slip-row big"><span>${esc(r.name)}</span><span></span></div><div class="slip-row"><span>Bills ${r.bills}</span><span>${egp2(r.sales/100)}</span></div><div class="slip-row"><span>Tips</span><span>${egp2(r.tips/100)}</span></div>`).join('')}
  <div class="slip-row big"><span>Total</span><span>${egp2(D.totals.sales/100)}</span></div><div class="slip-row"><span>Tips</span><span>${egp2(D.totals.tips/100)}</span></div></div></div>`)},
});

/* Extra sheets, before app.js's own fallbacks. */
const _orderSheet=orderSheet;
orderSheet=d=>{if(d.k==='bills')return billsSheet();if(d.k==='team')return teamSheet();if(d.k==='restock')return restockSheet();if(d.k==='tqr')return tqrSheet();
  if(d.k==='wpick'){const b=B(d.id),o=S.orders[d.id];if(!b)return null;
    return [`Waiter · Table ${esc(TN(b.table))}`,`<p class="mute" style="margin:0 0 12px">Who looks after this table. They see its order and get its tips.</p><div class="stack" style="margin-top:0">${waiterStaff().map(m=>`<button class="btn ${o?.waiterId===m.userId?'':'ghost'} wide" style="justify-content:space-between" data-a="wset" data-v="${d.id}|${m.userId}"><span>${esc(m.name)}</span><span style="font-weight:400;opacity:.8">${esc(m.roleName||ROLE_NAME[m.role]||'')}</span></button>`).join('')}<button class="btn ghost wide" data-a="wset" data-v="${d.id}|">Nobody</button></div>`]}
  return _orderSheet(d)};

/* ================= stock and the bottles report ================= */
const stockTag=m=>m.stock==null?'':m.stock<=0?'<span class="stk out">Sold out</span>':`<span class="stk ${m.stock<=3?'low':''}">${m.stock} left</span>`;
function stockBox(E){return `<h3 style="margin:10px 0 0">Stock</h3>
  <label class="conn" style="cursor:pointer;padding-top:4px"><span><b>Count stock</b><br><span class="mute" style="font-size:14px">${E.count?'Comes off the menu by itself when it runs out':'Always on the menu'}</span></span><button type="button" class="toggle ${E.count?'on':''}" data-a="mcount" aria-pressed="${E.count}" aria-label="Count stock"></button></label>
  ${E.count?`<label class="f">In stock now<input data-me="stock" type="number" min="0" step="1" inputmode="numeric" value="${esc(E.stock)}" placeholder="12"></label>`:''}
  <label class="conn" style="cursor:pointer"><span><b>Bottle</b><br><span class="mute" style="font-size:14px">Shows in the bottles report</span></span><button type="button" class="toggle ${E.bottle?'on':''}" data-a="mbottle" aria-pressed="${E.bottle}" aria-label="Bottle"></button></label>`}
Object.assign(ACT,{
mcount:()=>{const E=S.medit;E.count=!E.count;if(E.count&&E.stock==='')E.stock=E.stock0??'';openSheet(S.sheet,true)},
mbottle:()=>{S.medit.bottle=!S.medit.bottle;openSheet(S.sheet,true)},
});
const SK={tab:'items',range:'today',data:null,re:null};
const _vMenu=vMenu;
vMenu=()=>{const seg=`<div class="seg mtabs">${[['items','Items'],['stock','Stock and bottles']].map(([k,l])=>`<button class="${SK.tab===k?'on':''}" data-a="sktab" data-v="${k}">${l}${k==='stock'&&MENU_ALL.some(m=>m.stock===0)?` <span class="ct">${MENU_ALL.filter(m=>m.stock===0).length}</span>`:''}</button>`).join('')}</div>`;
  if(SK.tab!=='stock'){const h=_vMenu(),i=h.search(/<section class="mcat"|<div class="bigbox empty"/);return i<0?h+seg:h.slice(0,i)+seg+h.slice(i)}
  return head('Menu','Counted items and bottles: what sold, what came in, what is left',`<button class="btn" data-a="mnew">Add item</button>`)+seg+stockView()};
async function skLoad(){const [f,t]=tmRange(SK.range);try{SK.data=await GET(vurl(`/menu/stock?from=${f}&to=${t}`))}catch(e){toast(e.message)}render()}
function stockView(){const D=SK.data;if(!D){skLoad();return '<div class="loading">Loading…</div>'}
  const seg=`<div class="seg">${[['today','Tonight'],['yesterday','Last night'],['7','7 days'],['30','30 days']].map(([k,l])=>`<button class="${SK.range===k?'on':''}" data-a="skr" data-v="${k}">${l}</button>`).join('')}</div>`;
  if(!D.rows.length)return `<div class="bigbox empty">Nothing is counted yet. Open an item, switch on <b>Count stock</b> and type how many you have. Mark bottles to see them here.</div>`;
  return `<div class="skbar">${seg}<div class="skbtns"><button class="btn ghost sm" data-a="skcsv">Download CSV</button><button class="btn ghost sm" data-a="skprint">${ic('print')}Print</button></div></div>
  <div class="facts sktot"><div><span>Sold</span><b>${D.totals.sold}</b></div><div><span>Sales</span><b class="num">${egp(D.totals.sales/100)}</b></div><div><span>Sold out</span><b>${D.totals.out}</b></div><div><span>Running low</span><b>${D.totals.low}</b></div></div>
  <div class="sktable"><div class="skh"><span>Item</span><span>Sold</span><span>Came in</span><span>Left</span><span></span></div>
  ${D.rows.map(r=>`<div class="skr ${r.left===0?'out':r.left!=null&&r.left<=3?'low':''}"><div><b>${esc(r.name)}</b><span class="mute">${esc(r.category)}${r.bottle?' · bottle':''} · ${egp(r.sales/100)} sold${r.corrected?` · count ${r.corrected>0?'+':''}${r.corrected}`:''}</span></div><span class="num">${r.sold}</span><span class="num">${r.restocked||'—'}</span><span class="num"><b>${r.left==null?'Not counted':r.left===0?'Sold out':r.left}</b></span><button class="btn sm ghost" data-a="skadd" data-v="${r.id}">Restock</button></div>`).join('')}</div>`}
function restockSheet(){const m=MENU_ALL.find(x=>x.id===SK.re);if(!m)return null;
  return [`Restock · ${esc(m.name)}`,`<p class="mute" style="margin:0 0 12px">${m.stock==null?'Not counted yet. What you add becomes the stock.':`${m.stock} in stock now.`}</p>
  <form id="restock" class="stack" style="margin-top:0"><label class="f">Bottles that came in<input id="readd" type="number" min="1" max="10000" step="1" inputmode="numeric" required placeholder="6" autocomplete="off"></label><button class="btn teal" type="submit">Add to stock</button></form>
  <h3 style="margin-top:18px">Or after a count</h3><form id="recount" class="stack" style="margin-top:8px"><label class="f">Counted on the shelf<input id="reset" type="number" min="0" max="100000" step="1" inputmode="numeric" required value="${m.stock??''}" autocomplete="off"></label><button class="btn ghost" type="submit">Set the stock</button></form>`]}
Object.assign(ACT,{
sktab:v=>{SK.tab=v;if(v==='stock')SK.data=null;render()},
skr:v=>{SK.range=v;SK.data=null;render()},
skadd:v=>{SK.re=v;openSheet({k:'restock'})},
skcsv:()=>{const D=SK.data;if(!D)return;const q=x=>/[",\n]/.test(String(x))?`"${String(x).replace(/"/g,'""')}"`:x;
  const csv=[['Item','Category','Bottle','Sold','Sales (EGP)','Came in','Count change','Left'],...D.rows.map(r=>[r.name,r.category,r.bottle?'yes':'',r.sold,(r.sales/100).toFixed(2),r.restocked,r.corrected,r.left??''])].map(r=>r.map(q).join(',')).join('\n');
  const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([csv],{type:'text/csv'}));a.download=`stock-${D.from}${D.to!==D.from?'-to-'+D.to:''}.csv`;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),2000)},
skprint:()=>{const D=SK.data;if(!D)return;printPaper('Bottles',`<div class="rc"><header class="rc-h"><h1 class="rc-name">${esc(VENUES[S.vi].name)}</h1></header><div class="rc-band"><b>Stock</b><span>${esc(D.from===D.to?prettyNight(D.from):prettyNight(D.from)+' to '+prettyNight(D.to))}</span></div><div class="slip">
  ${D.rows.map(r=>`<div class="slip-row big"><span>${esc(r.name)}</span><span>${r.left??'—'}</span></div><div class="slip-row"><span>Sold ${r.sold}${r.restocked?' · in '+r.restocked:''}</span><span>${egp2(r.sales/100)}</span></div>`).join('')}</div></div>`)},
});
document.addEventListener('submit',async e=>{const f=e.target;if(f.id!=='restock'&&f.id!=='recount')return;e.preventDefault();e.stopImmediatePropagation();
  const m=MENU_ALL.find(x=>x.id===SK.re);if(!m)return;const body=f.id==='restock'?{add:parseInt($('#readd').value,10)}:{set:parseInt($('#reset').value,10)};
  const r=await act(()=>POST(vurl(`/menu/${m.id}/stock`),body),r=>`${m.name}: ${r.stock} in stock`);if(r){closeSheet();SK.data=null;render()}},true);

/* ================= table QR ordering: venue setup ================= */
const TO=()=>VENUES[S.vi].raw?.settings?.tableOrdering||{on:false,pay:false};
function toCard(){const t=TO(),pay=LIVE_INT?.paymob!==false;
  return `<div class="bigbox"><h3>Order from the table</h3><p class="mute" style="font-size:14px;margin:4px 0 6px">A QR on each table opens your menu on the guest's phone. Their order goes straight to the kitchen and bar, on the table's bill. They can order once a waiter seats them.</p>
  <div class="conn"><div><b>Guests order by QR</b><div class="mute" style="font-size:14px">${t.on?'On':'Off. The QR shows the menu only.'}</div></div><button class="toggle ${t.on?'on':''}" data-a="toset" data-v="on" role="switch" aria-checked="${!!t.on}" aria-label="Guests order by QR"></button></div>
  <div class="conn" ${t.on?'':'style="opacity:.5"'}><div><b>Guests pay from their phone</b><div class="mute" style="font-size:14px">Card or wallet by Paymob, with a tip for the waiter${pay?'':'. Paymob is not connected yet.'}</div></div><button class="toggle ${t.pay?'on':''}" data-a="toset" data-v="pay" role="switch" aria-checked="${!!t.pay}" aria-label="Guests pay from their phone" ${t.on?'':'disabled'}></button></div>
  <button class="btn ghost wide" style="margin-top:12px" data-a="tqr">${ic('print')}Table QR codes</button></div>`}
const TQ={list:null};
function tqrSheet(){const L=TQ.list;return ['Table QR codes',!L?'<div class="loading">Loading…</div>':!L.length?'<div class="empty">Draw your tables on the floor map first.</div>':
  `<p class="mute" style="margin:0 0 12px">Print them and put each one on its table. A code stays the same, so print once.</p><div class="tqgrid">${L.map(t=>`<a class="tqcard" href="${esc(t.url)}" target="_blank" rel="noopener"><div class="tqqr">${qrSVG(t.url)}</div><b>${esc(t.name)}</b></a>`).join('')}</div>
  <div class="stack"><button class="btn teal" data-a="tqprint">${ic('print')}Print all (A4)</button></div>`]}
Object.assign(ACT,{
toset:k=>{const t={...TO()};t[k]=!t[k];if(k==='on'&&!t.on)t.pay=false;saveSettings({tableOrdering:t},'tableOrdering');render();toast(k==='on'?(t.on?'Guests can order from the table':'Table ordering is off'):(t.pay?'Guests can pay from their phone':'Paying from the phone is off'))},
tqr:async()=>{TQ.list=null;openSheet({k:'tqr'});try{TQ.list=await GET(vurl('/table-qr'))}catch(e){toast(e.message);TQ.list=[]}if(S.sheet?.k==='tqr')openSheet(S.sheet,true)},
tqprint:()=>{const L=TQ.list||[],VN=VENUES[S.vi].name,f=document.createElement('iframe');f.style.cssText='position:fixed;width:0;height:0;border:0';document.body.appendChild(f);
  const d=f.contentDocument;d.open();d.write(`<!doctype html><html><head><meta charset="utf-8"><title>Table QR codes</title><style>@page{size:A4;margin:10mm}body{margin:0;font:14px Archivo,Arial,sans-serif;color:#111}.g{display:grid;grid-template-columns:repeat(3,1fr);gap:6mm}.c{border:1.5px solid #111;border-radius:5mm;padding:6mm 5mm;text-align:center;break-inside:avoid}.c svg{width:42mm;height:42mm;display:block;margin:0 auto 3mm}.c svg path{fill:#111}.v{font-size:11px;letter-spacing:.08em;text-transform:uppercase;color:#555}.t{font-size:26px;font-weight:800;margin:1mm 0}.s{font-size:12px}</style></head><body><div class="g">${L.map(t=>`<div class="c"><div class="v">${esc(VN)}</div><div class="t">${esc(t.name)}</div>${qrSVG(t.url)}<div class="s">Scan to see the menu and order</div></div>`).join('')}</div></body></html>`);d.close();
  setTimeout(()=>{try{f.contentWindow.focus();f.contentWindow.print()}catch(_){}setTimeout(()=>f.remove(),60000)},200)},
});

/* ================= the guest's table page: /q/<token> ================= */
const TB={tok:null,d:null,err:'',tab:'menu',cat:null,cart:[],opt:null,busy:false,tip:10,sent:null,paid:false};
async function bootTable(path){TB.tok=path.split('/')[2];TB.paid=new URLSearchParams(location.search).has('paid');
  document.body.classList.add('guestmode');$('#guest').hidden=false;VENUES=[];S={vi:0,gp:newGP(),evp:newEVP(),sheet:null,events:[],bookings:[],guests:[],orders:{}};GUEST={kind:'table'};
  try{const c=JSON.parse(sessionStorage.getItem('xtra.cart:'+TB.tok)||'[]');if(Array.isArray(c))TB.cart=c}catch(_){}
  render();await tbLoad();if(TB.paid){TB.tab='bill';history.replaceState(null,'',location.pathname)}render();
  setInterval(()=>{if(document.visibilityState==='visible'&&!TB.busy&&!TB.opt)tbLoad().then(render)},15000)}
async function tbLoad(){try{TB.d=await pubGet(`/table/${TB.tok}`);document.title=`${TB.d.venue.name} · Table ${TB.d.table.name}`;TB.err='';if(!TB.cat||!TB.d.menu.some(m=>m.category===TB.cat))TB.cat=TB.d.menu[0]?.category||null;
  TB.cart=TB.cart.filter(c=>TB.d.menu.some(m=>m.id===c.id));tbSave()}catch(e){TB.err=e.status===404?'This table code is not valid any more. Ask your waiter.':e.message}}
const tbSave=()=>{try{sessionStorage.setItem('xtra.cart:'+TB.tok,JSON.stringify(TB.cart))}catch(_){}};
const tbItem=id=>TB.d?.menu.find(m=>m.id===id);
const tbUnit=c=>{const m=tbItem(c.id);return (m?.price||0)+(c.opts||[]).reduce((s,o)=>s+(o.price||0),0)};
const tbCount=()=>TB.cart.reduce((s,c)=>s+c.qty,0),tbSum=()=>TB.cart.reduce((s,c)=>s+tbUnit(c)*c.qty,0);
const gm=n=>'EGP'+NB+(Math.round(n)/100).toLocaleString('en-US',{minimumFractionDigits:Math.round(n)%100?2:0,maximumFractionDigits:2});
const _guestView=guestView;
guestView=()=>GUEST?.kind==='table'?tableView():_guestView();
function tableView(){const D=TB.d,col=D?.venue.color||'#12153f';
  if(TB.err)return guestShell(`<div class="gdone"><h2 style="font-size:22px">Sorry</h2><p style="margin:0;color:#5b6280">${esc(TB.err)}</p></div>`);
  if(!D)return guestShell('<div class="loading">Loading the menu…</div>');
  const logo=D.venue.logoUrl?`<img class="vlogo" src="${esc(D.venue.logoUrl)}" alt="">`:`<span class="vlogo mono">${esc(D.venue.name[0]||'X')}</span>`;
  const top=`<div class="qtop">${logo}<div><b>${esc(D.venue.name)}</b><span>Table ${esc(D.table.name)}</span></div></div>`;
  if(!D.on)return guestShell(top+`<div class="gbody"><div class="qnote">Ordering from the table is not on here tonight. Your waiter will take your order.</div></div>`,col);
  const B2=D.bill,tabs=D.seated?`<div class="qtabs"><button class="${TB.tab==='menu'?'on':''}" data-a="qtab" data-v="menu">Menu</button><button class="${TB.tab==='bill'?'on':''}" data-a="qtab" data-v="bill">Your bill${B2?.bill?.total?` · ${gm(B2.bill.total)}`:''}</button></div>`:'';
  let body='';
  if(TB.paid&&!D.seated)body=`<div class="gdone"><span class="okic">${ic('ok')}</span><h2 style="font-size:24px">Paid. Thank you</h2><p style="margin:0;color:#5b6280">Your receipt is on its way to your email if the venue has it. Enjoy the rest of your night.</p></div>`;
  else if(TB.tab==='bill'&&D.seated)body=qBill();
  else body=qMenu();
  return guestShell(top+tabs+body+(TB.opt?qOpt():'')+(TB.tab==='menu'&&!TB.opt&&tbCount()&&!TB.review?`<div class="qcart"><button class="gbtn" data-a="qreview"><span>View order · ${tbCount()}</span><span class="num">${gm(tbSum())}</span></button></div>`:'')+(TB.review?qReview():''),col)}
function qMenu(){const D=TB.d,cats=[...new Set(D.menu.map(m=>m.category))];
  if(!D.menu.length)return '<div class="gbody"><div class="qnote">The menu is empty right now. Ask your waiter.</div></div>';
  return `${D.seated?'':`<div class="gbody" style="padding-bottom:0"><div class="qnote">Have a look. Once your waiter seats you, you can order from here.</div></div>`}
  ${TB.sent?`<div class="gbody" style="padding-bottom:0"><div class="qsent"><b>Order sent${TB.sent.no?' · #'+TB.sent.no:''}</b><span>We are preparing it. Add more any time.</span></div></div>`:''}
  <div class="qcats">${cats.map(c=>`<button class="chip ${TB.cat===c?'on':''}" data-a="qcat" data-v="${esc(c)}">${esc(c)}</button>`).join('')}</div>
  <div class="qlist">${D.menu.filter(m=>m.category===TB.cat).map(m=>{const n=TB.cart.filter(c=>c.id===m.id).reduce((s,c)=>s+c.qty,0);
    return `<div class="qitem"><div><b>${esc(m.name)}</b>${m.description?`<p>${esc(m.description)}</p>`:''}<span class="num">${gm(m.price)}${m.options.length?' · <span class="mute">extras</span>':''}</span></div>${D.seated?`<button class="qadd ${n?'on':''}" data-a="qadd" data-v="${m.id}" aria-label="Add ${esc(m.name)}">${n||'+'}</button>`:''}</div>`}).join('')}</div>`}
function qOpt(){const P=TB.opt,m=tbItem(P.id);if(!m)return '';const extra=(P.opts||[]).reduce((s,o)=>s+o.price,0);
  return `<div class="qover" data-a="qoptx"></div><div class="qpanel"><div class="qph"><h3>${esc(m.name)}</h3><button class="x" data-a="qoptx" aria-label="Close">×</button></div>
  ${m.options.map((g,gi)=>`<div class="ogrp"><h4>${esc(g.name)} <span class="mute">${g.required?'pick one':g.multi?'pick any':'optional'}</span></h4><div class="ochips">${g.choices.map((c,ci)=>`<button class="chip ${(P.opts||[]).some(o=>o.group===g.name&&o.name===c.name)?'on':''}" data-a="qpick" data-v="${gi}:${ci}">${esc(c.name)}${c.price?` +${gm(c.price)}`:''}</button>`).join('')}</div></div>`).join('')}
  <label class="f">Note<input id="qnote" maxlength="200" placeholder="No ice, no onions" value="${esc(P.note||'')}" autocomplete="off"></label>
  <div class="ofoot"><div class="stepper"><button type="button" data-a="qoq" data-v="-1" aria-label="Fewer">−</button><b class="num">${P.qty}</b><button type="button" data-a="qoq" data-v="1" aria-label="More">+</button></div><button class="gbtn" style="width:auto;flex:1" data-a="qoptadd">Add · ${gm((m.price+extra)*P.qty)}</button></div></div>`}
function qReview(){return `<div class="qover" data-a="qrevx"></div><div class="qpanel"><div class="qph"><h3>Your order</h3><button class="x" data-a="qrevx" aria-label="Close">×</button></div>
  ${TB.cart.map((c,i)=>{const m=tbItem(c.id);return `<div class="qline"><div><b>${esc(m?.name||'')}</b>${(c.opts||[]).length||c.note?`<span class="mute">${esc([(c.opts||[]).map(o=>o.name).join(', '),c.note].filter(Boolean).join(' · '))}</span>`:''}</div><div class="stepper sm"><button data-a="qcq" data-v="${i}:-1" aria-label="One less">−</button><b class="num">${c.qty}</b><button data-a="qcq" data-v="${i}:1" aria-label="One more">+</button></div><span class="num">${gm(tbUnit(c)*c.qty)}</span></div>`}).join('')}
  <div class="sum tot"><span>Total</span><span class="num">${gm(tbSum())}</span></div><p class="mute" style="font-size:13px;margin:0 0 12px">Service ${TB.d.venue.serviceRate}% and VAT ${TB.d.venue.vatRate}% are added to your bill.</p>
  <button class="gbtn" data-a="qsend" ${TB.busy?'disabled':''}>${TB.busy?'Sending…':'Send order'}</button></div>`}
function qBill(){const B2=TB.d.bill,b=B2?.bill;if(!B2||!B2.lines.length)return `<div class="gbody"><div class="qnote">Nothing ordered yet. Pick from the menu, or ask your waiter.</div></div>`;
  const left=b.remaining,tip=Math.round(left*TB.tip/100);
  return `<div class="gbody"><div class="qbill">${B2.lines.map(l=>`<div class="qline"><div><b>${l.qty} × ${esc(l.name)}</b>${l.extras?`<span class="mute">${esc(l.extras)}</span>`:''}</div><span class="qst ${l.status==='ready'?'ok':''}">${esc(l.status)}</span><span class="num">${gm(l.total)}</span></div>`).join('')}</div>
  <div><div class="sum"><span>Items</span><span class="num">${gm(b.subtotal)}</span></div>${b.minSpendTopUp?`<div class="sum"><span>Minimum spend top-up</span><span class="num">${gm(b.minSpendTopUp)}</span></div>`:''}<div class="sum"><span>Service ${TB.d.venue.serviceRate}%</span><span class="num">${gm(b.service)}</span></div><div class="sum"><span>VAT ${TB.d.venue.vatRate}%</span><span class="num">${gm(b.vat)}</span></div>${b.depositCredit?`<div class="sum"><span>Deposit paid</span><span class="num">−${gm(b.depositCredit)}</span></div>`:''}${b.paid?`<div class="sum"><span>Paid</span><span class="num">−${gm(b.paid)}</span></div>`:''}<div class="sum tot"><span>${b.paid?'Left to pay':'Total'}</span><span class="num">${gm(left)}</span></div></div>
  ${left>0&&TB.d.pay?`<div><div class="lbl">Tip for your waiter</div><div class="qtips">${[0,5,10,15].map(p=>`<button class="chip ${TB.tip===p?'on':''}" data-a="qtip" data-v="${p}">${p?p+'%':'No tip'}</button>`).join('')}</div></div>
  <button class="gbtn" data-a="qpay" ${TB.busy?'disabled':''}>${TB.busy?'Opening payment…':`Pay ${gm(left+tip)}`}</button>`:''}
  ${left>0?`<button class="gbtn ghost" data-a="qask" ${B2.billAsked?'disabled':''}>${B2.billAsked?'Your waiter is bringing the bill':TB.d.pay?'Pay with the waiter instead':'Ask for the bill'}</button>`:''}</div>`}
Object.assign(ACT,{
qtab:v=>{TB.tab=v;TB.sent=null;render();if(v==='bill')tbLoad().then(render)},
qcat:v=>{TB.cat=v;render()},
qadd:v=>{const m=tbItem(v);if(!m)return;if(m.options.length){TB.opt={id:v,qty:1,opts:[],note:''};return render()}
  const c=TB.cart.find(x=>x.id===v&&!(x.opts||[]).length&&!x.note);if(c)c.qty++;else TB.cart.push({id:v,qty:1,opts:[],note:''});TB.sent=null;tbSave();render()},
qoptx:()=>{TB.opt=null;render()},
qpick:v=>{const [gi,ci]=v.split(':').map(Number),P=TB.opt,g=tbItem(P.id).options[gi],c=g.choices[ci],has=P.opts.some(o=>o.group===g.name&&o.name===c.name);
  if(g.multi)P.opts=has?P.opts.filter(o=>!(o.group===g.name&&o.name===c.name)):[...P.opts,{group:g.name,name:c.name,price:c.price||0}];
  else P.opts=[...P.opts.filter(o=>o.group!==g.name),...(has&&!g.required?[]:[{group:g.name,name:c.name,price:c.price||0}])];render()},
qoq:v=>{TB.opt.qty=Math.max(1,Math.min(20,TB.opt.qty+ +v));render()},
qoptadd:()=>{const P=TB.opt,m=tbItem(P.id),miss=m.options.find(g=>g.required&&!P.opts.some(o=>o.group===g.name));if(miss)return toast(`Pick ${miss.name.toLowerCase()}`);
  TB.cart.push({id:P.id,qty:P.qty,opts:P.opts,note:(P.note||'').trim()});TB.opt=null;TB.sent=null;tbSave();render()},
qreview:()=>{TB.review=true;render()},
qrevx:()=>{TB.review=false;render()},
qcq:v=>{const [i,d]=v.split(':').map(Number),c=TB.cart[i];if(!c)return;c.qty+=d;if(c.qty<=0)TB.cart.splice(i,1);if(!TB.cart.length)TB.review=false;tbSave();render()},
qsend:async()=>{if(TB.busy||!TB.cart.length)return;TB.busy=true;render();TB.key=TB.key||('g'+Date.now().toString(36)+Math.random().toString(36).slice(2,8));
  try{const r=await fetch(`/api/public/table/${TB.tok}/order`,{method:'POST',headers:{'content-type':'application/json','idempotency-key':TB.key},body:JSON.stringify({items:TB.cart.map(c=>({menuItemId:c.id,qty:c.qty,note:c.note||'',options:(c.opts||[]).map(o=>({group:o.group,name:o.name}))}))})});
    const j=await r.json().catch(()=>({}));if(!r.ok){toast(j.message||'Could not send. Try again.');if(r.status===409)await tbLoad()}
    else{TB.cart=[];TB.key=null;TB.review=false;TB.sent={no:j.ticketNo};tbSave();if(TB.d)TB.d.bill=j.bill;await tbLoad()}}
  catch(_){toast('No connection. Your order is kept here, try again in a moment.')}TB.busy=false;render()},
qtip:v=>{TB.tip=+v;render()},
qpay:async()=>{if(TB.busy)return;const left=TB.d.bill?.bill?.remaining||0;TB.busy=true;render();
  try{const r=await pubPost(`/table/${TB.tok}/pay`,{tip:Math.round(left*TB.tip/100)});location.href=r.checkoutUrl}catch(e){toast(e.message);TB.busy=false;render()}},
qask:async()=>{try{const r=await pubPost(`/table/${TB.tok}/bill`,{});TB.d.bill=r.bill;toast('Your waiter is on the way with the bill');render()}catch(e){toast(e.message)}},
});
document.addEventListener('input',e=>{if(e.target.id==='qnote'&&TB.opt)TB.opt.note=e.target.value});

/* ================= offline mode for waiters ================= */
/*
 * When the connection drops the app keeps working from what it loaded last.
 * Orders (add, remove, send, ask for the bill) wait in a queue on this device
 * and go out by themselves, in order, when the connection is back. Each
 * carries a key so the server never adds the same order twice. Payments and
 * new tables need the connection.
 */
const OFF={on:false,q:[],lt:{},flushing:false,sent:0,fail:[]};
try{OFF.q=JSON.parse(store.get('xtra.off.q')||'[]');OFF.lt=JSON.parse(store.get('xtra.off.lt')||'{}')}catch(_){OFF.q=[];OFF.lt={}}
const offSave=()=>{store.set('xtra.off.q',OFF.q.length?JSON.stringify(OFF.q):null);store.set('xtra.off.lt',OFF.q.length?JSON.stringify(OFF.lt):null)};
const cacheKey=u=>'xtra.c:'+u;
const cachable=u=>u==='/auth/me'||u==='/platform'||/^\/venues\/[^/]+(\/(floor|menu|tabs|reservations|guests|tiers|events|promos|campaigns|staff|roles|slots|kitchen|guestlist|promoters|shift|automations|inbox)\b.*)?$/.test(u.split('?')[0]);
const QUEUE=/^\/venues\/[^/]+\/tabs\/([^/]+)\/(items|remove|send|ask-bill)$/;
const isNet=e=>e instanceof TypeError||e?.status>=502&&e?.status<=504||e?.offline;
const _api=api;
api=async(method,url,body,tok)=>{
  const staff=tok===undefined&&!!TOKEN;
  if(!staff)return _api(method,url,body,tok);
  if(method==='GET'){
    if(OFF.on&&cachable(url)){const c=cacheRead(url);if(c!==undefined){pingSoon();return c}}
    try{const r=await _api(method,url,body,tok);if(cachable(url))cacheWrite(url,r);return r}
    catch(e){if(isNet(e)&&cachable(url)){const c=cacheRead(url);if(c!==undefined){goOffline();return c}}if(isNet(e)){goOffline();throw offErr()}throw e}}
  const m=url.match(QUEUE);
  if(m&&method==='POST'){if(OFF.on||OFF.q.length)return enqueue(m[1],m[2],url,body);
    try{return await _api(method,url,body,tok)}catch(e){if(isNet(e)){goOffline();return enqueue(m[1],m[2],url,body)}throw e}}
  try{return await _api(method,url,body,tok)}catch(e){if(isNet(e)){goOffline();throw offErr()}throw e}};
const offErr=()=>{const e=new Error('No connection. Orders still work and send when you are back online; payments and new tables need the connection.');e.offline=true;return e};
function cacheWrite(u,r){try{const s=JSON.stringify(r);if(s.length<1.5e6)localStorage.setItem(cacheKey(u),s)}catch(_){}
  const m=u.match(/^\/venues\/[^/]+\/tabs\/([^/?]+)$/);if(m&&!OFF.q.some(o=>o.tab===m[1]))delete OFF.lt[m[1]]}
function cacheRead(u){let r;try{const s=localStorage.getItem(cacheKey(u));if(s==null)return undefined;r=JSON.parse(s)}catch(_){return undefined}
  // Show the orders taken offline on top of what the server sent last.
  if(/^\/venues\/[^/]+\/tabs$/.test(u)&&Array.isArray(r))return r.map(t=>OFF.lt[t.id]||t);
  const m=u.match(/^\/venues\/[^/]+\/tabs\/([^/?]+)$/);if(m&&OFF.lt[m[1]])return OFF.lt[m[1]];
  return r}
function baseTab(id){if(OFF.lt[id])return OFF.lt[id];const L=cacheRead(`/venues/${VENUES[S.vi].id}/tabs`)||[];let t=L.find(x=>x.id===id);
  if(!t){const o=Object.values(S.orders).find(o=>o.tabId===id);t={id,items:[],payments:o?.pays||[],bill:o?.srv||null,billRequestedAt:o?.bill?new Date().toISOString():null,mine:true}}
  return JSON.parse(JSON.stringify(t))}
/* The bill as the server would add it up: items, minimum spend top-up, service, VAT, deposit. */
function localBill(t){const prev=t.bill||{},sub=(t.items||[]).filter(i=>i.status!=='void').reduce((s,i)=>s+i.unitPrice*i.qty,0),min=prev.minSpend||0,top=Math.max(0,min-sub),base=sub+top,
  svc=Math.round(base*(CFG().serviceBps??1200)/1e4),vat=Math.round((base+svc)*(CFG().vatBps??1400)/1e4),dep=Math.min(prev.depositCredit||0,base+svc+vat),total=base+svc+vat-dep,paid=prev.paid||0;
  return {subtotal:sub,minSpend:min,minSpendTopUp:top,service:svc,vat,depositCredit:dep,total,paid,remaining:Math.max(0,total-paid)}}
function enqueue(tabId,kind,url,body){const t=baseTab(tabId),op={id:'o'+Date.now().toString(36)+Math.random().toString(36).slice(2,8),tab:tabId,kind,url,body:JSON.parse(JSON.stringify(body||{}))};
  if(kind==='items'){op.body.items.forEach((it,ix)=>{const m=MENU_ALL.find(x=>x.id===it.menuItemId);if(!m)return;
    const opts=(it.options||[]).map(o=>{const g=(m.options||[]).find(g=>g.name===o.group),c=g?.choices.find(c=>c.name===o.name);return {group:o.group,name:o.name,price:c?.price||0}});
    t.items.push({id:'L'+op.id+'_'+ix,op:op.id,ix,menuItemId:m.id,name:m.name,unitPrice:m.price+opts.reduce((s,o)=>s+o.price,0),qty:it.qty,note:it.note||'',options:opts,status:'new',station:m.station,createdAt:new Date().toISOString()})})}
  if(kind==='remove'){const it=t.items.find(i=>i.id===op.body.itemId)||[...t.items].reverse().find(i=>i.menuItemId===op.body.menuItemId&&i.status!=='void');
    if(!it)return Promise.reject(new Error('Item not on this bill'));
    if(it.status!=='new'&&!CAN('setup'))return Promise.reject(new Error('Removing an item that was sent needs a manager and the connection'));
    if(String(it.id).startsWith('L')){const q=OFF.q.find(o=>o.id===it.op);if(q){q.body.items[it.ix].qty--;}it.qty--;if(it.qty<=0)it.status='void';OFF.lt[tabId]={...t,bill:localBill(t)};offSave();paintOff();return Promise.resolve(OFF.lt[tabId])}
    it.qty--;if(it.qty<=0){it.qty=1;it.status='void'}}
  if(kind==='send'){let n=0;t.items.forEach(i=>{if(i.status==='new'){i.status='sent';i.offline=true;n+=i.qty}});op.n=n;}
  if(kind==='ask-bill')t.billRequestedAt=new Date().toISOString();
  t.bill=localBill(t);OFF.lt[tabId]=t;OFF.q.push(op);offSave();paintOff();
  if(kind==='send'){if(S?.orders&&S.otable&&S.orders[S.otable]?.tabId===tabId)S.orders[S.otable]=tabToOrder(t);return Promise.resolve({sent:op.n,ticketNo:null,offline:true})}
  return Promise.resolve(t)}
async function rawSend(op){const r=await fetch('/api'+op.url,{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+TOKEN,'idempotency-key':op.id},body:JSON.stringify(op.body)});
  const data=r.headers.get('content-type')?.includes('json')?await r.json():null;if(!r.ok){const e=new Error(data?.message||'Could not send');e.status=r.status;throw e}return data}
async function flush(){if(OFF.flushing)return;OFF.flushing=true;let sent=0;
  try{while(OFF.q.length){const op=OFF.q[0];
      if(op.kind==='items'){op.body.items=op.body.items.filter(i=>i.qty>0);if(!op.body.items.length){OFF.q.shift();offSave();continue}}
      try{await rawSend(op);sent++}catch(e){if(isNet(e))throw e;OFF.fail.push(e.message);if(e.status===401){OFF.q=[];offSave();break}}
      OFF.q.shift();if(!OFF.q.some(o=>o.tab===op.tab))delete OFF.lt[op.tab];offSave()}
    OFF.on=false;OFF.lt={};offSave();paintOff(sent?`Back online. ${sent} change${sent===1?'':'s'} sent.`:'Back online');
    if(OFF.fail.length){toast(`Not sent: ${OFF.fail[0]}`);OFF.fail=[]}
    if(S&&ME)await refresh()}
  catch(_){OFF.on=true;paintOff()}
  OFF.flushing=false}
let pingT=null;
function pingSoon(){if(pingT)return;pingT=setTimeout(async()=>{pingT=null;if(!OFF.on)return;try{const r=await fetch('/health',{cache:'no-store'});if(r.status<502)await flush()}catch(_){}if(OFF.on)pingSoon()},6000)}
function goOffline(){if(OFF.on)return;OFF.on=true;paintOff();pingSoon()}
addEventListener('online',()=>{if(OFF.on||OFF.q.length)flush()});
addEventListener('offline',()=>{if(TOKEN&&!GUEST)goOffline()});
let offMsgT=null;
function paintOff(msg){let el=$('#offbar');if(!el){el=document.createElement('div');el.id='offbar';el.setAttribute('role','status');document.body.appendChild(el)}
  clearTimeout(offMsgT);const n=OFF.q.length;
  if(OFF.on||n){const orders=OFF.q.filter(o=>o.kind!=='ask-bill').length;el.className='on';el.innerHTML=`<i></i><span><b>Offline</b>${n?` · ${orders||n} change${(orders||n)===1?'':'s'} waiting, they send by themselves when you are back`:' · showing what was loaded last. Orders still work.'}</span>`;return}
  if(msg){el.className='on ok';el.innerHTML=`<i></i><span>${esc(msg)}</span>`;offMsgT=setTimeout(()=>{el.className=''},3500)}else el.className=''}
/* Send: say it is waiting when offline. */
const _send=ACT.send;
ACT.send=async()=>{if(!OFF.on&&!OFF.q.length)return _send();const t=await tabCall('send',{});if(t)toast('Saved on this phone. It goes to the kitchen and bar when you are back online.')};
setInterval(()=>{if(OFF.q.length&&!OFF.flushing&&navigator.onLine)flush()},10000);
if(OFF.q.length)setTimeout(()=>{paintOff();flush()},1500);
/* The app itself loads with no connection: a service worker keeps the last version. */
if('serviceWorker' in navigator&&!/^\/(book|b|e|o|t|p|w|pl|r|q)\//.test(location.pathname))navigator.serviceWorker.register('/sw.js',{scope:'/'}).catch(()=>{});
