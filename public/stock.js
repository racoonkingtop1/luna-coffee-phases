// Кабинет: «Склад» (SPEC 14.8г-а, часть 6а). Скрипт грузится после cabinet.js и пользуется его кирпичиками (h, btn, card, modal, api, toast…).
'use strict';

// Вкладки «Склада» в порядке холста
const STOCK_TABS = [['rest', 'Остатки'], ['deliv', 'Поставки'], ['wo', 'Списание'], ['inv', 'Инвентаризация'], ['prod', 'Производство'], ['items', 'Позиции'], ['sup', 'Поставщики']];
const UNIT = { g: 'г', ml: 'мл', pcs: 'шт' };
const CAT = { liquid: 'Жидкости', food: 'Еда', household: 'Бытовое', other: 'Прочее' };
const REASON = { defect: 'Брак', expired: 'Просрочка', tasting: 'Дегустация', treat: 'Угощение', reward: 'Награда игры', other: 'Другое' };
const LEVEL = { ok: 'Нормально', warn: 'Внимание', crit: 'Критично', idle: 'Не расходуется' };
const MOVE = { receipt: 'Приход', writeoff: 'Списание', opening: 'Начальный остаток', reversal: 'Отмена записи', usage: 'Расход по награде', sale: 'Расход по смене', count: 'Инвентаризация', prod: 'Расход на партию' };

Object.assign(ERR, {
  'name-taken': 'Такое название уже есть', 'bad-name': 'Название: от 2 до 60 знаков', 'bad-category': 'Выберите категорию', 'bad-unit': 'Выберите единицу',
  'bad-pack': 'Объём упаковки: не меньше 1, до трёх знаков после запятой', 'bad-price': 'Цена: не меньше нуля, до двух знаков после запятой', 'bad-loss': 'Потери: целое число от 0 до 90',
  'bad-min': 'Минимум: число не меньше нуля', 'bad-supplier': 'Поставщика нет в справочнике', 'bad-shelf': 'Срок хранения: целое число дней от 0 до 3650', 'bad-week': 'Норма в неделю: число не меньше нуля',
  'version-conflict': 'Позицию уже изменил другой пользователь. Поля обновлены, проверьте и сохраните ещё раз', 'unit-locked': 'Единицу нельзя менять после первого движения',
  'not-empty': 'В архив можно только при нулевом остатке', 'bad-qty': 'Количество: больше нуля, до трёх знаков после запятой', 'bad-item': 'Выберите позицию',
  'no-lines': 'Добавьте хотя бы одну строку', 'dup-item': 'Позиция повторяется в накладной', 'future-date': 'Дата поставки не может быть в будущем', 'bad-expires': 'Срок годности раньше даты поставки',
  'bad-invoice': 'Номер накладной: до 40 знаков', 'bad-reason': 'Причина: до 80 знаков, для списания выберите причину из списка', 'comment-required': 'Для причины «Другое» напишите комментарий',
  'bad-comment': 'Комментарий: до 120 знаков', 'bad-batch': 'Партию можно выбрать только при списании «Просрочка»', 'has-moves': 'Начальный остаток можно ввести только до первого движения',
  'not-reversible': 'Эту запись отменить нельзя', 'use-delivery': 'Приход отменяется вместе со всей поставкой', 'bad-key': 'Не получилось отправить. Обновите страницу',
  'use-inventory': 'Запись инвентаризации отменяется вместе со всем документом', 'use-production': 'Запись партии отменяется вместе со всей партией', 'use-shift': 'Расход по смене отменяется вместе со всей сменой', 'bad-semi': 'Выберите полуфабрикат: у списания он должен вести остаток',
  changed: 'Учёт изменился, пересчитайте расхождения',
});
Object.assign(ACTIONS, {
  'stock-item-create': 'Позиция склада добавлена', 'stock-item-update': 'Позиция склада изменена', 'stock-item-archive': 'Позиция склада в архиве', 'stock-item-restore': 'Позиция склада возвращена',
  'supplier-create': 'Поставщик добавлен', 'supplier-update': 'Поставщик изменён', 'stock-delivery': 'Поставка принята', 'stock-writeoff': 'Списание', 'stock-opening': 'Начальный остаток', 'stock-reverse': 'Запись склада отменена',
  'inventory-apply': 'Инвентаризация применена', 'inventory-reverse': 'Инвентаризация отменена', 'production-add': 'Партия записана', 'production-reverse': 'Партия отменена', 'semi-writeoff': 'Списание полуфабриката',
});

const fmtNum = new Intl.NumberFormat('ru', { maximumFractionDigits: 3 });
const fmtRub = new Intl.NumberFormat('ru', { style: 'currency', currency: 'RUB' });
const fmtPrice = new Intl.NumberFormat('ru', { maximumFractionDigits: 4 });
const qty = (n, u) => `${fmtNum.format(n)} ${UNIT[u] ?? ''}`.trim();
const dayText = (iso) => iso ? iso.split('-').reverse().join('.') : '—';
const lvlTag = (k) => h('span', { class: `lvl lvl--${k === 'idle' ? 'none' : k}` }, LEVEL[k]);
const toNum = (inp) => { const s = inp.value.trim().replace(',', '.'); return s === '' ? null : Number(s); };
const newKey = () => (globalThis.crypto?.randomUUID?.() ?? `k${Date.now()}${Math.random().toString(16).slice(2)}`).slice(0, 64);
const numInput = (label, value, extra = {}) => h('input', { class: 'input', inputmode: 'decimal', autocomplete: 'off', 'aria-label': label, value: value == null ? '' : String(value).replace('.', ','), ...extra });
const select = (label, options, value) => h('select', { class: 'input', 'aria-label': label }, options.map(([v, t]) => h('option', { value: String(v), selected: String(v) === String(value) }, t)));
const hint = (text) => h('p', { class: 'field__hint', role: 'alert' }, text);

let stockData = null, stockCat = '', stockFind = '';

async function loadStock() {
  const r = await api('GET', '/stock');
  if (r.status !== 200) return null;
  stockData = r.json;
  stockLow = r.json.summary.low;
  return stockData;
}
const itemById = (id) => stockData.items.find(i => i.id === id);

// ── Страница ──
async function pageStock(body, sub = 'rest', alive) {
  const tab = STOCK_TABS.some(t => t[0] === sub) ? sub : 'rest';
  const d = await loadStock();
  if (!d) {
    put(body, h('div', { class: 'state state--error' }, icon('alert', 'ic--lg'), h('h2', { class: 't-h2' }, 'Не получилось загрузить'), h('p', { class: 't-small' }, 'Проверьте сеть и повторите'), btn('Повторить', () => route(), 'primary', 'refresh')));
    return { title: 'Склад' };
  }
  const tabs = h('div', { class: 'tabs', role: 'tablist' }, STOCK_TABS.map(([id, t]) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(id === tab), onclick: () => go('stock', id) }, t)));
  const panel = h('div', { class: 'stackc' });
  put(body, tabs, panel);
  await ({ rest: tabRest, deliv: tabDeliveries, wo: tabWriteoffs, inv: tabInventory, prod: tabProduction, items: tabItems, sup: tabSuppliers }[tab])(panel, alive);
  const actions = [btn('Поставка', () => deliveryDialog(), 'primary', 'truck'), btn('Списание', () => writeoffDialog(), 'secondary', 'trash')];
  return { title: 'Склад', actions };
}

