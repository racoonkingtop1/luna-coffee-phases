// Кабинет: «Меню и техкарты» (SPEC 14.8г-б, часть 6б). Скрипт грузится после stock.js и пользуется его кирпичиками (h, btn, card, modal, api, toast, fmtRub, numInput, select…).
'use strict';

const MENU_TABS = [['prices', 'Меню и цены'], ['rec', 'Техкарты']];
const SECTION = { coffee: 'Кофе', noncoffee: 'Не кофе', signature: 'Авторские', desserts: 'Десерты', other: 'Другое' };
// Вид позиции нужен наградам и гостю не виден (SPEC 14.8г-б): по разделу подсказывается, владелец может поменять.
const KIND = { drink: 'Напиток', dessert: 'Десерт', other: 'Другое' };
const KIND_OF_SECTION = { coffee: 'drink', noncoffee: 'drink', signature: 'drink', desserts: 'dessert', other: 'other' };
const VOLUME_OPTIONS = [[300, '300 мл'], [400, '400 мл'], ['', 'Порция']];
const volText = (v) => (v ? `${v} мл` : 'порция');
const pct = (n) => (n == null ? '—' : `${fmtNum.format(n)} %`);
const money = (n) => (n == null ? '—' : fmtRub.format(n));
const muted = (text) => h('span', { class: 'muted' }, text);

Object.assign(ERR, {
  'bad-section': 'Выберите раздел меню', 'bad-account': 'Выберите позицию нужного вида из меню', 'bad-kind': 'Выберите вид позиции', 'bad-volume': 'Размер: 300 мл, 400 мл или порция; «порция» не сочетается с объёмами', 'size-exists': 'Такой размер уже есть',
  'bad-lines': 'Состав: не больше 40 строк', 'bad-component': 'Выберите позицию склада или полуфабрикат', 'dup-component': 'Одна позиция в составе только один раз', 'component-archived': 'Позиция или полуфабрикат в архиве',
  cycle: 'Нельзя добавить: полуфабрикат уже содержит этот полуфабрикат (цикл)', 'too-deep': 'Слишком глубоко: техкарта → полуфабрикат → полуфабрикат → позиция, не больше трёх уровней',
  'bad-mod': 'Добавка: выберите, что заменить и на что, или что добавить', 'bad-yield': 'Выход партии: больше нуля, до трёх знаков после запятой', 'bad-copy': 'Размер для копии не найден',
  'in-recipes': 'Используется в техкартах', 'has-archived': 'В составе есть позиции из архива',
});
Object.assign(ACTIONS, {
  'recipe-create': 'Техкарта создана', 'recipe-update': 'Техкарта изменена', 'recipe-lines': 'Состав изменён', 'recipe-size-add': 'Размер добавлен', 'recipe-archive': 'Техкарта в архиве', 'recipe-restore': 'Техкарта возвращена',
  'recipe-copy': 'Техкарта скопирована', 'menu-price': 'Цена изменена', 'modifier-create': 'Добавка создана', 'modifier-update': 'Добавка изменена', 'modifier-archive': 'Добавка в архиве',
  'semi-create': 'Полуфабрикат создан', 'semi-update': 'Полуфабрикат изменён', 'semi-archive': 'Полуфабрикат в архиве', 'semi-restore': 'Полуфабрикат возвращён',
});

/** Тексты ошибок напитков; со списком названий для «используется» и «в архиве». Годится и для склада (архив позиции). */
function recipeErr(j) {
  if (j?.error === 'in-recipes' && j.used) return `Используется в техкартах: ${j.used.join(', ')}. Сначала замените её в них`;
  if (j?.error === 'has-archived' && j.used) return `Вернуть нельзя: в составе архивные позиции: ${j.used.join(', ')}`;
  if (j?.error === 'bad-price') return 'Цена: целое число рублей от 0 до 100 000';
  if (j?.error === 'version-conflict') return 'Уже изменили. Поля обновлены, проверьте и сохраните ещё раз';
  return errText(j);
}

let menuData = null, recSel = null, recSize = null, menuSec = '';

// Кнопки-фильтры по разделам над общей таблицей: меню одно, фильтр только сужает список. «Другое» показывается, когда в нём есть позиции.
const inSec = (items) => (menuSec ? items.filter(x => x.section === menuSec) : items);
function secTabs(items, onPick) {
  const ids = Object.keys(SECTION).filter(id => id !== 'other' || items.some(x => x.section === 'other'));
  if (menuSec && !ids.includes(menuSec)) menuSec = '';
  return h('div', { class: 'tabs', role: 'tablist', 'aria-label': 'Раздел меню' }, [['', 'Все'], ...ids.map(id => [id, SECTION[id]])].map(([id, t]) =>
    h('button', { type: 'button', role: 'tab', 'aria-selected': String(id === menuSec), onclick: () => { menuSec = id; onPick(); } }, t, ' ', h('span', { class: 'tabs__n' }, String(items.filter(x => !id || x.section === id).length)))));
}
const noneHere = () => h('p', { class: 't-small t-muted' }, 'В этом разделе позиций пока нет');

