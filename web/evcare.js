/* XTRA looking after an event: the reminder before it, and cancelling it in one
   action (every guest told, every order refunded). Staff screens first, then the guest's.
   Loaded after app.js and uses its helpers (esc, egp2, act, render, openSheet...). */

/* ================= staff: reminder before the event ================= */
const REMIND=[[24,'The day before'],[6,'6 hours before'],[3,'3 hours before']];
function remindBox(e){if(e.status==='cancelled')return '';const h=e.remindHours;
  return `<div class="bigbox sellbox"><div class="conn"><div><h3>Remind guests before the event</h3><div class="mute" style="font-size:14px">${h?`On. Everyone with a ticket gets one message ${h===24?'the day before':`${h} hours before`}, with the time, the place and their ticket. Never in the middle of the night.`:'Off. Guests only get their ticket when they buy it.'}</div></div><button class="toggle ${h?'on':''}" data-a="evrem" data-v="${e.id}:${h?0:24}" role="switch" aria-checked="${!!h}" aria-label="Remind guests before the event"></button></div>
  ${h?`<div class="seg remseg">${REMIND.map(([n,l])=>`<button class="${h===n?'on':''}" aria-pressed="${h===n}" data-a="evrem" data-v="${e.id}:${n}">${l}</button>`).join('')}</div>`:''}</div>`}

/* ================= staff: cancel the event ================= */
const CX={ev:null,sum:null,busy:false,reason:'',sure:false,by:{},retry:false};
const cxGone=e=>e.status==='cancelled'||e.status==='ended'||Math.max(new Date(e.startsAt).getTime()+6*36e5,e.endsAt?new Date(e.endsAt).getTime():0)<Date.now();
const cancelBox=e=>cxGone(e)?'':`<div class="bigbox sellbox"><div class="conn"><div><h3>Cancel this event</h3><div class="mute" style="font-size:14px">Tells every guest and gives everyone their money back.</div></div><button class="btn warn sm" data-a="evcancel" data-v="${e.id}">Cancel event</button></div></div>`;
const cxN=(n,w)=>`${n} ${w}${n===1?'':'s'}`;
function cancelSheet(){const e=EVL(CX.ev),s=CX.sum;if(!e)return ['Cancel event','<div class="empty">Event not found.</div>'];
  if(!s)return [`Cancel ${esc(e.name)}`,'<div class="loading">Loading…</div>'];
  const row=(l,sub,b)=>`<div class="conn"><div><b>${l}</b><div class="mute" style="font-size:14px">${sub}</div></div>${b?`<b class="num">${b}</b>`:''}</div>`;
  const rows=[
    s.online.orders?row('Back to their card or wallet',`${cxN(s.online.orders,'order')}, booking fee included. Banks take 5 to 14 days.`,egp2(s.online.amount/100)):'',
    s.byHand.orders?row('You give back yourself',`${cxN(s.byHand.orders,'order')} paid at the door. You get a list.`,egp2(s.byHand.amount/100)):'',
    s.inside.orders?row('Already came in',`${cxN(s.inside.orders,'order')}. We tell them, and you decide on the money for each one.`,egp2(s.inside.amount/100)):'',
    s.invites?row('Invitations',`${cxN(s.invites,'invitation')}. They are told, nothing to refund.`):'',
    s.requests?row('Ticket requests',`${cxN(s.requests,'request')} waiting. They are told and closed.`):''].join('');
  const total=s.online.amount+s.byHand.amount;
  return [`Cancel ${esc(e.name)}`,`<form id="cxform" class="stack" style="margin-top:0">${rows?`<div class="cxrows">${rows}</div>`:'<p class="mute" style="margin:0">Nobody has a ticket yet, so nobody is told. The event just closes.</p>'}
   ${s.tickets||s.requests?`<label class="f"><span>A line for your guests <span class="mute" style="font-weight:400">(optional)</span></span><textarea id="cxreason" rows="2" maxlength="300" placeholder="The storm closed the roof. We are sorry.">${esc(CX.reason)}</textarea></label>`:''}
   <label class="chk"><input type="checkbox" id="cxsure" ${CX.sure?'checked':''}>I understand this cannot be undone</label>
   <button class="btn warn" type="submit" ${CX.busy||!CX.sure?'disabled':''}>${CX.busy?'Cancelling…':total?`Cancel and refund ${egp2(total/100)}`:'Cancel event'}</button>
   <p class="sent" style="margin:0">${s.tickets?'Every guest gets one message by WhatsApp and email. ':''}Tickets stop working right away and the event page says it is cancelled.</p></form>`]}

async function loadCancel(id){try{const r=await GET(vurl(`/events/${id}/cancel`));const was=CX.by[id];CX.by[id]=r;
  if(S.evSel===id&&!S.sheet)render();
  // While refunds are going out the page follows them, then reads the orders once more.
  if(r.cancelled&&r.left)setTimeout(()=>{if(S?.evSel===id)loadCancel(id)},2500);else if(was?.left)loadOrders(id)}catch(_){}}

