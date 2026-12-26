/* The venue's own ad pixels (Meta, TikTok) on its ticket page, so ads can be
   matched with sales. Only what was viewed and the amount is sent: no name, phone or
   email, and the automatic form and button tracking is off. Staff screens never load them. */
const PX={ids:null,on:false};
function pixelsStart(e){const p=e?.venue?.pixels||{};if(PX.on||!GUEST||!(p.meta||p.tiktok))return;PX.on=true;PX.ids=p;
  if(p.meta){
    if(!window.fbq){const n=window.fbq=function(){n.callMethod?n.callMethod.apply(n,arguments):n.queue.push(arguments)};window._fbq=n;n.push=n;n.loaded=true;n.version='2.0';n.queue=[];pxLoad('https://connect.facebook.net/en_US/fbevents.js')}
    fbq('set','autoConfig',false,p.meta);fbq('init',p.meta);fbq('track','PageView')}
  if(p.tiktok){
    if(!window.ttq){const t=window.ttq=[],defer=(o,m)=>{o[m]=(...x)=>{o.push([m,...x])}};window.TiktokAnalyticsObject='ttq';
      t.methods=['page','track','identify','instances','debug','on','off','once','ready','alias','group','enableCookie','disableCookie','holdConsent','revokeConsent','grantConsent'];t.setAndDefer=defer;t.methods.forEach(m=>defer(t,m));
      t.instance=id=>{const o=t._i[id]||[];t.methods.forEach(m=>defer(o,m));return o};
      const src='https://analytics.tiktok.com/i18n/pixel/events.js',id=p.tiktok;t._i={[id]:[]};t._i[id]._u=src;t._t={[id]:Date.now()};t._o={[id]:{}};pxLoad(`${src}?sdkid=${encodeURIComponent(id)}&lib=ttq`)}
    ttq.page()}}
function pxLoad(src){const s=document.createElement('script');s.async=true;s.src=src;document.head.append(s)}
/** One event to every pixel that is on. `id` lets Meta and TikTok drop a repeat. */
function pixel(meta,tiktok,x={},id){if(!PX.on)return;try{
  const e=x.ev,d={...(e?{content_name:e.name,content_ids:[e.id],content_type:'product'}:{}),...(x.value!=null?{value:x.value,currency:'EGP'}:{}),...(x.n?{num_items:x.n}:{})};
  if(PX.ids.meta)fbq('track',meta,d,id?{eventID:id}:undefined);
  if(PX.ids.tiktok)ttq.track(tiktok,{...(e?{contents:[{content_id:e.id,content_name:e.name,content_type:'product',quantity:x.n||1}]}:{}),...(x.value!=null?{value:x.value,currency:'EGP'}:{})},id?{event_id:id}:undefined)}catch(_){}}
/** A paid order counts once, whichever tab sees it first, and not when an old order page is opened again. */
function pixelPaid(o,e){if(!PX.on||o?.status!=='paid')return;const k='xtra.px.'+o.code;if(store.get(k)||Date.now()-new Date(o.paidAt)>3600e3)return;store.set(k,'1');
  pixel('Purchase','CompletePayment',{ev:e,value:o.totals.total/100,n:o.tickets.length},o.code)}

const pxPub=loadPubEvent;loadPubEvent=async id=>{const e=await pxPub(id);
  if(GUEST&&!PX.on){pixelsStart(e);if(GUEST.kind==='event')pixel('ViewContent','ViewContent',{ev:e})}
  return e};
// The order page the guest lands on after paying: it may turn paid a few seconds later.
const pxOrder=orderScreen;orderScreen=o=>{pixelPaid(o,PEV[o.eventId]);return pxOrder(o)};
const pxDone=finishOrder;finishOrder=o=>{pixelPaid(o,curEv());return pxDone(o)};
const pxNext=ACT.tknext;ACT.tknext=async(...a)=>{const P=S.evp,was=P.step,r=await pxNext(...a);
  if(was==='details'&&S.evp.step==='pay'&&P.order&&!P.pxc){P.pxc=true;pixel('InitiateCheckout','InitiateCheckout',{ev:curEv(),value:P.order.totals.total/100,n:evCalc(curEv()).n},'c-'+P.order.code)}return r};

/* ---------- Settings, Venue ---------- */
function pixelCard(){const p=RAWSET().pixels||{};
  return `<div class="bigbox"><h3>Ad tracking</h3><p class="mute" style="font-size:14px;margin:4px 0 12px">Paste your pixel ID and Meta or TikTok can tell you how many tickets each ad sold, and for how much. It runs on your ticket pages only. No guest names or numbers are sent.</p><div class="stack" style="margin-top:0"><label class="f">Meta pixel ID (Facebook and Instagram)<input data-px="meta" value="${esc(p.meta||'')}" placeholder="1234567890123456" inputmode="numeric" autocomplete="off" maxlength="20"></label><label class="f">TikTok pixel ID<input data-px="tiktok" value="${esc(p.tiktok||'')}" placeholder="C4A7K2B9D1E3F5G7H9J0" autocomplete="off" maxlength="30"></label></div></div>`}
document.addEventListener('change',e=>{const k=e.target.dataset?.px;if(!k||!S)return;const v=e.target.value.trim(),p={...(RAWSET().pixels||{}),[k]:v};
  if(v&&!(k==='meta'?/^\d{10,20}$/:/^[A-Za-z0-9]{15,30}$/).test(v)){toast(k==='meta'?'A Meta pixel ID is only numbers. Copy it from Events Manager.':'That is not a TikTok pixel ID. Copy it from TikTok Events Manager.');return}
  VENUES[S.vi].raw.settings.pixels=p;act(()=>PATCH(vurl(''),{settings:{pixels:p}}),v?'Saved. It runs on your ticket pages now.':'Removed')});