async function loadMenu(archived = false) {
  const r = await api('GET', '/menu' + (archived ? '?archived=1' : ''));
  return r.status === 200 ? r.json : null;
}

// ── Страница ──
async function pageMenu(body, sub = 'prices', alive) {
  const tab = sub === 'rec' ? 'rec' : 'prices';
  const title = tab === 'rec' ? 'Техкарты' : 'Меню и цены';
  menuData = await loadMenu();
  if (!menuData || !(await loadStock())) {
    put(body, h('div', { class: 'state state--error' }, icon('alert', 'ic--lg'), h('h2', { class: 't-h2' }, 'Не получилось загрузить'), h('p', { class: 't-small' }, 'Проверьте сеть и повторите'), btn('Повторить', () => route(), 'primary', 'refresh')));
    return { title };
  }
  const tabs = h('div', { class: 'tabs', role: 'tablist' }, MENU_TABS.map(([id, t]) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(id === tab), onclick: () => go('menu', id) }, t)));
  const panel = h('div', { class: 'stackc' });
  put(body, tabs, panel);
  if (tab === 'rec') tabRec(panel); else tabPrices(panel);
  const actions = tab === 'rec' ? [btn('Новая техкарта', () => newRecDialog(), 'primary', 'plus', { 'data-dsk': true }), btn('Полуфабрикат', () => semiDialog(null), 'secondary', 'plus', { 'data-dsk': true }), btn('Архив', () => archiveListDialog(), 'ghost', 'box', { 'data-dsk': true })] : null;
  return { title, actions };
}

// ── Меню и цены ──
function sharePill(s) {
  if (s.level === null) return muted('—');
  if (s.level === 'noprice') return lvl('none', 'Цена не задана');
  return lvl(s.level, pct(s.share));
}
function tabPrices(panel) {
  if (!menuData.items.length) { put(panel, empty('book', 'Меню пока пустое', 'Создайте первую техкарту: название, объём и цена. Потом добавьте состав, и здесь появятся себестоимость и маржа.'), btn('К техкартам', () => go('menu', 'rec'), 'primary', 'book')); return; }
  const { target, crit } = menuData.settings;
  const bodyBox = h('div', {}), tabsBox = h('div', {});
  const paintTabs = () => put(tabsBox, secTabs(menuData.items, () => { paintTabs(); paint(); }));
  const refresh = async () => { const d = await loadMenu(); if (d) { menuData = d; paint(); } };
  const priceRow = (it, s) => {
    const input = h('input', { class: 'input price-in', inputmode: 'numeric', autocomplete: 'off', 'aria-label': `Цена: ${it.name}, ${volText(s.volume)}`, value: String(s.price) });
    const dirty = h('span', { class: 'dirty', hidden: true }, 'не сохранено');
    input.addEventListener('input', () => { dirty.hidden = input.value.trim() === String(s.price); });
    input.addEventListener('keydown', (e) => { if (e.key === 'Enter') { e.preventDefault(); input.blur(); } });
    input.addEventListener('blur', async () => {
      const v = input.value.trim();
      if (v === String(s.price)) { dirty.hidden = true; return; }
      const r = await api('POST', `/menu/sizes/${s.id}/price`, { version: s.version, price: /^\d+$/.test(v) ? Number(v) : NaN });
      if (r.status === 200) { toast('Цена сохранена'); await refresh(); return; }
      if (r.json.error !== 'cancelled') toast(recipeErr(r.json));
      if (r.json.error === 'version-conflict') await refresh();
    });
    const cost = !s.lines.length ? [money(0), muted('состав пуст')] : s.cost == null ? ['—', muted(`Не хватает цен: ${s.missing.join(', ')}`)] : [money(s.cost), s.refPrice && muted('справочная цена')];
    const hint = s.level === 'ok' ? muted('цена в норме') : s.level === null || !s.hint ? '—' : h('span', {}, `${s.hint} ₽ `, muted(`для цели ${target} %`));
    return h('div', { class: `tbl__row ${s.level === 'crit' ? 'is-crit' : s.level === 'warn' ? 'is-warn' : ''}` },
      h('span', { 'data-l': 'Позиция' }, it.name, muted(`${SECTION[it.section]} · ${volText(s.volume)}`)),
      h('span', { 'data-l': 'Себестоимость' }, cost), h('span', { 'data-l': 'Цена, ₽', class: 'pricecell' }, input, dirty),
      h('span', { 'data-l': 'Маржа' }, s.margin == null || !s.lines.length ? '—' : money(s.margin)), h('span', { 'data-l': 'Наценка' }, pct(s.markup)),
      h('span', { 'data-l': 'Доля' }, sharePill(s)), h('span', { 'data-l': 'Подсказка цены' }, hint));
  };
  const modRow = (it, s, m) => {
    const d = s.mods[m.id];
    return h('div', { class: 'tbl__row' }, h('span', { 'data-l': 'Позиция' }, `↳ ${m.name}`, muted(`добавка к «${it.name}»${it.sizes.length > 1 ? `, ${volText(s.volume)}` : ''}`)),
      h('span', { 'data-l': 'Себестоимость' }, d.absent ? muted('нет в составе') : d.cost == null ? '—' : `+${money(d.cost)}`), h('span', { 'data-l': 'Цена, ₽' }, `+${money(m.plus)}`),
      h('span', { 'data-l': 'Маржа' }, d.profit == null ? '' : `+${money(d.profit)}`), h('span', { 'data-l': 'Наценка' }, ''), h('span', { 'data-l': 'Доля' }, ''),
      h('span', { 'data-l': 'Подсказка цены' }, d.profit == null ? '' : muted(d.profit >= 0 ? 'добавка прибыльна' : 'добавка в убыток')));
  };
  const paint = () => {
    const vis = inSec(menuData.items), rows = vis.flatMap(it => it.sizes.flatMap(s => [priceRow(it, s), ...it.modifiers.map(m => modRow(it, s, m))]));
    if (!vis.length) { put(bodyBox, noneHere()); return; }
    put(bodyBox, h('div', { class: 'tbl', style: '--cols:1.3fr .8fr 1fr .8fr .7fr .9fr 1.1fr' }, h('div', { class: 'tbl__head' }, ['Позиция', 'Себестоимость', 'Цена, ₽', 'Маржа', 'Наценка', 'Доля', 'Подсказка цены'].map(t => h('span', {}, t))), rows));
  };
  put(panel, banner('info', 'info', `Введите цену и нажмите Enter или выйдите из поля: расчёт обновится. Цель ${target} %, красный от ${crit} %. Напитки и десерты в одном меню, фильтр сверху только сужает список.`), tabsBox, bodyBox,
    menuData.items.some(i => i.sizes.some(s => s.refPrice)) && h('p', { class: 't-small t-muted' }, 'Часть цен справочная: по этим позициям ещё не было поставок. Как только поставка появится, расчёт возьмёт среднюю закупочную цену.'),
    h('p', { class: 't-small t-muted' }, 'Себестоимость считается по текущим ценам. Доля = себестоимость ÷ цена; подсказка цены — вверх до 5 ₽ под цель.'));
  paintTabs();
  paint();
}

