/* Public app files only. Authenticated API responses never enter Cache Storage. */
const CACHE='focus360-shell-__SHELL_REVISION__';
const SHELL=['/','/index.html','/login','/login.html','/login.js','/app.js','/customers.js','/location-share.js','/operations.js','/reports.js','/business.js','/crm.js','/pwa.js','/offline-core.js','/offline-store.js','/generated/errors.js','/generated/state.js','/generated/commands.js','/manifest.webmanifest','/assets/brand/brand.css','/assets/brand/logo.png','/assets/brand/inter-400.ttf','/assets/brand/inter-600.ttf','/assets/brand/playfair-display-400.ttf','/assets/brand/playfair-display-600.ttf','/assets/icons/icon-192.png','/assets/icons/icon-512.png','/assets/icons/apple-touch-icon.png'];
importScripts('/business.js','/crm.js','/generated/errors.js','/generated/state.js','/generated/commands.js','/offline-store.js','/offline-core.js');
self.addEventListener('install',event=>event.waitUntil(caches.open(CACHE).then(cache=>cache.addAll(SHELL))));
self.addEventListener('activate',event=>event.waitUntil((async()=>{for(const key of await caches.keys())if(key.startsWith('focus360-shell-')&&key!==CACHE)await caches.delete(key);await self.clients.claim();})()));
self.addEventListener('message',event=>{if(event.data?.type==='activate-update')self.skipWaiting();});
self.addEventListener('fetch',event=>{
  const url=new URL(event.request.url);
  if(event.request.method!=='GET'||url.origin!==self.location.origin||url.pathname.startsWith('/api/')||!SHELL.includes(url.pathname))return;
  event.respondWith((async()=>{
    const cached=await caches.match(url.pathname,{cacheName:CACHE});
    // A navigation can always reopen the installed public shell, including offline.
    if(cached)return cached;
    return fetch(event.request);
  })());
});
async function notify(status){for(const client of await self.clients.matchAll({type:'window',includeUncontrolled:true}))client.postMessage({type:'sync-complete',status});}
self.addEventListener('sync',event=>{
  if(event.tag!=='focus360-outbox')return;
  event.waitUntil((async()=>{
    const store=FocusStore.createStore(),engine=FocusOffline.createEngine({store});
    try{const result=await engine.sync();await notify(result.status);if(['offline','unavailable','pending','busy'].includes(result.status))throw Error('Retry when a connection is available.');}
    finally{await store.close();}
  })());
});
