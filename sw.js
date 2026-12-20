// Service Worker: מגיש סיור 3DVista שנטען מתיקייה במחשב (נשמר ב-Cache Storage בדפדפן בלבד)
const CACHE = 'vtour-v1';
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', e => e.waitUntil(self.clients.claim()));
self.addEventListener('fetch', e => {
  const u = new URL(e.request.url);
  if (u.origin !== location.origin || !u.pathname.includes('/vtour/')) return;
  e.respondWith(caches.open(CACHE).then(c => c.match(u.origin + u.pathname)).then(r => r || new Response('לא נמצא בסיור המקומי', { status: 404, headers: { 'Content-Type': 'text/plain; charset=utf-8' } })));
});