/** The overview of a cancelled event: how far the refunds are and what is left for the venue to do. */
function evOffOver(e){const c=CX.by[e.id];if(!c)return '<div class="bigbox empty">Loading…</div>';
  const done=c.total-c.left,man=c.byHand.list||[];
  const person=(x,extra='',btn='')=>`<div class="orow"><div class="who"><span><b>${esc(x.name)}</b> <span class="mute num">${esc(x.code)}</span></span><small>${x.phone?esc(fmtPhone(x.phone)):'No number'}</small>${extra}</div><div class="st"><b class="num">${egp2(x.amount/100)}</b></div><div class="acts">${btn}</div></div>`;
  const refundBtn=x=>`<button class="chip" data-a="orefund" data-v="${e.id}:${x.id}">Refund</button>`;
  return `<div class="evcol cxcol"><div class="bigbox"><h3>This event is cancelled</h3><p class="mute" style="font-size:14px;margin:4px 0 0">${esc(when(c.at))}${c.reason?` · “${esc(c.reason)}”`:''}</p>
   ${c.left?`<div class="meter" style="margin:14px 0 6px"><i style="width:${done/Math.max(1,c.total)*100}%"></i></div><p style="margin:0;font-size:14px" role="status">Refunding and telling guests: ${done} of ${c.total}. You can leave this page, it carries on.</p>`
     :`<p style="margin:12px 0 0">${c.total?(c.failed.length||c.inside.length?'Guests were told. Some money still needs you, see below.':'Done. Guests were told.'):'Nobody had a ticket.'}</p>`}
   ${c.online.orders?`<div class="conn" style="margin-top:8px"><span>Sent back to cards and wallets, ${cxN(c.online.orders,'order')}</span><b class="num">${egp2(c.online.amount/100)}</b></div>`:''}
   ${c.byHand.orders?`<div class="conn"><span>For you to give back, ${cxN(c.byHand.orders,'order')}</span><b class="num">${egp2(c.byHand.amount/100)}</b></div>`:''}</div>
  ${c.failed.length?`<div class="bigbox"><div class="conn" style="border:0;padding:0"><div><h3>${cxN(c.failed.length,'refund')} did not go through</h3><div class="mute" style="font-size:14px">These guests know their refund is being arranged. They hear from us when it is sent.</div></div><button class="btn sm" data-a="cxretry" data-v="${e.id}" ${CX.retry?'disabled':''}>${CX.retry?'Trying…':'Try again'}</button></div><div class="olist">${c.failed.map(x=>person(x,`<small class="rferr">${esc(x.error)}</small>`)).join('')}</div></div>`:''}
  ${c.inside.length?`<div class="bigbox"><h3>Already came in</h3><p class="mute" style="font-size:14px;margin:4px 0 0">They were told to contact you. Refund the ones you agree on.</p><div class="olist">${c.inside.map(x=>person(x,'',refundBtn(x))).join('')}</div></div>`:''}
  ${man.length?`<div class="bigbox"><h3>Give back yourself</h3><p class="mute" style="font-size:14px;margin:4px 0 0">They paid at the door, so XTRA does not have this money. They know it comes from you.</p><div class="olist">${man.map(x=>person(x)).join('')}</div></div>`:''}</div>`}

Object.assign(ACT,{
  evrem:v=>{const [id,h]=v.split(':'),e=EVL(id);e.remindHours=+h||null;render();act(()=>PATCH(vurl(`/events/${id}`),{remindHours:+h||null}),+h?'Guests will be reminded':'Reminder is off')},
  evcancel:v=>{Object.assign(CX,{ev:v,sum:null,busy:false,reason:'',sure:false});openSheet({k:'evcancel'});cxLoad()},
  cxretry:async v=>{if(CX.retry)return;CX.retry=true;render();
    await act(()=>POST(vurl(`/events/${v}/cancel/retry`)),r=>r.failed?.length?`${r.refunded} sent back, ${r.failed.length} still did not go through`:'All refunds are sent',{reload:false});
    CX.retry=false;loadCancel(v);loadOrders(v)},
});
async function cxLoad(){const id=CX.ev;try{const r=await GET(vurl(`/events/${id}/cancel`));if(CX.ev!==id)return;CX.sum=r;if(S.sheet?.k==='evcancel')openSheet({k:'evcancel'},true)}catch(e){toast(e.message);closeSheet()}}
document.addEventListener('input',e=>{if(e.target.id==='cxreason')CX.reason=e.target.value});
document.addEventListener('change',e=>{if(e.target.id==='cxsure'){CX.sure=e.target.checked;openSheet({k:'evcancel'},true);$('#cxsure')?.focus()}});
document.addEventListener('submit',async ev=>{if(ev.target.id!=='cxform')return;ev.preventDefault();if(CX.busy||!CX.sure||!CX.sum)return;
  CX.busy=true;openSheet({k:'evcancel'},true);const id=CX.ev,s=CX.sum;
  try{CX.by[id]=await POST(vurl(`/events/${id}/cancel`),{expect:s.online.amount+s.byHand.amount,...(CX.reason.trim()?{reason:CX.reason.trim()}:{})});
    CX.busy=false;closeSheet();delete PEV[id];S.evTab='over';await refresh();toast('The event is cancelled');$('#main').scrollTop=0;loadSales(id)}
  catch(e){CX.busy=false;toast(e.message);if(e.code==='amount_changed'||e.code==='already_cancelled'){CX.sure=false;cxLoad()}else openSheet({k:'evcancel'},true)}});

/* ================= guest: an order that was refunded, or whose event is off ================= */
const orderOff=o=>`<div class="gdone"><h2 style="font-size:22px">${o.eventCancelled?`${esc(o.event)} is cancelled`:'Order refunded'}</h2><p style="margin:0;color:#5b6280">${o.refunded?`${egp2(o.refunded/100)} was refunded for order ${esc(o.code)}. Money paid online goes back to the card or wallet you used, and banks usually show it within 5 to 14 days.`:o.status==='paid'&&o.totals.total?'The venue is arranging your refund. We message you when it is sent.':'These tickets no longer work and there is nothing you need to do.'}</p></div>`;
