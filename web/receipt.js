/* Receipts and slips: one look for the 80mm printer and the guest's e-receipt page.
   Thermal printers only print black, so hierarchy comes from weight, size and one
   solid band, never from grey. Uses esc, qrSVG, LOGO, TZ from app.js. */

const rcMoney=p=>(Math.round(p)/100).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
const rcNo=n=>String(n).padStart(4,'0');

/* Shared paper styles: .rc is the receipt, .slip the kitchen ticket and night report. */
const PAPER_CSS=`
.rc,.slip{font-variant-numeric:tabular-nums;color:#000}
.rc-h{text-align:center;padding-bottom:3mm}
.rc-logo{display:block;max-width:46mm;max-height:20mm;margin:0 auto 2mm;object-fit:contain;filter:grayscale(1) contrast(1.15)}
.rc-name{font-size:21px;font-weight:800;letter-spacing:-.01em;line-height:1.1;font-stretch:120%;margin:0 0 1.5mm}
.rc-v{font-size:11.5px;line-height:1.45}
.rc-tax{font-size:10.5px;line-height:1.4;margin-top:1mm}
.rc-band{display:flex;justify-content:space-between;align-items:baseline;background:#000;color:#fff;padding:1.6mm 2.4mm;margin:1mm 0 2.5mm;border-radius:1.2mm}
.rc-band b{font-size:14px;font-weight:800;letter-spacing:.22em;text-transform:uppercase}
.rc-band span{font-size:12px;font-weight:700}
.rc-meta{display:grid;grid-template-columns:1fr 1fr;gap:1mm 3mm;margin:0;font-size:12px}
.rc-meta div{display:flex;justify-content:space-between;gap:2mm}
.rc-meta dt{font-weight:400}.rc-meta dd{margin:0;font-weight:700;text-align:right;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.rc-cut{border-top:1.5px dashed #000;margin:2.6mm 0}
.rc-items{list-style:none;margin:0;padding:0}
.rc-items li{display:grid;grid-template-columns:7mm 1fr auto;gap:1.5mm;font-size:13px;line-height:1.35;padding:.9mm 0}
.rc-items .q{font-weight:800}
.rc-items .n{font-weight:600}
.rc-items small{display:block;font-size:11px;font-weight:400}
.rc-items .a{font-weight:600;text-align:right}
.rc-sum div{display:flex;justify-content:space-between;font-size:12.5px;line-height:1.6}
.rc-total{display:flex;justify-content:space-between;align-items:baseline;gap:3mm;border-top:2px solid #000;border-bottom:2px solid #000;padding:2mm 0;margin:2.4mm 0}
.rc-total span:first-child{font-size:13px;font-weight:800;letter-spacing:.18em;text-transform:uppercase}
.rc-total b{font-size:22px;font-weight:800;letter-spacing:-.01em}
.rc-pay div{display:flex;justify-content:space-between;font-size:12.5px;line-height:1.6}
.rc-pay .due{font-weight:800;font-size:14px}
.rc-qr{text-align:center;margin:4mm 0 1mm}
.rc-qr svg{width:28mm;height:28mm;display:block;margin:0 auto 1.4mm}
.rc-qr svg path{fill:#000}
.rc-qr p{margin:0;font-size:11px;font-weight:700}
.rc-f{text-align:center;margin-top:4mm}
.rc-f p{margin:0 0 3mm;font-size:13px;font-weight:700}
.rc-pw{display:flex;align-items:center;justify-content:center;gap:1.6mm;font-size:9.5px}
.rc-pw svg{width:12mm;height:auto;color:#000}
.rc-note{font-size:11px;text-align:center;margin:2mm 0 0}
.slip-top{display:flex;justify-content:space-between;align-items:center;gap:3mm}
.slip-no{font-size:34px;font-weight:800;letter-spacing:-.02em;line-height:1}
.slip-st{background:#000;color:#fff;font-weight:800;font-size:13px;letter-spacing:.2em;padding:1.2mm 2.4mm;border-radius:1.2mm}
.slip-where{font-size:20px;font-weight:800;margin:2.5mm 0 .5mm}
.slip-sub{font-size:12px}
.slip ul{list-style:none;margin:0;padding:0}
.slip li{display:grid;grid-template-columns:9mm 1fr;font-size:17px;font-weight:700;line-height:1.3;padding:1.4mm 0;border-bottom:1px dotted #000}
.slip li:last-child{border-bottom:0}
.slip li small{display:block;font-size:13px;font-weight:400}
.slip li em{display:block;font-style:normal;font-size:14px;font-weight:800;margin-top:.6mm}
.slip li em:before{content:"NOTE  "}
.slip-row{display:flex;justify-content:space-between;font-size:13px;line-height:1.7}
.slip-row.big{font-size:16px;font-weight:800}`;
const THERMAL_CSS=`@page{size:80mm auto;margin:3mm 4mm}*{box-sizing:border-box}html,body{margin:0;background:#fff}body{width:72mm;font:13px/1.4 Archivo,'Helvetica Neue',Arial,sans-serif;-webkit-print-color-adjust:exact;print-color-adjust:exact}${PAPER_CSS}`;