// ── Техкарты ──
const desktopOnly = () => h('div', { class: 'desknote' }, icon('info'), h('div', {}, h('b', {}, 'Создание и правка техкарт открываются на компьютере'), h('p', { class: 't-small t-muted' }, 'Здесь много связанных полей, на телефоне их легко испортить. Состав и цены можно смотреть.')));

function tabRec(panel) {
  const { items, semis } = menuData;
  if (!items.length && !semis.length) {
    put(panel, empty('book', 'Техкарт пока нет', 'Техкарта — это состав напитка по размерам: из неё считаются себестоимость и маржа.'), btn('Новая техкарта', () => newRecDialog(), 'primary', 'plus', { 'data-dsk': true }), desktopOnly());
    return;
  }
  if (!recSel || !(recSel.kind === 'item' ? items : semis).some(x => x.id === recSel.id)) recSel = items.length ? { kind: 'item', id: items[0].id } : { kind: 'semi', id: semis[0].id };
  const box = h('div', {}), tabsBox = h('div', {});
  const paintTabs = () => put(tabsBox, secTabs(items, () => { paintTabs(); paint(); }));
  const choose = (kind, id) => { recSel = { kind, id }; recSize = null; paint(); };
  const row = (kind, x, sub, size, cost) => {
    const on = recSel.kind === kind && recSel.id === x.id;
    return h('div', { class: `tbl__row is-click ${on ? 'is-sel' : ''}`, role: 'button', tabindex: '0', onclick: () => choose(kind, x.id), onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); choose(kind, x.id); } } },
      h('span', { 'data-l': 'Позиция' }, x.name, muted(sub)), h('span', { 'data-l': 'Размер' }, size), h('span', { 'data-l': 'Себестоимость' }, cost));
  };
  const paint = () => {
    const vis = inSec(items);
    if (recSel.kind === 'item' && !vis.some(x => x.id === recSel.id) && vis.length) { recSel = { kind: 'item', id: vis[0].id }; recSize = null; }
    const list = h('div', { class: 'tbl', style: '--cols:1.4fr .8fr .9fr' }, h('div', { class: 'tbl__head' }, ['Позиция', 'Размер', 'Себестоимость'].map(t => h('span', {}, t))),
      vis.map(it => row('item', it, SECTION[it.section], it.sizes.map(s => volText(s.volume)).join(', '), it.sizes[0] ? money(it.sizes[0].cost) : '—')),
      (menuSec ? [] : semis).map(sm => row('semi', sm, 'Полуфабрикат', `выход ${fmtNum.format(sm.yield)} ${UNIT[sm.unit]}`, money(sm.batchCost))));
    const cur = recSel.kind === 'item' ? vis.find(x => x.id === recSel.id) : (menuSec ? null : semis.find(x => x.id === recSel.id));
    put(box, cur ? h('div', { class: 'split2' }, list, recSel.kind === 'item' ? recCard(cur, paint) : semiCard(cur)) : noneHere());
  };
  put(panel, tabsBox, box, desktopOnly());
  paintTabs();
  paint();
}