function chipsRow(onPick) {
  return h('div', { class: 'chips', role: 'group', 'aria-label': 'Категория' }, [['', 'Все'], ...Object.entries(CAT)].map(([v, t]) =>
    h('button', { type: 'button', class: 'chip chip--select', 'aria-pressed': String(stockCat === v), onclick: () => { stockCat = v; onPick(); } }, t)));
}
function filtered() {
  const q = stockFind.toLowerCase().replace(/ё/g, 'е');
  return stockData.items.filter(i => (!stockCat || i.category === stockCat) && (!q || i.name.toLowerCase().replace(/ё/g, 'е').includes(q)));
}
const emptyStock = () => empty('box', 'Пока ни одной позиции склада', 'Добавьте то, что покупаете: зерно, молоко, сироп, стаканы. Потом введите начальный остаток и принимайте поставки.');

// ── Остатки ──
function tabRest(panel) {
  if (!stockData.items.length) { put(panel, emptyStock(), btn('Добавить позицию', () => itemDialog(null), 'primary', 'plus')); return; }
  const list = h('div', {});
  const q = h('input', { class: 'input', type: 'search', inputmode: 'search', 'aria-label': 'Найти позицию', placeholder: 'Найти позицию', value: stockFind, maxlength: '60' });
  const chips = h('div', {});
  const paint = () => {
    put(chips, chipsRow(paint));
    const rows = filtered();
    if (!rows.length) { put(list, empty('search', 'Ничего не нашли', 'Смените категорию или поисковую фразу.')); return; }
    put(list, h('div', { class: 'tbl', style: '--cols:1.5fr 1fr 1fr 1.4fr 1.1fr' }, h('div', { class: 'tbl__head' }, ['Позиция', 'Остаток', 'Минимум', 'Хватит на', 'Уровень'].map(t => h('span', {}, t))),
      rows.map(i => h('div', { class: `tbl__row is-click ${i.level === 'crit' ? 'is-crit' : i.level === 'warn' ? 'is-warn' : ''}`, role: 'button', tabindex: '0', onclick: () => itemCard(i.id), onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); itemCard(i.id); } } },
        h('span', { 'data-l': 'Позиция' }, i.name, h('span', { class: 'muted' }, CAT[i.category], i.expiry && i.expiry.level !== 'ok' && ` · партия истекает ${dayText(i.expiry.date)}`)),
        h('span', { 'data-l': 'Остаток' }, qty(i.qty, i.unit)), h('span', { 'data-l': 'Минимум' }, qty(i.min, i.unit)),
        h('span', { 'data-l': 'Хватит на' }, i.days == null ? h('span', { class: 'muted' }, i.source === 'few' ? 'мало данных' : 'не расходуется') : h('span', {}, h('span', { class: 'meterc' }, h('span', { class: `meter ${i.level === 'crit' ? 'meter--crit' : i.level === 'warn' ? 'meter--warn' : ''}`, style: `--w:${Math.min(100, i.days / 14 * 100)}%` }, h('i')), `${fmtNum.format(i.days)} дн.`), h('span', { class: 'muted' }, i.source === 'fact' ? 'по факту за 14 дн.' : 'по норме'))),
        h('span', { 'data-l': 'Уровень' }, lvlTag(i.level))))));
  };
  let t = null;
  q.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { stockFind = q.value.trim(); paint(); }, 200); });
  put(panel, field('Поиск', q), chips, list, h('p', { class: 't-small t-muted' }, 'Запас в днях считается по фактическому расходу за 14 дней до вчера, когда смен записано за три дня и больше; до этого по норме расхода в неделю. Остаток может быть отрицательным: так видно, что что-то не записали.'));
  paint();
}

// ── Карточка позиции ──
async function itemCard(id) {
  const r = await api('GET', `/stock/items/${id}`);
  if (r.status !== 200) { toast(errText(r.json)); return; }
  const { item: i, moves } = r.json;
  const hasMoves = moves.length > 0;
  const act = await modal((c, close) => {
    const batches = i.batches.length
      ? h('div', { class: 'tbl', style: '--cols:1fr 1fr 1fr' }, h('div', { class: 'tbl__head' }, ['Пришла', 'Осталось', 'Годен до'].map(t => h('span', {}, t))),
        i.batches.map(b => h('div', { class: 'tbl__row' }, h('span', { 'data-l': 'Пришла' }, dayText(b.day)), h('span', { 'data-l': 'Осталось' }, qty(b.qtyLeft, i.unit)), h('span', { 'data-l': 'Годен до' }, dayText(b.expires)))))
      : h('p', { class: 't-small t-muted' }, 'Партий с остатком нет.');
    const log = moves.length
      ? h('div', { class: 'log' }, moves.map(m => h('div', {}, h('time', {}, dt(m.at)),
        h('span', {}, `${MOVE[m.kind]}: ${m.qty > 0 ? '+' : ''}${fmtNum.format(m.qty)} ${UNIT[i.unit]}`, m.reason && m.kind === 'writeoff' && ` · ${REASON[m.reason]}`, m.flag === 'price-jump' && ' · цена сильно изменилась', m.reversed && ' · отменена', m.login && ` · ${m.login}`, m.rewardCode && ` · Награда ${m.rewardCode}`),
        (m.kind === 'writeoff' || m.kind === 'opening') && !m.reversed && btn('Отменить', () => close({ reverse: m }), 'ghost', null, { class: 'btn btn--ghost btn--sm' }))))
      : h('p', { class: 't-small t-muted' }, 'Движений пока нет.');
    add(c, h('h3', { class: 't-h3' }, i.name),
      h('div', { class: 'sp-between' }, lvlTag(i.level), h('span', { class: 't-small t-muted' }, `${CAT[i.category]} · упаковка ${qty(i.pack, i.unit)} · ${fmtRub.format(i.packPrice)}`)),
      h('div', { class: 'kpis' }, h('div', { class: 'card kpi' }, h('span', { class: 'kpi__l' }, 'Остаток'), h('span', { class: 'kpi__v' }, qty(i.qty, i.unit)), h('span', { class: 'kpi__d' }, i.min ? `минимум ${qty(i.min, i.unit)}` : 'минимум не задан')),
        h('div', { class: 'card kpi' }, h('span', { class: 'kpi__l' }, 'Закупка за ед.'), h('span', { class: 'kpi__v' }, `${fmtPrice.format(i.avgPrice)} ₽`), h('span', { class: 'kpi__d' }, `за 1 ${UNIT[i.unit]}, средняя`))),
      i.qty < 0 && banner('offline', 'alert', 'Остаток отрицательный: что-то списано без прихода. Примите поставку или исправьте запись.'),
      i.expiry && i.expiry.level !== 'ok' && banner('offline', 'clock', `Партия истекает ${dayText(i.expiry.date)}${i.expiry.days < 0 ? ' (срок вышел)' : ` (через ${i.expiry.days} дн.)`}`),
      h('h4', { class: 't-h4' }, 'Партии'), batches, h('h4', { class: 't-h4' }, 'Последние движения'), log,
      h('div', { class: 'actions' }, btn('Списать', () => close({ writeoff: true }), 'primary', 'trash'), !hasMoves && btn('Начальный остаток', () => close({ opening: true }), 'secondary', 'plus'),
        btn('Изменить', () => close({ edit: true }), 'secondary', 'pencil'), btn('Закрыть', () => close(undefined), 'ghost')));
  });
  if (!act) return;
  if (act.writeoff) return writeoffDialog(i.id);
  if (act.opening) return openingDialog(i);
  if (act.edit) return itemDialog(i);
  if (act.reverse) return reverseMoveDialog(act.reverse, i);
}

