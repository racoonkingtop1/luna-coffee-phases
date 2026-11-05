// Кэшируется только оболочка (страница, стили, скрипты). Запросы к /api никогда не кэшируются.
const CACHE = 'luna-shell-15';
const SHELL = ['/', '/app.js', '/app.css', '/ds/tokens.css', '/ds/system.css', '/ds/moon.js', '/ds/teamart.js', '/ds/icons.svg', '/ds/fonts/Rubik-VF.ttf', '/ds/fonts/MarckScript-Regular.ttf'];

self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(
  caches.keys().then((ks) => Promise.all(ks.filter((k) => k !== CACHE).map((k) => caches.delete(k)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.startsWith('/api/')) return;
  // на localhost страницы идут напрямую: рамка /phone и её заголовки не должны проходить через кэш
  if (/^(localhost|127\.0\.0\.1|\[::1\])$/.test(url.hostname) && (e.request.mode === 'navigate' || e.request.destination === 'iframe' || url.pathname === '/phone')) return;
  // /t открывается как оболочка; параметры метки остаются в адресе и уходят на сервер только запросом из страницы
  const key = url.pathname === '/t' ? '/' : e.request;
  e.respondWith(fetch(e.request).then((r) => { if (r.ok) caches.open(CACHE).then((c) => c.put(key, r.clone())); return r; })
    .catch(() => caches.match(key)));
});