const legendClass = ['c1', 'c2', 'c3', 'c4', 'c5'];
function linesTable(lines, costText, missing) {
  const rows = lines.map(l => h('div', { class: 'tbl__row' }, h('span', { 'data-l': 'Позиция' }, l.name, l.kind === 'semi' && muted('полуфабрикат'), l.refPrice && muted('справочная цена: поставок ещё не было')),
    h('span', { 'data-l': 'Кол-во', class: 'r' }, `${fmtNum.format(l.qty)} ${UNIT[l.unit]}`), h('span', { 'data-l': 'Сумма', class: 'r' }, money(l.sum))));
  return [h('div', { class: 'tbl', style: '--cols:1.4fr .8fr .8fr' }, h('div', { class: 'tbl__head' }, [['Позиция', ''], ['Кол-во', 'r'], ['Сумма', 'r']].map(([t, c]) => h('span', { class: c }, t))), rows, h('div', { class: 'tbl__foot' }, h('span', {}, 'Себестоимость порции'), h('span', {}, costText))),
    missing.length > 0 && banner('warning', 'alert', `Не хватает цен: ${missing.join(', ')}`)];
}

function recCard(it, paint) {
  const size = it.sizes.find(s => s.id === recSize) ?? it.sizes[0];
  recSize = size.id;
  const tabs = h('div', { class: 'tabs', role: 'tablist' }, it.sizes.map(s => h('button', { type: 'button', role: 'tab', 'aria-selected': String(s.id === size.id), onclick: () => { recSize = s.id; paint(); } }, volText(s.volume))),
    h('button', { type: 'button', class: 'tabs__add', 'data-dsk': '', onclick: () => addSizeDialog(it) }, icon('plus'), 'Размер'));
  const total = size.lines.reduce((s, l) => s + (l.sum ?? 0), 0);
  const bar = size.lines.length && size.cost ? [h('div', { class: 'split' }, size.lines.map((l, k) => h('i', { class: legendClass[k % 5], style: `--w:${total ? (l.sum ?? 0) / total * 100 : 0}%` }))),
    h('div', { class: 'legend' }, size.lines.map((l, k) => h('span', { class: legendClass[k % 5] }, h('i'), `${l.name} ${fmtNum.format(Math.round(total ? (l.sum ?? 0) / total * 100 : 0))} %`)))] : null;
  const mods = it.modifiers.map(m => {
    const d = size.mods[m.id];
    return h('div', {}, h('span', {}, h('b', {}, m.name), h('br'), h('span', { class: 't-small t-muted' }, m.kind === 'swap' ? `заменяет ${m.from.name} на ${m.to.name}` : `добавляет ${m.to.name} ${fmtNum.format(m.qty)} ${UNIT[unitOfComp(m.to)]}`, d.absent && ' · в этом размере нет в составе')),
      h('span', { class: 't-num' }, `+${money(m.plus)}`), btn('Изменить', () => modifierDialog(it, m), 'ghost', null, { 'data-dsk': true }));
  });
  return h('section', { class: 'card stackc' }, h('div', { class: 'cardh' }, h('h3', {}, it.name), muted(SECTION[it.section])), tabs,
    size.lines.length ? linesTable(size.lines, money(size.cost), size.missing) : h('p', { class: 't-small t-muted' }, 'Состав пока пуст. Нажмите «Изменить состав».'), bar,
    h('div', { class: 'calc' }, h('div', {}, h('span', {}, 'Цена в меню'), h('b', {}, money(size.price))), h('div', {}, h('span', {}, 'Маржа'), h('b', {}, size.lines.length ? money(size.margin) : '—')), h('div', {}, h('span', {}, 'Доля'), h('b', {}, pct(size.share)))),
    h('h4', { class: 't-h4' }, 'Добавки'), mods.length ? h('div', { class: 'todo' }, mods) : h('p', { class: 't-small t-muted' }, 'Добавок пока нет. Добавка меняет цену и состав: например, замену молока или лишний шот.'),
    btn('Добавить добавку', () => modifierDialog(it, null), 'secondary', 'plus', { 'data-dsk': true }),
    h('p', { class: 't-small t-muted' }, 'Размер — объём готового напитка: 300 или 400 мл. Для эспрессо, чая в чайнике и десертов размер называется «порция». Напитки и десерты лежат в одном меню; раздел — метка, фильтр сверху только сужает список.'),
    h('div', { class: 'actions' }, btn('Изменить состав', () => composeDialog(it, size), 'secondary', 'pencil', { 'data-dsk': true }), btn('Название и раздел', () => renameDialog(it), 'ghost', null, { 'data-dsk': true }),
      btn('Копировать', () => copyRec(it), 'ghost', 'plus', { 'data-dsk': true }), btn('В архив', () => archiveRec(it), 'ghost', 'box', { 'data-dsk': true })));
}
const unitOfComp = (c) => (c.kind === 'item' ? itemById(c.ref)?.unit : menuData.semis.find(x => x.id === c.ref)?.unit) ?? 'g';