/* Print a slip on this device: a hidden frame sized for 80mm paper. Waits for the logo. */
function printPaper(title,body){const f=document.createElement('iframe');f.setAttribute('aria-hidden','true');f.style.cssText='position:fixed;width:0;height:0;border:0;right:0;bottom:0';document.body.appendChild(f);
  const d=f.contentDocument;d.open();d.write(`<!doctype html><html lang="en"><head><meta charset="utf-8"><title>${esc(title)}</title><style>${THERMAL_CSS}</style></head><body>${body}</body></html>`);d.close();
  const imgs=[...d.images].filter(i=>!i.complete);
  const go=()=>setTimeout(()=>{try{f.contentWindow.focus();f.contentWindow.print()}catch(_){}setTimeout(()=>f.remove(),60000)},120);
  if(!imgs.length)return go();let left=imgs.length;const one=()=>{if(--left===0)go()};imgs.forEach(i=>{i.onload=i.onerror=one});setTimeout(()=>{if(left>0){left=0;go()}},2500)}

/* The receipt itself. paid=false prints the bill a table asks for before paying. */
function rcMarkup(rc,{qr=true}={}){const V=rc.venue,cur='EGP ';
  const contact=[V.address||V.where,V.phone].filter(Boolean).map(esc).join(' · ');
  const tax=[V.taxId&&'Tax reg. no. '+esc(V.taxId),V.crNo&&'CR '+esc(V.crNo)].filter(Boolean).join(' · ');
  const when=rc.closed||rc.printed||rc.opened;
  const meta=rc.meta||[['Date',when.date],['Time',when.time],rc.table&&['Table',rc.table],rc.party&&['Guests',rc.party],rc.waiter&&['Server',rc.waiter.split(' ')[0]],rc.bookingCode&&['Booking',rc.bookingCode]].filter(Boolean);
  const sum=rc.sum||[['Subtotal',rc.subtotal],rc.minSpendTopUp&&[`Minimum spend top-up`,rc.minSpendTopUp],rc.discount&&[rc.discountPercent?`Discount ${rc.discountPercent}%`:'Discount',-rc.discount],rc.service&&[`Service ${rc.serviceRate}%`,rc.service],rc.vat&&[`VAT ${rc.vatRate}%`,rc.vat],rc.depositCredit&&['Deposit paid',-rc.depositCredit]].filter(Boolean);
  const pays=rc.paid?rc.payments.map(p=>`<div><span>Paid by ${esc(p.method)}${p.label?' · '+esc(p.label):''}</span><span>${rcMoney(p.amount)}</span></div>`).join(''):
    (rc.paidSoFar?`<div><span>Paid so far</span><span>${rcMoney(rc.paidSoFar)}</span></div><div class="due"><span>Left to pay</span><span>${cur}${rcMoney(rc.remaining)}</span></div>`:'');
  return `<div class="rc"><header class="rc-h">${V.logoUrl?`<img class="rc-logo" src="${esc(V.logoUrl)}" alt="${esc(V.name)}">`:`<h1 class="rc-name">${esc(V.name)}</h1>`}${contact?`<div class="rc-v">${contact}</div>`:''}${tax?`<div class="rc-tax">${tax}</div>`:''}</header>
  <div class="rc-band"><b>${rc.title||(rc.paid?'Receipt':'Bill')}</b><span>${rc.number?'No. '+rcNo(rc.number):(rc.refLabel||'Ref')+' '+esc(rc.ref)}</span></div>
  <dl class="rc-meta">${meta.map(([k,v])=>`<div><dt>${k}</dt><dd>${esc(v)}</dd></div>`).join('')}</dl>
  <div class="rc-cut"></div>
  <ul class="rc-items">${rc.lines.map(l=>`<li><span class="q">${l.qty}×</span><span class="n">${esc(l.name)}${l.extras||l.note?`<small>${esc([l.extras,l.note].filter(Boolean).join(' · '))}</small>`:''}</span><span class="a">${rcMoney(l.total)}</span></li>`).join('')||'<li><span></span><span class="n">No items</span><span></span></li>'}</ul>
  <div class="rc-cut"></div>
  <div class="rc-sum">${sum.map(([k,v])=>`<div><span>${k}</span><span>${v<0?'− '+rcMoney(-v):rcMoney(v)}</span></div>`).join('')}</div>
  <div class="rc-total"><span>Total</span><b>${cur}${rcMoney(rc.total)}</b></div>
  <div class="rc-pay">${pays}</div>
  ${!rc.paid?'<p class="rc-note">This is your bill, not a receipt. Your receipt comes once you pay.</p>':''}
  ${rc.paid&&qr&&rc.url?`<div class="rc-qr">${qrSVG(rc.url)}<p>Scan for your e-receipt</p></div>`:''}
  <footer class="rc-f"><p>${esc(V.footer||'Thank you for coming')}</p><div class="rc-pw">Powered by ${LOGO}</div></footer></div>`}