// ── Позиции: список и форма ──
function tabItems(panel) {
  const archivedBox = h('div', {});
  const items = stockData.items;
  const rows = items.length
    ? h('div', { class: 'tbl', style: '--cols:1.6fr 1fr 1fr 1fr' }, h('div', { class: 'tbl__head' }, ['Название', 'Цена упаковки', 'Закупка за ед.', 'С потерями'].map(t => h('span', {}, t))),
      items.map(i => h('div', { class: 'tbl__row is-click', role: 'button', tabindex: '0', onclick: () => itemDialog(i), onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); itemDialog(i); } } },
        h('span', { 'data-l': 'Название' }, i.name, h('span', { class: 'muted' }, `${CAT[i.category]} · ${qty(i.pack, i.unit)}${i.lossPct ? ` · потери ${i.lossPct} %` : ''}`)),
        h('span', { 'data-l': 'Цена упаковки' }, fmtRub.format(i.packPrice)),
        h('span', { 'data-l': 'Закупка за ед.' }, i.pack ? `${fmtPrice.format(i.packPrice / i.pack)} ₽/${UNIT[i.unit]}` : '—'),
        h('span', { 'data-l': 'С потерями' }, i.pack ? `${fmtPrice.format(i.packPrice / i.pack / (1 - i.lossPct / 100))} ₽/${UNIT[i.unit]}` : '—'))))
    : emptyStock();
  const showArchived = async () => {
    const r = await api('GET', '/stock?archived=1');
    if (r.status !== 200) { toast(errText(r.json)); return; }
    put(archivedBox, r.json.items.length ? h('div', { class: 'tbl', style: '--cols:2fr 1fr' }, r.json.items.map(i => h('div', { class: 'tbl__row' }, h('span', { 'data-l': 'Название' }, i.name),
      btn('Вернуть из архива', async () => { const x = await api('POST', `/stock/items/${i.id}/archive`, { archived: false }); if (x.status === 200) { toast('Позиция возвращена'); route(); } else toast(errText(x.json)); }, 'ghost')))) : h('p', { class: 't-small t-muted' }, 'В архиве пусто.'));
  };
  put(panel, h('div', { class: 'actions' }, btn('Добавить позицию', () => itemDialog(null), 'primary', 'plus'), btn('Архив', showArchived, 'ghost', 'box')), rows, archivedBox,
    h('p', { class: 't-small t-muted' }, 'Цена упаковки — как в накладной. «Закупка за единицу» = цена ÷ объём, «с потерями» — ещё и на норматив потерь. Реальная средняя цена по остатку показана в карточке позиции.'));
}

async function itemDialog(item) {
  const isNew = !item;
  let version = item?.version;
  await modal((c, close) => {
    const f = {
      name: h('input', { class: 'input', maxlength: '60', autocomplete: 'off', 'aria-label': 'Название', value: item?.name ?? '' }),
      category: select('Категория', Object.entries(CAT), item?.category ?? 'liquid'),
      unit: select('Единица', Object.entries(UNIT), item?.unit ?? 'ml'),
      pack: numInput('Объём упаковки', item?.pack ?? ''), packPrice: numInput('Цена упаковки', item?.packPrice ?? ''),
      loss: numInput('Потери, %', item?.lossPct ?? 0), min: numInput('Минимальный остаток', item?.min ?? 0),
      supplier: select('Поставщик', [['', 'Не выбран'], ...stockData.suppliers.filter(s => !s.archived || s.id === item?.supplierId).map(s => [s.id, s.name])], item?.supplierId ?? ''),
      shelf: numInput('Срок хранения, дней', item?.shelfDays ?? ''), week: numInput('Расход в неделю', item?.weekNorm ?? ''),
      minOrder: numInput('Минимальный заказ, упаковок', item?.minOrder ?? 1, { inputmode: 'numeric' }),
    };
    const msg = h('div', { role: 'alert' });
    const save = btn('Сохранить', async () => {
      put(msg);
      const loss = toNum(f.loss);
      const body = {
        name: f.name.value, category: f.category.value, unit: f.unit.value, pack: toNum(f.pack), packPrice: toNum(f.packPrice), lossPct: loss, min: toNum(f.min),
        supplierId: f.supplier.value === '' ? null : Number(f.supplier.value), shelfDays: toNum(f.shelf), weekNorm: toNum(f.week), minOrder: toNum(f.minOrder), ...(isNew ? {} : { version }),
      };
      const r = await api('POST', isNew ? '/stock/items' : `/stock/items/${item.id}`, body);
      if (r.status === 200 || r.status === 201) { close(true); toast(isNew ? 'Позиция добавлена' : r.json.changed ? 'Сохранено' : 'Изменений нет'); route(); return; }
      if (r.json.error === 'version-conflict') { version = r.json.current.version; }
      if (r.json.error !== 'cancelled') put(msg, banner('error', 'alert', errText(r.json)));
    }, 'primary', 'check');
    const archive = !isNew && btn('В архив', async () => {
      const r = await api('POST', `/stock/items/${item.id}/archive`, { archived: true });
      if (r.status === 200) { close(true); toast('Позиция в архиве'); route(); } else put(msg, banner('error', 'alert', recipeErr(r.json)));
    }, 'ghost', 'trash');
    add(c, h('h3', { class: 't-h3' }, isNew ? 'Новая позиция склада' : item.name),
      h('div', { class: 'fgrid' }, field('Название', f.name), field('Категория', f.category, 'Жидкости, еда, бытовое, прочее'), field('Единица', f.unit, isNew ? 'После первого движения не меняется' : 'Менять можно, пока нет движений'),
        field(`Объём упаковки`, f.pack, 'В выбранной единице. Например, 1000 мл'), field('Цена упаковки, ₽', f.packPrice, 'Как в накладной'), field('Потери, %', f.loss, '0–90. Проливы, обрезь, усушка'),
        field('Минимальный остаток', f.min, 'Ниже — позиция «критично»'), field('Срок хранения, дней', f.shelf, 'Необязательно. По нему подставляется «годен до»'), field('Поставщик', f.supplier),
        field('Расход в неделю', f.week, 'Для позиций без техкарт: по ней считается запас в днях'), field('Минимальный заказ, упаковок', f.minOrder, 'Целое число: ящик, коробка. Закупка не предложит меньше')),
      msg, h('div', { class: 'actions' }, save, archive, btn('Отмена', () => close(undefined), 'ghost')));
  });
}