function semiCard(sm) {
  return h('section', { class: 'card stackc' }, h('div', { class: 'cardh' }, h('h3', {}, sm.name), muted('Полуфабрикат')),
    h('div', { class: 'calc' }, h('div', {}, h('span', {}, 'Выход партии'), h('b', {}, `${fmtNum.format(sm.yield)} ${UNIT[sm.unit]}`)), h('div', {}, h('span', {}, `Себестоимость 1 ${UNIT[sm.unit]}`), h('b', {}, sm.unitCost == null ? '—' : `${fmtPrice.format(sm.unitCost)} ₽`))),
    sm.lines.length ? linesTable(sm.lines, money(sm.batchCost), sm.missing) : h('p', { class: 't-small t-muted' }, 'Состав пока пуст.'),
    sm.usedBy.length > 0 && h('p', { class: 't-small t-muted' }, `Используется в: ${sm.usedBy.join(', ')}`),
    h('p', { class: 't-small t-muted' }, 'Раздел «Производство» (партия с списанием сырья и остатком полуфабриката) придёт вместе со сменой.'),
    h('div', { class: 'actions' }, btn('Изменить', () => semiDialog(sm), 'secondary', 'pencil', { 'data-dsk': true }), btn('В архив', () => archiveSemiAsk(sm), 'ghost', 'box', { 'data-dsk': true })));
}

// ── Редактор состава (общий для размера и полуфабриката) ──
function linesEditor(initial, exceptSemi = null) {
  const wrap = h('div', { class: 'stackc' });
  const optionsFor = (value) => {
    const sel = h('select', { class: 'input', 'aria-label': 'Позиция склада или полуфабрикат' });
    for (const [cat, label] of Object.entries(CAT)) {
      const g = stockData.items.filter(i => i.category === cat);
      if (g.length) sel.append(h('optgroup', { label }, g.map(i => h('option', { value: `item:${i.id}` }, i.name))));
    }
    const ss = menuData.semis.filter(x => x.id !== exceptSemi);
    if (ss.length) sel.append(h('optgroup', { label: 'Полуфабрикаты' }, ss.map(x => h('option', { value: `semi:${x.id}` }, x.name))));
    if ([...sel.options].some(o => o.value === value)) sel.value = value;
    return sel;
  };
  const addRow = (l) => {
    const sel = optionsFor(l ? `${l.kind}:${l.ref}` : ''), qtyIn = numInput('Количество', l?.qty ?? ''), unitSpan = h('span', {}, '');
    const setUnit = () => { const [k, id] = sel.value.split(':'); unitSpan.textContent = UNIT[unitOfComp({ kind: k, ref: Number(id) })] ?? ''; };
    sel.addEventListener('change', setUnit); setUnit();
    const row = h('div', { class: 'erow' }, field('Позиция склада или полуфабрикат', sel), field('Количество', h('span', { class: 'inunit' }, qtyIn, unitSpan)),
      h('span', { class: 'erow__x' }, h('button', { type: 'button', class: 'btn btn--ghost btn--icon', 'aria-label': 'Убрать строку', onclick: () => row.remove() }, icon('trash'))));
    row._get = () => { const [kind, ref] = sel.value.split(':'); return { kind, ref: Number(ref), qty: toNum(qtyIn) }; };
    wrap.append(row);
  };
  (initial ?? []).forEach(addRow);
  const ready = () => stockData.items.length > 0 || menuData.semis.length > 0;
  return {
    el: wrap, add: () => { if (ready()) addRow(null); else toast('Сначала добавьте позиции склада'); },
    get: () => [...wrap.children].map(r => r._get()),
    set: (lines) => { wrap.replaceChildren(); lines.forEach(addRow); },
  };
}

