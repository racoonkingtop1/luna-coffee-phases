// Меню кабинета в приложении не расходится с холстом (SPEC 13.2а): группы, пункты, значки, названия, порядок вкладок.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const read = (f) => readFileSync(new URL(`../${f}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const app = read('public/cabinet.js'), stock = read('public/stock.js'), canvas = read('design/admin.js');

const groups = (src, re) => {
  const block = src.match(re)?.[1] ?? '';
  return block.split('\n').filter(l => /^\s*\['/.test(l)).map(l => ({ name: l.match(/^\s*\['([^']+)'/)[1], items: [...l.matchAll(/\['([a-z0-9]+)', '([a-z0-9]+)', '([^']+)'\]/g)].map(m => ({ id: m[1], icon: m[2], label: m[3] })) }));
};
const appNav = groups(app, /const NAV = \[\n([\s\S]*?)\n\];/);
const canvasNav = groups(canvas, /const NAV = \[\n([\s\S]*?)\n  \];/);

test('меню приложения: группы, пункты, значки и названия те же, что на холсте', () => {
  assert.ok(appNav.length >= 2 && canvasNav.length === 3);
  for (const g of appNav) {
    const cg = canvasNav.find(x => x.name === g.name);
    assert.ok(cg, `на холсте нет группы «${g.name}»`);
    for (const it of g.items) assert.deepEqual(cg.items.find(x => x.id === it.id), it, `пункт «${it.label}» расходится с холстом`);
  }
});

test('меню: порядок групп и пунктов как на холсте, нет группы «Калькулятор»', () => {
  const order = (nav) => nav.flatMap(g => g.items.map(i => i.id));
  const canvasOrder = order(canvasNav).filter(id => order(appNav).includes(id));
  assert.deepEqual(order(appNav), canvasOrder);
  assert.ok(![...appNav, ...canvasNav].some(g => g.name === 'Калькулятор' || g.name === 'Работа'));
});

test('вкладки «Склада» в приложении идут в порядке холста', () => {
  const appTabs = [...stock.match(/const STOCK_TABS = (\[.*\]);/)[1].matchAll(/\['[a-z]+', '([^']+)'\]/g)].map(m => m[1]);
  const canvasTabs = [...canvas.match(/\n    stock: (\[.*\]),\n/)[1].matchAll(/\['([^']+)', '[a-z]+', '[a-z0-9-]+'\]/g)].map(m => m[1]);
  assert.deepEqual(appTabs, canvasTabs.filter(t => appTabs.includes(t)));
  assert.ok(appTabs.length >= 4);
});

test('вкладки «Игры»: названия те же, что на холсте', () => {
  const appTabs = [...app.match(/const GAME_TABS = (\[.*\]);/)[1].matchAll(/\['[a-z]+', '([^']+)'\]/g)].map(m => m[1]);
  const canvasTabs = [...canvas.match(/const gameTabs = (\[.*\]);/)[1].matchAll(/'([^']+)'/g)].map(m => m[1]);
  assert.deepEqual(appTabs, canvasTabs);
});

test('меню в приложении: ссылки, одна область навигации, бейдж и второй признак активного пункта', () => {
  assert.match(app, /h\('a', \{ class: 'adm__nav', href: '#\/' \+ id/);
  assert.equal((app.match(/aria-label': 'Разделы кабинета'/g) ?? []).length, 1);
  assert.doesNotMatch(app, /h\('aside'/);
  assert.match(app, /stockLow > 9 \? '9\+'/);
  const css = read('design/admin.css');
  assert.match(css, /\.adm__nav\[aria-current="page"\][^}]*box-shadow: inset 3px 0 0 var\(--accent\)/);
  assert.match(css, /@container \(min-width: 760px\) and \(max-width: 1099px\)/);
});

test('вкладки «Меню и техкарт» в приложении совпадают с холстом', () => {
  const menu = read('public/menu.js');
  const appTabs = [...menu.match(/const MENU_TABS = (\[.*\]);/)[1].matchAll(/\['[a-z]+', '([^']+)'\]/g)].map(m => m[1]);
  const canvasTabs = [...canvas.match(/\n    menu: (\[.*\]),\n/)[1].matchAll(/\['([^']+)', '[a-z]+', '[a-z0-9-]+'\]/g)].map(m => m[1]);
  assert.deepEqual(appTabs, canvasTabs);
});

test('вкладки «Смены» в приложении идут в порядке холста', () => {
  const shift = read('public/shift.js');
  const appTabs = [...shift.match(/const SHIFT_TABS = (\[.*\]);/)[1].matchAll(/\['[a-z]+', '([^']+)'\]/g)].map(m => m[1]);
  const canvasTabs = [...canvas.match(/\n    shift: (\[.*\]),\n/)[1].matchAll(/\['([^']+)', '[a-z]+', '[a-z0-9-]+'\]/g)].map(m => m[1]);
  assert.deepEqual(appTabs, canvasTabs.filter(t => appTabs.includes(t)));
  assert.deepEqual(appTabs, ['Смена', 'Журнал смен', 'Импорт продаж']);
});
