/* XTRA offline mode: keeps the staff app's page and files on this device, so it still
   opens when the connection drops. API calls are never cached here (the app handles them). */
const V='xtra-__VERSION__';
self.addEventListener('install',e=>{self.skipWaiting()});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(ks=>Promise.all(ks.filter(k=>k!==V).map(k=>caches.delete(k)))).then(()=>self.clients.claim()))});
self.addEventListener('fetch',e=>{const r=e.request,u=new URL(r.url);
  if(r.method!=='GET'||u.origin!==location.origin||u.pathname.startsWith('/api/')||u.pathname.startsWith('/dev/'))return;
  const page=r.mode==='navigate'&&u.pathname==='/';
  if(!page&&!u.pathname.startsWith('/web/'))return;
  // Network first, the last copy when offline. The page is kept under one key.
  e.respondWith(fetch(r).then(res=>{if(res.ok){const c=res.clone();caches.open(V).then(cc=>cc.put(page?'/':r,c))}return res})
    .catch(()=>caches.match(page?'/':r,{ignoreSearch:!page}).then(m=>m||(page?caches.match('/'):undefined)).then(m=>m||Response.error())))});
