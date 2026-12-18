const V='rocero-v4';
const SPA=['/','/index.html','/admin','/orders','/track','/balance','/cashback'];
self.addEventListener('install',e=>{e.waitUntil(caches.open(V).then(c=>c.addAll(['/','/icon-192.png'])).then(()=>self.skipWaiting()))});
self.addEventListener('activate',e=>{e.waitUntil(caches.keys().then(k=>Promise.all(k.filter(x=>x!==V).map(x=>caches.delete(x)))).then(()=>self.clients.claim()))});
self.addEventListener('fetch',e=>{
  const r=e.request;if(r.method!=='GET'||!r.url.startsWith(self.location.origin))return;
  if(r.mode==='navigate'){
    const p=new URL(r.url).pathname.replace(/\/+$/,'')||'/';
    if(SPA.includes(p)){
      e.respondWith(caches.open(V).then(async c=>{
        const hit=await c.match('/');
        const net=fetch('/').then(x=>{if(x&&x.ok)c.put('/',x.clone());return x}).catch(()=>null);
        if(hit){e.waitUntil(net);return hit}
        return (await net)||Response.error();
      }));return;
    }
    e.respondWith(fetch(r).catch(()=>caches.match(r).then(x=>x||caches.match('/'))));return;
  }
  e.respondWith(caches.match(r).then(x=>x||fetch(r)));
});