// ── Поставка ──
async function deliveryDialog() {
  if (!stockData.items.length) { toast('Сначала добавьте позиции склада'); go('stock', 'items'); return; }
  const key = newKey();
  await modal((c, close) => {
    c.classList.add('dlg--wide');
    const date = h('input', { class: 'input', type: 'date', 'aria-label': 'Дата поставки', value: new Date().toISOString().slice(0, 10) });
    const supplier = select('Поставщик', [['', 'Не выбран'], ...stockData.suppliers.filter(s => !s.archived).map(s => [s.id, s.name])], '');
    const invoice = h('input', { class: 'input', maxlength: '40', autocomplete: 'off', 'aria-label': 'Номер накладной', placeholder: 'необязательно' });
    const lines = h('div', { class: 'stackc' });
    // Поставка раньше последней инвентаризации: цена пересчитается только для остатка, записанные смены не меняются
    const late = h('div', {});
    const lateCheck = () => { const li = stockData.summary?.lastInventory; put(late, li && date.value && date.value < li && banner('offline', 'clock', `Поставка задним числом: дата ${dayText(date.value)} раньше последней инвентаризации (${dayText(li)}). Цена пересчитается только для остатка, записанные смены не изменятся`)); };
    const total = h('b', {});
    const msg = h('div', { role: 'alert' });
    const rows = [];
    const recalc = () => { let sum = 0; for (const r of rows) { const p = toNum(r.packs), pr = toNum(r.price); if (p > 0 && pr >= 0) sum += Math.round(p * pr * 100) / 100; } total.textContent = fmtRub.format(sum); };
    const addRow = () => {
      const r = { item: select('Позиция', [['', 'Выберите позицию…'], ...stockData.items.map(i => [i.id, i.name])], ''), packs: numInput('Упаковок', ''), price: numInput('Цена упаковки, ₽', ''), expires: h('input', { class: 'input', type: 'date', 'aria-label': 'Годен до' }) };
      const note = h('span', { class: 't-small t-muted' });
      r.item.addEventListener('change', () => {
        const it = itemById(Number(r.item.value));
        if (it) { if (!r.price.value) r.price.value = String(it.packPrice).replace('.', ','); note.textContent = `1 уп. = ${qty(it.pack, it.unit)}`; if (it.shelfDays != null && !r.expires.value) { const d = new Date(date.value || Date.now()); d.setUTCDate(d.getUTCDate() + it.shelfDays); r.expires.value = d.toISOString().slice(0, 10); } } else note.textContent = '';
        recalc();
      });
      for (const k of ['packs', 'price']) r[k].addEventListener('input', recalc);
      r.box = h('div', { class: 'card stackc' }, h('div', { class: 'fgrid' }, field('Позиция', r.item, note), field('Упаковок', r.packs), field('Цена упаковки, ₽', r.price), field('Годен до', r.expires)),
        btn('Убрать строку', () => { rows.splice(rows.indexOf(r), 1); r.box.remove(); recalc(); }, 'ghost', 'trash', { class: 'btn btn--ghost btn--sm' }));
      rows.push(r); lines.append(r.box);
    };
    addRow();
    date.addEventListener('input', lateCheck); lateCheck();
    const send = btn('Принять поставку', async () => {
      put(msg);
      const body = { date: date.value, supplierId: supplier.value === '' ? null : Number(supplier.value), invoice: invoice.value, key,
        lines: rows.map(r => ({ item: Number(r.item.value) || null, packs: toNum(r.packs), price: toNum(r.price), expires: r.expires.value || null })) };
      send.disabled = true;
      const r = await api('POST', '/stock/delivery', body);
      send.disabled = false;
      if (r.status === 200 || r.status === 201) { close({ id: r.json.id, jumps: r.json.lines.filter(l => l.jump).map(l => itemById(l.item)?.name).filter(Boolean) }); return; }
      if (r.status === 0) { put(msg, banner('offline', 'alert', 'Нет сети. Поставка не отправлена. Нажмите «Принять поставку» ещё раз: повтор безопасен, второй раз она не запишется')); return; }
      if (r.json.error !== 'cancelled') put(msg, banner('error', 'alert', errText(r.json)));
    }, 'primary', 'check');
    add(c, h('h3', { class: 't-h3' }, icon('truck', 'ic--sm'), ' Принять поставку'),
      h('div', { class: 'fgrid' }, field('Дата поставки', date, 'Не позже сегодня'), field('Поставщик', supplier), field('Номер накладной', invoice)),
      late, lines, btn('Добавить строку', addRow, 'secondary', 'plus'),
      h('div', { class: 'sp-between' }, h('span', {}, 'Итого по накладной'), total), msg, h('div', { class: 'actions' }, send, btn('Отмена', () => close(undefined), 'ghost')),
      h('p', { class: 't-small t-muted' }, 'Новая закупочная цена = (остаток × старая + приход × новая) ÷ (остаток + приход). Если остаток нуль или в минусе, берётся цена прихода.'));
  }).then(async (res) => {
    if (!res) return;
    await route();
    toast(res.jumps.length ? `Поставка принята. Цена сильно изменилась: ${res.jumps.join(', ')}` : 'Поставка принята', { label: 'Отменить', run: () => reverseDeliveryDialog({ id: res.id }) });
  });
}

async function reverseDeliveryDialog(d) {
  const why = await askText({ title: 'Отменить поставку?', text: 'Остатки вернутся к прежним. Если часть уже списана, остаток уйдёт в минус. Поставка останется в журнале с пометкой «отменена».', label: 'Причина (по желанию)', ok: 'Отменить поставку', minLen: 0, maxLen: 80 });
  if (why === undefined) return;
  const r = await api('POST', `/stock/deliveries/${d.id}/reverse`, { why });
  if (r.status === 200) { toast(r.json.negative.length ? 'Поставка отменена, у части позиций остаток в минусе' : 'Поставка отменена'); route(); } else if (r.json.error !== 'cancelled') toast(errText(r.json));
}

