const CACHE_NAME = 'coklitdpt-sidoharjo-20k-v2';
const ASSETS = [
  './',
  './index.html',
  './style.css',
  './app.js',
  './manifest.json',
  './Code.gs',
  './icons/icon-72.png',
  './icons/icon-144.png',
  './icons/icon-192.png',
  './icons/icon-512.png',
  'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js',
  'https://cdn.jsdelivr.net/npm/chart.js@4.4.0/dist/chart.umd.min.js',
  'https://fonts.googleapis.com/css2?family=Inter:wght@400;500;600;700;800&family=Plus+Jakarta+Sans:wght@500;600;700&display=swap'
];

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE_NAME).then(cache => {
      return cache.addAll(ASSETS.map(u => new Request(u, {cache:'reload'}))).catch(err => {
        console.warn('Cache partial fail', err);
        return cache.addAll(['./','./index.html','./style.css','./app.js','./manifest.json']);
      });
    }).then(()=>self.skipWaiting())
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys => Promise.all(keys.map(k => k!==CACHE_NAME ? caches.delete(k) : null)))
    .then(()=> self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if(req.method!=='GET') return;
  // bypass google apis for auto backup
  if(req.url.includes('script.google.com') || req.url.includes('googleapis.com') || req.url.includes('drive.google')){
    return e.respondWith(fetch(req).catch(()=> new Response(JSON.stringify({ok:false, offline:true}), {headers:{'Content-Type':'application/json'}})));
  }
  e.respondWith(
    caches.match(req).then(cached => {
      const network = fetch(req).then(netRes => {
        if(netRes && netRes.status===200 && req.url.startsWith(self.location.origin)){
          const clone = netRes.clone();
          caches.open(CACHE_NAME).then(c=>c.put(req, clone));
        }
        return netRes;
      }).catch(()=> cached || caches.match('./index.html'));
      // cache-first for local, network-first for cdn with fallback
      if(cached){
        // stale-while-revalidate
        e.waitUntil(network);
        return cached;
      }
      return network;
    })
  );
});

self.addEventListener('sync', e => {
  if(e.tag==='sync-coklit-20k'){
    e.waitUntil(self.clients.matchAll().then(clients=>{
      clients.forEach(c=>c.postMessage({type:'SYNC_NOW'}));
    }));
  }
});

self.addEventListener('message', e=>{
  if(e.data && e.data.type==='SKIP_WAITING') self.skipWaiting();
});
