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

test('локальная рамка iPhone 16: браузерный заход на / перенаправляет на /phone, iframe разрешён только на localhost', async () => {
  const nav = await get('/', { redirect: 'manual', headers: { 'sec-fetch-dest': 'document' } });
  assert.equal(nav.status, 302);
  assert.equal(nav.headers.get('location'), '/phone');
  const plain = await get('/'); // без заголовков браузера (метка, curl, тесты) страница отдаётся как раньше
  assert.equal(plain.status, 200);
  assert.match(plain.headers.get('content-security-policy'), /frame-ancestors 'none'/);
  const framed = await get('/', { headers: { 'sec-fetch-dest': 'iframe' } });
  assert.match(framed.headers.get('content-security-policy'), /frame-ancestors 'self'/);
  const stand = await get('/stand', { headers: { 'sec-fetch-dest': 'iframe' } });
  assert.doesNotMatch(stand.headers.get('content-security-policy'), /frame-ancestors 'self'/);
  for (const p of ['/phone', '/phone.css', '/phone.js']) assert.equal((await get(p)).status, 200, p);
});