// ── Списание и начальный остаток ──
async function writeoffDialog(itemId = null) {
  if (!stockData.items.length) { toast('Сначала добавьте позиции склада'); go('stock', 'items'); return; }
  const key = newKey();
  const res = await modal((c, close) => {
    const item = select('Что списываем', [['', 'Выберите позицию…'], ...stockData.items.map(i => [i.id, i.name])], itemId ?? '');
    const amount = numInput('Количество', '');
    const unit = h('select', { class: 'input', 'aria-label': 'Единица количества' });
    const reason = select('Причина', Object.entries(REASON), 'defect');
    const batch = h('select', { class: 'input', 'aria-label': 'Партия' });
    const batchBox = h('div', { hidden: true }, field('Партия', batch, 'Если не выбрать, спишется самая старая'));
    const comment = h('input', { class: 'input', maxlength: '120', autocomplete: 'off', 'aria-label': 'Комментарий' });
    const msg = h('div', { role: 'alert' });
    let cur = null;
    const refresh = async () => {
      cur = itemById(Number(item.value));
      put(unit); if (cur) { unit.append(h('option', { value: '1' }, UNIT[cur.unit]), cur.pack > 1 && h('option', { value: String(cur.pack) }, `упак. (${qty(cur.pack, cur.unit)})`)); }
      put(batch, h('option', { value: '' }, 'Самая старая'));
      if (cur && reason.value === 'expired') {
        const r = await api('GET', `/stock/items/${cur.id}`);
        if (r.status === 200) for (const b of r.json.item.batches) batch.append(h('option', { value: String(b.id) }, `от ${dayText(b.day)} · ${qty(b.qtyLeft, cur.unit)} · годен до ${dayText(b.expires)}`));
      }
      batchBox.hidden = reason.value !== 'expired';
    };
    item.addEventListener('change', refresh); reason.addEventListener('change', refresh);
    refresh();
    const send = btn('Списать', async () => {
      put(msg);
      const n = toNum(amount);
      const body = { item: Number(item.value) || null, qty: n == null ? null : Math.round(n * Number(unit.value || 1) * 1000) / 1000, reason: reason.value, comment: comment.value, key, ...(reason.value === 'expired' && batch.value ? { batch: Number(batch.value) } : {}) };
      send.disabled = true;
      const r = await api('POST', '/stock/writeoff', body);
      send.disabled = false;
      if (r.status === 200 || r.status === 201) { close({ id: r.json.id, negative: r.json.negative, name: cur?.name }); return; }
      if (r.status === 0) { put(msg, banner('offline', 'alert', 'Нет сети. Списание не отправлено. Нажмите «Списать» ещё раз: повтор безопасен')); return; }
      if (r.json.error !== 'cancelled') put(msg, banner('error', 'alert', errText(r.json)));
    }, 'primary', 'trash');
    add(c, h('h3', { class: 't-h3' }, icon('trash', 'ic--sm'), ' Списание'),
      h('div', { class: 'fgrid' }, field('Что списываем', item), field('Количество', h('div', { class: 'inunit' }, amount, unit)), field('Причина', reason), field('Комментарий', comment, 'Для «Другое» обязателен')), batchBox,
      msg, h('div', { class: 'actions' }, send, btn('Отмена', () => close(undefined), 'ghost')),
      h('p', { class: 't-small t-muted' }, 'Остаток может уйти в минус: запись всё равно сохранится, позиция подсветится. Стоимость списания — по средней закупочной цене.'));
  });
  if (!res) return;
  await route();
  toast(res.negative ? `Списано: ${res.name}. Остаток в минусе` : `Списано: ${res.name}`, { label: 'Отменить', run: () => reverseMoveDialog({ id: res.id }, null) });
}

async function openingDialog(item) {
  const key = newKey();
  const res = await modal((c, close) => {
    const amount = numInput('Количество', ''), price = numInput('Цена за единицу', item.packPrice && item.pack ? Math.round(item.packPrice / item.pack * 10000) / 10000 : '');
    const expires = h('input', { class: 'input', type: 'date', 'aria-label': 'Годен до' });
    const msg = h('div', { role: 'alert' });
    const send = btn('Записать', async () => {
      put(msg);
      const r = await api('POST', '/stock/opening', { item: item.id, qty: toNum(amount), price: toNum(price), expires: expires.value || null, key });
      if (r.status === 200 || r.status === 201) { close(true); return; }
      if (r.json.error !== 'cancelled') put(msg, banner('error', 'alert', errText(r.json)));
    }, 'primary', 'check');
    add(c, h('h3', { class: 't-h3' }, `Начальный остаток: ${item.name}`),
      h('p', { class: 't-small t-muted' }, 'Разовая запись: сколько сейчас на складе и по какой цене за единицу. Её можно ввести, пока по позиции нет других движений. Потом остаток исправит инвентаризация.'),
      h('div', { class: 'fgrid' }, field(`Количество, ${UNIT[item.unit]}`, amount), field(`Цена за 1 ${UNIT[item.unit]}, ₽`, price, 'До четырёх знаков после запятой'), field('Годен до', expires, 'Необязательно')),
      msg, h('div', { class: 'actions' }, send, btn('Отмена', () => close(undefined), 'ghost')));
  });
  if (res) { toast('Начальный остаток записан'); route(); }
}

async function reverseMoveDialog(m, item) {
  const why = await askText({ title: 'Отменить запись?', text: item ? `${MOVE[m.kind]} ${fmtNum.format(Math.abs(m.qty))} ${UNIT[item.unit]} будет погашено обратной записью. Сама запись останется в журнале.` : 'Запись будет погашена обратной записью и останется в журнале.', label: 'Причина (по желанию)', ok: 'Отменить запись', minLen: 0, maxLen: 80 });
  if (why === undefined) return;
  const r = await api('POST', `/stock/moves/${m.id}/reverse`, { why });
  if (r.status === 200) { toast('Запись отменена'); route(); } else if (r.json.error !== 'cancelled') toast(errText(r.json));
}

// ── Поставки ──
async function tabDeliveries(panel) {
  const r = await api('GET', '/stock/deliveries');
  if (r.status !== 200) { put(panel, banner('warning', 'alert', errText(r.json)), btn('Повторить', () => route(), 'primary', 'refresh')); return; }
  if (!r.json.items.length) { put(panel, empty('truck', 'Поставок пока нет', 'Принятые накладные появятся здесь.'), btn('Принять поставку', () => deliveryDialog(), 'primary', 'truck')); return; }
  put(panel, h('div', { class: 'tbl', style: '--cols:.8fr 1.4fr 1fr .6fr 1fr 1fr' }, h('div', { class: 'tbl__head' }, ['Дата', 'Поставщик', 'Накладная', 'Строк', 'Сумма', ''].map(t => h('span', {}, t))),
    r.json.items.map(d => h('div', { class: 'tbl__row' }, h('span', { 'data-l': 'Дата' }, dayText(d.day)), h('span', { 'data-l': 'Поставщик' }, d.supplier ?? '—', d.reversed && h('span', { class: 'muted' }, 'отменена')),
      h('span', { 'data-l': 'Накладная' }, d.invoice ?? '—'), h('span', { 'data-l': 'Строк' }, String(d.lines)), h('span', { 'data-l': 'Сумма' }, fmtRub.format(d.total)),
      d.reversed ? h('span', { class: 'badge badge--soft' }, 'отменена') : btn('Отменить', () => reverseDeliveryDialog(d), 'ghost')))));
}

