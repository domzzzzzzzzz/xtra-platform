/* XTRA Invites: one place to send free tickets by WhatsApp and email.
   Add guests one by one (the invite sheet from the event page), or import an
   Excel (.xlsx) or CSV sheet: match columns, check numbers, skip duplicates, send.
   Every invitation shows where its WhatsApp and email got to.
   Loaded after app.js and uses its helpers (esc, GET, POST, render, toast, invPlaces...). */

Object.assign(ICON,{invites:'<path d="M3.5 6.5h17v11h-17z"/><path d="m3.5 7 8.5 6.5L20.5 7"/>',
  upload:'<path d="M12 15.5V4M7.5 8.5 12 4l4.5 4.5"/><path d="M4.5 14.5v5h15v-5"/>',download:'<path d="M12 4v11.5M7.5 11 12 15.5l4.5-4.5"/><path d="M4.5 14.5v5h15v-5"/>'});
const INV={ev:store.get('xtra.invev')||null,f:'all',q:'',imp:null,kill:null,busy:false};

/* ================= reading a sheet ================= */
const AR_DIGITS={'٠':0,'١':1,'٢':2,'٣':3,'٤':4,'٥':5,'٦':6,'٧':7,'٨':8,'٩':9,'۰':0,'۱':1,'۲':2,'۳':3,'۴':4,'۵':5,'۶':6,'۷':7,'۸':8,'۹':9};
/** An Egyptian (or international) WhatsApp number from whatever a sheet holds. */
function sheetPhone(raw){let s=String(raw??'').trim().replace(/[٠-٩۰-۹]/g,d=>AR_DIGITS[d]);if(!s)return {empty:true};
  if(/^\d+(\.\d+)?e\+?\d+$/i.test(s))s=Number(s).toLocaleString('fullwide',{useGrouping:false});
  s=s.replace(/\.0+$/,'');const plus=s.startsWith('+');let d=s.replace(/\D/g,'');
  if(!plus&&d.startsWith('00'))d=d.slice(2);else if(!plus&&/^01[0125]\d{8}$/.test(d))d='2'+d;else if(!plus&&/^1[0125]\d{8}$/.test(d))return {ok:true,v:'+20'+d,fixed:'Added the 0 Excel took off'};
  if(d.startsWith('200'))d='20'+d.slice(3);
  if(d.startsWith('20')){if(/^201[0125]\d{8}$/.test(d))return {ok:true,v:'+'+d};return {err:/^201\d/.test(d)?'Not an Egyptian mobile':'Check the number'}}
  if(!plus&&!String(raw).trim().startsWith('00')&&/^0/.test(d))return {err:'Check the number'};
  if(d.length>=8&&d.length<=15&&(plus||String(raw).trim().startsWith('00')))return {ok:true,v:'+'+d};
  return {err:'Check the number'}}
/** The grey example rows in the template: never invited. */
const TPL_EX=new Set(['Sara Hassan|+201001234567|sara@example.com','Omar Nabil||omar@example.com','Mai Adel|+201112345678|']);
const mailOk=v=>/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v);

/** CSV or pasted text: picks the separator, keeps quoted commas and line breaks. */
function parseCSV(txt){txt=txt.replace(/^﻿/,'');const first=txt.split(/\r?\n/).find(l=>l.trim())||'';
  const sep=[['\t',(first.match(/\t/g)||[]).length],[';',(first.match(/;/g)||[]).length],[',',(first.match(/,/g)||[]).length]].sort((a,b)=>b[1]-a[1])[0];const d=sep[1]?sep[0]:',';
  const rows=[];let row=[],cell='',q=false;
  for(let i=0;i<txt.length;i++){const c=txt[i];
    if(q){if(c==='"'){if(txt[i+1]==='"'){cell+='"';i++}else q=false}else cell+=c;continue}
    if(c==='"'&&cell==='')q=true;else if(c===d){row.push(cell);cell=''}else if(c==='\n'||c==='\r'){if(c==='\r'&&txt[i+1]==='\n')i++;row.push(cell);rows.push(row);row=[];cell=''}else cell+=c}
  if(cell!==''||row.length){row.push(cell);rows.push(row)}
  return rows.map(r=>r.map(x=>x.trim())).filter(r=>r.some(Boolean))}
function decodeText(buf){try{return new TextDecoder('utf-8',{fatal:true}).decode(buf)}catch(_){try{return new TextDecoder('windows-1256').decode(buf)}catch(_){return new TextDecoder().decode(buf)}}}