// ── Окна ──
async function composeDialog(it, size) {
  let version = size.version;
  const initial = size.lines.map(l => ({ kind: l.kind, ref: l.ref, qty: l.qty }));
  const res = await modal((c, close) => {
    c.classList.add('dlg--wide');
    const ed = linesEditor(initial);
    if (!initial.length) ed.add();
    const msg = h('div', { role: 'alert' });
    const save = btn('Сохранить', async () => {
      put(msg);
      const r = await api('POST', `/menu/sizes/${size.id}/lines`, { version, lines: ed.get() });
      if (r.status === 200) { close(r.json); return; }
      if (r.json.error === 'version-conflict') { version = r.json.current.version; ed.set(r.json.current.lines.map(l => ({ kind: l.kind, ref: l.ref, qty: l.qty }))); }
      if (r.json.error !== 'cancelled') put(msg, banner('error', 'alert', recipeErr(r.json)));
    }, 'primary', 'check');
    add(c, h('h3', { class: 't-h3' }, `${it.name}, ${volText(size.volume)}: состав`),
      h('p', { class: 't-small t-muted' }, 'Количество в базовой единице позиции. Потери учтены в цене единицы, их отдельно считать не нужно. Один компонент — одна строка.'),
      ed.el, h('div', { class: 'actions' }, btn('Добавить строку', () => ed.add(), 'secondary', 'plus')), msg,
      h('div', { class: 'actions' }, save, btn('Отмена', () => close(undefined), 'ghost')));
  });
  if (res) { toast(res.changed ? 'Состав сохранён' : 'Изменений нет'); route(); }
}

async function newRecDialog() {
  const res = await modal((c, close) => {
    const name = h('input', { class: 'input', maxlength: '60', autocomplete: 'off', 'aria-label': 'Название', placeholder: 'Например, Флэт уайт' });
    const section = select('Раздел меню', Object.entries(SECTION), 'coffee'), volume = select('Объём', VOLUME_OPTIONS, 300), price = numInput('Цена, ₽', '');
    const kind = select('Вид позиции', Object.entries(KIND), 'drink');
    section.addEventListener('change', () => { kind.value = KIND_OF_SECTION[section.value]; if (kind.value !== 'drink') volume.value = ''; });
    price.inputMode = 'numeric';
    const msg = h('div', { role: 'alert' });
    const save = btn('Создать и открыть состав', async () => {
      put(msg);
      const r = await api('POST', '/menu/items', { name: name.value, section: section.value, kind: kind.value, volume: volume.value === '' ? null : Number(volume.value), price: toNum(price) });
      if (r.status === 201) { close(r.json); return; }
      if (r.json.error !== 'cancelled') put(msg, banner('error', 'alert', recipeErr(r.json)));
    }, 'primary', 'check');
    add(c, h('h3', { class: 't-h3' }, icon('plus', 'ic--sm'), ' Новая техкарта'), h('div', { class: 'fgrid' }, field('Название', name), field('Раздел меню', section), field('Вид позиции', kind, 'Нужен наградам; гость его не видит. Подсказывается по разделу'), field('Объём', volume, 'Для эспрессо, чая в чайнике и десертов — «Порция»'), field('Цена, ₽', price, 'Целое число рублей')),
      msg, h('div', { class: 'actions' }, save, btn('Отмена', () => close(undefined), 'ghost')));
  });
  if (!res) return;
  recSel = { kind: 'item', id: res.id }; recSize = res.sizeId;
  toast('Техкарта создана');
  await route();
  const it = menuData?.items.find(x => x.id === res.id);
  if (it) composeDialog(it, it.sizes[0]);
}

async function addSizeDialog(it) {
  if (it.sizes[0]?.volume == null) { toast('У позиции без объёма размеров нет'); return; }
  const left = VOLUME_OPTIONS.filter(([v]) => v !== '' && !it.sizes.some(s => s.volume === v));
  if (!left.length) { toast('Оба размера уже есть'); return; }
  const res = await modal((c, close) => {
    const volume = select('Размер', left, left[0][0]), from = select('Скопировать состав из', [['', 'Пустой'], ...it.sizes.map(s => [s.id, `${it.name}, ${volText(s.volume)}`])], it.sizes[0].id), price = numInput('Цена, ₽', '');
    const msg = h('div', { role: 'alert' });
    const save = btn('Добавить размер', async () => {
      put(msg);
      const r = await api('POST', `/menu/items/${it.id}/sizes`, { volume: Number(volume.value), price: toNum(price), copyFrom: from.value === '' ? null : Number(from.value) });
      if (r.status === 201) { close(r.json); return; }
      if (r.json.error !== 'cancelled') put(msg, banner('error', 'alert', recipeErr(r.json)));
    }, 'primary', 'check');
    add(c, h('h3', { class: 't-h3' }, icon('plus', 'ic--sm'), ' Добавить размер'), h('div', { class: 'stackc' }, field('Размер', volume), field('Скопировать состав из', from, 'Количества можно поправить после'), field('Цена, ₽', price, 'Целое число рублей')), msg,
      h('div', { class: 'actions' }, save, btn('Отмена', () => close(undefined), 'ghost')));
  });
  if (res) { recSize = res.sizeId; toast('Размер добавлен'); route(); }
}