// ── Списание ──
async function tabWriteoffs(panel) {
  const r = await api('GET', '/stock/moves?kind=writeoff&limit=50');
  if (r.status !== 200) { put(panel, banner('warning', 'alert', errText(r.json)), btn('Повторить', () => route(), 'primary', 'refresh')); return; }
  if (!r.json.items.length) { put(panel, empty('trash', 'Списаний пока нет', 'Брак, просрочка, дегустация и угощение появятся здесь.'), btn('Списать', () => writeoffDialog(), 'primary', 'trash')); return; }
  put(panel, h('div', { class: 'tbl', style: '--cols:.8fr 1.5fr 1fr 1.2fr 1fr 1fr' }, h('div', { class: 'tbl__head' }, ['Дата', 'Позиция', 'Количество', 'Причина', 'Кто', ''].map(t => h('span', {}, t))),
    r.json.items.map(m => { const u = itemById(m.item)?.unit; return h('div', { class: 'tbl__row' }, h('span', { 'data-l': 'Дата' }, dt(m.at)), h('span', { 'data-l': 'Позиция' }, m.itemName),
      h('span', { 'data-l': 'Количество' }, qty(Math.abs(m.qty), u)), h('span', { 'data-l': 'Причина' }, REASON[m.reason] ?? '—', m.comment && h('span', { class: 'muted' }, m.comment)), h('span', { 'data-l': 'Кто' }, m.login ?? '—'),
      m.reversed ? h('span', { class: 'badge badge--soft' }, 'отменено') : btn('Отменить', () => reverseMoveDialog(m, itemById(m.item)), 'ghost')); })));
}

// ── Поставщики ──
function tabSuppliers(panel) {
  const list = stockData.suppliers;
  const addIt = async () => {
    const v = await askText({ title: 'Новый поставщик', label: 'Название', ok: 'Добавить', minLen: 2, maxLen: 60, hint: 'Название: от 2 до 60 знаков' });
    if (v === undefined) return;
    const r = await api('POST', '/stock/suppliers', { name: v });
    if (r.status === 201) { toast('Поставщик добавлен'); route(); } else if (r.json.error !== 'cancelled') toast(errText(r.json));
  };
  const rename = async (s) => {
    const v = await askText({ title: `Переименовать: ${s.name}`, label: 'Название', ok: 'Сохранить', minLen: 2, maxLen: 60, hint: 'Название: от 2 до 60 знаков' });
    if (v === undefined) return;
    const r = await api('POST', `/stock/suppliers/${s.id}`, { name: v });
    if (r.status === 200) { toast('Сохранено'); route(); } else if (r.json.error !== 'cancelled') toast(errText(r.json));
  };
  const archive = async (s) => {
    const r = await api('POST', `/stock/suppliers/${s.id}/archive`, { archived: !s.archived });
    if (r.status === 200) { toast(s.archived ? 'Поставщик возвращён' : 'Поставщик в архиве'); route(); } else toast(errText(r.json));
  };
  put(panel, h('div', { class: 'actions' }, btn('Добавить поставщика', addIt, 'primary', 'plus')),
    list.length
      ? h('div', { class: 'tbl', style: '--cols:1fr auto' }, list.map(s => h('div', { class: 'tbl__row' }, h('span', { 'data-l': 'Название' }, s.name, s.archived && h('span', { class: 'muted' }, 'в архиве')),
        h('span', { 'data-l': '', class: 'act act--wide' }, h('span', { class: 'row-act' }, btn('Переименовать', () => rename(s), 'ghost', 'pencil'), btn(s.archived ? 'Вернуть' : 'В архив', () => archive(s), 'ghost', s.archived ? 'refresh' : 'trash'))))))
      : empty('truck', 'Поставщиков пока нет', 'Добавьте тех, у кого покупаете: их можно выбрать в позиции и в накладной.'),
    h('p', { class: 't-small t-muted' }, 'Поставщик из архива не показывается в списках, но остаётся в старых накладных.'));
}

// ── Инвентаризация вслепую (SPEC 14.8г-г, 6г1) ──
// Шаг 1: вводят факт, учёт скрыт. Шаг 2: «Показать расхождения» (ничего не пишет). Шаг 3: «Применить факт…» со словом подтверждения.
const INV_DRAFT = 'luna.inv.draft';
const readDraft = () => { try { return JSON.parse(localStorage.getItem(INV_DRAFT)) ?? {}; } catch { return {}; } };
const saveDraft = (facts) => { try { Object.keys(facts).length ? localStorage.setItem(INV_DRAFT, JSON.stringify(facts)) : localStorage.removeItem(INV_DRAFT); } catch { /* черновик не обязателен */ } };
const signed = (n, u) => `${n > 0 ? '+' : '−'}${qty(Math.abs(n), u)}`;

