import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db/store.js';
import { createApi } from '../src/api/server.js';
import { createStatic } from '../src/api/static.js';

const server = createApi({ db: openDb(), serveStatic: createStatic(process.cwd()) });
await new Promise(r => server.listen(0, '127.0.0.1', r));
after(() => server.close());
const get = (p, init) => fetch(`http://127.0.0.1:${server.address().port}${p}`, init);

test('страница гостя открывается и по /, и по /t, с защитными заголовками', async () => {
  for (const p of ['/', '/t?e=aa&c=bb']) {
    const r = await get(p);
    assert.equal(r.status, 200);
    assert.match(r.headers.get('content-type'), /text\/html/);
    assert.match(r.headers.get('content-security-policy'), /default-src 'self'/);
  }
});

test('шрифты Rubik и Marck Script раздаются с нашего сервера и подключены в токенах', async () => {
  for (const p of ['/ds/fonts/Rubik-VF.ttf', '/ds/fonts/MarckScript-Regular.ttf']) {
    const r = await get(p);
    assert.equal(r.status, 200, p);
    assert.equal(r.headers.get('content-type'), 'font/ttf');
    assert.ok((await r.arrayBuffer()).byteLength > 50_000, p);
  }
  assert.equal((await get('/ds/fonts/OFL.txt')).status, 200);
  assert.equal((await get('/ds/fonts/../../package.json')).status, 404, 'путь не из белого списка');
  const css = await (await get('/ds/tokens.css')).text();
  assert.match(css, /font-family: "Rubik"[^}]*fonts\/Rubik-VF\.ttf/);
  assert.match(css, /font-family: "Marck Script"[^}]*fonts\/MarckScript-Regular\.ttf/);
});

test('страница «Стойки» и её файлы раздаются', async () => {
  const page = await get('/stand');
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /connect-src 'self'/);
  for (const p of ['/stand.js', '/stand.css', '/ds/admin.css']) assert.equal((await get(p)).status, 200, p);
});

