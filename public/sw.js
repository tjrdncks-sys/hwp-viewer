importScripts('./precache.js');
const CACHE = 'hwp-viewer-' + self.PRECACHE_VERSION;
const SHARED = 'hwp-viewer-shared';

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    // 큰 파일이 많아 한 번에 addAll 대신 나눠서 저장
    const files = self.PRECACHE_FILES;
    for (let i = 0; i < files.length; i += 20) {
      await cache.addAll(files.slice(i, i + 20).map((f) => new Request(f, { cache: 'reload' })));
    }
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const k of await caches.keys()) {
      if (k.startsWith('hwp-viewer-') && k !== CACHE && k !== SHARED) await caches.delete(k);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const url = new URL(event.request.url);
  if (url.origin !== location.origin) return;
  if (url.pathname.includes('/apk/')) return; // 앱 설치 파일은 캐시하지 않고 바로 내려받기

  // 다른 앱의 "공유"로 받은 파일: 임시 저장 후 앱 화면으로 이동
  if (event.request.method === 'POST' && url.pathname.endsWith('/share-target')) {
    event.respondWith((async () => {
      try {
        const form = await event.request.formData();
        const file = form.get('file');
        if (file && typeof file !== 'string') {
          const cache = await caches.open(SHARED);
          await cache.put('./shared-file', new Response(file, {
            headers: { 'Content-Type': 'application/octet-stream', 'X-File-Name': encodeURIComponent(file.name || 'shared.hwp') },
          }));
        }
      } catch (e) { /* 무시하고 앱으로 이동 */ }
      return Response.redirect('./?shared=1', 303);
    })());
    return;
  }

  if (event.request.method !== 'GET') return;
  event.respondWith((async () => {
    const cache = await caches.open(CACHE);
    const key = url.pathname.endsWith('/') ? './' : event.request;
    const hit = await cache.match(key, { ignoreSearch: true });
    if (hit) return hit;
    return fetch(event.request);
  })());
});