async function tabInventory(panel) {
  if (!stockData.items.length) { put(panel, emptyStock(), btn('Добавить позицию', () => itemDialog(null), 'primary', 'plus')); return; }
  const facts = readDraft();                 // { id: 'текст поля' }
  let shown = null, sendBtn = null;          // shown — результат расчёта: после него учёт виден, ввод закрыт
  const area = h('div', { class: 'stackc' }), journal = h('div', {});
  const date = h('input', { class: 'input', type: 'date', 'aria-label': 'Дата инвентаризации', max: new Date().toISOString().slice(0, 10) });
  const lines = () => stockData.items.map(i => ({ item: i.id, fact: (facts[i.id] ?? '').trim() === '' ? null : Number(String(facts[i.id]).replace(',', '.')) })).filter(l => l.fact !== null);
  const body = () => ({ date: date.value || undefined, lines: lines() });

  const paint = () => {
    const rows = filtered(), q = (id) => shown?.rows.find(r => r.item === id);
    const counted = lines().length;
    const send = sendBtn = btn('Показать расхождения', calc, 'primary', 'check', { disabled: !counted || !!shown });
    const apply = shown && btn('Применить факт…', applyIt, 'primary', 'check');
    const edit = shown && btn('Изменить факт', () => { shown = null; paint(); }, 'ghost');
    put(area,
      banner('info', 'info', shown ? 'Проверьте расхождения. После применения остаток станет равен факту. Позиции без факта не изменятся.' : 'Считайте «вслепую»: учётные остатки скрыты. Пустое поле — не считали, остаток не изменится; ноль — посчитали, ничего нет.'),
      h('div', { class: 'fgrid' }, field('Дата', date, 'По умолчанию сегодня'), field('Поиск', searchBox())),
      h('div', {}, chipsRow(paint)),
      rows.length ? h('div', { class: 'tbl', style: '--cols:1.4fr 1.2fr 1fr 1.2fr' }, h('div', { class: 'tbl__head' }, ['Позиция', 'Факт', 'По учёту', 'Расхождение'].map(t => h('span', {}, t))),
        rows.map(i => { const r = q(i.id); return h('div', { class: `tbl__row ${r?.big ? 'is-warn' : ''}` },
          h('span', { 'data-l': 'Позиция' }, i.name, h('span', { class: 'muted' }, CAT[i.category])),
          h('span', { 'data-l': 'Факт' }, h('span', { class: 'inunit' }, factInput(i), h('span', {}, UNIT[i.unit]))),
          h('span', { 'data-l': 'По учёту' }, r ? qty(r.book, i.unit) : h('span', { class: 'muted' }, shown ? 'не считали' : 'скрыт')),
          h('span', { 'data-l': 'Расхождение' }, !r ? h('span', { class: 'muted' }, shown ? 'не считали' : '—') : r.diff === 0 ? h('span', { class: 'muted' }, 'нет')
            : h('span', {}, h('b', { style: `color:var(--${r.diff < 0 ? 'danger' : 'success'})` }, signed(r.diff, i.unit)), h('span', { class: 'muted' }, `${r.diff < 0 ? 'недостача' : 'излишек'} ${fmtRub.format(Math.abs(r.value))}${r.noPrice ? ' · цены нет' : ''}`)))); })) : empty('search', 'Ничего не нашли', 'Смените категорию или поисковую фразу.'),
      shown && h('p', { class: 't-body' }, `Итого ${shown.net < 0 ? 'недостача' : 'излишек'} (сверх норматива потерь): `, h('b', {}, fmtRub.format(Math.abs(shown.net))), ` · посчитано позиций: ${shown.n}`),
      h('div', { class: 'actions' }, shown ? [apply, edit] : [send], counted > 0 && !shown && btn('Очистить', () => { for (const k of Object.keys(facts)) delete facts[k]; saveDraft(facts); paint(); }, 'ghost')),
      h('p', { class: 't-small t-muted' }, 'Расхождение оценено по закупочной цене без потерь. Недостача спишется с самых старых партий, излишек станет новой партией. Черновик хранится на этом устройстве.'));
  };
  function searchBox() {
    const q = h('input', { class: 'input', type: 'search', inputmode: 'search', 'aria-label': 'Найти позицию', placeholder: 'Найти позицию', value: stockFind, maxlength: '60' });
    let t = null; q.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { stockFind = q.value.trim(); paint(); }, 250); });
    return q;
  }
  function factInput(i) {
    const inp = numInput(`Факт: ${i.name}`, facts[i.id] ?? '', { placeholder: 'не считали', disabled: !!shown });
    inp.addEventListener('input', () => { facts[i.id] = inp.value; saveDraft(Object.fromEntries(Object.entries(facts).filter(([, v]) => String(v).trim() !== ''))); });
    inp.addEventListener('input', () => { if (sendBtn) sendBtn.disabled = !lines().length; });   // без перерисовки: фокус остаётся в поле
    return inp;
  }
  async function calc() {
    const r = await api('POST', '/stock/inventory/preview', body());
    if (r.status === 200) { shown = r.json; paint(); return; }
    if (r.json.error === 'no-lines') { toast('Нечего применять: ни одной позиции не посчитано'); return; }
    if (r.status === 0) { toast('Не удалось посчитать. Нет сети, повторите'); return; }
    toast(errText(r.json));
  }
  async function applyIt() {
    const ok = await confirmDialog({ title: 'Применить факт?', word: 'ПРИМЕНИТЬ', ok: 'Применить факт', danger: true,
      text: `Остатки посчитанных позиций (${shown.n}) станут равны факту. Недостача сверх норматива потерь: ${fmtRub.format(shown.short)}. Излишек: ${fmtRub.format(shown.over)}. Итог: ${shown.net < 0 ? 'недостача' : 'излишек'} ${fmtRub.format(Math.abs(shown.net))}. Позиции без факта не изменятся.` });
    if (!ok) return;
    const expect = Object.fromEntries(shown.rows.map(r => [r.item, r.book]));
    const r = await api('POST', '/stock/inventory', { ...body(), expect, key: invKey });
    if (r.status === 200 || r.status === 201) {
      for (const k of Object.keys(facts)) delete facts[k];
      saveDraft(facts); invKey = newKey();
      await route();
      toast(`Инвентаризация записана: ${r.json.net < 0 ? 'недостача' : 'излишек'} ${fmtRub.format(Math.abs(r.json.net))}`, { label: 'Отменить', run: () => reverseInventoryDialog(r.json.id) });
      return;
    }
    if (r.json?.error === 'changed') { shown = r.json.preview; paint(); toast('Пока вы считали, учёт изменился. Расхождения пересчитаны: проверьте и подтвердите ещё раз'); return; }
    if (r.status === 0) { toast('Нет сети. Инвентаризация не записана: повтор безопасен'); return; }
    if (r.json.error !== 'cancelled') toast(errText(r.json));
  }
  let invKey = newKey();
  paint();
  put(panel, area, journal);
  const j = await api('GET', '/stock/inventory');
  if (j.status === 200 && j.json.items.length) {
    put(journal, h('h3', { class: 't-h3' }, 'Прошлые инвентаризации'), h('div', { class: 'tbl', style: '--cols:.8fr .6fr 1fr 1fr 1fr' }, h('div', { class: 'tbl__head' }, ['Дата', 'Позиций', 'Недостача', 'Излишек', ''].map(t => h('span', {}, t))),
      j.json.items.map(i => h('div', { class: 'tbl__row' }, h('span', { 'data-l': 'Дата' }, dayText(i.day), i.login && h('span', { class: 'muted' }, i.login)), h('span', { 'data-l': 'Позиций' }, String(i.n)),
        h('span', { 'data-l': 'Недостача' }, fmtRub.format(i.short)), h('span', { 'data-l': 'Излишек' }, fmtRub.format(i.over)),
        i.reversed ? h('span', { class: 'badge badge--soft' }, 'отменена') : btn('Отменить', () => reverseInventoryDialog(i.id), 'ghost')))));
  }
}

async function reverseInventoryDialog(id) {
  const why = await askText({ title: 'Отменить инвентаризацию?', text: 'Все её записи будут погашены обратными: остатки вернутся к значениям до неё. Если после неё позиции расходовались, остаток может уйти в минус. Документ останется в журнале с пометкой «отменена».', label: 'Причина (по желанию)', ok: 'Отменить инвентаризацию', minLen: 0, maxLen: 80 });
  if (why === undefined) return;
  const r = await api('POST', `/stock/inventory/${id}/reverse`, { why });
  if (r.status === 200) { toast(r.json.negative ? 'Инвентаризация отменена, у части позиций остаток в минусе' : 'Инвентаризация отменена'); route(); } else if (r.json.error !== 'cancelled') toast(errText(r.json));
}