async function renameDialog(it) {
  let version = it.version;
  const res = await modal((c, close) => {
    const name = h('input', { class: 'input', maxlength: '60', autocomplete: 'off', 'aria-label': 'Название', value: it.name }), section = select('Раздел меню', Object.entries(SECTION), it.section), kind = select('Вид позиции', Object.entries(KIND), it.kind);
    const msg = h('div', { role: 'alert' });
    const save = btn('Сохранить', async () => {
      put(msg);
      const r = await api('POST', `/menu/items/${it.id}`, { version, name: name.value, section: section.value, kind: kind.value });
      if (r.status === 200) { close(r.json); return; }
      if (r.json.error === 'version-conflict') { version = r.json.current.version; name.value = r.json.current.name; section.value = r.json.current.section; kind.value = r.json.current.kind; }
      if (r.json.error !== 'cancelled') put(msg, banner('error', 'alert', recipeErr(r.json)));
    }, 'primary', 'check');
    add(c, h('h3', { class: 't-h3' }, 'Название и раздел'), h('div', { class: 'fgrid' }, field('Название', name), field('Раздел меню', section), field('Вид позиции', kind, 'Нужен наградам: «Любой напиток» берёт только напитки, «Десерт» — только десерты. Гость вида не видит')), msg, h('div', { class: 'actions' }, save, btn('Отмена', () => close(undefined), 'ghost')));
  });
  if (res) { toast(res.changed ? 'Сохранено' : 'Изменений нет'); route(); }
}

async function copyRec(it) {
  const r = await api('POST', `/menu/items/${it.id}/copy`, {});
  if (r.status !== 201) { if (r.json.error !== 'cancelled') toast(recipeErr(r.json)); return; }
  recSel = { kind: 'item', id: r.json.id }; recSize = null;
  toast(`Копия создана: ${r.json.name}`);
  route();
}

async function archiveRec(it) {
  if (!(await confirmDialog({ title: `Отправить «${it.name}» в архив?`, text: 'Позиция пропадёт из меню и смены. Записанные смены и отчёты останутся. Вернуть можно из списка «Архив».', ok: 'В архив', danger: true }))) return;
  const r = await api('POST', `/menu/items/${it.id}/archive`, { archived: true });
  if (r.status === 200) { recSel = null; toast('Ушла в архив. Меню и смена её больше не показывают'); route(); } else if (r.json.error !== 'cancelled') toast(recipeErr(r.json));
}

async function modifierDialog(it, mod) {
  const res = await modal((c, close) => {
    const name = h('input', { class: 'input', maxlength: '60', autocomplete: 'off', 'aria-label': 'Название', value: mod?.name ?? '', placeholder: 'Например, Овсяное молоко вместо коровьего' });
    const kind = select('Тип', [['swap', 'Замена'], ['add', 'Добавить']], mod?.kind ?? 'swap');
    const comp = (label, c0) => {
      const sel = h('select', { class: 'input', 'aria-label': label });
      for (const [cat, text] of Object.entries(CAT)) { const g = stockData.items.filter(i => i.category === cat); if (g.length) sel.append(h('optgroup', { label: text }, g.map(i => h('option', { value: `item:${i.id}` }, i.name)))); }
      if (menuData.semis.length) sel.append(h('optgroup', { label: 'Полуфабрикаты' }, menuData.semis.map(x => h('option', { value: `semi:${x.id}` }, x.name))));
      const v = c0 ? `${c0.kind}:${c0.ref}` : ''; if ([...sel.options].some(o => o.value === v)) sel.value = v;
      return sel;
    };
    const from = comp('Заменить', mod?.from), to = comp('На / добавить', mod?.to), qtyIn = numInput('Количество', mod?.qty ?? ''), plus = numInput('Плюс к цене, ₽', mod ? mod.plus : '');
    const fromF = field('Заменить', from), qtyF = field('Количество', qtyIn, 'Для «Добавить»: в единице позиции');
    const sync = () => { fromF.hidden = kind.value !== 'swap'; qtyF.hidden = kind.value !== 'add'; };
    kind.addEventListener('change', sync); sync();
    const parse = (v) => { const [k, id] = v.split(':'); return { kind: k, ref: Number(id) }; };
    const msg = h('div', { role: 'alert' });
    const body = () => ({ name: name.value, kind: kind.value, from: kind.value === 'swap' ? parse(from.value) : undefined, to: parse(to.value), qty: kind.value === 'add' ? toNum(qtyIn) : undefined, plus: toNum(plus) });
    const save = btn('Сохранить добавку', async () => {
      put(msg);
      const r = await api('POST', mod ? `/menu/modifiers/${mod.id}` : `/menu/items/${it.id}/modifiers`, body());
      if (r.status === 200 || r.status === 201) { close(true); return; }
      if (r.json.error !== 'cancelled') put(msg, banner('error', 'alert', recipeErr(r.json)));
    }, 'primary', 'check');
    const archive = mod && btn('В архив', async () => {
      const r = await api('POST', `/menu/modifiers/${mod.id}/archive`, { archived: true });
      if (r.status === 200) close(true); else if (r.json.error !== 'cancelled') put(msg, banner('error', 'alert', recipeErr(r.json)));
    }, 'ghost', 'box');
    add(c, h('h3', { class: 't-h3' }, icon('plus', 'ic--sm'), ` Добавка к «${it.name}»`), h('div', { class: 'stackc' }, field('Название', name), field('Тип', kind), h('div', { class: 'fgrid' }, fromF, field('На / добавить', to)), qtyF, field('Плюс к цене, ₽', plus, 'Целое число рублей')),
      msg, h('div', { class: 'actions' }, save, archive, btn('Отмена', () => close(undefined), 'ghost')));
  });
  if (res) { toast('Добавка сохранена'); route(); }
}