function printReceipt(rc){printPaper(`${rc.paid?'Receipt':'Bill'} ${rc.table||''}`.trim(),rcMarkup(rc))}

/* Kitchen and bar ticket: number and station first, readable from a step away. */
function kitchenSlip(t){const when=new Date(t.sentAt).toLocaleTimeString('en-US',{timeZone:TZ,hour:'numeric',minute:'2-digit'});
  return `<div class="slip"><div class="slip-top"><span class="slip-no">#${t.ticketNo}</span><span class="slip-st">${t.vendor?esc(t.vendor):t.station==='kitchen'?'KITCHEN':'BAR'}</span></div>
  <div class="slip-where">${t.table?'Table '+esc(t.table):esc(t.guest||'Bar')}</div><div class="slip-sub">${esc(when)}${t.waiter?' · '+esc(t.waiter):''}</div>
  <div class="rc-cut"></div><ul>${t.items.map(i=>`<li><span>${i.qty}×</span><span>${esc(i.name)}${i.options?.length?`<small>${esc(i.options.map(o=>o.name).join(', '))}</small>`:''}${i.note?`<em>${esc(i.note)}</em>`:''}</span></li>`).join('')}</ul></div>`}

/* The same paper look on screen (e-receipt page), scoped under .erc. */
document.head.insertAdjacentHTML('beforeend',`<style>${PAPER_CSS.replace(/(^|\})\s*([^{}]+)\{/g,(m,b,sel)=>`${b}${sel.split(',').map(x=>'.erc '+x.trim()+',.erc-in '+x.trim()).join(',')}{`)}</style>`);