// ── Производство: партия полуфабриката (SPEC 14.8г-г, 6г1) ──
async function tabProduction(panel) {
  const r = await api('GET', '/stock/production');
  if (r.status !== 200) { put(panel, banner('warning', 'alert', errText(r.json)), btn('Повторить', () => route(), 'primary', 'refresh')); return; }
  const { semis, items } = r.json;
  if (!semis.length) { put(panel, empty('box', 'Полуфабрикатов пока нет', 'Опишите сироп или заготовку в «Меню и техкарты → Техкарты → Полуфабрикаты»: состав и выход партии. Потом здесь можно записывать партии.')); return; }
  const key = newKey();
  const semi = select('Полуфабрикат', semis.map(s => [s.id, s.name]), semis[0].id);
  const amount = numInput('Получено', ''), comment = h('input', { class: 'input', maxlength: '120', autocomplete: 'off', 'aria-label': 'Комментарий' });
  const date = h('input', { class: 'input', type: 'date', 'aria-label': 'Дата партии', max: new Date().toISOString().slice(0, 10) });
  const unitBox = h('span', {}), hintBox = h('span', { class: 'field__hint' }), msg = h('div', { role: 'alert' });
  const cur = () => semis.find(s => s.id === Number(semi.value));
  const sync = () => { const s = cur(); put(unitBox, UNIT[s.unit]); amount.placeholder = fmtNum.format(s.yield); put(hintBox, `Пусто — по выходу техкарты: ${fmtNum.format(s.yield)} ${UNIT[s.unit]}. Сырьё спишется пропорционально.`); };
  semi.addEventListener('change', sync); sync();
  const send = btn('Записать партию', async () => {
    put(msg);
    const s = cur(), n = toNum(amount);
    send.disabled = true;
    const res = await api('POST', '/stock/production', { semi: s.id, qty: n, date: date.value || undefined, comment: comment.value, key });
    send.disabled = false;
    if (res.status === 200 || res.status === 201) {
      const w = [res.json.missing.length && `не хватает цен: ${res.json.missing.join(', ')}`, res.json.negative.length && `остаток в минусе: ${res.json.negative.join(', ')}`].filter(Boolean).join('; ');
      await route();
      toast(`Партия записана: ${s.name}${w ? '. Внимание: ' + w : ''}`, { label: 'Отменить', run: () => reverseProductionDialog(res.json.id) });
      return;
    }
    if (res.status === 0) { put(msg, banner('offline', 'alert', 'Нет сети. Партия не отправлена. Нажмите «Записать партию» ещё раз: повтор безопасен')); return; }
    if (res.json.error !== 'cancelled') put(msg, banner('error', 'alert', errText(res.json)));
  }, 'primary', 'check');
  put(panel,
    card('Партия', h('div', { class: 'stackc' }, h('div', { class: 'fgrid' }, field('Полуфабрикат', semi), field('Получено', h('div', { class: 'inunit' }, amount, unitBox), null), field('Дата', date, 'По умолчанию сегодня'), field('Комментарий', comment, 'Необязательно')), hintBox, msg, h('div', { class: 'actions' }, send))),
    h('h3', { class: 't-h3' }, 'Полуфабрикаты'),
    h('div', { class: 'tbl', style: '--cols:1.4fr 1.2fr 1fr 1fr' }, h('div', { class: 'tbl__head' }, ['Название', 'Остаток', 'Цена единицы', ''].map(t => h('span', {}, t))),
      semis.map(s => h('div', { class: `tbl__row ${s.tracked && s.qty < 0 ? 'is-crit' : ''}` }, h('span', { 'data-l': 'Название' }, s.name, h('span', { class: 'muted' }, `выход ${fmtNum.format(s.yield)} ${UNIT[s.unit]}`)),
        h('span', { 'data-l': 'Остаток' }, s.tracked ? qty(s.qty, s.unit) : h('span', { class: 'muted' }, 'не ведётся: напитки берут сырьё')),
        h('span', { 'data-l': 'Цена единицы' }, s.unitCost == null ? h('span', { class: 'muted' }, s.tracked ? 'не хватает цен' : '—') : `${fmtPrice.format(s.unitCost)} ₽/${UNIT[s.unit]}`),
        s.tracked ? btn('Списать', () => semiWriteoffDialog(s), 'ghost', 'trash') : h('span', {})))),
    items.length ? [h('h3', { class: 't-h3' }, 'Партии'), h('div', { class: 'tbl', style: '--cols:.8fr 1.4fr 1fr 1fr 1fr' }, h('div', { class: 'tbl__head' }, ['Дата', 'Полуфабрикат', 'Получено', 'Себестоимость', ''].map(t => h('span', {}, t))),
      items.map(p => h('div', { class: 'tbl__row' }, h('span', { 'data-l': 'Дата' }, dayText(p.day), p.login && h('span', { class: 'muted' }, p.login)), h('span', { 'data-l': 'Полуфабрикат' }, p.name, p.comment && h('span', { class: 'muted' }, p.comment)),
        h('span', { 'data-l': 'Получено' }, qty(p.qty, p.unit)), h('span', { 'data-l': 'Себестоимость' }, p.cost == null ? h('span', { class: 'muted' }, `не хватает цен: ${p.missing.join(', ')}`) : fmtRub.format(p.cost)),
        p.reversed ? h('span', { class: 'badge badge--soft' }, 'отменена') : btn('Отменить', () => reverseProductionDialog(p.id), 'ghost')))),
    ] : null,
    h('p', { class: 't-small t-muted' }, 'После первой партии остаток полуфабриката ведётся, а напитки берут его с остатка, не трогая сырьё. До первой партии напитки раскрываются до сырья. Остаток может уйти в минус: так видно, что партию забыли записать.'));
}

async function reverseProductionDialog(id) {
  const why = await askText({ title: 'Отменить партию?', text: 'Сырьё вернётся на склад, остаток полуфабриката уменьшится. Если он уже расходовался, остаток уйдёт в минус. Партия останется в журнале с пометкой «отменена».', label: 'Причина (по желанию)', ok: 'Отменить партию', minLen: 0, maxLen: 80 });
  if (why === undefined) return;
  const r = await api('POST', `/stock/production/${id}/reverse`, { why });
  if (r.status === 200) { toast(r.json.negative ? 'Партия отменена, остаток полуфабриката в минусе' : 'Партия отменена'); route(); } else if (r.json.error !== 'cancelled') toast(errText(r.json));
}

async function semiWriteoffDialog(s) {
  const key = newKey();
  const res = await modal((c, close) => {
    const amount = numInput('Количество', ''), reason = select('Причина', Object.entries(REASON), 'defect'), comment = h('input', { class: 'input', maxlength: '120', autocomplete: 'off', 'aria-label': 'Комментарий' });
    const msg = h('div', { role: 'alert' });
    const send = btn('Списать', async () => {
      put(msg);
      const r = await api('POST', '/stock/semi-writeoff', { semi: s.id, qty: toNum(amount), reason: reason.value, comment: comment.value, key });
      if (r.status === 200 || r.status === 201) { close(r.json); return; }
      if (r.status === 0) { put(msg, banner('offline', 'alert', 'Нет сети. Списание не отправлено. Нажмите «Списать» ещё раз: повтор безопасен')); return; }
      if (r.json.error !== 'cancelled') put(msg, banner('error', 'alert', errText(r.json)));
    }, 'primary', 'trash');
    add(c, h('h3', { class: 't-h3' }, icon('trash', 'ic--sm'), ` Списание: ${s.name}`), h('div', { class: 'fgrid' }, field(`Количество, ${UNIT[s.unit]}`, amount, `Остаток ${qty(s.qty, s.unit)}`), field('Причина', reason), field('Комментарий', comment, 'Для «Другое» обязателен')),
      msg, h('div', { class: 'actions' }, send, btn('Отмена', () => close(undefined), 'ghost')),
      h('p', { class: 't-small t-muted' }, 'Стоимость списания — по цене последней партии. Остаток может уйти в минус.'));
  });
  if (res) { toast(res.negative ? `Списано: ${s.name}. Остаток в минусе` : `Списано: ${s.name}`); route(); }
}