/** The first sheet of an .xlsx file as rows of text. An .xlsx is a zip of XML files. */
async function readXlsx(buf){const u8=new Uint8Array(buf),dv=new DataView(buf),files={};
  let eo=-1;for(let i=u8.length-22;i>=Math.max(0,u8.length-66000);i--)if(dv.getUint32(i,true)===0x06054b50){eo=i;break}
  if(eo<0)throw new Error('This file is not a readable Excel file. Save it as .xlsx or .csv and try again.');
  let p=dv.getUint32(eo+16,true);const n=dv.getUint16(eo+10,true),td=new TextDecoder();
  for(let k=0;k<n;k++){if(dv.getUint32(p,true)!==0x02014b50)break;const m=dv.getUint16(p+10,true),cs=dv.getUint32(p+20,true),nl=dv.getUint16(p+28,true),el=dv.getUint16(p+30,true),cl=dv.getUint16(p+32,true),lo=dv.getUint32(p+42,true);
    files[td.decode(u8.subarray(p+46,p+46+nl))]={m,cs,lo};p+=46+nl+el+cl}
  const get=async name=>{const f=files[name];if(!f)return null;const st=f.lo+30+dv.getUint16(f.lo+26,true)+dv.getUint16(f.lo+28,true),raw=u8.subarray(st,st+f.cs);
    if(f.m===0)return td.decode(raw);if(f.m!==8)throw new Error('This Excel file uses a format we can\'t read. Save it as .xlsx or .csv.');
    return td.decode(await new Response(new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).arrayBuffer())};
  const X=s=>new DOMParser().parseFromString(s,'application/xml'),tags=(d,t)=>[...d.getElementsByTagName('*')].filter(e=>e.localName===t);
  const wb=await get('xl/workbook.xml');if(!wb)throw new Error('No sheet found in this file. Save it as .xlsx or .csv.');
  const sh=tags(X(wb),'sheet')[0],rid=sh&&[...sh.attributes].find(a=>a.localName==='id')?.value;let path='xl/worksheets/sheet1.xml';
  const rels=await get('xl/_rels/workbook.xml.rels');if(rels&&rid){const r=tags(X(rels),'Relationship').find(x=>x.getAttribute('Id')===rid);if(r){const t=r.getAttribute('Target');path=t.startsWith('/')?t.slice(1):'xl/'+t.replace(/^\.\//,'')}}
  const ss=await get('xl/sharedStrings.xml'),strs=ss?tags(X(ss),'si').map(si=>tags(si,'t').map(t=>t.textContent).join('')):[];
  const sx=await get(path);if(!sx)throw new Error('No sheet found in this file.');
  const col=r=>{let c=0;for(const ch of r.replace(/\d+/g,''))c=c*26+ch.charCodeAt(0)-64;return c-1};
  const out=[];for(const row of tags(X(sx),'row')){const cells=[];
    for(const c of tags(row,'c')){const t=c.getAttribute('t'),v=tags(c,'v')[0]?.textContent??'';let val=t==='s'?strs[+v]??'':t==='inlineStr'?tags(c,'t').map(x=>x.textContent).join(''):t==='b'?(v==='1'?'TRUE':'FALSE'):v;
      if(!t&&/e/i.test(val)&&!isNaN(+val))val=Number(val).toLocaleString('fullwide',{useGrouping:false});
      cells[c.getAttribute('r')?col(c.getAttribute('r')):cells.length]=String(val).trim()}
    out.push(Array.from(cells,x=>x??''))}
  return out.filter(r=>r.some(Boolean))}

/** Guess which column is which, from the header names or, with no header row, from what the cells hold. */
const HEADS={first:/^(first|first ?name|given|الاسم الاول)$/i,last:/^(last|last ?name|surname|family( name)?|اسم العائلة|العائلة)$/i,name:/^(name|full ?name|guest|guest ?name|الاسم|اسم|الإسم)$/i,
  phone:/(phone|mobile|whats ?app|wa|number|tel|cell|رقم|موبايل|واتس|تليفون|هاتف)/i,email:/(e-?mail|mail|بريد|ايميل|إيميل)/i};
function guessMap(rows){const h=rows[0]||[],hit=k=>h.findIndex(x=>HEADS[k].test(String(x).trim()));
  const isHead=h.some(x=>Object.values(HEADS).some(r=>r.test(String(x).trim())))&&!h.some(x=>sheetPhone(x).ok||mailOk(x));
  const cols=Math.max(...rows.map(r=>r.length),0),data=isHead?rows.slice(1):rows,names=Array.from({length:cols},(_,i)=>isHead&&h[i]?String(h[i]):'Column '+String.fromCharCode(65+i%26));
  let m={first:-1,last:-1,phone:-1,email:-1};
  if(isHead){m.email=hit('email');m.phone=h.findIndex((x,i)=>i!==m.email&&HEADS.phone.test(String(x)));m.first=hit('first');if(m.first<0)m.first=hit('name');m.last=hit('last')}
  const share=(i,f)=>{const v=data.slice(0,50).map(r=>r[i]).filter(Boolean);return v.length?v.filter(f).length/v.length:0};
  for(let i=0;i<cols;i++){if(m.email<0&&share(i,mailOk)>.6)m.email=i;else if(m.phone<0&&i!==m.email&&share(i,x=>sheetPhone(x).ok)>.6)m.phone=i}
  if(m.first<0)m.first=[...Array(cols).keys()].find(i=>i!==m.phone&&i!==m.email&&i!==m.last&&share(i,x=>/\p{L}/u.test(x)&&!mailOk(x))>.6)??-1;
  return {isHead,names,data,map:m}}

/** Each sheet row checked: ready, or why it is left out. */
function checkRows(I){const e=EVL(I.ev),m=I.map,via=I.via,had=new Set(),seenP=new Map(),seenE=new Map();
  (S.invites?.[I.ev]||[]).filter(x=>x.status==='active'||declined(x)).forEach(x=>{if(x.phone)had.add(x.phone);if(x.email)had.add(x.email.toLowerCase())});
  return I.data.map((r,i)=>{const ed=I.edits[i]||{};const cell=(k,c)=>ed[k]??(c>=0?String(r[c]??'').trim():'');
    let first=cell('first',m.first),last=cell('last',m.last);if(m.last<0&&ed.last==null&&first.includes(' ')){const p=first.split(/\s+/);first=p.shift();last=p.join(' ')}
    const rawP=cell('phone',m.phone),email=cell('email',m.email).toLowerCase(),ph=sheetPhone(rawP),out={i,row:i+(I.isHead?2:1),first,last,rawP,email,phone:ph.ok?ph.v:'',fixed:ph.fixed||'',ok:false,why:'',fix:''};
    const wantW=via!=='email'&&ph.ok,wantE=via!=='whatsapp'&&email&&mailOk(email);
    if(TPL_EX.has(`${first} ${last}`.trim()+'|'+(ph.ok?ph.v:'')+'|'+email))out.why='Example row from the template';
    else if(!first){out.why='No name';out.fix='first'}
    else if(rawP&&!ph.ok&&via!=='email'&&!wantE){out.why=ph.err;out.fix='phone'}
    else if(email&&!mailOk(email)&&via!=='whatsapp'&&!wantW){out.why='Check the email';out.fix='email'}
    else if(!wantW&&!wantE){out.why=via==='whatsapp'?'No WhatsApp number':via==='email'?'No email':'No number or email';out.fix=via==='email'?'email':'phone'}
    else if((ph.ok&&had.has(ph.v))||(email&&had.has(email)))out.why='Already invited';
    else if((ph.ok&&seenP.has(ph.v))||(email&&seenE.has(email)))out.why=`Twice in the sheet (row ${(ph.ok&&seenP.get(ph.v))||seenE.get(email)})`;
    else out.ok=true;
    if(out.ok){if(ph.ok)seenP.set(ph.v,out.row);if(email)seenE.set(email,out.row)}
    // A bad number next to a good email still sends by email; say so.
    if(out.ok&&rawP&&!ph.ok)out.note=`${ph.err}: email only`;
    if(out.ok&&email&&!mailOk(email))out.note='Email looks wrong: WhatsApp only';
    if(out.ok&&e&&I.off.has(i))out.off=true;
    return out})}

/* ================= the page ================= */
const invEvents=()=>(S.events||[]).filter(e=>!['ended','cancelled'].includes(e.status)).concat((S.events||[]).filter(e=>['ended','cancelled'].includes(e.status)));
function invEv(){const L=invEvents();if(!INV.ev||!EVL(INV.ev)){const e=L[0];INV.ev=e?e.id:null}return INV.ev&&EVL(INV.ev)}
const DST={logged:['Test mode',''],sent:['Sent','sent'],delivered:['Delivered','delivered'],read:['Read','read'],failed:['Failed','failed']};
const dpill=d=>d?`<span class="pill ${DST[d.status]?.[1]||''}" ${d.error?`title="${esc(d.error)}"`:''}>${DST[d.status]?.[0]||esc(d.status)}</span>`:'<span class="mute">–</span>';
const invFailed=x=>x.status==='active'&&Object.values(x.delivery||{}).some(d=>d.status==='failed');
const invDelivered=x=>x.status==='active'&&Object.values(x.delivery||{}).some(d=>['delivered','read','logged'].includes(d.status)||(d.status==='sent'&&!x.phone));

/** This page lists invited guests only: point to the people who paid. */
const buyersLine=e=>e.orders?`<p class="hint" style="margin:0 0 12px">${e.orders} ticket order${e.orders===1?'':'s'} bought for this event, not listed here. <button class="linkbtn" data-a="buyers" data-v="${e.id}">See who bought</button></p>`:'';
/** `inEvent`: the Invites tab of an event page, which has its own heading and needs no event picker. */
function vInvites(inEvent){const e=inEvent?EVL(S.evSel):invEv();
  if(INV.imp&&e)return vImport(e);
  const add=e&&!['ended','cancelled'].includes(e.status);
  const top=(inEvent?(_,__,x)=>x:head)('Invites','Free tickets by WhatsApp and email. Add guests one by one, or import an Excel or CSV sheet.',add?`<div class="topacts"><button class="btn ghost" data-a="impopen">${ic('upload')}Import a sheet</button><button class="btn" data-a="invadd">Add a guest</button></div>`:'');
  if(!S.events)return top+'<div class="loading">Loading…</div>';
  if(!e)return top+`<div class="bigbox empty">No events yet. Create an event first, then invite guests to it.<div style="margin-top:14px"><button class="btn" data-a="go" data-v="events">Go to Events</button></div></div>`;
  const L=S.invites?.[e.id];if(!L&&!INV.loading){INV.loading=true;loadInvites(e.id).finally(()=>{INV.loading=false})}
  const pick=`<div class="invbar">${inEvent?'':`<label class="invev"><span>Event</span><select data-invf="ev" aria-label="Event">${invEvents().map(x=>`<option value="${x.id}" ${x.id===e.id?'selected':''}>${esc(x.name)} · ${esc(x.night.replace('Tonight · ','Tonight, '))}${x.status==='ended'?' (over)':''}</option>`).join('')}</select></label>`}${invTabs(e)}</div>`;
  if(RV.tab==='reply')return top+pick+vReplies(e);
  if(RV.tab==='design')return top+pick+vDesign(e);
  const R=asks(e)||(S.invites?.[e.id]||[]).some(x=>x.rsvp);
  if(!L)return top+pick+'<div class="loading">Loading…</div>';
  const act=L.filter(x=>x.status==='active'),people=act.reduce((s,x)=>s+x.tickets,0),came=act.reduce((s,x)=>s+x.checkedIn,0),fail=act.filter(invFailed),deliv=act.filter(invDelivered).length;
  const yes=L.filter(RFILT.yes),wait=L.filter(RFILT.waiting),no=L.filter(declined).length;
  const kp=R?`<div class="kpis"><div class="kpi"><b class="num">${yes.reduce((s,x)=>s+x.tickets,0)}</b><span>attending, with +1s</span></div><div class="kpi"><b class="num">${wait.length}</b><span>no reply yet</span></div><div class="kpi"><b class="num">${no}</b><span>not attending</span></div><div class="kpi ${fail.length?'hot':''}"><b class="num">${fail.length}</b><span>not delivered</span></div></div>`
   :`<div class="kpis"><div class="kpi"><b class="num">${people}</b><span>guests invited</span></div><div class="kpi"><b class="num">${deliv}<small style="display:inline;font-size:15px;color:var(--mute)"> / ${act.length}</small></b><span>invitations delivered</span></div><div class="kpi"><b class="num">${came}</b><span>came to the door</span></div><div class="kpi ${fail.length?'hot':''}"><b class="num">${fail.length}</b><span>not delivered</span></div></div>`;
  if(!L.length)return top+pick+kp+buyersLine(e)+`<div class="bigbox invempty"><h3>Nobody is invited to ${esc(e.name)} yet</h3><p class="mute">${asks(e)?'Each guest gets two buttons, Attending and Not attending. Their QR code goes out after they say yes.':'Each guest gets a free ticket with their own QR code, by WhatsApp, email or both.'}</p>
    ${add?`<div class="invways"><button class="invway" data-a="invadd"><b>Add a guest</b><span>Type a name and number. Good for a few people.</span></button><button class="invway" data-a="impopen"><b>Import a sheet</b><span>Excel (.xlsx) or CSV with names, WhatsApp numbers and emails.</span></button></div><a class="tpl" href="/web/invite-template.xlsx" download="XTRA guest list.xlsx">Download the sample sheet</a>`:''}</div>`;
  const q=INV.q.trim().toLowerCase(),qd=q.replace(/\D/g,'');
  const F={all:()=>true,failed:invFailed,came:x=>x.checkedIn>0,cancelled:x=>x.status==='cancelled'&&!declined(x),...RFILT};
  const FL=[['all','All'],...(R?[['yes','Attending'],['waiting','No reply'],['no','Not attending']]:[]),['failed','Not delivered'],['came','Came'],['cancelled','Cancelled']];
  const rows=L.filter(F[INV.f]||F.all).filter(x=>!q||(x.name||'').toLowerCase().includes(q)||(x.email||'').includes(q)||(qd.length>=3&&(x.phone||'').replace(/\D/g,'').includes(qd.replace(/^0/,''))));
  const bar=`<div class="mfilters"><input data-invf="q" type="search" placeholder="Search name, number or email" value="${esc(INV.q)}" aria-label="Search invitations"><div class="seg">${FL.map(([k,l])=>`<button class="${INV.f===k?'on':''}" data-a="invf" data-v="${k}">${l}${k==='failed'&&fail.length?` <span class="ct">${fail.length}</span>`:''}</button>`).join('')}</div>${wait.length?`<button class="btn ghost sm" data-a="rvremind" ${INV.busy?'disabled':''}>Ask ${wait.length} again</button>`:''}${fail.length?`<button class="btn ghost sm" data-a="invretry" ${INV.busy?'disabled':''}>Send again to ${fail.length} not delivered</button>`:''}</div>`;
  const tbl=`<div class="bigbox invtbl">${rows.length?`<div class="scroll"><table class="gtable"><thead><tr><th>Guest</th>${R?'<th>Reply</th>':''}<th class="hide">Place</th><th>WhatsApp</th><th>Email</th><th class="hide">Door</th><th></th></tr></thead><tbody>${rows.map(x=>`<tr class="${x.status}">
    <td><b>${esc(x.name||'Guest')}</b>${x.tickets>1&&!x.rsvp?` <span class="mute">+${x.tickets-1}</span>`:''}<div class="mute sub">${esc([x.phone?fmtPhone(x.phone):'',x.email||''].filter(Boolean).join(' · '))}</div>${(x.plus||[]).map(p=>`<div class="sub">+ ${esc(p.name)} <span class="mute num">${esc(fmtPhone(p.phone))}</span></div>`).join('')}</td>${R?`<td data-l="Reply">${replyPill(x)}</td>`:''}
    <td class="hide pl">${esc(x.type)}<div class="mute sub">${esc(when(x.createdAt))}${x.invitedBy?' · '+esc(x.invitedBy):''}</div></td>
    <td data-l="WhatsApp">${x.status==='cancelled'&&!declined(x)?'<span class="pill">Cancelled</span>':dpill(x.delivery?.whatsapp)}</td><td data-l="Email">${x.status==='cancelled'&&!declined(x)?'':dpill(x.delivery?.email)}</td>
    <td class="hide dr" data-l="Door">${x.checkedIn?`<span class="pill read">${x.tickets>1?`${x.checkedIn} of ${x.tickets} came`:'Came'}</span>`:'<span class="mute">–</span>'}</td>
    <td class="r">${x.status==='active'?`<div class="acts"><button class="chip" data-a="invresend" data-v="${e.id}:${x.id}">Send again</button><button class="chip ${INV.kill===x.id?'danger':''}" data-a="invkill" data-v="${x.id}">${INV.kill===x.id?'Tap again to cancel':'Cancel'}</button></div>`:''}</td></tr>`).join('')}</tbody></table></div>`:'<div class="empty">No invitations match.</div>'}</div>`;
  return top+pick+kp+buyersLine(e)+bar+tbl+`<p class="hint invfoot">Read and Delivered come from WhatsApp. Email shows Sent once the mail server takes it. Cancelling an invitation stops its QR at the door. <a href="/web/invite-template.xlsx" download="XTRA guest list.xlsx">Sample sheet</a></p>`}

/* ================= import ================= */
function newImp(e){const P=invPlaces(e);return {ev:e.id,step:'file',file:'',paste:'',pasteOn:false,isHead:true,names:[],data:[],map:{first:-1,last:-1,phone:-1,email:-1},edits:{},off:new Set(),view:'all',zone:P.find(x=>x.left>0)?.id||P[0]?.id||'',via:'both',note:'',busy:false,err:''}}
function vImport(e){const I=INV.imp,back=`<button class="back" data-a="impclose">← Invites</button>`;
  if(I.step==='file')return back+head('Import a sheet',`${esc(e.name)} · ${esc(e.night)}`)+`<div class="impgrid"><div class="bigbox">
    <label class="drop ${I.drag?'over':''}" data-drop="1"><input type="file" accept=".xlsx,.csv,.txt,text/csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet" data-impfile="1" hidden>
      <span class="dropic">${ic('upload')}</span><b>Drop your sheet here, or choose a file</b><span class="mute">Excel (.xlsx) or CSV. One guest per row.</span></label>
    ${I.err?`<p class="imperr">${esc(I.err)}</p>`:''}
    <div class="orpaste">${I.pasteOn?`<label class="f">Paste from Excel or Google Sheets<textarea data-impf="paste" rows="7" placeholder="Sara Hassan&#9;01001234567&#9;sara@company.com" style="font:inherit;font-size:14px">${esc(I.paste)}</textarea></label><button class="btn sm" data-a="imppaste" ${I.paste.trim()?'':'disabled'}>Check the list</button>`:`<button class="linkbtn" data-a="imppasteon">Or paste the rows instead</button>`}</div></div>
    <aside class="bigbox imphelp"><h3>How the sheet should look</h3><ol><li>One guest per row.</li><li>Columns for name, WhatsApp number and email. Any order, any column names.</li><li>Numbers like 010 1234 5678, +20 10 1234 5678 or 2010… all work.</li><li>A guest needs a WhatsApp number or an email, or both.</li></ol>
      <div class="tplbox"><b>Start from our sample sheet</b><span class="mute">Columns ready, with example rows. Fill it in, save, and upload it here.</span>
      <div class="tplbtns"><a class="btn sm" href="/web/invite-template.xlsx" download="XTRA guest list.xlsx">${ic('download')}Excel sample</a><a class="btn ghost sm" href="/web/invite-template.csv" download="XTRA guest list.csv">${ic('download')}CSV sample</a></div></div></aside></div>`;
  const R=checkRows(I),ready=R.filter(r=>r.ok&&!r.off),skip=R.filter(r=>!r.ok),fixed=R.filter(r=>r.ok&&r.fixed).length;
  const PL=invPlaces(e),X=PL.find(x=>x.id===I.zone)||PL[0],room=X?X.left:0,n=ready.length,over=n>room;
  const colSel=(k,label,none)=>`<label class="f"><span>${label}</span><select data-impmap="${k}">${none?`<option value="-1">${none}</option>`:''}${I.names.map((nm,i)=>`<option value="${i}" ${I.map[k]===i?'selected':''}>${esc(nm)}${I.data[0]?.[i]?` · ${esc(String(I.data[0][i]).slice(0,18))}`:''}</option>`).join('')}</select></label>`;
  const cols=`<div class="impcols">${colSel('first',I.map.last<0?'Name':'First name','Pick a column')}${colSel('last','Last name','None, or inside the name')}${colSel('phone','WhatsApp number','None')}${colSel('email','Email','None')}</div>`;
  const V=I.view==='skip'?skip:I.view==='ready'?R.filter(r=>r.ok):R;
  const inp=(r,k,v,ph)=>`<input class="impin" data-impcell="${r.i}:${k}" value="${esc(v)}" placeholder="${ph}" aria-label="${ph} on row ${r.row}">`;
  const list=V.slice(0,400).map(r=>`<tr class="${r.ok?(r.off?'off':''):r.fix?'bad':'skip'}"><td class="ck">${r.ok?`<input type="checkbox" data-impon="${r.i}" ${r.off?'':'checked'} aria-label="Invite row ${r.row}">`:''}</td><td class="num mute rn">${r.row}</td>
    <td>${r.fix==='first'?inp(r,'first','','Name'):`<b>${esc(r.first)}</b> ${esc(r.last)}`}</td>
    <td data-l="WhatsApp">${r.fix==='phone'?inp(r,'phone',r.rawP,'WhatsApp number'):r.phone?`<span class="num">${esc(fmtPhone(r.phone))}</span>${r.fixed?`<div class="fixd">${esc(r.fixed)}</div>`:''}`:r.rawP?`<span class="mute">${esc(r.rawP)}</span>`:'<span class="mute">–</span>'}</td>
    <td data-l="Email">${r.fix==='email'?inp(r,'email',r.email,'Email'):r.email?esc(r.email):'<span class="mute">–</span>'}</td>
    <td class="stt">${r.ok?(r.note?`<span class="pill">${esc(r.note)}</span>`:'<span class="pill read">Ready</span>'):`<span class="pill ${r.fix?'failed':''}">${esc(r.why)}</span>`}</td></tr>`).join('');
  const why={};skip.forEach(r=>{const k=r.why.startsWith('Twice')?'Twice in the sheet':r.why;why[k]=(why[k]||0)+1});
  const sum=`<div class="impsum"><span><b class="num">${n}</b> ready</span>${fixed?`<span class="mute">${fixed} number${fixed===1?'':'s'} fixed</span>`:''}${Object.entries(why).map(([k,v])=>`<span class="mute">${v} ${k.startsWith('Example')?`example row${v===1?'':'s'} skipped`:k.toLowerCase()}</span>`).join('')}${R.filter(r=>r.off).length?`<span class="mute">${R.filter(r=>r.off).length} unticked</span>`:''}</div>`;
  const via=[['whatsapp','WhatsApp'],['email','Email'],['both','Both']];
  const send=`<div class="impsend bigbox"><label class="f">Ticket type<select data-impf="zone">${PL.length?PL.map(x=>`<option value="${x.id}" ${X&&X.id===x.id?'selected':''}>${esc(x.name)} · ${x.left} left</option>`).join(''):'<option value="">Add ticket types to this event first</option>'}</select></label>
    <div class="f"><span>Send by</span><div class="seg">${via.map(([k,l])=>`<button type="button" class="${I.via===k?'on':''}" data-a="impvia" data-v="${k}">${l}</button>`).join('')}</div></div>
    <div class="go">${X?.kind==='seat'?'<small class="mute">Each guest gets the next free seat, row by row.</small>':X?.kind==='table'?'<small class="mute">Each guest gets a whole table.</small>':''}${over?`<small class="imperr">${esc(X?.name||'')} has ${room} place${room===1?'':'s'} left for ${n} guests.</small>`:''}
    <button class="btn" data-a="impsend" ${I.busy||!n||over||!X?'disabled':''}>${I.busy?'Sending…':`Send ${n} invitation${n===1?'':'s'}`}</button></div></div>`;
  const msg=`<div class="bigbox impmsg"><h3 style="margin-bottom:10px">The message</h3>${invMsg(I,e,'imp')}</div>`;
  return back+head('Check the list',`${esc(I.file||'Pasted list')} · ${R.length} row${R.length===1?'':'s'} · for ${esc(e.name)}`,`<button class="btn ghost sm" data-a="impagain">Use another file</button>`)+
    `<div class="bigbox"><h3 style="margin-bottom:10px">Match the columns</h3>${cols}${I.map.first<0?'<p class="imperr" style="margin:10px 0 0">Pick the column with the guests\' names.</p>':''}</div>`+
    `<div class="impmid">${sum}<div class="seg">${[['all','All'],['ready','Ready'],['skip',`Left out${skip.length?` <span class="ct">${skip.length}</span>`:''}`]].map(([k,l])=>`<button class="${I.view===k?'on':''}" data-a="impview" data-v="${k}">${l}</button>`).join('')}</div></div>`+
    `<div class="bigbox imptbl">${V.length?`<div class="scroll"><table class="gtable"><thead><tr><th class="ck">${I.view!=='skip'&&R.some(r=>r.ok)?`<input type="checkbox" data-impall="1" ${R.some(r=>r.ok&&r.off)?'':'checked'} aria-label="Tick all">`:''}</th><th>Row</th><th>Name</th><th>WhatsApp</th><th>Email</th><th></th></tr></thead><tbody>${list}</tbody></table></div>${V.length>400?`<p class="hint" style="margin:10px 0 0">Showing the first 400 of ${V.length} rows. All of them are checked.</p>`:''}`:`<div class="empty">${I.view==='skip'?'Nothing left out. Every row is ready.':'No rows.'}</div>`}${skip.some(r=>r.fix)?'<p class="hint" style="margin:10px 0 0">Fix a red row right here, or fix it in the sheet and import again.</p>':''}</div>`+msg+send}

async function impLoad(file){const I=INV.imp;I.err='';I.file=file.name;
  try{const buf=await file.arrayBuffer(),ext=(file.name.split('.').pop()||'').toLowerCase();let rows;
    if(ext==='xls')throw new Error('Old Excel files (.xls) can\'t be read. In Excel, choose File → Save as → .xlsx, then import that.');
    if(ext==='xlsx'||new Uint8Array(buf.slice(0,2))[0]===0x50)rows=await readXlsx(buf);else rows=parseCSV(decodeText(buf));
    impUse(rows)}catch(err){I.err=err.message;I.step='file';render()}}
function impUse(rows){const I=INV.imp;if(!rows.length){I.err='This sheet is empty.';I.step='file';render();return}
  if(rows.length>2001){I.err='Up to 2,000 guests at a time. Split the sheet and import it in parts.';I.step='file';render();return}
  const g=guessMap(rows);Object.assign(I,{isHead:g.isHead,names:g.names,data:g.data,map:g.map,edits:{},off:new Set(),view:'all',step:'check'});
  if(I.via==='both'&&g.map.phone<0)I.via='email';else if(I.via==='both'&&g.map.email<0)I.via='whatsapp';
  render();$('#main').scrollTop=0}

Object.assign(ACT,{
  buyers:v=>{ACT.go('events');ACT.ev(v);ACT.evtab('guests')},
  invadd:()=>{const e=invEv();if(!e)return;if(!S.inv||S.inv.ev!==e.id)S.inv=newInv(e);S.inv.bulk=false;openSheet({k:'invite'})},
  invf:v=>{INV.f=v;render()},
  invkill:v=>{if(INV.kill!==v){INV.kill=v;render();setTimeout(()=>{if(INV.kill===v){INV.kill=null;render()}},4000);return}
    INV.kill=null;act(()=>DEL(vurl(`/events/${INV.ev}/invites/${v}`)),'Invitation cancelled. Its QR no longer works.',{reload:false}).then(()=>loadInvites(INV.ev))},
  invretry:async()=>{INV.busy=true;render();const r=await act(()=>POST(vurl(`/events/${INV.ev}/invites/resend-failed`),{}),r=>r.resent?`Sending ${r.resent} again`:'Nothing to send again',{reload:false});INV.busy=false;await loadInvites(INV.ev)},
  impopen:()=>{const e=invEv();if(!e)return;INV.imp=newImp(e);render();$('#main').scrollTop=0},
  impclose:()=>{INV.imp=null;render()},
  impagain:()=>{INV.imp=newImp(invEv());render()},
  imppasteon:()=>{INV.imp.pasteOn=true;render();$('[data-impf="paste"]')?.focus()},
  imppaste:()=>{impUse(parseCSV(INV.imp.paste));INV.imp.file='Pasted list'},
  impview:v=>{INV.imp.view=v;render()},
  impvia:v=>{INV.imp.via=v;render()},
  impsend:async()=>{const I=INV.imp,e=EVL(I.ev);if(I.busy)return;const ready=checkRows(I).filter(r=>r.ok&&!r.off);if(!ready.length)return;
    const ch=I.via==='both'?['whatsapp','email']:[I.via];I.busy=true;render();let sent=0,skipped=0;
    const people=ready.map(r=>({firstName:r.first.slice(0,60),lastName:r.last.slice(0,60),...(r.phone&&I.via!=='email'?{phone:r.phone}:{}),...(r.email&&mailOk(r.email)&&I.via!=='whatsapp'?{email:r.email}:{})}));
    for(let k=0;k<people.length;k+=500){const r=await act(()=>POST(vurl(`/events/${e.id}/invites/bulk`),{zoneId:I.zone,people:people.slice(k,k+500),channels:ch,skipInvited:true,...(I.note.trim()?{note:I.note.trim()}:{}),...(invMedia(I,e)?{media:invMedia(I,e)}:{})}),null,{reload:false});
      if(!r)break;sent+=r.invited;skipped+=r.skipped||0}
    I.busy=false;
    if(sent){toast(`${sent} invitation${sent===1?'':'s'} on the way${skipped?` · ${skipped} already invited`:''}`);INV.imp=null;INV.f='all';await refresh();await loadInvites(e.id)}else render()},
});

document.addEventListener('change',e=>{const el=e.target;if(!S||!invOpen())return;
  if(el.dataset.invf==='ev'){INV.ev=el.value;store.set('xtra.invev',el.value);INV.f='all';INV.kill=null;render();loadInvites(el.value)}
  if(el.dataset.impfile&&el.files[0])impLoad(el.files[0]);
  const I=INV.imp;if(!I)return;
  if(el.dataset.impmap){I.map[el.dataset.impmap]=+el.value;I.edits={};render()}
  if(el.dataset.impf==='zone'){I.zone=el.value;render()}
  if(el.dataset.impon){const i=+el.dataset.impon;el.checked?I.off.delete(i):I.off.add(i);render()}
  if(el.dataset.impall){checkRows(I).filter(r=>r.ok).forEach(r=>el.checked?I.off.delete(r.i):I.off.add(r.i));render()}
  if(el.dataset.impcell){const [i,k]=el.dataset.impcell.split(':');(I.edits[i]=I.edits[i]||{})[k]=el.value.trim();render()}});
document.addEventListener('input',e=>{const el=e.target;if(!S||!invOpen())return;
  if(el.dataset.invf==='q'){INV.q=el.value;later('invq',async()=>{const p=el.selectionStart;render();const n=$('[data-invf="q"]');if(n){n.focus();try{n.setSelectionRange(p,p)}catch(_){}}},250)}
  if(INV.imp&&el.dataset.impf==='paste'){INV.imp.paste=el.value;const b=$('[data-a="imppaste"]');if(b)b.disabled=!el.value.trim()}
});
document.addEventListener('keydown',e=>{if(e.key==='Enter'&&e.target.dataset?.impcell)e.target.blur()});
['dragover','dragenter'].forEach(t=>document.addEventListener(t,e=>{const d=e.target.closest?.('[data-drop]');if(!d)return;e.preventDefault();d.classList.add('over')}));
document.addEventListener('dragleave',e=>{const d=e.target.closest?.('[data-drop]');if(d)d.classList.remove('over')});
document.addEventListener('drop',e=>{const d=e.target.closest?.('[data-drop]');if(!d||!INV.imp)return;e.preventDefault();const f=e.dataTransfer.files[0];if(f)impLoad(f)});

// Fresh delivery ticks while the list is open (WhatsApp reports delivered and read a little later).
setInterval(()=>{if(!S||!ME||!invOpen()||INV.imp||S.sheet||document.visibilityState!=='visible'||!INV.ev)return;if(document.activeElement?.matches('input,textarea,select'))return;
  const before=JSON.stringify(S.invites?.[INV.ev]||null);GET(vurl(`/events/${INV.ev}/invites`)).then(r=>{if(JSON.stringify(r)!==before){S.invites=S.invites||{};S.invites[INV.ev]=r;if(invOpen()&&!INV.imp&&!S.sheet)render()}}).catch(()=>{})},7000);

/* ================= the message: a picture or video, and the venue's own words ================= */
const imsgObj=ctx=>ctx==='imp'?INV.imp:S.inv;
const imsgPaint=ctx=>ctx==='imp'?render():openSheet({k:'invite'},true);
const posterOk=e=>e&&e.poster&&!String(e.poster).startsWith('data:');
/** What goes with the invitation, for the API: {kind,url} or nothing. */
function invMedia(I,e){if(I.mpick==='poster'&&posterOk(e))return {kind:'image',url:e.poster};if(I.mpick==='upload'&&I.murl)return {kind:I.mkind,url:I.murl};return undefined}
const mediaTag=(m,cls='')=>!m?'':m.kind==='video'?`<video class="${cls}" src="${esc(m.url)}#t=0.1" muted playsinline preload="metadata"></video>`:`<img class="${cls}" src="${esc(m.url)}" alt="">`;
function invMsg(I,e,ctx){I.mpick=I.mpick||(asks(e)&&posterOk(e)?'poster':'none');I.note=I.note||'';const m=invMedia(I,e),bind=ctx==='imp'?'data-impf="note"':'data-inv="note"';
  const opts=[['none','No picture'],...(posterOk(e)?[['poster','Event poster']]:[]),['upload',I.mkind==='video'&&I.murl?'Your video':I.murl?'Your picture':'Upload']];
  const first=(e&&S.inv&&ctx==='inv'&&S.inv.first)||'Sara';
  return `<div class="imsg"><div class="imsged">
    <div class="f"><span>Picture or video</span><div class="seg">${opts.map(([k,l])=>`<button type="button" class="${I.mpick===k?'on':''}" data-a="imsg" data-v="${ctx}:${k}">${l}</button>`).join('')}</div>
      <input type="file" accept="image/jpeg,image/png,image/webp,video/mp4" data-imsgfile="${ctx}" hidden>
      ${I.mpick==='upload'?`<div class="imsgup">${I.mbusy?'<span class="mute">Uploading…</span>':`<button type="button" class="linkbtn" data-a="imsgpick" data-v="${ctx}">${I.murl?'Choose another file':'Choose a picture or an MP4 video'}</button><span class="mute">Picture up to 3 MB, video up to 16 MB.</span>`}</div>`:''}</div>
    <label class="f"><span>Message</span><textarea ${bind} rows="4" maxlength="1000" placeholder="Optional, like: Dress code is all white. Doors close at 11 PM." autocomplete="off">${esc(I.note)}</textarea></label></div>
    <div class="wapv" aria-hidden="true"><small>WhatsApp preview</small><div class="wab">${mediaTag(m,'wam')}<p>${asks(e)&&inChat(e)?chatInvite(e,first,I.note):`Hi ${esc(first)}, ${asks(e)?'a place is reserved for you at':esc(VENUES[S.vi].name)+' invited you to'} ${esc(e?.name||'the event')} on ${esc((e?.night||'').replace('Tonight · ',''))}. ${I.note.trim()?esc(I.note.trim().replace(/\s*\n+\s*/g,' ')):asks(e)?'Your place is free.':'Your ticket is free.'}`}</p>${asks(e)?'<span class="wabtn">Attending</span><span class="wabtn">Not attending</span>':'<span class="wabtn">Open ticket</span>'}</div></div></div>`}
async function imsgUpload(ctx,file){const I=imsgObj(ctx);if(!I)return;
  try{let url,kind;
    if(file.type.startsWith('video/')){if(file.type!=='video/mp4')throw new Error('WhatsApp takes MP4 videos only');if(file.size>16*1024*1024)throw new Error('Video is too big. WhatsApp takes up to 16 MB.');
      I.mbusy=true;imsgPaint(ctx);const data=await new Promise((ok,no)=>{const fr=new FileReader();fr.onload=()=>ok(fr.result);fr.onerror=()=>no(new Error('Could not read that file'));fr.readAsDataURL(file)});
      url=(await POST(vurl('/media'),{data})).url;kind='video'}
    else{I.mbusy=true;imsgPaint(ctx);url=await upImage(file,1600);kind='image'}
    Object.assign(I,{murl:url,mkind:kind,mpick:'upload'})}catch(err){toast(err.message)}
  I.mbusy=false;imsgPaint(ctx)}
Object.assign(ACT,{
  imsg:v=>{const [ctx,k]=v.split(':'),I=imsgObj(ctx);if(!I)return;I.mpick=k;if(k==='upload'&&!I.murl){imsgPaint(ctx);setTimeout(()=>$(`[data-imsgfile="${ctx}"]`)?.click(),30);return}imsgPaint(ctx)},
  imsgpick:v=>$(`[data-imsgfile="${v}"]`)?.click(),
});
document.addEventListener('change',e=>{const el=e.target;if(el.dataset?.imsgfile&&el.files[0])imsgUpload(el.dataset.imsgfile,el.files[0])});
// The preview follows the message as it is typed.
document.addEventListener('input',e=>{const el=e.target;if(!S)return;const ctx=el.dataset?.inv==='note'?'inv':el.dataset?.impf==='note'?'imp':null;if(!ctx)return;const I=imsgObj(ctx);if(!I)return;I.note=el.value;
  const p=el.closest('.imsg')?.querySelector('.wab p');if(p)p.textContent=p.textContent.replace(/(on [^.]*\.\s)(.*)$/,(_,a)=>a+(el.value.trim()?el.value.trim().replace(/\s*\n+\s*/g,' '):asks(EVL(I.ev))?'Your place is free.':'Your ticket is free.'))});
