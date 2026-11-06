// Раздача страниц гостя: только известные файлы из белого списка, никаких путей из запроса.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const TYPES = { html: 'text/html; charset=utf-8', css: 'text/css; charset=utf-8', js: 'text/javascript; charset=utf-8', svg: 'image/svg+xml', webmanifest: 'application/manifest+json', ttf: 'font/ttf', txt: 'text/plain; charset=utf-8' };
const isLocalHost = (h = '') => /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(h);
const typeOf = (name) => TYPES[name.split('.').pop()] ?? 'application/octet-stream';

/** root — корень проекта. Иконки, стили и луна берутся из холста design/ (один источник). */
export function createStatic(root) {
  const read = (...p) => readFileSync(join(root, ...p));
  const sprite = () => {
    const html = read('design', 'index.html').toString('utf8');
    const m = html.match(/<svg width="0" height="0"[^>]*>([\s\S]*?)<\/svg>/);
    return Buffer.from(`<svg xmlns="http://www.w3.org/2000/svg">${m ? m[1] : ''}</svg>`);
  };
  const files = {
    '/': ['public/index.html', 'text/html; charset=utf-8'],
    '/t': ['public/index.html', 'text/html; charset=utf-8'],
    '/phone': ['public/phone.html', 'text/html; charset=utf-8'], '/phone.css': ['public/phone.css'], '/phone.js': ['public/phone.js'], '/phone-dev.js': ['public/phone-dev.js'], '/phone-live.js': ['public/phone-live.js'],
    '/stand': ['public/stand.html', 'text/html; charset=utf-8'], '/stand-phone': ['public/stand-phone.html', 'text/html; charset=utf-8'],
    '/all': ['public/all.html', 'text/html; charset=utf-8'], '/all.js': ['public/all.js'], '/all.css': ['public/all.css'],
    '/stand.js': ['public/stand.js'], '/stand.css': ['public/stand.css'],
    '/cabinet': ['public/cabinet.html', 'text/html; charset=utf-8'],
    '/cabinet.js': ['public/cabinet.js'], '/stock.js': ['public/stock.js'], '/menu.js': ['public/menu.js'], '/shift.js': ['public/shift.js'], '/import.js': ['public/import.js'], '/purchase.js': ['public/purchase.js'], '/reports.js': ['public/reports.js'], '/settings.js': ['public/settings.js'], '/cabinet.css': ['public/cabinet.css'],
    '/ds/admin.css': ['design/admin.css'],
    '/app.js': ['public/app.js'], '/app.css': ['public/app.css'],
    '/sw.js': ['public/sw.js'], '/manifest.webmanifest': ['public/manifest.webmanifest'],
    '/ds/tokens.css': ['design/tokens.css'], '/ds/system.css': ['design/system.css'], '/ds/moon.js': ['design/moon.js'], '/ds/teamart.js': ['design/teamart.js'],
    // шрифты раздаёт наш сервер, внешних CDN нет (SPEC 6, 9); лицензия OFL лежит рядом
    '/ds/fonts/Rubik-VF.ttf': ['design/fonts/Rubik-VF.ttf'], '/ds/fonts/MarckScript-Regular.ttf': ['design/fonts/MarckScript-Regular.ttf'], '/ds/fonts/OFL.txt': ['design/fonts/OFL.txt'],
  };
  const cache = new Map();
  return function serveStatic(req, res, path) {
    if (req.method !== 'GET' && req.method !== 'HEAD') return false;
    // Только для локальной разработки: браузер, открывший «/» на localhost, попадает в рамку iPhone 16 (/phone).
    // Запросы без заголовков Sec-Fetch (тесты, curl, метка) и любые не локальные адреса идут как обычно.
    const local = isLocalHost(req.headers.host);
    const inFrame = new URL(req.url, 'http://x').searchParams.get('frame') === '1'; // метка от самой рамки: заголовок Sec-Fetch не везде доходит (service worker)
    if (local && path === '/' && !inFrame && req.headers['sec-fetch-dest'] === 'document' && !process.env.NO_PHONE_FRAME && !['/cabinet', '/stand', '/all'].includes(process.env.ROOT_PAGE)) {
      res.writeHead(302, { location: '/phone', 'cache-control': 'no-store' }); res.end(); return true;
    }
    // Демо кабинета (порт 3005): ROOT_PAGE=/cabinet ведёт открытие корня сразу в кабинет, без рамки телефона.
    // Демо «Стойки» (порт 3010): ROOT_PAGE=/stand открывает корень сразу на странице бариста.
    // Общий прототип (порт 3020): ROOT_PAGE=/all показывает три рамки рядом.
    if (local && path === '/' && ['/cabinet', '/stand', '/all'].includes(process.env.ROOT_PAGE) && req.headers['sec-fetch-dest'] === 'document') {
      res.writeHead(302, { location: process.env.ROOT_PAGE === '/stand' ? '/stand-phone' : process.env.ROOT_PAGE, 'cache-control': 'no-store' }); res.end(); return true;
    }
    let body, type;
    if (path === '/ds/icons.svg') { body = cache.get(path) ?? sprite(); type = TYPES.svg; }
    else if (files[path]) { const [f, t] = files[path]; body = read(...f.split('/')); type = t ?? typeOf(f); }
    else return false;
    const framed = local && ((path === '/' || path === '/phone') && (inFrame || req.headers['sec-fetch-dest'] === 'iframe') || ['/stand', '/cabinet', '/t'].includes(path) && inFrame);
    res.writeHead(200, {
      'content-type': type, 'content-length': body.length,
      'cache-control': path.startsWith('/ds/fonts/') ? 'public, max-age=86400' : 'no-cache',
      'x-content-type-options': 'nosniff',
      'content-security-policy': `default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; connect-src 'self'; frame-ancestors ${framed ? "'self'" : "'none'"}; base-uri 'none'`, 'referrer-policy': 'no-referrer',
    });
    res.end(req.method === 'HEAD' ? undefined : body);
    return true;
  };
}
