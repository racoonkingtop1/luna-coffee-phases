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
  for (const p of ['/phone', '/phone.css', '/phone.js', '/phone-dev.js']) assert.equal((await get(p)).status, 200, p);
  const page = await (await get('/phone')).text();
  assert.match(page, /id="dev-left"/);
  assert.match(page, /id="dev-right"/);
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
