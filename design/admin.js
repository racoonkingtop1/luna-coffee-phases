/* Кабинет владельца, «Стойка» бариста и калькулятор: данные и сборка экранов холста.
   Правила расчёта: docs/SPEC-etap1.md, раздел 13.4. Все числа на экранах считаются здесь из одних данных,
   поэтому остатки, цены и уровни совпадают между разделами. Деньги в рублях для читаемости макета (в сервисе — копейки). */
(function () {
  const $ = (s, r) => (r || document).querySelector(s);
  const f = (n, d = 2) => n.toLocaleString('ru-RU', { minimumFractionDigits: d, maximumFractionDigits: d });
  const rub = n => f(n) + ' ₽';
  const q = (n, d) => f(n, d == null ? (Number.isInteger(n) ? 0 : 1) : d);
  const ic = (n, c) => `<svg class="ic ${c || ''}" aria-hidden="true"><use href="#i-${n}"/></svg>`;
  const SET = { target: 30, crit: 45, cover: 7, delivery: 1 };

  // ── Данные ──
  const CATS = ['Жидкости', 'Еда', 'Бытовое', 'Прочее'];
  // cat — категория склада; week — норма расхода в неделю для позиций, которых нет в техкартах (салфетки, моющее, лента)
  const ING = [
    { id: 'bean', cat: 'Еда', n: 'Зерно эспрессо', u: 'г', pack: 1000, pu: 'пачка 1 кг', price: 1450, loss: 2, min: 3000, stock: 4200, sup: 'Обжарщик «Ястреб»', shelf: 60 },
    { id: 'milk', cat: 'Жидкости', n: 'Молоко 3,2 %', u: 'мл', pack: 1000, pu: 'пакет 1 л', price: 98, loss: 3, min: 12000, stock: 52000, sup: 'Молочный двор', shelf: 7 },
    { id: 'oat', cat: 'Жидкости', n: 'Овсяное молоко', u: 'мл', pack: 1000, pu: 'пакет 1 л', price: 210, loss: 3, min: 4000, stock: 14000, sup: 'Молочный двор', shelf: 90 },
    { id: 'van', cat: 'Жидкости', n: 'Сироп «Ваниль»', u: 'мл', pack: 1000, pu: 'бутылка 1 л', price: 640, loss: 1, min: 500, stock: 3400, sup: 'Сиропы Урала', shelf: 365 },
    { id: 'car', cat: 'Жидкости', n: 'Сироп «Карамель»', u: 'мл', pack: 1000, pu: 'бутылка 1 л', price: 640, loss: 1, min: 500, stock: 1800, sup: 'Сиропы Урала', shelf: 365 },
    { id: 'wat', cat: 'Жидкости', n: 'Вода питьевая', u: 'мл', pack: 19000, pu: 'бутыль 19 л', price: 190, loss: 0, min: 38000, stock: 76000, sup: 'Родник', shelf: 30, week: 70000 },
    { id: 'coc', cat: 'Еда', n: 'Какао-порошок', u: 'г', pack: 1000, pu: 'пакет 1 кг', price: 980, loss: 1, min: 500, stock: 1500, sup: 'Сладкий опт', shelf: 180 },
    { id: 'mat', cat: 'Еда', n: 'Матча', u: 'г', pack: 100, pu: 'банка 100 г', price: 1200, loss: 2, min: 200, stock: 300, sup: 'Чайный дом', shelf: 120 },
    { id: 'tea', cat: 'Еда', n: 'Чай чёрный листовой', u: 'г', pack: 500, pu: 'пачка 500 г', price: 650, loss: 1, min: 300, stock: 700, sup: 'Чайный дом', shelf: 365 },
    { id: 'sug', cat: 'Еда', n: 'Сахар', u: 'г', pack: 5000, pu: 'мешок 5 кг', price: 350, loss: 0, min: 3000, stock: 9000, sup: 'Сладкий опт', shelf: 540, week: 6000 },
    { id: 'c30', cat: 'Бытовое', n: 'Стакан 300 мл', u: 'шт', pack: 100, pu: 'упаковка 100 шт', price: 780, loss: 0, min: 200, stock: 400, sup: 'Упаковка-Про', shelf: 0 },
    { id: 'c40', cat: 'Бытовое', n: 'Стакан 400 мл', u: 'шт', pack: 100, pu: 'упаковка 100 шт', price: 940, loss: 0, min: 200, stock: 150, sup: 'Упаковка-Про', shelf: 0 },
    { id: 'lid', cat: 'Бытовое', n: 'Крышка', u: 'шт', pack: 100, pu: 'упаковка 100 шт', price: 360, loss: 0, min: 200, stock: 150, sup: 'Упаковка-Про', shelf: 0 },
    { id: 'nap', cat: 'Бытовое', n: 'Салфетки', u: 'шт', pack: 1000, pu: 'пачка 1000 шт', price: 220, loss: 0, min: 1000, stock: 3000, sup: 'Упаковка-Про', shelf: 0 },
    { id: 'det', cat: 'Бытовое', n: 'Моющее средство', u: 'мл', pack: 5000, pu: 'канистра 5 л', price: 480, loss: 0, min: 2000, stock: 3500, sup: 'Чистый дом', shelf: 365, week: 900 },
    { id: 'bag', cat: 'Бытовое', n: 'Пакеты для мусора 60 л', u: 'шт', pack: 50, pu: 'рулон 50 шт', price: 260, loss: 0, min: 20, stock: 35, sup: 'Чистый дом', shelf: 0, week: 21 },
    { id: 'tape', cat: 'Прочее', n: 'Чековая лента', u: 'шт', pack: 20, pu: 'коробка 20 рулонов', price: 700, loss: 0, min: 6, stock: 9, sup: 'Канцторг', shelf: 0, week: 3 },
  ];
  // Размер — объём готового напитка: 300 или 400 мл. vol: null — позиция без объёма (эспрессо, чай заварником), считается порцией.
  const REC = [
    { id: 'ame3', n: 'Американо', cat: 'Кофе', vol: 300, price: 160, sales: 12, items: [['bean', 18], ['c30', 1], ['lid', 1]] },
    { id: 'ame4', n: 'Американо', cat: 'Кофе', vol: 400, price: 190, sales: 6, items: [['bean', 22], ['c40', 1], ['lid', 1]] },
    { id: 'cap3', n: 'Капучино', cat: 'Кофе', vol: 300, price: 220, sales: 16, items: [['bean', 18], ['milk', 180], ['c30', 1], ['lid', 1]] },
    { id: 'cap4', n: 'Капучино', cat: 'Кофе', vol: 400, price: 260, sales: 8, items: [['bean', 22], ['milk', 250], ['c40', 1], ['lid', 1]] },
    { id: 'lat3', n: 'Латте', cat: 'Кофе', vol: 300, price: 240, sales: 8, items: [['bean', 18], ['milk', 220], ['c30', 1], ['lid', 1]] },
    { id: 'lat4', n: 'Латте', cat: 'Кофе', vol: 400, price: 280, sales: 12, items: [['bean', 22], ['milk', 300], ['c40', 1], ['lid', 1]] },
    { id: 'raf3', n: 'Раф ванильный', cat: 'Авторские', vol: 300, price: 300, sales: 10, items: [['bean', 18], ['milk', 200], ['van', 20], ['c30', 1], ['lid', 1]] },
    { id: 'cac3', n: 'Какао', cat: 'Не кофе', vol: 300, price: 200, sales: 6, items: [['coc', 20], ['milk', 220], ['c30', 1], ['lid', 1]] },
    { id: 'mat3', n: 'Матча-латте', cat: 'Не кофе', vol: 300, price: 230, sales: 5, items: [['mat', 6], ['milk', 220], ['c30', 1], ['lid', 1]] },
    { id: 'esp', n: 'Эспрессо', cat: 'Кофе', vol: null, price: 120, sales: 8, items: [['bean', 18]] },
    { id: 'tea', n: 'Чай чёрный (чайник)', cat: 'Не кофе', vol: null, price: 180, sales: 4, items: [['tea', 4], ['nap', 2]] },
  ];
  const vl = r => r.vol ? r.vol + ' мл' : 'без объёма';
  const sizesOf = r => REC.filter(x => x.n === r.n);
  const MOD = { id: 'oat', n: 'Овсяное молоко вместо коровьего', base: 'lat4', swap: ['milk', 'oat'], plus: 40, sales: 8 };
  const REWARD_ID = 'cap3', REWARDS_DAY = 6;
  const ig = id => ING.find(i => i.id === id), rc = id => REC.find(r => r.id === id);
  const P = i => i.price / i.pack;                 // закупка за единицу, без потерь
  const E = i => P(i) / (1 - i.loss / 100);        // себестоимость единицы, с нормативом потерь
  const cost = r => r.items.reduce((s, [id, qty]) => s + qty * E(ig(id)), 0);
  const modCost = () => { const b = rc(MOD.base), qty = b.items.find(x => x[0] === MOD.swap[0])[1]; return qty * (E(ig(MOD.swap[1])) - E(ig(MOD.swap[0]))); };
  const perDay = i => {
    let raw = REC.reduce((s, r) => s + (r.sales + (r.id === REWARD_ID ? REWARDS_DAY : 0)) * (r.items.find(x => x[0] === i.id) || [0, 0])[1], 0);
    const qm = rc(MOD.base).items.find(x => x[0] === MOD.swap[0])[1];
    if (i.id === MOD.swap[0]) raw -= MOD.sales * qm; if (i.id === MOD.swap[1]) raw += MOD.sales * qm;
    return (raw + (i.week || 0) / 7) / (1 - i.loss / 100);
  };
  const days = i => perDay(i) > 0 ? i.stock / perDay(i) : null;
  const lvl = i => { const d = days(i); if (i.stock < i.min) return 'crit'; if (d == null) return 'none'; return d < 3 ? 'crit' : d < SET.cover ? 'warn' : 'ok'; };
  const LV = { ok: 'Нормально', warn: 'Внимание', crit: 'Критично', none: 'Не расходуется' };
  const share = (r, p) => p > 0 ? cost(r) / p * 100 : null;
  const sh = s => s == null ? 'none' : s > SET.crit ? 'crit' : s > SET.target ? 'warn' : 'ok';
  const need = i => { const raw = perDay(i) * (SET.cover + SET.delivery) - i.stock; const mn = Math.max(0, i.min - i.stock); const n = Math.max(raw, mn); return n > 0 ? Math.ceil(n / i.pack) : 0; };
  const price = {}; REC.forEach(r => price[r.id] = r.price);
  const wShare = () => { const t = REC.reduce((s, r) => s + r.sales * price[r.id], 0), c = REC.reduce((s, r) => s + r.sales * cost(r), 0); return c / t * 100; };
  const WEEK = 7.5;   // сумма недельных коэффициентов (пн–вс)

  // ── Меню навигации (одно место, подставляется во все экраны) ──
  const NAV = [
    ['Работа', [['counter', 'qr', 'Стойка'], ['overview', 'home', 'Обзор'], ['game', 'moon', 'Игра']]],
    ['Калькулятор', [['ing', 'box', 'Позиции'], ['rec', 'book', 'Техкарты'], ['menu', 'tag', 'Меню и цены'], ['stock', 'chart', 'Остатки'], ['deliv', 'truck', 'Поставки'], ['shift', 'cup', 'Смена'], ['wo', 'trash', 'Списание'], ['inv', 'clip', 'Инвентаризация'], ['buy', 'cart', 'Закупка'], ['rep', 'chart2', 'Отчёты']]],
    ['Система', [['sys', 'cog', 'Настройки'], ['log', 'log', 'Журнал']]],
  ];
  const TABS = [['counter', 'qr', 'Стойка'], ['overview', 'home', 'Обзор'], ['stock', 'box', 'Склад'], ['shift', 'cup', 'Смена'], ['more', 'menu', 'Ещё']];
  const tabOf = id => ({ counter: 'counter', overview: 'overview', game: 'more', stock: 'stock', deliv: 'stock', wo: 'stock', inv: 'stock', ing: 'stock', shift: 'shift' }[id] || 'more');
  const inRec = i => REC.some(r => r.items.some(x => x[0] === i.id));
  const crit = ING.filter(i => lvl(i) === 'crit').length;
  const side = active => `<aside class="adm__side" aria-label="Разделы кабинета"><div class="adm__brand">${ic('moon')}Кабинет</div>` +
    NAV.map(([g, items]) => `<div class="adm__grp">${g}</div>` + items.map(([id, i, t]) => `<button type="button" class="adm__nav" ${id === active ? 'aria-current="page"' : ''}>${ic(i)}${t}${id === 'stock' && crit ? `<span class="badge badge--danger">${crit}</span>` : ''}</button>`).join('')).join('') + `</aside>`;
  const tabs = active => `<nav class="adm__tabs" aria-label="Разделы">${TABS.map(([id, i, t]) => `<button type="button" class="adm__tab" ${id === tabOf(active) ? 'aria-current="page"' : ''}>${ic(i)}<span>${t}</span>${id === 'stock' && crit ? `<span class="badge badge--danger">${crit}</span>` : ''}</button>`).join('')}</nav>`;

  // ── Кирпичики ──
  const btn = (t, c = 'secondary', i, extra = '', sz = 'md') => `<button type="button" class="btn btn--${c} btn--${sz}" ${extra}>${i ? ic(i) : ''}${t}</button>`;
  const bigbtn = (t, c = 'primary', i, extra = '') => `<button type="button" class="btn btn--${c} btn--lg" ${extra}>${i ? ic(i) : ''}${t}</button>`;
  const banner = (c, i, t) => `<div class="banner banner--${c}" style="border-radius:var(--r-md)">${ic(i)}<span>${t}</span></div>`;
  const lv = k => `<span class="lvl lvl--${k}">${LV[k]}</span>`;
  const sw = (t, on, dis) => `<label class="switch"><input type="checkbox" ${on ? 'checked' : ''} ${dis ? 'disabled' : ''}><span class="switch__track"></span>${t}</label>`;
  const card = (h, body, act, cls = '') => `<section class="card stackc ${cls}"><div class="cardh"><h3>${h}</h3>${act || ''}</div>${body}</section>`;
  const tag = (t, c = '') => `<span class="badge badge--${c || 'soft'}">${t}</span>`;
  const desk = (body, what) => `<div class="deskonly">${body}</div><div class="desknote">${ic('info')}<div><b>${what || 'Этот раздел'} открывается на компьютере</b><p class="t-small t-muted">Здесь много связанных полей или широкие таблицы, на телефоне их легко испортить. Откройте кабинет на компьютере или планшете.</p></div></div>`;
  // Поля
  const lab = (l, inner, hint, cls = '') => `<label class="field ${cls}"><span class="field__label">${l}</span>${inner}${hint ? `<span class="field__hint">${hint}</span>` : ''}</label>`;
  const txt = (l, v, hint, o = {}) => lab(l, `<input class="input" value="${v}" ${o.ph ? `placeholder="${o.ph}"` : ''} ${o.dis ? 'disabled' : ''} ${o.extra || ''}>`, hint, o.cls || '');
  const num = (l, v, u, hint, o = {}) => lab(l, `<span class="inunit"><input class="input" value="${v}" inputmode="${o.mode || 'decimal'}" ${o.extra || ''}><span>${u}</span></span>`, hint, o.cls || '');
  const money = (l, v, hint, o = {}) => num(l, v, '₽', hint, o);
  const step = (l, v, u, hint, o = {}) => lab(l, `<span class="stepin"><button type="button" aria-label="Меньше">−</button><input class="input" value="${v}" inputmode="numeric" aria-label="${l}"><button type="button" aria-label="Больше">+</button>${u ? `<span class="stepin__u">${u}</span>` : ''}</span>`, hint, o.cls || '');
  const sel = (l, opts, on, hint) => lab(l, `<select class="input" aria-label="${l}">${opts.map((o, i) => `<option ${i === on ? 'selected' : ''}>${o}</option>`).join('')}</select>`, hint);
  const date = (l, v, hint) => lab(l, `<input class="input" type="date" value="${v}" aria-label="${l}">`, hint);
  const search = (l, v) => lab(l, `<span class="inunit"><input class="input" type="search" value="${v}" inputmode="search"><span>${ic('search', 'ic--sm')}</span></span>`);
  const tablist = (items, on, o = {}) => `<div class="tabs" role="tablist" ${o.attr || ''}>${items.map((t, i) => `<button type="button" role="tab" aria-selected="${i === on}" ${o.keys ? `data-v="${o.keys[i]}"` : ''}>${t}</button>`).join('')}${o.add ? `<button type="button" class="tabs__add">${ic('plus')}${o.add}</button>` : ''}</div>`;
  const catTabs = () => tablist(['Все', ...CATS].map((c, i) => `${c} <span class="tabs__n">${i ? ING.filter(x => x.cat === c).length : ING.length}</span>`), 0, { attr: 'data-catf', keys: ['', ...CATS] });
  const seg = (items, on) => `<div class="seg" role="group" style="max-width:100%;overflow-x:auto">${items.map((t, i) => `<button type="button" aria-pressed="${i === on}">${t}</button>`).join('')}</div>`;
  const chips = (items, on, keys) => `<div class="chips">${items.map((t, i) => `<button type="button" class="chip chip--select" aria-pressed="${on.includes(i)}" ${keys ? `data-v="${keys[i]}"` : ''}>${t}</button>`).join('')}</div>`;
  const slots = (n, filled) => `<div class="code-slots" aria-hidden="true">${Array.from({ length: n }, (_, i) => `<div class="code-slot ${i < filled ? 'is-filled' : i === filled ? 'is-active' : ''}">${i < filled ? '•' : ''}</div>`).join('')}</div>`;
  const kebab = (open, items) => { const I = items || [['Скрыть ник'], ['Сбросить ник…'], ['sep'], ['Заблокировать…', 'danger']];
    return `<span class="kebab"><button type="button" class="btn btn--ghost btn--icon btn--sm" aria-label="Действия" aria-haspopup="menu" aria-expanded="false" data-menu>${ic('more')}</button><span class="menu pop" role="menu" hidden ${open ? 'data-open-init' : ''}>${I.map(([t, k]) => t === 'sep' ? '<i class="pop__sep"></i>' : `<button type="button" role="menuitem" class="pop__item ${k === 'danger' ? 'is-danger' : ''}">${t}</button>`).join('')}</span></span>`; };
  const pager = (a, b, total) => `<div class="pager"><span class="t-small t-muted">${a}–${b} из ${total || b}</span><span class="actions">${btn('Назад', 'ghost', '', 'disabled')}${btn('Дальше', 'secondary', '', total > b ? '' : 'disabled')}</span></div>`;
  const tbl = (cols, heads, rows, o = {}) => `<div class="tbl" style="--cols:${cols}"><div class="tbl__head">${heads.map((h, i) => `<span class="${(o.right || []).includes(i) ? 'r' : ''}">${(o.sort || []).includes(i) ? `<button type="button" class="sorth" aria-label="Сортировать: ${h}">${h}${ic('chev', 'ic--sm')}</button>` : h}</span>`).join('')}</div>${rows.length ? '' : `<div class="tbl__empty">${o.empty || 'Ничего не найдено'}</div>`}${rows.map(r => `<div class="tbl__row ${r.cls || ''}" ${r.a || ''}>${r.c.map((c, i) => `<span data-l="${heads[i]}" class="${(o.right || []).includes(i) ? 'r' : ''} ${heads[i] === '' ? 'act' : ''}">${c}</span>`).join('')}</div>`).join('')}${o.foot ? `<div class="tbl__foot">${o.foot}</div>` : ''}</div>`;
  const kpi = (l, v, d, cls) => `<div class="card kpi"><span class="kpi__l">${l}</span><span class="kpi__v">${v}</span><span class="kpi__d ${cls || ''}">${d || ''}</span></div>`;
  const dialog = html => `<div class="overlay overlay--center"><div class="scrim"></div><div class="card" role="dialog" aria-modal="true">${html}</div></div>`;
  const sheet = html => `<div class="overlay"><div class="scrim"></div><div class="sheet" role="dialog" aria-modal="true">${html}</div></div>`;
  const toast = (t, act) => `<div class="adm-toast" role="status">${ic('check', 'ic--sm')}<span>${t}</span>${act ? `<button type="button" class="btn btn--ghost btn--sm">${act}</button>` : ''}</div>`;
  const frame = (active, title, actions, body, o = {}) => `<div class="adm adm--touch-${o.touch ? 1 : 0} ${o.fill ? 'adm--fill' : ''}" style="--h:${o.h || 560}px">${o.overlay || ''}<div class="adm__in">${side(active)}<main class="adm__main"><header class="adm__head"><h2 class="t-h2">${title}</h2><div class="actions">${actions || ''}</div></header>${o.desk ? desk(body, o.desk === true ? '' : o.desk) : body}</main>${tabs(active)}${o.toast || ''}</div></div>`;

  // ── Часовой пояс: выпадающий список с поиском (живой), список из базы IANA браузера ──
  const tzList = () => {
    const ids = typeof Intl.supportedValuesOf === 'function' ? Intl.supportedValuesOf('timeZone') : ['Europe/Kaliningrad', 'Europe/Moscow', 'Europe/Samara', 'Asia/Yekaterinburg', 'Asia/Omsk', 'Asia/Novosibirsk', 'Asia/Krasnoyarsk', 'Asia/Irkutsk', 'Asia/Yakutsk', 'Asia/Vladivostok', 'Asia/Magadan', 'Asia/Kamchatka'];
    const RU_NAMES = { 'Europe/Kaliningrad': 'Калининград', 'Europe/Moscow': 'Москва', 'Europe/Samara': 'Самара', 'Europe/Volgograd': 'Волгоград', 'Europe/Kirov': 'Киров', 'Europe/Saratov': 'Саратов', 'Europe/Ulyanovsk': 'Ульяновск', 'Europe/Astrakhan': 'Астрахань', 'Asia/Yekaterinburg': 'Екатеринбург', 'Asia/Omsk': 'Омск', 'Asia/Novosibirsk': 'Новосибирск', 'Asia/Krasnoyarsk': 'Красноярск', 'Asia/Irkutsk': 'Иркутск', 'Asia/Yakutsk': 'Якутск', 'Asia/Vladivostok': 'Владивосток', 'Asia/Magadan': 'Магадан', 'Asia/Kamchatka': 'Петропавловск-Камчатский', 'Asia/Sakhalin': 'Южно-Сахалинск', 'Asia/Chita': 'Чита', 'Asia/Tomsk': 'Томск', 'Asia/Barnaul': 'Барнаул' };
    const list = ids.map(id => {
      let off = '', name = id.split('/').pop().replace(/_/g, ' ');
      try { const p = new Intl.DateTimeFormat('ru', { timeZone: id, timeZoneName: 'shortOffset' }).formatToParts(new Date()); off = (p.find(x => x.type === 'timeZoneName') || {}).value || ''; const g = new Intl.DateTimeFormat('ru', { timeZone: id, timeZoneName: 'longGeneric' }).formatToParts(new Date()).find(x => x.type === 'timeZoneName'); if (g && !/^GMT|^UTC/.test(g.value)) name = g.value.replace(/,?\s*(стандартное|летнее|зимнее)\s+время/i, ''); } catch (e) { }
      if (RU_NAMES[id]) name = RU_NAMES[id];
      return { id, name, off: off.replace('GMT', 'UTC'), key: (id + ' ' + name + ' ' + off).toLowerCase() };
    });
    const seen = {}; list.forEach(z => { seen[z.name] = (seen[z.name] || 0) + 1; });
    list.forEach(z => { if (seen[z.name] > 1) { const tail = z.id.split('/').pop().replace(/_/g, ' '); z.name += ' (' + tail + ')'; z.key += ' ' + tail.toLowerCase(); } });
    return list;
  };
  const nowAt = id => { try { return new Intl.DateTimeFormat('ru', { timeZone: id, hour: '2-digit', minute: '2-digit' }).format(new Date()); } catch (e) { return ''; } };
  let tzN = 0;
  const tzCombo = (open, query) => { const n = ++tzN; return `<div class="field combo" data-tz ${open ? `data-open-init="${query || ''}"` : ''}><span class="field__label" id="tzl${n}">Часовой пояс</span>
    <span class="inunit"><input class="input" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="tzb${n}" aria-labelledby="tzl${n}" data-tz-input placeholder="Город или смещение: +5" autocomplete="off" spellcheck="false"><span><button type="button" class="btn btn--ghost btn--icon btn--sm" tabindex="-1" aria-label="Открыть список" data-tz-toggle>${ic('chev')}</button></span></span>
    <div class="combo__list pop" role="listbox" id="tzb${n}" data-tz-list hidden></div>
    <span class="field__hint" data-tz-hint></span></div>`; };
  const RU_TZ = /^(Europe\/(Kaliningrad|Moscow|Samara|Volgograd|Kirov|Saratov|Ulyanovsk|Astrakhan)|Asia\/(Yekaterinburg|Omsk|Novosibirsk|Krasnoyarsk|Irkutsk|Yakutsk|Vladivostok|Magadan|Kamchatka|Sakhalin|Chita|Tomsk|Barnaul))$/;
  const tzFind = (all, qv) => { const qq = (qv || '').toLowerCase().replace(/^utc|^gmt/, '').trim();
    const hit = qq ? all.filter(z => z.key.includes(qq) || z.off.toLowerCase().replace('utc', '').includes(qq)) : all.filter(z => RU_TZ.test(z.id));
    const ru = hit.filter(z => RU_TZ.test(z.id)), rest = qq ? hit.filter(z => !RU_TZ.test(z.id)).slice(0, 30) : [];
    return { ru, rest }; };

  // Всплывающие списки и меню рисуются поверх экрана: их переносят в корень кабинета, чтобы таблицы и карточки их не обрезали
  const pops = new Set();
  const ro = typeof ResizeObserver === 'function' ? new ResizeObserver(() => pops.forEach(p => placePop(p))) : null;
  function placePop(p) {
    const host = p.host, hr = host.getBoundingClientRect(), ar = p.anchor.getBoundingClientRect(); if (!hr.width || !ar.width) return;
    const el = p.el; el.style.position = 'absolute'; if (p.wide) el.style.minWidth = ar.width + 'px';
    const w = el.offsetWidth, h = el.offsetHeight, bx = host.clientLeft, by = host.clientTop;
    let left = p.right ? ar.right - hr.left - bx - w : ar.left - hr.left - bx; left = Math.max(8, Math.min(left, hr.width - 2 * bx - w - 8));
    let top = ar.bottom - hr.top - by + 4; if (top + h > hr.height - 8 && ar.top - hr.top - by - h - 4 > 8) top = ar.top - hr.top - by - h - 4;
    el.style.left = left + 'px'; el.style.top = top + 'px';
  }
  function openPop(el, anchor, o = {}) { const host = anchor.closest('.adm') || document.body; if (el.parentNode !== host) host.appendChild(el); el.hidden = false; let p = [...pops].find(x => x.el === el); if (!p) { p = { el, host }; pops.add(p); if (ro) ro.observe(host); } Object.assign(p, { anchor }, o); placePop(p); return p; }
  function closePop(el) { el.hidden = true; [...pops].forEach(p => { if (p.el === el) pops.delete(p); }); }
  function closeMenus(except) { document.querySelectorAll('.menu:not([hidden])').forEach(m => { if (m !== except) { closePop(m); const b = m._btn; if (b) b.setAttribute('aria-expanded', 'false'); } }); }
  function toggleMenu(b, force) { const m = b._menu || (b._menu = b.parentElement.querySelector('.menu')); m._btn = b; const on = force == null ? m.hidden : force; closeMenus(m); if (on) { openPop(m, b, { right: true }); b.setAttribute('aria-expanded', 'true'); } else { closePop(m); b.setAttribute('aria-expanded', 'false'); } }

  function initTz(box) {
    const inp = box.querySelector('[data-tz-input]'), list = box.querySelector('[data-tz-list]'), hint = box.querySelector('[data-tz-hint]'), tg = box.querySelector('[data-tz-toggle]');
    const all = (initTz.all = initTz.all || tzList()), find = id => all.find(z => z.id === id) || all[0];
    let cur = 'Asia/Yekaterinburg', act = -1, opened = false, flat = [];
    const setHint = changed => { hint.textContent = changed ? `Выбрано: ${find(cur).name}, ${find(cur).off}. Там сейчас ${nowAt(cur)}. Границы игровых дней сдвинутся, сохранение попросит подтверждения.` : `Сейчас там ${nowAt(cur)}, ${find(cur).off}. Список из браузера, интернет не нужен.`; };
    const render = qv => {
      const { ru, rest } = tzFind(all, qv); flat = [...ru, ...rest];
      const row = (z, i) => `<button type="button" role="option" class="pop__item" id="${list.id}-${i}" data-tz-pick="${z.id}" aria-selected="${z.id === cur}"><span><b>${z.name}</b><small>${z.id}</small></span><span class="t-num">${z.off} · ${nowAt(z.id)}</span></button>`;
      list.innerHTML = flat.length ? (ru.length ? `<div class="pop__grp">Россия</div>${ru.map((z, i) => row(z, i)).join('')}` : '') + (rest.length ? `<div class="pop__grp">Весь мир</div>${rest.map((z, i) => row(z, ru.length + i)).join('')}` : '') + (!qv ? '<div class="pop__grp pop__grp--hint">Других зон нет в этом списке: начните вводить город или «+3»</div>' : '') : `<div class="combo__empty">Ничего не найдено. Попробуйте город или смещение, например «+5».</div>`;
      act = Math.max(0, flat.findIndex(z => z.id === cur)); mark();
    };
    const mark = () => { list.querySelectorAll('[role=option]').forEach((o, i) => o.classList.toggle('is-hover', i === act)); const a = list.querySelector('.is-hover'); if (a) { inp.setAttribute('aria-activedescendant', a.id); a.scrollIntoView({ block: 'nearest' }); } };
    const show = qv => { opened = true; render(qv); inp.setAttribute('aria-expanded', 'true'); openPop(list, inp.closest('.inunit'), { wide: true }); mark(); };
    const hide = restore => { opened = false; closePop(list); inp.setAttribute('aria-expanded', 'false'); inp.removeAttribute('aria-activedescendant'); if (restore !== false) inp.value = find(cur).name; };
    const pick = id => { cur = id; inp.value = find(cur).name; hide(false); setHint(true); };
    inp.value = find(cur).name; setHint(false);
    inp.addEventListener('focus', () => { inp.select(); show(''); });
    inp.addEventListener('input', () => show(inp.value));
    inp.addEventListener('keydown', e => {
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); if (!opened) return show(''); act = (act + (e.key === 'ArrowDown' ? 1 : -1) + flat.length) % Math.max(flat.length, 1); mark(); }
      else if (e.key === 'Enter' && opened && flat[act]) { e.preventDefault(); pick(flat[act].id); }
      else if (e.key === 'Escape' && opened) { e.preventDefault(); hide(); }
      else if (e.key === 'Tab' && opened) hide();
    });
    tg.addEventListener('mousedown', e => { e.preventDefault(); if (opened) hide(); else { inp.focus(); show(''); } });
    list.addEventListener('mousedown', e => { const b = e.target.closest('[data-tz-pick]'); if (b) { e.preventDefault(); pick(b.dataset.tzPick); } });
    document.addEventListener('mousedown', e => { if (opened && !box.contains(e.target) && !list.contains(e.target)) hide(); });
    if (box.hasAttribute('data-open-init')) { inp.value = box.getAttribute('data-open-init') || inp.value; show(inp.value); }
  }
  function wrapSelects(root) { (root || document).querySelectorAll('select.input').forEach(el => { if (el.parentNode.classList.contains('select')) return; const w = document.createElement('span'); w.className = 'select'; el.parentNode.insertBefore(w, el); w.appendChild(el); w.insertAdjacentHTML('beforeend', ic('chev')); }); }

  // ── Вход и безопасность ──
  const loginCard = st => {
    const wrong = st === 'wrong', block = st === 'block', exp = st === 'exp';
    return `<div class="adm adm--bare sky" style="--h:450px"><div class="adm__in"><div class="card card--glass stackc" style="width:min(100%,340px);position:relative">
      <div class="sp-between"><span class="t-h3">${ic('moon')} Кабинет</span><span class="tag">${ic('lock', 'ic--sm')}вход</span></div>
      ${exp ? banner('info', 'clock', 'Сессия закончилась. Войдите снова, введённое сохранено') : ''}
      ${block ? banner('offline', 'lock', 'Слишком много попыток. Через <b class="t-num">14:32</b>') : ''}
      ${txt('Логин', st === 'empty' ? '' : 'kirovgrad-luna', '', { cls: wrong ? 'is-error' : '', dis: block, extra: 'autocomplete="username"' })}
      ${lab('Пароль', `<span class="inunit"><input class="input" type="password" value="${st === 'empty' ? '' : '••••••••••'}" ${block ? 'disabled' : ''} ${wrong ? 'aria-invalid="true"' : ''} autocomplete="current-password"><span><button type="button" class="btn btn--ghost btn--icon btn--sm" aria-label="Показать пароль">${ic('eye-off', 'ic--sm')}</button></span></span>`, wrong ? `${ic('alert', 'ic--sm')}Логин или пароль не подошли. Осталось попыток: 3` : (st === 'caps' ? `${ic('alert', 'ic--sm')}Включён Caps Lock` : ''), wrong ? 'is-error' : '')}
      <button type="button" class="btn btn--primary btn--block" ${block ? 'disabled' : ''}>Войти</button>
      <button type="button" class="btn btn--ghost btn--block">Забыли пароль?</button></div></div></div>`;
  };
  const recoverCard = () => `<div class="adm adm--bare sky" style="--h:430px"><div class="adm__in"><div class="card card--glass stackc" style="width:min(100%,340px)"><h3 class="t-h3">Восстановление пароля</h3><p class="t-small t-muted">Мы отправим одноразовую ссылку в Telegram владельца. Она действует 15 минут. После смены пароля все сессии закроются.</p><button type="button" class="btn btn--primary btn--block">Отправить ссылку</button><p class="t-small t-muted">Нет доступа к Telegram? Напишите разработчику: владельца проверят вне кабинета.</p></div></div></div>`;
  const reauth = () => `<div class="adm adm--bare" style="--h:430px;position:relative"><div class="adm__in" style="opacity:.4;pointer-events:none"><div class="card" style="width:min(100%,340px)">Смена PIN бариста</div></div>${dialog(`<h3 class="t-h3">${ic('lock', 'ic--sm')} Введите пароль</h3><p class="t-small t-muted" style="margin:var(--sp-3) 0">Для этого действия нужен пароль: прошло больше 5 минут. После ввода действие продолжится.</p>${lab('Пароль', '<input class="input" type="password" value="••••••" autocomplete="current-password">')}<div class="actions" style="margin-top:var(--sp-3)">${btn('Подтвердить', 'primary', 'check')}${btn('Отмена', 'ghost')}</div>`)}</div>`;
  const sessionsPage = () => frame('sys', 'Безопасность', btn('Выйти на всех устройствах', 'danger', 'lock'), `<div class="split2 split2--even">${card('Сессии кабинета', tbl('1.4fr 1fr', ['Устройство', ''], [['Этот телефон · Chrome', 'сейчас'], ['Ноутбук · Firefox', '2 ч назад']].map((r, i) => ({ c: [`${r[0]}<span class="muted">${r[1]}</span>`, i ? btn('Закрыть', 'secondary') : tag('текущая', 'success')] }))))}
    ${card('Смена пароля', `${lab('Новый пароль', '<input class="input" type="password" autocomplete="new-password">', 'Не короче 12 знаков. Менеджер паролей поможет.')}${lab('Ещё раз', '<input class="input" type="password" autocomplete="new-password">')}<div class="actions">${btn('Сменить пароль', 'primary', 'lock', 'disabled')}</div>`)}</div>
    ${card('Устройства «Стойки»', tbl('1.2fr 1fr 1fr', ['Бариста', 'Устройство', ''], [['Аня', 'Планшет у кассы · 14:02'], ['Игорь', 'Телефон · вчера']].map(r => ({ c: [r[0], r[1], btn('Закрыть сессию', 'secondary')] }))))}`, { h: 560, desk: 'Безопасность' });

  // ── Обзор ──
  const overview = (o = {}) => frame('overview', 'Обзор', '', `
    <div class="kpis">
      ${kpi('Визиты сегодня', '47', '↑ 8 к вчерашнему', 'is-up')}
      ${kpi('Активные игроки', '212', 'был визит за 14 дней', '')}
      <div class="card kpi"><span class="kpi__l">Награды сегодня</span><span class="kpi__v">6 <small>из 15</small></span><div class="meter meter--acc" style="--w:40%"><i></i></div><span class="kpi__d">2 ждут на «Стойке»</span></div>
      ${kpi('Доля себестоимости', f(wShare(), 1) + ' <small>%</small>', 'цель ' + SET.target + ' %, по продажам', wShare() > SET.target ? 'is-down' : 'is-up')}
    </div>
    <div class="split2">
      ${card('Требует внимания', `<div class="todo">
        ${ING.filter(i => lvl(i) === 'crit').map(i => `<div>${ic('alert', 'ic--sm')}<span><b>${i.n}</b>: ${i.stock < i.min ? 'ниже минимума' : 'хватит на ' + q(days(i), 1) + ' дн.'}</span>${btn('В закупку', 'secondary')}</div>`).join('')}
        ${REC.filter(r => sh(share(r, price[r.id])) === 'crit').map(r => `<div>${ic('tag', 'ic--sm')}<span><b>${r.n}</b>: себестоимость ${f(share(r, price[r.id]), 0)} % от цены</span>${btn('Цена', 'secondary')}</div>`).join('')}</div>`)}
      ${card('Метка на стойке', `<div class="sp-between"><span class="lvl lvl--ok">Включена</span><span class="t-small t-muted">последнее касание 3 мин назад</span></div><div class="calc"><div><span>Касаний сегодня</span><b>51</b></div><div><span>Отклонено подписью</span><b>0</b></div></div><div class="actions">${btn('Выключить метку…', 'secondary', 'lock')}</div>`)}
    </div>
    ${card('Последние события', `<div class="log"><div><time>14:21</time><span>Награда выдана: <b>МедовыйКот</b> (Аня)</span></div><div><time>14:05</time><span>Поставка принята: молоко 3,2 %, 24 л</span></div><div><time>13:40</time><span>Игрок «Орионыч» скрыт из рейтинга</span></div></div>`)}`, { h: 640, ...o });

  // ── Игра ──
  const gameTabs = ['Параметры', 'Награды', 'Игроки', 'Бариста', 'Сезон'];
  const gamePanel = (tab, inner, o = {}) => frame('game', 'Игра', '', `${tablist(gameTabs, tab)}${inner}`, { h: 700, ...o });
  const gameParams = () => gamePanel(0, `${banner('warning', 'info', 'Есть несохранённые изменения')}
    <div class="split2 split2--even">
      ${card('Правила награды', `<div class="fgrid">${step('Штампов на награду, N', 8, 'шт.', '1–30')}${step('Наград в день, K', 15, 'шт.', '0–200')}</div>
      ${lab('Текст награды <span class="field__counter">23/60</span>', '<input class="input" value="Любой напиток до 250 ₽">', 'Без ссылок. Гость увидит: «Награда: любой напиток до 250 ₽»')}
      <div class="fgrid">${sel('Смена игрового дня', ['00:00', '01:00', '02:00', '03:00', '04:00', '05:00', '06:00'], 4, 'Визит в 03:30 считается вчерашним')}${tzCombo(true, 'екат')}</div>
      <div class="actions">${btn('Сохранить', 'primary', 'check')}${btn('Отменить', 'ghost')}</div>`)}
      <div class="stackc">${card('Метка', `${sw('Метка принимает касания', true)}<p class="t-small t-muted">Выключение просит подтверждения. Гости увидят «Метка сейчас недоступна».</p>`)}
      ${card('Награда в учёте', `${sel('Какая позиция списывается', REC.map(r => r.n + ', ' + vl(r)), REC.findIndex(r => r.id === REWARD_ID), 'Каждая выданная награда списывает ингредиенты по этой техкарте')}`)}</div></div>`, { desk: 'Параметры игры', h: 900 });
  // day: 0 сегодня, 1 вчера, больше — раньше на неделе
  const REW = [[0, '14:21', 'МедовыйКот', 'Орион', 'выдана', 'Аня', '7K2Q'], [0, '13:50', 'Луноход', 'Лира', 'выдана', 'Аня', 'M4PX'], [0, '12:55', 'КофейныйЛис', 'Лира', 'выдана', 'Игорь', 'R9TD'], [0, '12:12', 'ТихаяСова', 'Лебедь', 'истекла', '—', 'H3WN'], [0, '11:40', 'Орионыч', 'Орион', 'отклонена', 'Игорь', 'C8VB'], [0, '11:20', 'Полярная', 'Лебедь', 'выдана', 'Игорь', 'Q2ZK'], [0, '10:15', 'НочнойДозор', 'Дракон', 'выдана', 'Аня', 'F6YA'], [0, '10:05', 'Звёздочёт_7', 'Дракон', 'отменена гостем', '—', 'T7GS'], [0, '09:30', 'СоваОрионов', 'Лебедь', 'выдана', 'Аня', 'N5JE'],
    [1, '18:44', 'Полярная', 'Лебедь', 'выдана', 'Игорь', 'B3XM'], [1, '16:20', 'Луноход', 'Лира', 'выдана', 'Аня', 'W8DQ'], [1, '15:02', 'НочнойДозор', 'Дракон', 'истекла', '—', 'K4RH'], [1, '12:40', 'МедовыйКот', 'Орион', 'выдана', 'Аня', 'Y6PC'], [3, 'пн 17:10', 'КофейныйЛис', 'Лира', 'выдана', 'Игорь', 'D2TV'], [4, 'вс 11:05', 'Орионыч', 'Орион', 'отклонена', 'Аня', 'Z9QU']];
  const RB = { 'выдана': 'success', 'истекла': 'warn', 'отклонена': 'danger', 'отменена гостем': 'soft' };
  const rewRows = (per, st, qv) => REW.filter(r => (per === 0 ? r[0] === 0 : per === 1 ? r[0] === 1 : true) && (!st.length || st.includes(r[4])) && (!qv || (r[2] + ' ' + r[6]).toLowerCase().includes(qv.toLowerCase())));
  const rewTable = rows => tbl('104px 1.3fr 1fr 1.1fr 1fr', ['Время', 'Игрок', 'Созвездие', 'Статус', 'Выдал'], rows.map(r => ({ c: [r[0] === 1 ? 'вчера ' + r[1] : r[1], `<b>${r[2]}</b><span class="muted">код ${r[6]}</span>`, r[3], tag(r[4], RB[r[4]]), r[5]] })), { sort: [0, 1], empty: 'По этим условиям наград нет. Снимите статус или смените период.', foot: `<span>Выдано сегодня: ${REWARDS_DAY} из 15</span><span>Найдено: ${rows.length}</span>` });
  const gameRewards = () => gamePanel(1, `<div class="stackc" data-rew><div class="filterbar">${seg(['Сегодня', 'Вчера', 'Неделя', 'Период…'], 0)}${chips(['Выдана', 'Истекла', 'Отклонена', 'Отменена'], [], ['выдана', 'истекла', 'отклонена', 'отменена гостем'])}${search('Ник или код заявки', '')}</div><p class="t-small t-muted">Ни один статус не выбран: показаны все. Выберите один или несколько, чтобы сузить список.</p><div data-rew-t>${rewTable(rewRows(0, [], ''))}</div></div>`);
  function rewUpdate(host) {
    const per = [...host.querySelectorAll('.seg > button')].findIndex(b => b.getAttribute('aria-pressed') === 'true');
    const st = [...host.querySelectorAll('.chip--select[aria-pressed="true"]')].map(c => c.dataset.v), qv = (host.querySelector('input[type=search]') || { value: '' }).value.trim();
    host.querySelector('[data-rew-t]').innerHTML = rewTable(rewRows(per, st, qv));
  }
  const gamePlayers = () => gamePanel(2, `${search('Поиск по нику (от 2 символов)', 'Орион')}
    ${tbl('1.6fr 1fr .8fr .8fr 60px', ['Игрок', 'Созвездие', 'Звёзды', 'Визитов', ''], [['Орионыч', 'Орион', '41', '38'], ['Орион_Мастер', 'Орион', '12', '12'], ['СоваОрионов', 'Лебедь', '3', '3']].map((p, i) => ({ c: [`<b>${p[0]}</b>${i === 0 ? '<span class="muted">скрыт из рейтинга</span>' : ''}`, p[1], p[2], p[3], kebab(i === 1)] })), { sort: [0, 2, 3] })}${pager(1, 3, 3)}
    <p class="t-small t-muted">Скрытие ника, сброс и блок пишутся в журнал. Блок отключает рейтинг и награды, данные остаются.</p>`, { h: 700 });
  const gameBarista = () => gamePanel(3, `${tbl('1.2fr 1fr 1fr 1.3fr', ['Бариста', 'Последний вход', 'Статус', ''], [['Аня', 'сегодня 14:02', tag('активна', 'success')], ['Игорь', 'вчера 18:30', tag('активен', 'success')], ['Марина', '3 нед. назад', tag('отключена', 'soft')]].map((r, i) => ({ c: [`<b>${r[0]}</b>`, r[1], r[2], `<span class="actions">${btn('Сменить PIN', 'secondary', 'lock')}${btn(i === 2 ? 'Включить' : 'Отключить', 'ghost')}</span>`] })))}
    <div class="actions">${btn('Добавить бариста', 'primary', 'plus')}</div>
    <p class="t-small t-muted">У каждого свой PIN, 6 цифр. Журнал выдач знает, кто выдал. Уволился человек — отключаете его одного.</p>`, { desk: 'Управление бариста', h: 560 });
  const pinChange = () => `<div class="adm adm--bare" style="--h:520px"><div class="adm__in"><div class="card stackc" style="width:min(100%,360px)"><h3 class="t-h3">Новый PIN для Ани</h3>${lab('Новый PIN (6 цифр)', `<span class="inunit"><input class="input t-mono" type="password" inputmode="numeric" pattern="\\d{6}" maxlength="6" autocomplete="new-password" value="123456" aria-invalid="true"><span><button type="button" class="btn btn--ghost btn--icon btn--sm" aria-label="Показать PIN">${ic('eye-off', 'ic--sm')}</button></span></span>`, `${ic('alert', 'ic--sm')}Слишком простой: цифры подряд`, 'is-error')}${lab('Повторите PIN', '<input class="input t-mono" type="password" inputmode="numeric" maxlength="6" autocomplete="new-password" value="12345">', 'Не совпадает: введено 5 из 6')}<p class="t-small t-muted">Старый PIN перестаёт работать сразу, сессии Ани закроются. Назовите новый PIN лично.</p><div class="actions">${btn('Сменить PIN', 'primary', 'lock', 'disabled')}${btn('Отмена', 'ghost')}</div></div></div></div>`;
  const gameSeason = () => gamePanel(4, `<div class="split2 split2--even">${card('Сезон 3', `<div class="sp-between">${tag('идёт', 'success')}<span class="t-small t-muted">21 окт — 18 ноя, день 12 из 29</span></div><div class="progress"><i style="--w:41%"></i></div><div class="todo"><div><span>Приди 3 дня за неделю</span>${sw('', true, true)}</div><div><span>Достигни 4 фазы Луны</span>${sw('', true, true)}</div></div><p class="t-small t-muted">В идущем сезоне задания только для чтения.</p>`)}
    ${card('Следующий сезон', `${date('Начало', '2026-11-19', 'Конец посчитается: 29 дней')}${sel('Добавить задание', ['Выбрать шаблон…', 'Визиты за неделю', 'Достигни фазы', 'Помоги созвездию'], 0)}${btn('Сохранить сезон', 'primary', 'check')}`)}
    ${card('Завершить сезон 3', `<p class="t-small t-muted">Топ-3 и победившее созвездие получат значки. Нужен пароль и слово-подтверждение.</p>${btn('Завершить сезон…', 'danger', 'alert')}`)}</div>`, { desk: 'Сезон', h: 640 });

  // ── Калькулятор: ингредиенты ──
  const ingList = (selId = 'milk') => {
    const sel0 = ig(selId), big = sel0.pack >= 1000 && sel0.u !== 'шт', uns = sel0.u === 'г' ? ['г', 'кг'] : sel0.u === 'мл' ? ['мл', 'л'] : ['шт'];
    const pv = big ? sel0.pack / 1000 : sel0.pack, usedIn = REC.filter(r => r.items.some(x => x[0] === sel0.id));
    return frame('ing', 'Позиции склада', btn('Добавить позицию', 'primary', 'plus'), `${catTabs()}<div class="split2">
      ${tbl('1.5fr .9fr .9fr .9fr', ['Название', 'Цена упаковки', 'Закупка за ед.', 'С потерями'], ING.map(i => ({ a: `data-cat="${i.cat}"`, cls: 'is-click ' + (i === sel0 ? 'is-sel' : ''), c: [`${i.n}<span class="muted">${i.cat} · ${i.pu}${i.loss ? ' · потери ' + i.loss + ' %' : ''}</span>`, rub(i.price), f(P(i), 3) + ' ₽/' + i.u, f(E(i), 3) + ' ₽/' + i.u] })), { sort: [0] })}
      ${card(sel0.n, `<div class="fgrid">${sel('Категория', CATS, CATS.indexOf(sel0.cat), 'Жидкости, еда, бытовое, прочее')}${lab('Единица', seg(['г', 'мл', 'шт'], ['г', 'мл', 'шт'].indexOf(sel0.u)), 'После первого движения не меняется')}
        ${lab('Объём упаковки', `<span class="inunit"><input class="input" value="${f(pv, pv % 1 ? 1 : 0)}" inputmode="decimal" aria-label="Объём упаковки"><select class="input" aria-label="Единица упаковки">${uns.map((u, k) => `<option ${(big ? 1 : 0) === k ? 'selected' : ''}>${u}</option>`).join('')}</select></span>`, 'Пересчёт: ' + q(sel0.pack) + ' ' + sel0.u)}
        ${money('Цена упаковки', f(sel0.price), 'Как в накладной, с НДС')}${step('Потери', sel0.loss, '%', '0–90. Проливы, обрезь, усушка')}
        ${num('Минимальный остаток', q(sel0.min), sel0.u, '', { mode: 'numeric' })}${step('Срок хранения', sel0.shelf, 'дн.', 'Необязательно')}
        ${lab('Поставщик', `<select class="input"><option>${sel0.sup}</option><option>+ Добавить нового…</option></select>`)}
        ${usedIn.length ? lab('Расход', '<span class="field__static">По продажам, из техкарт</span>', 'Используется в техкартах: ' + usedIn.length) : num('Расход в неделю', q(sel0.week || 0), sel0.u, 'Позиции нет в техкартах, поэтому расход берётся из этой нормы', { mode: 'numeric' })}</div>
      <div class="calc"><div class="formula">закупка за 1 ${sel0.u} = ${f(sel0.price, 0)} ÷ ${q(sel0.pack)}</div><div><span>Закупка за 1 ${sel0.u}</span><b>${f(P(sel0), 4)} ₽</b></div><div class="formula">с потерями = ${f(P(sel0), 4)} ÷ (1 − ${f(sel0.loss / 100, 2)})</div><div class="tot"><span>Себестоимость 1 ${sel0.u}</span><b>${f(E(sel0), 4)} ₽</b></div></div><div class="actions">${btn('Сохранить', 'primary', 'check')}${btn('В архив', 'ghost', 'trash')}</div>`)}</div>`, { h: 700, desk: 'Создание и правка позиций' });
  };

  // ── Техкарты ──
  const recList = (rid = 'lat4') => {
    const r = rc(rid), cl = ['c1', 'c2', 'c3', 'c4', 'c5'], sz = sizesOf(r);
    const rows = r.items.map(([id, qty]) => ({ i: ig(id), qty, sum: qty * E(ig(id)) })), tot = rows.reduce((s, x) => s + x.sum, 0);
    return frame('rec', 'Техкарты', btn('Новая техкарта', 'primary', 'plus'), `<div class="split2">
      ${tbl('1.4fr .8fr .9fr', ['Позиция', 'Размер', 'Себестоимость'], REC.map(x => ({ cls: 'is-click ' + (x === r ? 'is-sel' : ''), c: [`${x.n}<span class="muted">${x.cat}</span>`, vl(x), rub(cost(x))] })))}
      ${card(r.n, `${tablist(sz.map(vl), sz.indexOf(r), { add: 'Размер' })}
      ${tbl('1.4fr .8fr .8fr', ['Ингредиент', 'Кол-во', 'Сумма'], rows.map(x => ({ c: [x.i.n, q(x.qty) + ' ' + x.i.u, rub(x.sum)] })), { right: [1, 2], foot: `<span>Себестоимость порции</span><span>${rub(tot)}</span>` })}
      <div class="split">${rows.map((x, k) => `<i class="${cl[k % 5]}" style="--w:${x.sum / tot * 100}%"></i>`).join('')}</div><div class="legend">${rows.map((x, k) => `<span class="${cl[k % 5]}"><i></i>${x.i.n} ${f(x.sum / tot * 100, 0)} %</span>`).join('')}</div>
      <p class="t-small t-muted">Размер — объём готового напитка: 300 или 400 мл. Для позиций вроде эспрессо или чая в чайнике есть вкладка «без объёма»: они считаются порцией.</p>
      <div class="actions">${btn('Изменить состав', 'secondary', 'edit')}${btn('Копировать', 'ghost', 'copy')}</div>`)}</div>`, { h: 700, touch: false });
  };
  const ingOptions = id => CATS.map(c => `<optgroup label="${c}">${ING.filter(i => i.cat === c).map(i => `<option ${i.id === id ? 'selected' : ''}>${i.n}</option>`).join('')}</optgroup>`).join('');
  const recEditor = (err, rid = 'lat4') => { const r = rc(rid), sz = sizesOf(r), adds = rid === 'lat4' || rid === 'lat3';
    return frame('rec', `${r.n}, ${vl(r)}: состав`, btn('Сохранить', 'primary', 'check') + btn('Отмена', 'ghost'), `${err ? banner('error', 'alert', 'Нельзя добавить: «Сироп домашний» уже содержит эту техкарту (цикл)') : ''}
    <div class="split2 split2--rec">
      <div class="stackc">${tablist(sz.map(vl), sz.indexOf(r), { add: 'Размер' })}
        <div class="stackc">${r.items.map(([id, qty]) => `<div class="erow"><label class="field"><span class="field__label">Ингредиент или полуфабрикат</span><select class="input" aria-label="Ингредиент">${ingOptions(id)}</select></label>${num('Количество', q(qty), ig(id).u, '', { mode: 'decimal' })}<span class="erow__x"><button type="button" class="btn btn--ghost btn--icon" aria-label="Убрать строку">${ic('trash')}</button></span></div>`).join('')}</div>
        <div class="actions">${btn('Добавить строку', 'secondary', 'plus')}</div>
        <div class="calc"><div><span>Себестоимость порции</span><b>${rub(cost(r))}</b></div><div><span>Цена в меню</span><b>${rub(price[r.id])}</b></div><div><span>Вложенность</span><b>1 из 3</b></div></div>
      </div>
      <div class="stackc">${card('Добавки к ' + r.n.toLowerCase(), adds ? `<div class="todo"><div><span><b>Овсяное молоко вместо коровьего</b><br><span class="t-small t-muted">заменяет Молоко 3,2 % на Овсяное молоко</span></span><span class="t-num">+40 ₽</span>${btn('Изменить', 'ghost')}</div><div><span><b>Второй шот</b><br><span class="t-small t-muted">добавляет Зерно эспрессо 18 г</span></span><span class="t-num">+50 ₽</span>${btn('Изменить', 'ghost')}</div></div>${btn('Добавить добавку', 'secondary', 'plus')}` : `<p class="t-small t-muted">Добавок пока нет. Добавка меняет цену и состав: например, замену молока или лишний шот.</p>${btn('Добавить добавку', 'secondary', 'plus')}`)}
        ${r.vol ? '' : banner('info', 'info', 'Позиция без объёма: стакан и крышка не обязательны, в смене считается штуками.')}</div>
    </div>`, { h: 780, desk: 'Редактор состава' }); };
  const semiForm = () => frame('rec', 'Полуфабрикат: сироп домашний', btn('Сохранить', 'primary', 'check'), `<div class="fgrid">${txt('Название', 'Сироп домашний')}${num('Выход партии', '1500', 'мл', 'Сколько получилось из этих продуктов')}</div>${tbl('1.4fr .8fr .8fr', ['Состав партии', 'Кол-во', 'Сумма'], [['Сахар', '1000 г', rub(80)], ['Вода', '1000 мл', rub(0)]].map(c => ({ c })), { right: [1, 2], foot: `<span>Себестоимость 1 мл</span><span>${f(80 / 1500, 4)} ₽</span>` })}${banner('info', 'info', 'Раздел «Производство» фиксирует партию: сырьё списывается, появляется остаток сиропа.')}`, { h: 460, desk: 'Полуфабрикаты' });

  // ── Меню и цены ──
  const menuBody = () => {
    const rows = REC.map(r => { const p = price[r.id], c = cost(r), s = share(r, p), k = sh(s), sug = Math.ceil(c / (SET.target / 100) / 5) * 5;
      return { cls: k === 'crit' ? 'is-crit' : k === 'warn' ? 'is-warn' : '', c: [`${r.n}<span class="muted">${r.cat} · ${vl(r)}</span>`, rub(c), `<span class="pricecell"><input class="input price-in" data-price="${r.id}" value="${p}" inputmode="numeric" aria-label="Цена ${r.n}"><span class="dirty" hidden>не сохранено</span></span>`, p > 0 ? rub(p - c) : '—', p > 0 && c > 0 ? f((p - c) / c * 100, 0) + ' %' : '—', `<span class="lvl lvl--${k}">${s == null ? 'Цена не задана' : f(s, 0) + ' %'}</span>`, k === 'ok' ? '<span class="muted">цена в норме</span>' : `<span>${sug} ₽ <span class="muted">для цели ${SET.target} %</span></span>`] }; });
    const mc = modCost();
    rows.push({ c: [`↳ ${MOD.n}<span class="muted">добавка к «Латте»</span>`, '+' + rub(mc), '+' + MOD.plus + ' ₽', '+' + rub(MOD.plus - mc), '', '', '<span class="muted">добавка прибыльна</span>'] });
    return tbl('1.3fr .8fr 1fr .8fr .7fr .9fr 1.1fr', ['Позиция', 'Себестоимость', 'Цена, ₽', 'Маржа', 'Наценка', 'Доля', 'Подсказка цены'], rows, { foot: `<span>Средняя доля по продажам</span><span>${f(wShare(), 1)} % · цель ${SET.target} %</span>` });
  };
  const menuPrices = () => frame('menu', 'Меню и цены', btn('Скачать CSV', 'secondary', 'download'), `${banner('info', 'info', 'Введите цену и нажмите Enter или выйдите из поля: расчёт обновится. Цель ' + SET.target + ' %, красный от ' + SET.crit + ' %.')}<div data-menu-body>${menuBody()}</div>`, { h: 620 });

  // ── Остатки ──
  const stockRows = () => ING.map(i => { const d = days(i), k = lvl(i); return { a: `data-cat="${i.cat}"`, cls: k === 'crit' ? 'is-crit' : k === 'warn' ? 'is-warn' : '', c: [`${i.n}<span class="muted">${i.cat}</span>`, q(i.stock) + ' ' + i.u, q(i.min) + ' ' + i.u, d == null ? '<span class="muted">не расходуется</span>' : `<span class="meterc"><span class="meter ${k === 'crit' ? 'meter--crit' : k === 'warn' ? 'meter--warn' : ''}" style="--w:${Math.min(100, d / 14 * 100)}%"><i></i></span>${q(d, 1)} дн.</span>`, lv(k)] }; });
  const stockList = () => frame('stock', 'Остатки', btn('Поставка', 'primary', 'truck') + btn('Списание', 'secondary', 'trash') + btn('Инвентаризация', 'secondary', 'clip'), `<div class="filterbar">${search('Найти позицию', '')}</div>${catTabs()}${tbl('1.4fr 1fr 1fr 1.4fr 1.1fr', ['Ингредиент', 'Остаток', 'Минимум', 'Хватит на', 'Уровень'], stockRows(), { sort: [0, 3] })}<p class="t-small t-muted">Запас в днях — по среднему расходу за 14 игровых дней, дни без продаж считаются нулём. Меньше 3 дней данных — «мало данных». У позиций без техкарт (салфетки, моющее, лента) расход берётся из нормы в неделю.</p>`, { h: 700 });

  // ── Поставки ──
  const delivery = (late) => frame('deliv', 'Поставка', btn('Принять поставку', 'primary', 'check'), `${late ? banner('offline', 'clock', 'Поставка задним числом (до записанной смены 30.10): цена пересчитается только для остатка, прошлые смены не изменятся') : ''}
    <div class="fgrid">${date('Дата поставки', late ? '2026-10-29' : '2026-11-01', 'Не позже сегодня')}${lab('Поставщик', '<select class="input"><option>Молочный двор</option></select>')}${txt('Номер накладной', 'МД-4821', '', { ph: 'необязательно' })}${lab('Цены в накладной', seg(['за упаковку', 'за строку'], 0))}</div>
    ${tbl('1.4fr .9fr .9fr .9fr 1fr', ['Ингредиент', 'Количество', 'Цена, ₽', 'Годен до', 'Новая закупка за ед.'], [['Молоко 3,2 %', '24 уп.', '102,00', '08.11.2026', '0,0997', 'milk', 24, 102], ['Зерно эспрессо', '5 уп.', '1450,00', '31.12.2026', '1,450', 'bean', 5, 1450]].map(r => { const i = ig(r[5]), np = (i.stock * P(i) + r[6] * i.pack * r[7] / i.pack) / (i.stock + r[6] * i.pack); return { c: [`${r[0]}<span class="muted">1 уп. = ${i.pack} ${i.u}</span>`, `<span class="inunit"><input class="input" value="${r[6]}" inputmode="decimal"><span>уп.</span></span>`, `<input class="input" value="${r[7]}" inputmode="decimal">${r[7] > i.price * 1.3 ? '' : ''}`, `<input class="input" type="date" value="${r[3].split('.').reverse().join('-')}">`, `${f(np, 4)} ₽<span class="muted">было ${f(P(i), 4)}${np > P(i) * 1.01 ? ' (+' + f((np / P(i) - 1) * 100, 1) + ' %)' : ''}</span>`] }; }), { foot: '<span>Итого по накладной</span><span>' + rub(24 * 102 + 5 * 1450) + '</span>' })}
    <div class="actions">${btn('Добавить строку', 'secondary', 'plus')}</div><p class="t-small t-muted">Новая закупка = (остаток × старая + приход × новая) ÷ (остаток + приход). Если остаток нуль или в минусе, берётся цена прихода.</p>`, { h: late ? 700 : 640, desk: 'Многострочная накладная' });

  // ── Смена, списание, инвентаризация ──
  const shift = () => frame('shift', 'Смена 01.11', '', `<div class="fgrid">${date('Дата смены', '2026-11-01', 'Игровой день, UTC+5')}${sel('Смена', ['Смена 1', 'Смена 2 (дополнение)'], 0)}</div>
    <div class="split2 split2--even">${card('Продано', `<div class="stackc">${REC.map(r => `<div class="sp-between"><span>${r.n}<span class="t-small t-muted"> ${vl(r)}</span></span>${step('', '', '', '', { cls: 'is-bare' }).replace('value=""', 'value="" placeholder="0"')}</div>`).join('')}<div class="sp-between"><span>${MOD.n}</span>${step('', '', '').replace('value=""', 'value="" placeholder="0"')}</div></div>${num('Фактическая выручка', '', '₽', 'Необязательно. Если были скидки; иначе по прейскуранту', { mode: 'decimal' })}<div class="actions">${btn('Записать смену', 'primary', 'check')}${btn('Из кассы (CSV)…', 'ghost', 'download')}</div>`)}
    ${card('Будет списано (по примеру 12 ед.)', `${tbl('1.4fr 1fr 1fr', ['Ингредиент', 'Спишется', 'Останется'], ING.filter(inRec).map(i => { const d = perDay(i) * 0.12; return { c: [i.n, q(Math.round(d)) + ' ' + i.u, q(Math.round(i.stock - d)) + ' ' + i.u] }; }), { right: [1, 2] })}<div class="calc"><div><span>Наградами игры</span><b>${REWARDS_DAY} шт. · ${rub(REWARDS_DAY * cost(rc(REWARD_ID)))}</b></div></div><span class="t-small t-muted">Награды игры списываются автоматически по выбранной позиции.</span>`)}</div>`, { h: 760 });
  const writeoff = () => frame('wo', 'Списание', '', `<div class="fgrid">${lab('Что списываем', seg(['Ингредиент', 'Готовая позиция'], 0))}${date('Дата', '2026-11-01')}</div><div class="fgrid">${lab('Ингредиент', '<select class="input"><option>Молоко 3,2 %</option></select>')}${num('Количество', '2400', 'мл', 'Остаток 52 000 мл')}${sel('Причина', ['Брак', 'Просрочка', 'Дегустация', 'Угощение', 'Награда игры', 'Другое'], 1)}</div>${lab('Комментарий <span class="field__counter">обязателен для «Другое»</span>', '<input class="input" placeholder="Партия от 25.10">')}<div class="calc"><div><span>Стоимость списания</span><b>${rub(2400 * P(ig('milk')))}</b></div></div><div class="actions">${btn('Списать', 'primary', 'check')}${btn('Отмена', 'ghost')}</div>`, { h: 480 });
  const inventory = (after) => frame('inv', 'Инвентаризация', after ? btn('Применить факт…', 'primary', 'check') : btn('Показать расхождения', 'primary', 'check'), `${banner('info', 'info', after ? 'Проверьте расхождения. После применения остаток станет равен факту.' : 'Считайте «вслепую»: учётные остатки скрыты. Пустое поле = не считали, остаток не изменится.')}
    ${(() => { const F = [0.97, 1, 1.01, 0.9, 1, 1, 0.98, 1, 1, 1, 1, 1, 1, 1, 1, 1, 1]; let total = 0; const rows = ING.map((i, k) => { const fa = Math.round(i.stock * F[k]), d = fa - i.stock; total += d * P(i); return { cls: Math.abs(d) / i.stock > .05 ? 'is-warn' : '', c: [i.n, `<span class="inunit"><input class="input" value="${k > 11 ? '' : fa}" placeholder="не считали" inputmode="decimal"><span>${i.u}</span></span>`, after ? q(i.stock) + ' ' + i.u : '<span class="muted">скрыт</span>', !after ? '<span class="muted">—</span>' : k > 11 ? '<span class="muted">не считали</span>' : d === 0 ? '<span class="muted">нет</span>' : `<b style="color:var(--${d < 0 ? 'danger' : 'success'})">${d > 0 ? '+' : '−'}${q(Math.abs(d))} ${i.u}</b><span class="muted">${d < 0 ? 'недостача ' : 'излишек '}${rub(Math.abs(d) * P(i))}</span>`] }; }); return tbl('1.4fr 1.2fr 1fr 1fr', ['Ингредиент', 'Факт', 'По учёту', 'Расхождение'], rows, { foot: after ? `<span>Итого ${total < 0 ? 'недостача' : 'излишек'} (сверх норматива потерь)</span><span>${rub(Math.abs(total))}</span>` : '' }); })()}`, { h: 760 });
  const buy = () => { const L = ING.filter(i => need(i) > 0); const tot = L.reduce((s, i) => s + need(i) * i.price, 0); return frame('buy', 'Закупка', btn('Копировать', 'secondary', 'copy') + btn('Печать', 'secondary', 'log'), `<p class="t-small t-muted">К закупке = максимум из минимума и расхода за ${SET.cover + SET.delivery} дн. (покрытие ${SET.cover} + доставка ${SET.delivery}), минус остаток, вверх до целых упаковок.</p>${catTabs()}${tbl('1.5fr .8fr 1.1fr .9fr', ['Ингредиент', 'Остаток', 'Купить', 'Сумма'], L.map(i => ({ a: `data-cat="${i.cat}"`, c: [`${i.n}<span class="muted">${i.cat} · ${i.sup}</span>`, q(i.stock) + ' ' + i.u, need(i) + ' × ' + i.pu, rub(need(i) * i.price)] })), { right: [3], foot: `<span>Итого к закупке</span><span>${rub(tot)}</span>` })}`, { h: 520 }); };
  const rep = () => { const rows = REC.map(r => { const n = Math.round(r.sales * WEEK), m = n * (price[r.id] - cost(r)); return { r, n, m }; }), mx = Math.max(...rows.map(x => x.m)), loyal = REWARDS_DAY * 7 * cost(rc(REWARD_ID));
    return frame('rep', 'Отчёты', btn('Скачать CSV', 'secondary', 'download') + seg(['Неделя', 'Месяц', 'Сезон', 'Период…'], 0), `<div class="split2 split2--even">${card('Маржа по позициям за неделю', `<div class="stackc">${rows.map(x => `<div class="hbar"><span>${x.r.n} <span class="t-small t-muted">${x.n} шт.</span></span><span class="meter meter--acc" style="--w:${x.m / mx * 100}%"><i></i></span><b>${rub(x.m)}</b></div>`).join('')}</div><span class="t-small t-muted">Маржа = (цена − себестоимость на момент смены) × число порций.</span>`)}
    ${card('Стоимость программы лояльности', `<div class="big">${rub(loyal)}</div><span class="t-small t-muted">${REWARDS_DAY * 7} наград за неделю по ${rub(cost(rc(REWARD_ID)))}. Это расход сырья на бесплатные напитки.</span>`)}
    ${card('Закупка зерна за 8 недель', `<div class="spark-bars" role="img" aria-label="Цена зерна за 8 недель: от 1380 до 1450 рублей">${[1380, 1380, 1400, 1400, 1420, 1450, 1450, 1450].map(v => `<i style="--h:${(v - 1300) / 200 * 100}%"></i>`).join('')}</div><div class="sp-between"><span class="t-small t-muted">1 380 ₽</span><span class="t-small t-muted">1 450 ₽ · +5 %</span></div>`)}
    ${card('Списания по причинам', `<div class="log"><div><time>просрочка</time><span>2,4 л молока · ${rub(2400 * P(ig('milk')))}</span></div><div><time>брак</time><span>6 стаканов · ${rub(6 * P(ig('c30')))}</span></div></div>`)}</div>`, { h: 700, desk: 'Отчёты' }); };
  const importCsv = () => frame('shift', 'Импорт продаж из кассы', '', `${tablist(['1. Файл', '2. Сопоставление', '3. Проверка'], 1)}<p class="t-small t-muted">Файл sales-2026-11-01.csv, 112 строк. Сопоставьте названия кассы с позициями. Непонятные не попадут в смену.</p>${tbl('1.4fr 1.4fr .7fr', ['В кассе', 'Позиция и размер', 'Строк'], [['Капучино 0.25', 'Капучино, 250 мл', '30'], ['Латте 0.35 овс', 'Латте 350 мл + овсяное молоко', '8'], ['Кофе дня', '<span class="badge badge--warn">не сопоставлено</span>', '4']].map(c => ({ cls: c[1].includes('warn') ? 'is-warn' : '', c: [c[0], c[1].includes('warn') ? c[1] : `<select class="input"><option>${c[1]}</option></select>`, c[2]] })))}<div class="actions">${btn('Дальше', 'primary')}${btn('Отмена', 'ghost')}</div>`, { h: 520, desk: 'Импорт CSV' });
  const refs = () => frame('sys', 'Справочники', '', `${tablist(['Поставщики', 'Категории', 'Названия в кассе'], 0)}${tbl('1.4fr 1.2fr 1fr', ['Поставщик', 'Телефон / почта', 'Мин. заказ'], [['Молочный двор', 'уточнить', '10 л'], ['Обжарщик «Ястреб»', 'уточнить', '5 кг'], ['Упаковка-Про', 'уточнить', '1 упаковка']].map(c => ({ c })))}<div class="actions">${btn('Добавить', 'primary', 'plus')}</div>`, { h: 420, desk: 'Справочники' });

  // ── Система ──
  const settings = () => frame('sys', 'Настройки расчёта', '', `<div class="split2 split2--even">${card('Целевые показатели', `<div class="fgrid">${step('Целевая доля себестоимости', SET.target, '%')}${step('Критично выше', SET.crit, '%')}${step('Покрытие закупки', SET.cover, 'дн.')}${step('Срок доставки', SET.delivery, 'дн.')}</div><div class="actions">${btn('Сохранить', 'primary', 'check')}</div>`)}
    ${card('Пользователи и роли', tbl('1.3fr 1fr 1fr', ['Пользователь', 'Роль', ''], [['Владелец', 'Владелец', '<span class="muted">нельзя менять</span>'], ['Управляющий', 'Управляющий', btn('Отключить', 'ghost')]].map(r => ({ c: [`<b>${r[0]}</b>`, r[1] === 'Владелец' ? tag('владелец', 'success') : `<select class="input" aria-label="Роль"><option>Управляющий</option><option>Владелец</option></select>`, r[2]] }))) + `<div class="actions">${btn('Пригласить', 'secondary', 'plus')}</div>`)}</div>
    ${card('Резервные копии', `<div class="sp-between"><span class="lvl lvl--ok">Последняя копия: сегодня 03:00</span><span class="actions">${btn('Выгрузить всё', 'secondary', 'download')}</span></div><p class="t-small t-muted">Копия хранится вне сервера 30 дней. Выгрузка просит пароль.</p>`)}`, { h: 640, desk: 'Настройки' });
  const logPage = () => frame('log', 'Журнал действий', '', `<div class="filterbar">${sel('Пользователь', ['Все', 'Владелец', 'Управляющий', 'Бариста'], 0)}${sel('Раздел', ['Все', 'Игра', 'Калькулятор', 'Безопасность'], 0)}${date('С', '2026-10-25')}</div>
    <div class="tbl"><div class="log" style="padding:var(--sp-2) var(--sp-4)">${[['14:21', 'Владелец', 'Смена PIN бариста: Аня', '— → хеш обновлён'], ['14:05', 'Владелец', 'Поставка: молоко 3,2 %', '+24 л, закупка 0,098 → 0,0997 ₽'], ['13:40', 'Владелец', 'Скрыт ник «Орионыч»', 'показан → скрыт'], ['09:12', 'Владелец', 'Вход с нового устройства', '']].map(r => `<div><time>${r[0]}</time><span><b>${r[1]}</b>: ${r[2]}${r[3] ? `<br><span class="t-small t-muted">${r[3]}</span>` : ''}</span></div>`).join('')}</div></div>${pager(1, 4)}<p class="t-small t-muted">Паролей, PIN и секретов в журнале нет. Ошибочную запись смены или поставки гасит «Отменить» (обратная запись), не удаление.</p>`, { h: 560 });

  // ── Состояния ──
  const empty = (what) => { const T = { ing: ['box', 'Пока ни одного ингредиента', 'Добавьте то, что покупаете: зерно, молоко, сиропы, стаканы. Из них собираются техкарты.', 'Добавить ингредиент'], rec: ['book', 'Пока ни одной техкарты', 'Когда есть ингредиенты, соберите из них напитки. Появится себестоимость.', 'Новая техкарта'], shift: ['cup', 'За эту дату смен нет', 'Введите число проданных порций, и остатки спишутся по техкартам.', 'Ввести смену'], rew: ['gift', 'Наград пока не выдавали', 'Когда бариста выдаст первую, она появится здесь.', ''] }[what]; return frame(what === 'rew' ? 'game' : what, T[1].split(' ')[0] === 'Пока' ? 'Раздел пуст' : 'Раздел пуст', T[3] ? btn(T[3], 'primary', 'plus') : '', `<div class="empty">${ic(T[0])}<h3 class="t-h3">${T[1]}</h3><p>${T[2]}</p>${T[3] ? btn(T[3], 'primary', 'plus') : ''}</div>`, { h: 380 }); };
  const loading = () => frame('stock', 'Остатки', '', `<div class="tbl" aria-busy="true">${Array.from({ length: 5 }, () => `<div class="tbl__row"><div class="skeleton sk-line" style="width:70%;height:16px"></div></div>`).join('')}</div><div class="sp-between"><span class="spinner"></span><span class="t-small t-muted">Считаем остатки…</span></div>`, { h: 420 });
  const errPage = () => frame('stock', 'Остатки', '', `${banner('error', 'alert', 'Не удалось загрузить данные. Показываем сохранённое от 13:58')}<div class="actions">${btn('Повторить', 'primary', 'refresh')}</div>${tbl('1.4fr 1fr', ['Ингредиент', 'Остаток'], ING.slice(0, 3).map(i => ({ c: [i.n, q(i.stock) + ' ' + i.u] })))}`, { h: 420 });
  const missing = () => frame('rec', 'Техкарты', '', `${banner('offline', 'alert', 'У «Раф карамельный» не хватает цен: Сироп «Карамель». Итог не считается')}${tbl('1.4fr 1fr 1fr', ['Ингредиент', 'Кол-во', 'Сумма'], [['Зерно эспрессо', '18 г', rub(18 * E(ig('bean')))], ['Сироп «Карамель»', '20 мл', '<span class="badge badge--warn">нет цены</span>'], ['Стакан 400 мл', '1 шт', rub(E(ig('c40')))]].map(c => ({ c })), { right: [1, 2], foot: '<span>Себестоимость</span><span>не посчитана</span>' })}`, { h: 420 });
  const negative = () => { const k = 1.6, N = ING.filter(i => inRec(i) && i.stock - perDay(i) * k < 0); return frame('shift', 'Смена', '', `${banner('offline', 'alert', 'Остаток уйдёт в минус: ' + (N.length ? N.map(i => `${i.n.toLowerCase()} (−${q(Math.round(perDay(i) * k - i.stock))} ${i.u})`).join(', ') : '—') + '. Возможно, не принята поставка или ошибка в вводе')}<div class="actions">${btn('Всё равно записать', 'primary', 'check')}${btn('Вернуться и поправить', 'secondary')}</div>`, { h: 360 }); };
  const conflict = () => frame('menu', 'Меню и цены', '', `<div class="tbl" style="opacity:.5"><div class="tbl__row"><span>Капучино: цена</span></div></div>`, { h: 560, overlay: dialog(`<h3 class="t-h3">${ic('alert', 'ic--sm')} Запись изменилась</h3><p class="t-small t-muted" style="margin:var(--sp-3) 0">Цену «Капучино» изменил другой пользователь (14:12). Выберите, что оставить.</p><div class="cmp"><div><span class="lbl">было</span><b>220 ₽</b></div><div><span class="lbl">у другого</span><b>230 ₽</b></div><div class="is-mine"><span class="lbl">моё</span><b>240 ₽</b></div></div><div class="actions" style="margin-top:var(--sp-3)">${btn('Взять 230 ₽', 'primary')}${btn('Мою 240 ₽', 'secondary')}${btn('Отмена', 'ghost')}</div><p class="t-small t-muted" style="margin-top:var(--sp-2)">Выбор пишется в журнал.</p>`) });
  const confirmEnd = () => frame('game', 'Игра', '', `<div class="tbl" style="opacity:.5"><div class="tbl__row"><span>Сезон 3, день 12</span></div></div>`, { h: 460, overlay: dialog(`<h3 class="t-h3">${ic('alert', 'ic--sm')} Завершить сезон 3?</h3><p class="t-small t-muted" style="margin:var(--sp-3) 0">Значки получат топ-3 и победившее созвездие. Вернуть сезон нельзя. Введите слово <b>ЗАВЕРШИТЬ</b>.</p><label class="field"><input class="input" value="ЗАВЕР"></label><div class="actions" style="margin-top:var(--sp-3)">${btn('Завершить сезон', 'danger', 'alert', 'disabled')}${btn('Отмена', 'ghost')}</div>`) });
  const reverse = () => frame('log', 'Журнал действий', '', `<div class="tbl" style="opacity:.5"><div class="tbl__row"><span>Смена 01.11</span></div></div>`, { h: 460, overlay: dialog(`<h3 class="t-h3">${ic('refresh', 'ic--sm')} Отменить смену 01.11?</h3><p class="t-small t-muted" style="margin:var(--sp-3) 0">Запись не удаляется: появится обратная запись, остатки вернутся. Причина обязательна.</p>${sel('Причина', ['Ошибка ввода', 'Дубль', 'Другое'], 0)}<div class="actions" style="margin-top:var(--sp-3)">${btn('Отменить смену', 'danger', 'refresh')}${btn('Назад', 'ghost')}</div>`) });
  const undone = () => frame('shift', 'Смена 01.11', '', `${banner('success', 'check', 'Смена записана, списано 10 позиций')}<p class="t-small t-muted">Ошибка? Отменить можно сразу или позже из журнала.</p>`, { h: 300, toast: toast('Смена записана', 'Отменить') });
  const longRow = () => frame('ing', 'Ингредиенты', '', tbl('1.5fr .9fr .9fr', ['Название', 'Цена упаковки', 'Закупка за ед.'], [{ c: ['Сироп «Солёная карамель с ароматом печёного яблока и корицы» (сезонный, ограниченная партия)<span class="muted">бутылка 0,7 л · мл</span>', rub(1284.5), f(1.835, 3) + ' ₽/мл'] }, { c: ['Зерно эспрессо', rub(1450), f(1.45, 3) + ' ₽/г'] }]), { h: 300 });

  // ── «Стойка» бариста (телефон) ──
  const keypad = () => `<div class="keypad" role="group" aria-label="Цифры PIN">${[1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => `<button type="button" data-key="${n}" aria-label="${n}">${n}</button>`).join('')}<button type="button" class="is-aux" data-key="clr" aria-label="Очистить">${ic('x')}</button><button type="button" data-key="0" aria-label="0">0</button><button type="button" class="is-aux" data-key="del" aria-label="Стереть">${ic('chev', '')}</button></div>`;
  const dots = n => `<div class="pin-dots" role="img" aria-label="Введено ${n} из 6 цифр">${Array.from({ length: 6 }, (_, i) => `<i class="${i < n ? 'is-on' : ''}"></i>`).join('')}</div>`;
  const cscr = (title, inner, o = {}) => `<div class="app"><header class="topbar"><h1 class="t-h3">${title}</h1>${o.right || `<span class="tag">${ic('lock', 'ic--sm')}Стойка</span>`}</header><main class="scroll ${o.center ? 'scroll--center' : ''}"><div class="col">${inner}</div></main>${o.overlay || ''}</div>`;
  const cPin = (n, st, live) => cscr('Стойка', `<div class="pinbox" ${live ? 'data-pin' : ''}><p class="t-body t-muted" style="text-align:center">${st === 'exp' ? 'Сессия закончилась. Введи PIN' : 'Введи свой PIN'}</p>${dots(n)}<p class="t-small pin-msg ${st === 'wrong' ? 'is-err' : ''}" role="status">${st === 'wrong' ? 'PIN не подошёл. Осталось попыток: 3' : '&nbsp;'}</p>${keypad()}${bigbtn('Войти', 'primary', '', n < 6 ? 'disabled' : '')}</div>`, { right: '<span class="tag">смена бариста</span>' });
  const cBlock = () => cscr('Стойка', `<div class="state state--error"><div class="state__art">${ic('lock', 'ic--lg')}</div><h2 class="t-h2">Слишком много попыток</h2><p class="t-small t-balance">Подожди <b class="t-num">14:32</b> или попроси владельца разблокировать.</p></div>`, { center: 1 });
  const cSurge = () => cscr('Стойка', `<div class="state state--error"><div class="state__art">${ic('lock', 'ic--lg')}</div><h2 class="t-h2">Выдача приостановлена</h2><p class="t-small t-balance">Было слишком много неверных вводов. Владелец разблокирует выдачу в кабинете.</p><span class="state__code">E-PIN-LOCK</span></div>`, { center: 1 });
  const cCode = (st) => cscr('Стойка', `<div class="who"><span class="avatar avatar--tx">А</span><div><b>Аня</b><span class="t-small t-muted"> · сессия до 02:10</span></div></div>${lab('Код заявки гостя', `<input class="input code-in" value="${st === 'bad' ? '7K2Q' : '7K'}" inputmode="text" autocapitalize="characters" autocomplete="off" maxlength="4" aria-label="Код заявки" ${st === 'bad' ? 'aria-invalid="true"' : ''}>`, st === 'bad' ? `${ic('alert', 'ic--sm')}Код не найден. Проверь экран гостя: заявка могла истечь` : 'Четыре символа. Нет букв O, I, L и цифр 0, 1', st === 'bad' ? 'is-error' : '')}${bigbtn('Найти', 'primary', '', st === 'bad' ? '' : 'disabled')}<button type="button" class="btn btn--secondary btn--block">${ic('qr')}Код визита для гостя без NFC</button><p class="t-small" style="color:var(--warning)">Не показывай этот экран гостям.</p>`, { right: '<button class="btn btn--ghost btn--sm">Выйти</button>' });
  const cCard = (ov) => cscr('Выдача', `<div class="card card--glow" style="display:grid;gap:var(--sp-3)"><div class="who"><span class="avatar avatar--tx">М</span><div class="row__main"><strong class="t-h3 t-clip">МедовыйКот</strong><span class="t-small">Орион · фаза 8 · код 7K2Q</span></div></div><div class="divider"></div><div class="demo">${ic('gift')}<strong>Награда: любой напиток до 250 ₽</strong></div><p class="t-small">Заявка ждёт ещё <b class="t-num">2:10</b>. Выдавай вместе с покупкой.</p></div><div class="demo"><button class="btn btn--primary btn--lg" style="flex:1">Выдать</button><button class="btn btn--secondary btn--lg">Отклонить</button></div>`, { right: '<button class="btn btn--ghost btn--sm">Назад</button>', overlay: ov });
  const cDone = () => cscr('Готово', `<div class="state state--ok"><div class="state__art">${ic('check', 'ic--lg')}</div><h2 class="t-h2">Награда выдана</h2><p class="t-small t-balance">МедовыйКот · 14:21 · выдала Аня</p><div class="state__actions"><button class="btn btn--primary btn--lg">Следующая заявка</button></div></div>`, { center: 1 });
  const cState = (k, h, p, a) => cscr('Выдача', `<div class="state state--${k}"><div class="state__art">${ic(k === 'ok' ? 'check' : 'alert', 'ic--lg')}</div><h2 class="t-h2">${h}</h2><p class="t-small t-balance">${p}</p><div class="state__actions"><button class="btn btn--primary btn--lg">${a}</button></div></div>`, { center: 1 });
  const cOffline = () => cscr('Стойка', `${banner('offline', 'wifi-off', 'Нет сети. Выдать награду нельзя')}<p class="t-small t-muted">Награды без сети не выдаём: заявка могла истечь или быть выдана на другом устройстве. Сеть вернётся — продолжим.</p>${bigbtn('Повторить', 'primary', 'refresh')}`);
  const cphone = (inner, label, w = 390, o = {}) => `<div class="phone-cell"><div class="phone ${o.short ? 'phone--short' : ''} sky adm--touch-1" style="--pw:${w}px;${o.h ? `height:${o.h}px;` : ''}">${inner}</div><span class="lbl">${label}</span></div>`;

  // ── Владелец с телефона ──
  const mob = (fn, label, w, o = {}) => { const d = document.createElement('div'); d.innerHTML = fn(); const a = d.firstElementChild; a.classList.add('adm--fill'); a.classList.remove('adm--touch-0'); a.classList.add('adm--touch-1'); a.style.removeProperty('--h'); return `<div class="phone-cell"><div class="phone" style="--pw:${w || 390}px;${o.h ? `height:${o.h}px` : ''}">${a.outerHTML}</div><span class="lbl">${label} · ${w || 390}</span></div>`; };
  const mStock = () => frame('stock', 'Склад', '', `${search('Найти позицию', '')}${catTabs()}<div class="actions">${btn('Поставка', 'primary', 'truck')}${btn('Списание', 'secondary', 'trash')}${btn('Инвентаризация', 'secondary', 'clip')}</div>` + tbl('1.4fr 1fr 1fr 1.4fr 1.1fr', ['Ингредиент', 'Остаток', 'Минимум', 'Хватит на', 'Уровень'], stockRows().slice(0, 6)), { h: 700 });
  const mDelivery = () => frame('deliv', 'Принять поставку', '', `${lab('Поставщик', '<select class="input"><option>Молочный двор</option></select>')}${card('Строка 1 из 2', `${lab('Ингредиент', '<select class="input"><option>Молоко 3,2 %</option></select>')}<div class="fgrid">${step('Упаковок', 24, 'уп.', '1 уп. = 1 л')}${money('Цена упаковки', '102,00', 'Было 98 ₽ (+4 %)')}</div>${date('Годен до', '2026-11-08')}`)}<div class="actions">${btn('Добавить строку', 'secondary', 'plus')}</div><div class="adm__cta">${bigbtn('Принять поставку', 'primary', 'check')}</div>`, { h: 800 });
  const mInventory = () => frame('inv', 'Инвентаризация', '', `<div class="progress"><i style="--w:30%"></i></div><span class="t-small t-muted">Посчитано 3 из 10 · черновик сохранён на телефоне</span>${card('Сироп «Ваниль»', `<p class="t-small t-muted">Сколько сейчас на полке? Учётный остаток скрыт.</p>${num('Факт', '', 'мл', 'Можно «упаковки + остаток»: 3 бут. + 400 мл', { mode: 'decimal', extra: 'placeholder="не считали" autofocus' })}`)}<div class="adm__cta">${bigbtn('Дальше', 'primary')}${btn('Пропустить', 'ghost')}</div>`, { h: 700 });
  const mWriteoff = () => frame('wo', 'Списание', '', `${lab('Что', seg(['Ингредиент', 'Позиция'], 0))}${lab('Ингредиент', '<select class="input"><option>Молоко 3,2 %</option></select>')}<div class="fgrid">${num('Количество', '2400', 'мл', '', { mode: 'decimal' })}${sel('Причина', ['Брак', 'Просрочка', 'Дегустация', 'Угощение', 'Другое'], 1)}</div><div class="calc"><div><span>Стоимость</span><b>${rub(2400 * P(ig('milk')))}</b></div></div><div class="adm__cta">${bigbtn('Списать', 'primary', 'check')}</div>`, { h: 680 });
  const mShift = () => frame('shift', 'Смена 01.11', '', `${search('Найти позицию', '')}${chips(['Все', 'Только с продажами'], [0])}${REC.map(r => `<div class="sp-between mrow"><span>${r.n}<span class="t-small t-muted"> ${vl(r)}</span></span>${step('', '', '').replace('value=""', 'value="" placeholder="0"')}</div>`).join('')}<span class="t-small t-muted">CSV из кассы — на компьютере</span><div class="adm__cta">${bigbtn('Записать смену', 'primary', 'check')}</div>`, { h: 800 });
  const mUnlock = () => frame('game', 'Стойка: PIN и метка', '', `${banner('error', 'lock', 'Выдача приостановлена: много неверных вводов')}${card('Разблокировать выдачу', `<p class="t-small t-muted">Подтвердите паролем, затем выберите бариста для нового PIN или просто снимите блок.</p><div class="actions">${bigbtn('Снять блок', 'primary', 'lock')}</div>`)}${card('Бариста', tbl('1fr', [''], [['Аня'], ['Игорь']].map(r => ({ c: [`<b>${r[0]}</b><div class="actions" style="margin-top:var(--sp-2)">${btn('Сменить PIN', 'secondary', 'lock')}${btn('Отключить', 'ghost')}</div>`] }))))}${card('Метка', `${sw('Метка принимает касания', true)}`)}`, { h: 700, overlay: '' });
  const mMore = () => frame('more', 'Ещё', '', `<div class="drawer">${[['game', 'moon', 'Игра: награды, игроки, метка', 0], ['rec', 'book', 'Техкарты (просмотр)', 0], ['menu', 'tag', 'Меню и цены (одна цена)', 0], ['buy', 'cart', 'Закупка (просмотр, копирование)', 0], ['log', 'log', 'Журнал', 0], ['ing', 'box', 'Позиции склада: создание и правка', 1], ['rep', 'chart2', 'Отчёты и CSV', 1], ['sys', 'cog', 'Настройки, роли, копии', 1], ['gp', 'moon', 'Параметры игры и сезон', 1]].map(r => `<button type="button" class="adm__nav ${r[3] ? 'is-off' : ''}">${ic(r[1])}<span>${r[2]}</span>${r[3] ? '<span class="tag">на компьютере</span>' : ''}</button>`).join('')}<button type="button" class="adm__nav">${ic('lock')}<span>Выйти на всех устройствах</span></button></div>`, { h: 700 });

  const MATRIX = [['Стойка: PIN, выдача, отклонение', 'full', 'основной сценарий на стойке'], ['Разблокировка и смена PIN бариста', 'full', 'нужен пароль; блок случается на смене'], ['Метка вкл/выкл', 'full', 'подтверждение и отмена 10 с'], ['Обзор, «требует внимания», журнал наград', 'full', 'быстрый взгляд'], ['Остатки, поставка, списание, инвентаризация', 'full', 'по одной позиции, на складе'], ['Ввод смены', 'part', 'счётчики; без CSV кассы'], ['Закупка', 'part', 'просмотр и «Скопировать»'], ['Игроки', 'part', 'поиск, скрыть, блок'], ['Меню и цены', 'part', 'просмотр и правка одной цены'], ['Техкарты', 'part', 'только просмотр'], ['Ингредиенты: создание и правка', 'no', 'много связанных полей'], ['Отчёты, импорт и экспорт CSV, справочники', 'no', 'файлы и широкие таблицы'], ['Параметры игры, сезон', 'no', 'редкие и рискованные действия'], ['Роли, пароль, резервные копии', 'no', 'безопасность (кроме «выйти везде»)']];
  const matrix = () => `<div class="tbl" style="--cols:1.6fr .8fr 1.6fr"><div class="tbl__head"><span>Функция</span><span>Телефон</span><span>Почему</span></div>${MATRIX.map(r => `<div class="tbl__row"><span>${r[0]}</span><span data-l="Телефон">${r[1] === 'full' ? tag('полностью', 'success') : r[1] === 'part' ? tag('урезано', 'warn') : tag('на компьютере', 'soft')}</span><span data-l="Почему" class="t-small t-muted">${r[2]}</span></div>`).join('')}</div>`;

  // ── Доски ──
  const PN = (t, html, wide = true) => `<div class="panel" style="${wide ? 'flex-basis:100%' : ''}"><h3>${t}</h3>${html}</div>`;
  const H = (t, p) => `<div class="board__head"><h2 class="t-h1">${t}</h2><p>${p}</p></div>`;
  const BOARDS = {
    'adm-matrix': H('Что доступно с телефона', 'Первый приоритет на телефоне: «Стойка», то есть PIN и подтверждение подарков. Дальше склад и смена. Редкое и рискованное остаётся на компьютере. Навигация телефона: нижняя панель из пяти пунктов, остальное в «Ещё».') + `<div class="grid">${PN('Таблица доступности', matrix())}<div class="phone-cell">${mob(mMore, 'Ещё: ящик с пометкой «на компьютере»')}</div></div>`,
    'adm-counter': H('Стойка бариста (телефон)', 'Личный PIN, цифровая панель на экране, поле кода заявки, карточка с ником и таймером, выдать или отклонить. Крупные кнопки 64 px, не гаснущий экран. Награду без сети не выдаём. Живой пример: нажимайте цифры на первом экране.') +
      `<div class="grid">${cphone(cPin(2, '', true), 'Вход: PIN (нажимайте цифры)')}${cphone(cPin(6, 'wrong'), 'Неверный PIN')}${cphone(cBlock(), 'Блок 15 минут', 390, { short: 1 })}${cphone(cPin(0, 'exp'), 'Сессия истекла')}${cphone(cCode(), 'Код заявки: ввод')}${cphone(cCode('bad'), 'Код не найден')}${cphone(cCard(), 'Карточка заявки')}${cphone(cCard(sheet(`<h3 class="t-h3">Почему отклоняем?</h3><div class="stackc" style="margin-top:var(--sp-3)">${['Нет покупки', 'Гость ушёл', 'Подозрение на несколько профилей', 'Другое'].map(t => `<button class="btn btn--secondary btn--lg btn--block">${t}</button>`).join('')}<button class="btn btn--ghost btn--block">Назад</button></div><p class="t-small t-muted" style="margin-top:var(--sp-3)">Штампы вернутся гостю.</p>`)), 'Отклонить: причина')}${cphone(cDone(), 'Выдана', 390, { short: 1 })}${cphone(cState('warn', 'Уже выдана', 'Эта заявка уже выдана 14:21 (Аня). Второй раз не выдаём.', 'Закрыть'), 'Уже выдана', 390, { short: 1 })}${cphone(cState('warn', 'Заявка истекла', 'Прошло больше 3 минут. Штампы у гостя целы, пусть создаст новую.', 'Закрыть'), 'Истекла', 390, { short: 1 })}${cphone(cState('error', 'Награды на сегодня закончились', 'Выдано 15 из 15. Гость увидит «Загляни завтра».', 'Закрыть'), 'Потолок K', 390, { short: 1 })}${cphone(cSurge(), 'Блок по всплеску', 390, { short: 1 })}${cphone(cOffline(), 'Нет сети', 390, { short: 1 })}</div>`,
    'adm-login': H('Кабинет: вход и безопасность', 'Отдельный адрес. Логин выбирает владелец. Пять неверных попыток дают паузу 15 минут; повторный пароль нужен перед опасными действиями; сессия не бессрочная.') + `<div class="grid">${['empty', 'wrong', 'block', 'exp', 'caps'].map((s, i) => `<div class="panel"><h3>${['Пусто', 'Неверный пароль', 'Блок 15 минут', 'Сессия закончилась', 'Caps Lock'][i]}</h3>${loginCard(s)}</div>`).join('')}<div class="panel"><h3>Восстановление</h3>${recoverCard()}</div><div class="panel"><h3>Повторный пароль</h3>${reauth()}</div>${PN('Безопасность: сессии, пароль, устройства «Стойки»', sessionsPage())}</div>`,
    'adm-game': H('Кабинет: обзор и игра', 'Меню слева одно на все экраны. Элементы подобраны под данные: часовой пояс из списка с поиском, числа счётчиком, часы из списка, даты выбором.') + `<div class="grid">${PN('Обзор', overview())}${PN('Игра: параметры (часовой пояс: живой список, наберите «екат», «+3» или «Омск»)', gameParams())}${PN('Игра: журнал наград', gameRewards())}${PN('Игра: игроки (меню действий открыто)', gamePlayers())}${PN('Игра: бариста и личные PIN', gameBarista())}${PN('Смена PIN бариста', pinChange(), false)}${PN('Игра: сезон', gameSeason())}</div>`,
    'adm-calc': H('Калькулятор себестоимости и остатков', `Закупка за единицу и себестоимость с потерями показаны раздельно. Расчёты живые, числа одни на все разделы. Допущения: цель ${SET.target} %, покрытие ${SET.cover} дн., доставка ${SET.delivery} дн.`) + `<div class="grid">${PN('Позиции склада: категории, список и карточка с формулой', ingList())}${PN('Техкарты: размеры 300 и 400 мл, состав и разбивка', recList())}${PN('Техкарта без объёма: эспрессо', recList('esp'))}${PN('Техкарты: редактор состава (слева состав, справа добавки)', recEditor())}${PN('Ошибка в редакторе: цикл вложенности', recEditor(true))}${PN('Полуфабрикат: выход партии', semiForm())}${PN('Меню и цены (введите цену, Enter)', menuPrices())}${PN('Остатки и запас в днях', stockList())}${PN('Поставка: накладная', delivery())}${PN('Поставка задним числом', delivery(true))}${PN('Смена: продажи, награды, списание', shift())}${PN('Списание', writeoff())}${PN('Инвентаризация вслепую', inventory(false))}${PN('Инвентаризация: расхождения', inventory(true))}${PN('Закупка', buy())}${PN('Отчёты', rep())}${PN('Импорт продаж из кассы', importCsv())}${PN('Справочники', refs())}</div>`,
    'adm-sys': H('Кабинет: настройки и журнал', 'Целевые показатели, роли, резервные копии, журнал с фильтрами и значениями «было / стало».') + `<div class="grid">${PN('Настройки', settings())}${PN('Журнал действий', logPage())}</div>`,
    'adm-states': H('Кабинет: состояния и ошибки', 'Пусто (по разделам), загрузка, ошибка сети, нет цен, остаток в минус, конфликт правок с выбором, подтверждение словом, сторно, успех с «Отменить», длинное название.') + `<div class="grid">${PN('Пусто: ингредиенты', empty('ing'), false)}${PN('Пусто: техкарты', empty('rec'), false)}${PN('Пусто: смены', empty('shift'), false)}${PN('Пусто: награды', empty('rew'), false)}${PN('Загрузка', loading(), false)}${PN('Ошибка сети', errPage(), false)}${PN('Не хватает цен', missing(), false)}${PN('Остаток уйдёт в минус', negative(), false)}${PN('Конфликт правок', conflict(), false)}${PN('Необратимое: слово', confirmEnd(), false)}${PN('Сторно смены', reverse(), false)}${PN('Успех с «Отменить»', undone(), false)}${PN('Длинное название', longRow(), false)}</div>`,
    'adm-mobile': H('Кабинет на телефоне (владелец)', 'Склад, поставка по строке, списание, инвентаризация по одной позиции вслепую, смена счётчиками, разблокировка Стойки. Нижняя панель 44+ px, зоны нажатия по типу указателя.') + `<div class="grid">${mob(overview, 'Обзор')}${mob(mUnlock, 'Разблокировка Стойки и метка')}${mob(mStock, 'Склад')}${mob(mDelivery, 'Поставка')}${mob(mInventory, 'Инвентаризация')}${mob(mWriteoff, 'Списание')}${mob(mShift, 'Смена')}${mob(buy, 'Закупка (просмотр)')}${mob(menuPrices, 'Меню и цены')}${mob(recList, 'Техкарта (просмотр)')}${mob(ingList, 'Позиции склада: только на компьютере')}</div>`,
    'adm-widths': H('Ширины и устройства', 'Телефон 320, 360, 390, 430; планшет книжно 768 (боковое меню); планшет альбомно 1024 (сенсорный, 44 px, таблицы). Раскладка зависит от ширины самого кабинета, зона нажатия — от типа указателя.') + `<div class="grid">${cphone(cPin(3), 'Стойка · 320', 320)}${cphone(cPin(3), 'Стойка · 360', 360)}${cphone(cPin(3), 'Стойка · 430', 430)}${mob(stockList, 'Склад', 320)}${mob(stockList, 'Склад', 360)}${mob(stockList, 'Склад', 430)}${mob(overview, 'Обзор (планшет книжно)', 768)}${PN('Планшет альбомно, 1024, сенсорный', `<div style="width:1024px;max-width:100%">${stockList().replace('adm--touch-0', 'adm--touch-1')}</div>`)}</div>`,
  };
  function build() {
    Object.entries(BOARDS).forEach(([id, html]) => { const el = document.getElementById(id); if (el) el.innerHTML = html; });
    wrapSelects(document);
    document.querySelectorAll('[data-tz]').forEach(initTz);
    document.querySelectorAll('.menu[data-open-init]').forEach(m => toggleMenu(m.parentElement.querySelector('[data-menu]'), true));
    // цена: пересчёт по Enter или уходу с поля
    document.addEventListener('input', e => {
      const t = e.target.closest('[data-price]'); if (t) { const d = t.parentElement.querySelector('.dirty'); if (d) d.hidden = false; }
      const rh = e.target.closest('[data-rew]'); if (rh && e.target.type === 'search') rewUpdate(rh);
    });
    const commit = e => { const t = e.target.closest && e.target.closest('[data-price]'); if (!t) return; const id = t.dataset.price; const v = parseFloat(t.value.replace(',', '.')); price[id] = isFinite(v) && v >= 0 ? v : price[id]; document.querySelectorAll('[data-menu-body]').forEach(b => { b.innerHTML = menuBody(); }); };
    document.addEventListener('change', commit);
    document.addEventListener('keydown', e => {
      if (e.key === 'Enter' && e.target.closest && e.target.closest('[data-price]')) { e.preventDefault(); e.target.blur(); }
      if (e.key === 'Escape') closeMenus();
    });
    // меню действий, переключатели, статусы, вкладки
    document.addEventListener('click', e => {
      const mb = e.target.closest('[data-menu]'); if (mb) { toggleMenu(mb); return; }
      if (!e.target.closest('.menu') || e.target.closest('.menu .pop__item')) closeMenus();
      const adm = e.target.closest('.adm'); if (!adm) return;
      const sg = e.target.closest('.seg > button'), ch = e.target.closest('.chip--select'), tb = e.target.closest('.tabs > button[role=tab]');
      if (sg) sg.parentElement.querySelectorAll('button').forEach(b => b.setAttribute('aria-pressed', String(b === sg)));
      if (ch) ch.setAttribute('aria-pressed', String(ch.getAttribute('aria-pressed') !== 'true'));
      if (tb) {
        tb.parentElement.querySelectorAll('[role=tab]').forEach(b => b.setAttribute('aria-selected', String(b === tb)));
        if (tb.parentElement.hasAttribute('data-catf')) { const key = tb.dataset.v; adm.querySelectorAll('[data-cat]').forEach(r => { r.hidden = !!key && r.dataset.cat !== key; }); }
      }
      const rh = e.target.closest('[data-rew]'); if (rh && (sg || ch)) rewUpdate(rh);
    });
    document.addEventListener('scroll', e => { if (e.target.classList && e.target.classList.contains('adm__main')) closeMenus(); }, true);
    // живая цифровая панель PIN
    document.addEventListener('click', e => {
      const k = e.target.closest('[data-key]'); if (!k) return; const box = k.closest('[data-pin]'); if (!box) return;
      let n = box.querySelectorAll('.pin-dots i.is-on').length; const v = k.dataset.key; n = v === 'clr' ? 0 : v === 'del' ? Math.max(0, n - 1) : Math.min(6, n + 1);
      box.querySelectorAll('.pin-dots i').forEach((d, i) => d.classList.toggle('is-on', i < n)); const g = box.querySelector('.btn--primary'); if (g) g.disabled = n < 6;
    });
  }
  document.addEventListener('DOMContentLoaded', build);
})();