test('страница кабинета и её файлы раздаются, без индексации', async () => {
  const page = await get('/cabinet');
  assert.equal(page.status, 200);
  assert.match(page.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  assert.match(await page.text(), /noindex/);
  for (const p of ['/cabinet.js', '/stock.js', '/menu.js', '/import.js', '/cabinet.css', '/ds/admin.css']) assert.equal((await get(p)).status, 200, p);
});

test('иконки собираются из холста, стили и луна отдаются', async () => {
  const icons = await (await get('/ds/icons.svg')).text();
  assert.match(icons, /id="i-cup"/);
  for (const p of ['/ds/tokens.css', '/ds/system.css', '/ds/moon.js', '/app.js', '/app.css', '/manifest.webmanifest', '/sw.js']) assert.equal((await get(p)).status, 200, p);
});

test('чужие файлы и выход из папки не раздаются, метод только GET', async () => {
  for (const p of ['/package.json', '/src/index.js', '/ds/../package.json', '/%2e%2e/package.json', '/design/index.html']) assert.equal((await get(p)).status, 404, p);
  assert.notEqual((await get('/', { method: 'POST' })).status, 200);
});

test('«Стойка» без привязки: текст под заголовком не повторяет заголовок', async () => {
  const js = await (await get('/stand.js')).text();
  assert.match(js, /function unbound\(text = 'Попроси у владельца код привязки и введи его здесь\.'\)/);
  assert.match(js, /'Это устройство не подключено', text,/);
});

test('таблицы кабинета на телефоне: плотная карточка, колонка списка не шире экрана', async () => {
  const css = await (await get('/ds/admin.css')).text();
  assert.match(css, /\.stackc \{[^}]*grid-template-columns: minmax\(0, 1fr\)/);
  const m = css.match(/@container \(max-width: 759px\) \{([\s\S]*?)\n\}/);
  assert.ok(m, 'блок узких таблиц есть');
  assert.match(m[1], /\.tbl__head \{ display: none; \}/);
  assert.match(m[1], /content: attr\(data-l\); display: inline;/);
  assert.match(m[1], /\.tbl__row > :is\(\.act, \.btn\) \{ grid-column: 2; grid-row: 1;/);
});

test('маршруты гостя: каждый переход в коде ведёт на существующий адрес, каждый адрес достижим и описан в docs/ROUTES.md', async () => {
  const js = await (await get('/app.js')).text();
  const table = js.match(/const ROUTES = \[([\s\S]*?)\n\];/)[1];
  const paths = [...table.matchAll(/path: '([^']+)'/g)].map(m => m[1]);
  assert.ok(paths.length >= 20 && new Set(paths).size === paths.length, 'адреса уникальны');
  const matches = (p) => paths.some(r => r.split('/').length === p.split('/').length && r.split('/').every((s, i) => s[0] === ':' || s === p.split('/')[i]));
  const body = js.replace(table, '');
  const used = new Set();
  for (const m of body.matchAll(/\b(?:nav|goto)\(\s*(?:'(\/[^']*)'|`(\/[^`]*)`)/g)) {
    const p = (m[1] ?? m[2]).replace(/\$\{[^}]*\}/g, '1');
    assert.ok(matches(p), `переход на неизвестный адрес ${p}`);
    used.add(paths.find(r => r.split('/').length === p.split('/').length && r.split('/').every((s, i) => s[0] === ':' || s === p.split('/')[i])));
  }
  for (const m of js.match(/const TABS = \[(.*)\];/)[1].matchAll(/'(\/[a-z]+)'/g)) used.add(m[1]); // вкладки нижней панели
  for (const p of paths) assert.ok(used.has(p), `в приложении нет перехода на адрес ${p}`);
  const doc = await (await import('node:fs/promises')).readFile('docs/ROUTES.md', 'utf8');
  for (const p of paths) assert.ok(doc.includes('`' + p + '`'), `адрес ${p} не описан в docs/ROUTES.md`);
});

test('локальная рамка iPhone 16: браузерный заход на / перенаправляет на /phone, iframe разрешён только на localhost', async () => {
  const nav = await get('/', { redirect: 'manual', headers: { 'sec-fetch-dest': 'document' } });
  assert.equal(nav.status, 302);
  assert.equal(nav.headers.get('location'), '/phone');
  const plain = await get('/'); // без заголовков браузера (метка, curl, тесты) страница отдаётся как раньше
  assert.equal(plain.status, 200);
  assert.match(plain.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  const framed = await get('/', { headers: { 'sec-fetch-dest': 'iframe' } });
  assert.match(framed.headers.get('content-security-policy'), /frame-ancestors 'self'/);
  // метка ?frame=1 работает и без заголовка Sec-Fetch (его может стереть service worker): без редиректа, с разрешением рамки
  const marked = await get('/?frame=1', { redirect: 'manual', headers: { 'sec-fetch-dest': 'document' } });
  assert.equal(marked.status, 200);
  assert.match(marked.headers.get('content-security-policy'), /frame-ancestors 'self'/);
  const stand = await get('/stand', { headers: { 'sec-fetch-dest': 'iframe' } });
  assert.doesNotMatch(stand.headers.get('content-security-policy'), /frame-ancestors 'self'/);
  for (const p of ['/phone', '/phone.css', '/phone.js', '/phone-dev.js', '/phone-live.js']) assert.equal((await get(p)).status, 200, p);
  const page = await (await get('/phone')).text();
  assert.match(page, /id="dev-left"/);
  assert.match(page, /id="dev-right"/);
});

test('«Стойка» в рамке iPhone 16: /stand-phone кладёт /stand?frame=1 в корпус; рамку разрешает только метка frame=1', async () => {
  const shell = await get('/stand-phone');
  assert.equal(shell.status, 200);
  assert.match(await shell.text(), /src="\/stand\?frame=1"/);
  const inFrame = await get('/stand?frame=1');
  assert.match(inFrame.headers.get('content-security-policy'), /frame-ancestors 'self'/);
  assert.match(await (await get('/stand.js')).text(), /--inset-top/, 'отступ под вырез в рамке');
});

test('общий прототип /all: три рамки, кабинет и ссылка метки разрешены в рамке только с frame=1, на телефоне полоса прокрутки скрыта', async () => {
  const page = await (await get('/all')).text();
  for (const src of ['/?frame=1', '/stand?frame=1', '/cabinet?frame=1']) assert.ok(page.includes(`src="${src}"`), src);
  for (const p of ['/all.js', '/all.css']) assert.equal((await get(p)).status, 200, p);
  for (const p of ['/cabinet?frame=1', '/t?frame=1']) assert.match((await get(p)).headers.get('content-security-policy'), /frame-ancestors 'self'/, p);
  assert.match((await get('/cabinet', { headers: { 'sec-fetch-dest': 'iframe' } })).headers.get('content-security-policy'), /frame-ancestors 'none'/);
  for (const f of ['/app.css', '/stand.css', '/cabinet.css']) assert.match(await (await get(f)).text(), /@media \(max-width: 1040px\), \(pointer: coarse\) \{ \* \{ scrollbar-width: none; \} \*::-webkit-scrollbar \{ display: none; \} \}/, f);
});

test('однотипные плитки в ряд разделены зазором, победившее созвездие показано рисунком с подписью', async () => {
  const css = await (await get('/ds/system.css')).text();
  assert.match(css, /\.chips \{[^}]*gap: var\(--sp-2\)/);
  assert.match(css, /\.team-art--lg \{ width: var\(--art-lg\)/);
  assert.match(css, /\.winner \{[^}]*padding: var\(--sp-4\) var\(--sp-3\)/);
  for (const f of ['/app.js', '/stand.js']) assert.doesNotMatch(await (await get(f)).text(), /class: 'demo'/, `${f}: ряд без зазора`);
  const js = await (await get('/app.js')).text();
  assert.match(js, /class: 'winner'[\s\S]{0,200}team-art--lg/);
});

test('демо кабинета: при ROOT_PAGE=/cabinet корень ведёт в кабинет, а не в рамку телефона', async () => {
  process.env.ROOT_PAGE = '/cabinet';
  try {
    const nav = await get('/', { redirect: 'manual', headers: { 'sec-fetch-dest': 'document' } });
    assert.equal(nav.status, 302);
    assert.equal(nav.headers.get('location'), '/cabinet');
    assert.equal((await get('/')).status, 200, 'запрос без заголовков браузера отдаётся как обычно');
  } finally { delete process.env.ROOT_PAGE; }
});

test('движение приложения: токен сдвига есть, переходы и нижняя панель на месте, холст описывает переходы', async () => {
  const tokens = await (await get('/ds/tokens.css')).text();
  assert.match(tokens, /--slide: 32px/);
  const js = await (await get('/app.js')).text();
  for (const s of ['function paint(', 'function kindFor(', "tokenVar('--ease-out')", "tokenPx('--slide'", 'function paintTabs(', 'function moonTween(', 'function countNum(']) assert.ok(js.includes(s), `в app.js нет: ${s}`);
  assert.match(js, /matchMedia\('\(prefers-reduced-motion: reduce\)'\)/, 'уменьшенное движение учитывается');
  const css = await (await get('/app.css')).text();
  for (const s of ['.screen-out', '.tabbar__ind', '.tabbar--app.is-off', '.app-sky']) assert.ok(css.includes(s), `в app.css нет: ${s}`);
  const canvas = await (await import('node:fs/promises')).readFile('design/index.html', 'utf8');
  assert.match(canvas, /id="vt-demo"/);
});

test('отступ под вырез: центр экрана не зависит от выреза (строки сетки), «Стойка» вводит 6 знаков с дефисом и PIN из 6 цифр, у прототипа есть кнопки времени', async () => {
  const css = await (await get('/app.css')).text();
  assert.match(css, /grid-template-rows: minmax\(var\(--top\), 1fr\) auto minmax\(var\(--bottom\), 1fr\)/);
  assert.match(await (await get('/cabinet.css')).text(), /\.cab:has\(> \.adm--bare\) \{ padding-top: 0; \}/);
  const js = await (await get('/stand.js')).text();
  assert.match(js, /PIN_MIN = 6, PIN_MAX = 6/);
  assert.match(js, /slice\(0, 3\) \+ '-' \+ n\.slice\(3\)/);
  assert.match(js, /if \(n\.length === 6\) submit\(\)/);
  const fs = await import('node:fs/promises');
  const html = await fs.readFile('public/all.html', 'utf8');
  assert.match(html, /data-act="time10"/);
  assert.match(html, /data-act="time30"/);
  assert.match(html, /data-act="time1440"/);
  assert.match(await fs.readFile('public/all.js', 'utf8'), /\/dev\/shift\?min=/);
});

test('смена фазы: событие показывается один раз, есть волны, плашка, название и главная с подписью фазы', async () => {
  const js = await (await get('/app.js')).text();
  for (const re of [/luna\.phase\.seen/, /function phaseNews/, /Новая фаза!/, /class: 'wave'/, /moon-wrap--new/, /phase-pill/, /phase-label/, /phaseNews\(r\.json\)/, /phaseNews\(me\)/, /'полнолуние'/]) assert.match(js, re, String(re));
  const css = await (await get('/ds/system.css')).text();
  for (const re of [/\.moon-wrap--new \.wave/, /@keyframes phase-wave/, /@keyframes phase-flash/, /\.phase-pill/]) assert.match(css, re, String(re));
});

test('глазок пароля: меняет значок, занимает весь правый блок поля', async () => {
  const js = await (await get('/cabinet.js')).text();
  assert.match(js, /eyeIcon/); assert.match(js, /inunit__act/);
  assert.match(await (await get('/ds/admin.css')).text(), /\.inunit__act > \.btn/);
  assert.match(await (await get('/ds/icons.svg')).text(), /id="i-eye"/);
});

test('кабинет: вход после загрузки всех скриптов, прокрутка вкладок сохраняется, окна листом снизу, анимации с отключением', async () => {
  const js = await (await get('/cabinet.js')).text();
  assert.match(js, /DOMContentLoaded/); assert.match(js, /tabsKeep/);
  assert.doesNotMatch(js, /^if \(store\.get\(\)\) start\(\)/m);
  assert.match(await (await get('/cabinet.css')).text(), /\.cab \.overlay \{ position: fixed/);
  const css = await (await get('/ds/admin.css')).text();
  assert.match(css, /\.overlay\.overlay--center \{ justify-content: flex-end/);
  assert.match(css, /\.act--wide/); assert.match(css, /prefers-reduced-motion[^}]*\{[^}]*\.adm__main/s);
});