async function semiDialog(sm) {
  let version = sm?.version;
  const initial = (sm?.lines ?? []).map(l => ({ kind: l.kind, ref: l.ref, qty: l.qty }));
  const res = await modal((c, close) => {
    c.classList.add('dlg--wide');
    const name = h('input', { class: 'input', maxlength: '60', autocomplete: 'off', 'aria-label': 'Название', value: sm?.name ?? '' }), unit = select('Единица', Object.entries(UNIT), sm?.unit ?? 'ml'), yieldIn = numInput('Выход партии', sm?.yield ?? '');
    const ed = linesEditor(initial, sm?.id ?? null);
    if (!initial.length) ed.add();
    const msg = h('div', { role: 'alert' });
    const save = btn('Сохранить', async () => {
      put(msg);
      const r = await api('POST', sm ? `/semis/${sm.id}` : '/semis', { ...(sm ? { version } : {}), name: name.value, unit: unit.value, yield: toNum(yieldIn), lines: ed.get() });
      if (r.status === 200 || r.status === 201) { close(true); return; }
      if (r.json.error === 'version-conflict') { const cur = r.json.current; version = cur.version; name.value = cur.name; unit.value = cur.unit; yieldIn.value = String(cur.yield).replace('.', ','); ed.set(cur.lines.map(l => ({ kind: l.kind, ref: l.ref, qty: l.qty }))); }
      if (r.json.error !== 'cancelled') put(msg, banner('error', 'alert', recipeErr(r.json)));
    }, 'primary', 'check');
    add(c, h('h3', { class: 't-h3' }, sm ? `Полуфабрикат: ${sm.name}` : 'Новый полуфабрикат'),
      h('div', { class: 'fgrid' }, field('Название', name), field('Единица', unit, 'Выход считается в ней'), field('Выход партии', yieldIn, 'Сколько получилось из этих продуктов')),
      h('h4', { class: 't-h4' }, 'Состав партии'), ed.el, h('div', { class: 'actions' }, btn('Добавить строку', () => ed.add(), 'secondary', 'plus')),
      msg, h('div', { class: 'actions' }, save, btn('Отмена', () => close(undefined), 'ghost')));
  });
  if (!res) return;
  toast(sm ? 'Сохранено' : 'Полуфабрикат создан');
  await route();
}

async function archiveSemiAsk(sm) {
  if (!(await confirmDialog({ title: `Отправить «${sm.name}» в архив?`, text: 'Полуфабрикат нельзя убрать, пока он в составе живой техкарты или другого полуфабриката.', ok: 'В архив', danger: true }))) return;
  const r = await api('POST', `/semis/${sm.id}/archive`, { archived: true });
  if (r.status === 200) { recSel = null; toast('Полуфабрикат в архиве'); route(); } else if (r.json.error !== 'cancelled') toast(recipeErr(r.json));
}

async function archiveListDialog() {
  const d = await loadMenu(true);
  if (!d) { toast('Не получилось загрузить архив'); return; }
  const back = async (path, label) => {
    const r = await api('POST', path, { archived: false });
    if (r.status === 200) { toast(`${label}: возвращено`); route(); } else if (r.json.error !== 'cancelled') toast(recipeErr(r.json));
  };
  await modal((c, close) => {
    const rows = [
      ...d.items.map(x => h('div', { class: 'tbl__row' }, h('span', { 'data-l': 'Название' }, x.name, muted(`${SECTION[x.section]} · ${x.sizes.map(s => volText(s.volume)).join(', ')}`)), btn('Вернуть', async () => { await back(`/menu/items/${x.id}/archive`, x.name); close(true); }, 'ghost', 'refresh'))),
      ...d.semis.map(x => h('div', { class: 'tbl__row' }, h('span', { 'data-l': 'Название' }, x.name, muted('Полуфабрикат')), btn('Вернуть', async () => { await back(`/semis/${x.id}/archive`, x.name); close(true); }, 'ghost', 'refresh'))),
    ];
    add(c, h('h3', { class: 't-h3' }, 'Архив техкарт'), rows.length ? h('div', { class: 'tbl', style: '--cols:2fr 1fr' }, rows) : h('p', { class: 't-small t-muted' }, 'В архиве пусто.'), h('div', { class: 'actions' }, btn('Закрыть', () => close(undefined), 'ghost')));
  });
}
