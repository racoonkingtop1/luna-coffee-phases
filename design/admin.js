/* Кабинет владельца: данные для макетов и сборка экранов.
   Расчёты (цена за единицу, себестоимость, доля, запас в днях) считаются кодом по правилам раздела 13.3 спецификации,
   поэтому числа на холсте всегда согласованы между экранами. Деньги в рублях для читаемости макета (в сервисе будут копейки). */
(function () {
  const $ = (s, r) => (r || document).querySelector(s);
  const f = (n, d = 2) => n.toLocaleString('ru-RU', { minimumFractionDigits: d, maximumFractionDigits: d });
  const rub = n => f(n) + ' ₽';
  const q = (n, d) => f(n, d == null ? (Number.isInteger(n) ? 0 : 1) : d);
  const ic = (n, c) => `<svg class="ic ${c || ''}" aria-hidden="true"><use href="#i-${n}"/></svg>`;
  const TARGET = 30, CRIT = 45, COVER = 7;

  // ── Данные ──
  const ING = [
    { id: 'bean', n: 'Зерно эспрессо', u: 'г', pack: 1000, pu: 'пачка 1 кг', price: 1450, loss: 2, min: 3000, stock: 4200, sup: 'Обжарщик «Ястреб»' },
    { id: 'milk', n: 'Молоко 3,2 %', u: 'мл', pack: 1000, pu: 'пакет 1 л', price: 98, loss: 3, min: 12000, stock: 52000, sup: 'Молочный двор' },
    { id: 'oat', n: 'Овсяное молоко', u: 'мл', pack: 1000, pu: 'пакет 1 л', price: 210, loss: 3, min: 4000, stock: 14000, sup: 'Молочный двор' },
    { id: 'van', n: 'Сироп «Ваниль»', u: 'мл', pack: 1000, pu: 'бутылка 1 л', price: 640, loss: 1, min: 500, stock: 3400, sup: 'Сиропы Урала' },
    { id: 'car', n: 'Сироп «Карамель»', u: 'мл', pack: 1000, pu: 'бутылка 1 л', price: 640, loss: 1, min: 500, stock: 1800, sup: 'Сиропы Урала' },
    { id: 'coc', n: 'Какао-порошок', u: 'г', pack: 1000, pu: 'пакет 1 кг', price: 980, loss: 1, min: 500, stock: 1500, sup: 'Сладкий опт' },
    { id: 'cup', n: 'Стакан 250 мл', u: 'шт', pack: 100, pu: 'упаковка 100 шт', price: 780, loss: 0, min: 200, stock: 420, sup: 'Упаковка-Про' },
    { id: 'lid', n: 'Крышка', u: 'шт', pack: 100, pu: 'упаковка 100 шт', price: 360, loss: 0, min: 200, stock: 150, sup: 'Упаковка-Про' },
  ];
  const REC = [
    { id: 'ame', n: 'Американо', cat: 'Кофе', vol: '250 мл', price: 160, sales: 18, items: [['bean', 18], ['cup', 1], ['lid', 1]] },
    { id: 'cap', n: 'Капучино', cat: 'Кофе', vol: '250 мл', price: 220, sales: 30, items: [['bean', 18], ['milk', 160], ['cup', 1], ['lid', 1]] },
    { id: 'lat', n: 'Латте', cat: 'Кофе', vol: '350 мл', price: 260, sales: 24, items: [['bean', 18], ['milk', 250], ['cup', 1], ['lid', 1]] },
    { id: 'raf', n: 'Раф ванильный', cat: 'Авторские', vol: '300 мл', price: 300, sales: 12, items: [['bean', 18], ['milk', 200], ['van', 20], ['cup', 1], ['lid', 1]] },
    { id: 'oal', n: 'Латте на овсяном', cat: 'Кофе', vol: '350 мл', price: 190, sales: 8, items: [['bean', 18], ['oat', 250], ['cup', 1], ['lid', 1]] },
    { id: 'coc', n: 'Какао', cat: 'Не кофе', vol: '250 мл', price: 200, sales: 6, items: [['coc', 20], ['milk', 200], ['cup', 1], ['lid', 1]] },
  ];
  const ig = id => ING.find(i => i.id === id);
  const unitCost = i => i.price / i.pack / (1 - i.loss / 100);
  const cost = (r, ov) => r.items.reduce((s, [id, qty]) => s + qty * unitCost(ig(id)), 0);
  const perDay = i => REC.reduce((s, r) => s + r.sales * (r.items.find(x => x[0] === i.id) || [0, 0])[1], 0) / (1 - i.loss / 100);
  const days = i => perDay(i) ? i.stock / perDay(i) : null;
  const lvl = i => { const d = days(i); if (d == null) return 'none'; return (d < 3 || i.stock < i.min) ? 'crit' : d < COVER ? 'warn' : 'ok'; };
  const LV = { ok: 'Нормально', warn: 'Внимание', crit: 'Критично', none: 'Мало данных' };
  const share = (r, price) => price > 0 ? cost(r) / price * 100 : null;
  const share_cls = s => s == null ? 'none' : s > CRIT ? 'crit' : s > TARGET ? 'warn' : 'ok';
  const SH = { ok: 'В норме', warn: 'Выше цели', crit: 'Критично', none: 'Цена не задана' };
  const need = i => { const d = perDay(i); const raw = d * COVER - i.stock; return raw > 0 ? Math.ceil(raw / i.pack) : 0; };
  const price = {}; REC.forEach(r => price[r.id] = r.price);

  // ── Глобальное меню кабинета (определено один раз, подставляется во все экраны) ──
  const NAV = [
    ['Кабинет', [['overview', 'home', 'Обзор'], ['game', 'moon', 'Игра']]],
    ['Калькулятор', [['ing', 'box', 'Ингредиенты'], ['rec', 'book', 'Техкарты'], ['menu', 'tag', 'Меню и цены'], ['stock', 'chart', 'Остатки'], ['deliv', 'truck', 'Поставки'], ['shift', 'cup', 'Смена'], ['inv', 'clip', 'Инвентаризация'], ['buy', 'cart', 'Закупка'], ['rep', 'chart2', 'Отчёты']]],
    ['Система', [['log', 'log', 'Журнал']]],
  ];
  const crit = ING.filter(i => lvl(i) === 'crit').length;
  const side = active => `<aside class="adm__side" aria-label="Разделы кабинета"><div class="adm__brand">${ic('moon')}Кабинет</div>` +
    NAV.map(([g, items]) => `<div class="adm__grp">${g}</div>` + items.map(([id, i, t]) => `<button type="button" class="adm__nav" ${id === active ? 'aria-current="page"' : ''}>${ic(i)}${t}${id === 'stock' && crit ? `<span class="badge badge--danger">${crit}</span>` : ''}</button>`).join('')).join('') + `</aside>`;
  const frame = (active, title, actions, body, o = {}) => `<div class="adm ${o.fill ? 'adm--fill' : ''}" style="--h:${o.h || 560}px">${o.overlay || ''}<div class="adm__in">${side(active)}<main class="adm__main"><header class="adm__head"><h2 class="t-h2">${title}</h2><div class="actions">${actions || ''}</div></header>${body}</main></div></div>`;
  const dialog = html => `<div class="overlay overlay--center"><div class="scrim"></div><div class="card" role="dialog" aria-modal="true">${html}</div></div>`;

  // ── Кирпичики ──
  const tbl = (cols, heads, rows, o = {}) => `<div class="tbl" style="--cols:${cols}"><div class="tbl__head">${heads.map(h => `<span>${h}</span>`).join('')}</div>${rows.map(r => `<div class="tbl__row ${r.cls || ''}">${r.c.map((c, i) => `<span data-l="${heads[i]}" class="${(o.right || []).includes(i) ? 'r' : ''} ${heads[i] === '' ? 'act' : ''}">${c}</span>`).join('')}</div>`).join('')}${o.foot ? `<div class="tbl__foot">${o.foot}</div>` : ''}</div>`;
  const kpi = (l, v, d, cls) => `<div class="card kpi"><span class="kpi__l">${l}</span><span class="kpi__v">${v}</span><span class="kpi__d ${cls || ''}">${d || ''}</span></div>`;
  const fld = (l, v, u, hint, cls = '') => `<label class="field ${cls}"><span class="field__label">${l}</span>${u ? `<span class="inunit"><input class="input" value="${v}" inputmode="decimal"><span>${u}</span></span>` : `<input class="input" value="${v}">`}${hint ? `<span class="field__hint">${hint}</span>` : ''}</label>`;
  const lv = k => `<span class="lvl lvl--${k}">${LV[k]}</span>`;
  const btn = (t, c = 'secondary', i, extra = '') => `<button type="button" class="btn btn--${c} btn--sm" ${extra}>${i ? ic(i, 'ic--sm') : ''}${t}</button>`;
  const seg = (items, on) => `<div class="seg" style="max-width:100%;overflow-x:auto">${items.map((t, i) => `<button type="button" aria-pressed="${i === on}">${t}</button>`).join('')}</div>`;
  const sw = (t, on) => `<label class="switch"><input type="checkbox" ${on ? 'checked' : ''}><span class="switch__track"></span>${t}</label>`;
  const card = (h, body, act) => `<section class="card stackc"><div class="cardh"><h3>${h}</h3>${act || ''}</div>${body}</section>`;
  const slots = (n, filled) => `<div class="code-slots">${Array.from({ length: n }, (_, i) => `<div class="code-slot ${i < filled ? 'is-filled' : i === filled ? 'is-active' : ''}">${i < filled ? '•' : ''}</div>`).join('')}</div>`;
  const banner = (c, i, t) => `<div class="banner banner--${c}" style="border-radius:var(--r-md)">${ic(i)}<span>${t}</span></div>`;
  const wd = (n, t) => `${n} ${t}`;

  // ── Вход ──
  const loginCard = (st) => {
    const wrong = st === 'wrong', block = st === 'block', exp = st === 'exp';
    return `<div class="adm adm--bare sky" style="--h:430px"><div class="adm__in"><div class="card card--glass stackc" style="width:min(100%,340px);position:relative">
      <div class="sp-between"><span class="t-h3">${ic('moon')} Кабинет</span><span class="tag">${ic('lock', 'ic--sm')}владелец</span></div>
      ${exp ? banner('info', 'clock', 'Сессия закончилась. Войдите снова, введённое сохранено') : ''}
      ${block ? banner('offline', 'lock', 'Слишком много попыток. Попробуйте через <b class="t-num">14:32</b>') : ''}
      <label class="field ${wrong ? 'is-error' : ''}"><span class="field__label">Логин</span><input class="input" value="${st === 'empty' ? '' : 'owner'}" ${block ? 'disabled' : ''}></label>
      <label class="field ${wrong ? 'is-error' : ''}"><span class="field__label">Пароль</span><input class="input" type="password" value="${st === 'empty' ? '' : '••••••••••'}" ${block ? 'disabled' : ''} ${wrong ? 'aria-invalid="true"' : ''}>${wrong ? `<span class="field__hint">${ic('alert', 'ic--sm')}Логин или пароль не подошли. Осталось попыток: 3</span>` : ''}</label>
      <button type="button" class="btn btn--primary btn--block" ${block || st === 'empty' ? 'disabled' : ''}>Войти</button>
      <span class="t-small t-muted">Вход только для владельца. Бариста работают на своей странице.</span></div></div></div>`;
  };

  // ── Обзор ──
  const wShare = (() => { const t = REC.reduce((s, r) => s + r.sales * price[r.id], 0), c = REC.reduce((s, r) => s + r.sales * cost(r), 0); return c / t * 100; })();
  const overview = () => frame('overview', 'Обзор', btn('Сегодня', 'secondary', 'clock') , `
    <div class="kpis">
      ${kpi('Визиты сегодня', '47', '↑ 8 к вчерашнему', 'is-up')}
      ${kpi('Игроков за неделю', '212', '↑ 19 новых', 'is-up')}
      <div class="card kpi"><span class="kpi__l">Награды сегодня</span><span class="kpi__v">6 <small>из 15</small></span><div class="meter meter--acc" style="--w:40%"><i></i></div><span class="kpi__d">2 ждут подтверждения</span></div>
      ${kpi('Доля себестоимости', f(wShare, 1) + ' <small>%</small>', 'цель ' + TARGET + ' %, по продажам', wShare > TARGET ? 'is-down' : 'is-up')}
    </div>
    <div class="split2">
      ${card('Требует внимания', `<div class="todo">
        ${ING.filter(i => lvl(i) === 'crit').map(i => `<div>${ic('alert', 'ic--sm')}<span><b>${i.n}</b>: хватит на ${q(days(i), 1)} дн.</span>${btn('В закупку', 'secondary')}</div>`).join('')}
        ${REC.filter(r => share_cls(share(r, price[r.id])) === 'crit').map(r => `<div>${ic('tag', 'ic--sm')}<span><b>${r.n}</b>: себестоимость ${f(share(r, price[r.id]), 0)} % от цены</span>${btn('Цена', 'secondary')}</div>`).join('')}
        <div>${ic('gift', 'ic--sm')}<span>2 награды ждут выдачи (до 2:10)</span>${btn('Журнал', 'secondary')}</div></div>`)}
      ${card('Метка на стойке', `<div class="sp-between"><span class="lvl lvl--ok">Включена</span><span class="t-small t-muted">последнее касание 3 мин назад</span></div><div class="calc"><div><span>Принято касаний сегодня</span><b>51</b></div><div><span>Отклонено подписью</span><b>0</b></div><div><span>Счётчик метки</span><b>18 204</b></div></div>`)}
    </div>
    ${card('Последние события', `<div class="log"><div><time>14:21</time><span>Награда выдана: <b>МедовыйКот</b></span></div><div><time>14:05</time><span>Поставка принята: молоко 3,2 %, 24 л</span></div><div><time>13:40</time><span>Игрок «Орионыч» скрыт из рейтинга</span></div><div><time>09:12</time><span>Вход в кабинет: owner, новое устройство</span></div></div>`)}`, { h: 640 });

  // ── Игра ──
  const gamePanel = (tab, inner, title) => frame('game', 'Игра', '', `${seg(['Параметры', 'Награды', 'Игроки', 'Сезон'], tab)}${inner}`, { h: 640 });
  const gameParams = () => gamePanel(0, `
    <div class="split2 split2--even">
      ${card('Правила награды', `<div class="fgrid">${fld('Штампов на награду, N', '8', 'шт.')}${fld('Наград в день, K', '15', 'шт.')}</div>${fld('Текст награды', 'Любой напиток до 250 ₽', '', 'Гость видит это на экране «Награда»')}<div class="fgrid">${fld('Смена игрового дня', '04:00', '', 'Визит в 03:30 считается вчерашним')}${fld('Часовой пояс', 'Екатеринбург (UTC+5)', '')}</div><div class="actions">${btn('Сохранить', 'primary', 'check')}${btn('Отменить', 'ghost')}</div>`)}
      <div class="stackc">
        ${card('Метка', `${sw('Метка принимает касания', true)}<p class="t-small t-muted">Выключите, если метку украли или заменили. Гости увидят «Метка сейчас недоступна».</p>`)}
        ${card('PIN бариста', `<div class="pinrow"><span class="field__label">Новый PIN (6 цифр)</span>${slots(6, 3)}<span class="field__label">Повторите PIN</span>${slots(6, 0)}</div><p class="t-small t-muted">После смены старый PIN перестаёт работать сразу, сессии бариста закроются. Скажите новый PIN сотрудникам лично.</p><div class="actions">${btn('Сменить PIN', 'primary', 'lock', 'disabled')}</div>`)}
      </div></div>`);
  const REW = [['14:21', 'МедовыйКот', 'Орион', 'выдана', 'Бариста Аня'], ['13:50', 'Луноход', 'Лира', 'выдана', 'Бариста Аня'], ['12:12', 'ТихаяСова', 'Лебедь', 'истекла', '—'], ['11:40', 'Орионыч', 'Орион', 'отклонена', 'Бариста Игорь'], ['10:05', 'Звёздочёт_7', 'Дракон', 'отменена гостем', '—']];
  const RB = { 'выдана': 'success', 'истекла': 'warn', 'отклонена': 'danger', 'отменена гостем': 'soft' };
  const gameRewards = () => gamePanel(1, `<div class="chips"><span class="chip">Сегодня</span><span class="chip chip--select" aria-pressed="false">Вчера</span><span class="chip chip--select" aria-pressed="false">Неделя</span><span class="chip chip--select" aria-pressed="true">Все статусы</span></div>
    ${tbl('70px 1.3fr 1fr 1.1fr 1.1fr', ['Время', 'Игрок', 'Созвездие', 'Статус', 'Кто выдал'], REW.map(r => ({ c: [r[0], `<b>${r[1]}</b>`, r[2], `<span class="badge badge--${RB[r[3]]}">${r[3]}</span>`, r[4]] })), { foot: '<span>Выдано сегодня: 6 из 15</span><span>Ждут: 2</span>' })}`);
  const gamePlayers = () => gamePanel(2, `<label class="field"><span class="field__label">Поиск по нику</span><span class="inunit"><input class="input" value="Орион"><span>${ic('search', 'ic--sm')}</span></span></label>
    ${tbl('1.6fr 1fr .8fr .8fr 1.4fr', ['Игрок', 'Созвездие', 'Звёзды', 'Визитов', ''], [['Орионыч', 'Орион', '41', '38'], ['Орион_Мастер', 'Орион', '12', '12'], ['СоваОрионов', 'Лебедь', '3', '3']].map((p, i) => ({ c: [`<b>${p[0]}</b>${i === 0 ? '<span class="muted">скрыт из рейтинга</span>' : ''}`, p[1], p[2], p[3], `<span class="actions">${btn(i === 0 ? 'Показать' : 'Скрыть ник', 'secondary')}${btn('Сбросить ник', 'ghost')}${btn('Блок', 'ghost')}</span>`] })))}
    <p class="t-small t-muted">Здесь нет имён, телефонов и почты: игра их не собирает. Блок отключает рейтинг и награды, данные остаются.</p>`);
  const gameSeason = () => gamePanel(3, `<div class="split2 split2--even">${card('Сезон 3', `<div class="sp-between"><span class="badge badge--success">идёт</span><span class="t-small t-muted">1 окт — 29 окт, день 12 из 29</span></div><div class="progress"><i style="--w:41%"></i></div><div class="todo"><div><span>Задание недели: 3 визита за неделю</span>${sw('', true)}</div><div><span>Фаза Луны: достигни 4 фазы</span>${sw('', true)}</div><div><span>Созвездие: помоги команде набрать 300 звёзд</span>${sw('', false)}</div></div>`)}
    ${card('Завершить сезон', `<p class="t-small t-muted">Топ-3 игроков и победившее созвездие получат значки. Награды в ожидании выдаются как обычно. Действие нельзя отменить.</p>${btn('Завершить сезон…', 'danger', 'alert')}`)}</div>`);

  // ── Калькулятор ──
  const ingList = () => {
    const sel = ig('milk');
    return frame('ing', 'Ингредиенты', btn('Добавить', 'primary', 'plus'), `<div class="split2">
      ${tbl('1.5fr .9fr .9fr .6fr', ['Название', 'Цена упаковки', 'Цена за ед.', 'Потери'], ING.map(i => ({ cls: 'is-click ' + (i === sel ? 'is-sel' : ''), c: [`${i.n}<span class="muted">${i.pu} · ${i.u}</span>`, rub(i.price), f(unitCost(i), 3) + ' ₽/' + i.u, i.loss + ' %'] })))}
      ${card('Молоко 3,2 %', `<div class="fgrid">${fld('Единица', 'мл', '')}${fld('Объём упаковки', '1000', 'мл')}${fld('Цена упаковки', f(sel.price), '₽')}${fld('Потери', '3', '%', 'Проливы, обрезь, усушка')}${fld('Минимальный остаток', '12000', 'мл')}${fld('Поставщик', 'Молочный двор', '')}</div>
      <div class="calc"><div class="formula">98 ÷ 1000 ÷ (1 − 0,03)</div><div class="tot"><span>Цена за 1 мл</span><b>${f(unitCost(sel), 4)} ₽</b></div></div><div class="actions">${btn('Сохранить', 'primary', 'check')}${btn('В архив', 'ghost', 'trash')}</div>`)}</div>`, { h: 600 });
  };
  const recDetail = (r) => {
    const rows = r.items.map(([id, qty]) => { const i = ig(id); return { id, i, qty, sum: qty * unitCost(i) }; }), tot = rows.reduce((s, x) => s + x.sum, 0);
    return { rows, tot };
  };
  const recList = () => {
    const r = REC[1], { rows, tot } = recDetail(r), cl = ['c1', 'c2', 'c3', 'c4'];
    return frame('rec', 'Техкарты', btn('Новая техкарта', 'primary', 'plus'), `<div class="split2">
      ${tbl('1.4fr .9fr .9fr', ['Позиция', 'Состав', 'Себестоимость'], REC.map(x => ({ cls: 'is-click ' + (x === r ? 'is-sel' : ''), c: [`${x.n}<span class="muted">${x.cat} · ${x.vol}</span>`, x.items.length + ' поз.', rub(cost(x))] })))}
      ${card(r.n + ', ' + r.vol, `${tbl('1.4fr .8fr .8fr', ['Ингредиент', 'Кол-во', 'Сумма'], rows.map(x => ({ c: [x.i.n, q(x.qty) + ' ' + x.i.u, rub(x.sum)] })), { right: [1, 2], foot: `<span>Себестоимость порции</span><span>${rub(tot)}</span>` })}
      <div class="split">${rows.map((x, k) => `<i class="${cl[k % 4]}" style="--w:${x.sum / tot * 100}%"></i>`).join('')}</div><div class="legend">${rows.map((x, k) => `<span class="${cl[k % 4]}"><i></i>${x.i.n} ${f(x.sum / tot * 100, 0)} %</span>`).join('')}</div>
      <div class="actions">${btn('Изменить состав', 'secondary', 'edit')}${btn('Копировать', 'ghost', 'copy')}</div>`)}</div>`, { h: 600 });
  };
  const menuBody = () => {
    const rows = REC.map(r => { const p = price[r.id], c = cost(r), s = share(r, p), k = share_cls(s), sug = Math.ceil(c / (TARGET / 100) / 5) * 5; return { cls: k === 'crit' ? 'is-crit' : k === 'warn' ? 'is-warn' : '', c: [`${r.n}<span class="muted">${r.cat}</span>`, rub(c), `<input class="input price-in" data-price="${r.id}" value="${p}" inputmode="numeric" aria-label="Цена ${r.n}">`, p > 0 ? rub(p - c) : '—', p > 0 ? f((p - c) / c * 100, 0) + ' %' : '—', `<span class="lvl lvl--${k}">${s == null ? 'Цена не задана' : f(s, 0) + ' %'}</span>`, k === 'ok' ? '<span class="muted">цена в норме</span>' : `<span>${sug} ₽ <span class="muted">для цели ${TARGET} %</span></span>`] }; });
    return tbl('1.3fr .8fr 1fr .8fr .7fr .9fr 1.1fr', ['Позиция', 'Себестоимость', 'Цена, ₽', 'Маржа', 'Наценка', 'Доля', 'Подсказка цены'], rows, { foot: `<span>Средняя доля по продажам</span><span>${f(wShare, 1)} % · цель ${TARGET} %</span>` });
  };
  const menuPrices = () => frame('menu', 'Меню и цены', btn('Скачать CSV', 'secondary', 'download'), `${banner('info', 'info', 'Измените цену: маржа и доля пересчитаются сразу. Цель ' + TARGET + ' %, красный от ' + CRIT + ' %.')}<div data-menu-body>${menuBody()}</div>`, { h: 600 });
  const stockList = (o = {}) => frame('stock', 'Остатки', btn('Списание', 'secondary', 'trash') + btn('Инвентаризация', 'secondary', 'clip'), `${tbl('1.4fr 1fr 1fr 1.4fr 1.1fr', ['Ингредиент', 'Остаток', 'Минимум', 'Хватит на', 'Уровень'], ING.map(i => { const d = days(i), k = lvl(i); return { cls: k === 'crit' ? 'is-crit' : k === 'warn' ? 'is-warn' : '', c: [i.n, q(i.stock) + ' ' + i.u, q(i.min) + ' ' + i.u, d == null ? '<span class="muted">мало данных</span>' : `<span class="meterc"><span class="meter ${k === 'crit' ? 'meter--crit' : k === 'warn' ? 'meter--warn' : ''}" style="--w:${Math.min(100, d / 14 * 100)}%"><i></i></span>${q(d, 1)} дн.</span>`, lv(k)] }; }))}<p class="t-small t-muted">Запас в днях считается по среднему расходу за 14 дней. Если данных меньше 3 дней, прогноза нет.</p>`, { h: 620 });
  const delivery = () => frame('deliv', 'Поставки', '', `<div class="split2 split2--even">${card('Принять поставку', `<div class="fgrid">${fld('Дата', '01.11.2026', '')}${fld('Поставщик', 'Молочный двор', '')}</div><div class="fgrid">${fld('Ингредиент', 'Молоко 3,2 %', '')}${fld('Количество', '24', 'уп.', '1 уп. = 1 л')}${fld('Цена упаковки', '102', '₽', 'Было 98 ₽ (+4 %)')}</div><div class="calc"><div><span>Остаток сейчас</span><b>52 000 мл</b></div><div><span>Придёт</span><b>24 000 мл</b></div><div class="formula">(52000 × 0,098 + 24000 × 0,102) ÷ 76000</div><div class="tot"><span>Новая цена за мл</span><b>${f((52000 * .098 + 24000 * .102) / 76000, 4)} ₽</b></div></div><div class="actions">${btn('Принять поставку', 'primary', 'check')}${btn('Отменить', 'ghost')}</div>`)}
    ${card('Недавние поставки', `<div class="log"><div><time>01.11</time><span>Молоко 3,2 %: 24 л по 102 ₽</span></div><div><time>30.10</time><span>Зерно эспрессо: 5 кг по 1 450 ₽</span></div><div><time>28.10</time><span>Стаканы: 300 шт по 7,80 ₽</span></div></div>`)}</div>`, { h: 560 });
  const shift = () => frame('shift', 'Смена', '', `<div class="split2 split2--even">${card('Продано за смену, 01.11', `<div class="stackc">${REC.map(r => `<div class="sp-between"><span>${r.n}</span><span class="inunit" style="width:132px"><input class="input" value="${r.sales}" inputmode="numeric" aria-label="Продано ${r.n}"><span>шт.</span></span></div>`).join('')}</div><div class="actions">${btn('Записать смену', 'primary', 'check')}${btn('Загрузить из кассы (CSV)', 'ghost', 'download')}</div>`)}
    ${card('Будет списано', `${tbl('1.4fr 1fr 1fr', ['Ингредиент', 'Спишется', 'Останется'], ING.slice(0, 7).map(i => ({ cls: i.stock - perDay(i) < 0 ? 'is-crit' : '', c: [i.n, q(Math.round(perDay(i))) + ' ' + i.u, q(Math.round(i.stock - perDay(i))) + ' ' + i.u] })), { right: [1, 2] })}<span class="t-small t-muted">С учётом потерь. Минус — возможна ошибка ввода или не принятая поставка.</span>`)}</div>`, { h: 640 });
  const inventory = () => frame('inv', 'Инвентаризация', btn('Применить факт', 'primary', 'check'), `${tbl('1.4fr 1fr 1fr 1fr', ['Ингредиент', 'По учёту', 'Факт', 'Расхождение'], ING.slice(0, 6).map((i, k) => { const fa = Math.round(i.stock * [0.97, 1, 1.01, 0.9, 1, 1][k]), d = fa - i.stock; return { cls: Math.abs(d) / i.stock > .05 ? 'is-warn' : '', c: [i.n, q(i.stock) + ' ' + i.u, `<span class="inunit" style="max-width:150px"><input class="input" value="${fa}" inputmode="decimal" aria-label="Факт ${i.n}"><span>${i.u}</span></span>`, d === 0 ? '<span class="muted">нет</span>' : `<b style="color:var(--${d < 0 ? 'danger' : 'success'})">${d > 0 ? '+' : '−'}${q(Math.abs(d))} ${i.u}</b><span class="muted">${d < 0 ? 'недостача ' : 'излишек '}${rub(Math.abs(d) * unitCost(i))}</span>`] }; }), { foot: '<span>Итого недостача</span><span>' + rub(1260 * 1.45 * 0.03 + 180 * .64) + '</span>' })}<p class="t-small t-muted">После «Применить факт» остаток станет равен факту, расхождение попадёт в отчёт.</p>`, { h: 560 });
  const buy = () => { const L = ING.filter(i => need(i) > 0 || lvl(i) === 'crit'); const tot = L.reduce((s, i) => s + (need(i) || 1) * i.price, 0); return frame('buy', 'Закупка', btn('Копировать', 'secondary', 'copy') + btn('Печать', 'secondary', 'share'), `<div class="sp-between"><span class="t-small t-muted">Покрытие: ${COVER} дней. Формула: расход в день × ${COVER} − остаток, до целых упаковок.</span></div>${tbl('1.5fr .8fr 1.1fr .9fr', ['Ингредиент', 'Остаток', 'Купить', 'Сумма'], L.map(i => { const n = need(i) || 1; return { c: [`${i.n}<span class="muted">${i.sup}</span>`, q(i.stock) + ' ' + i.u, n + ' × ' + i.pu, rub(n * i.price)] }; }), { right: [3], foot: `<span>Итого к закупке</span><span>${rub(tot)}</span>` })}`, { h: 520 }); };
  const rep = () => frame('rep', 'Отчёты', btn('Скачать CSV', 'secondary', 'download') + seg(['Неделя', 'Месяц', 'Сезон'], 0), `<div class="split2 split2--even">${card('Выручка сырья по позициям (неделя)', `<div class="stackc">${REC.map(r => { const t = r.sales * 7; return `<div class="hbar"><span>${r.n}</span><span class="meter meter--acc" style="--w:${Math.min(100, t * price[r.id] / 6000 * 100)}%"><i></i></span><b>${rub(t * price[r.id] - t * cost(r))}</b></div>`; }).join('')}</div><span class="t-small t-muted">Прибыль с сырья: цена минус себестоимость, умноженная на число порций.</span>`)}
    ${card('Цена зерна за 8 недель', `<div class="spark-bars" aria-label="Динамика цены">${[1380, 1380, 1400, 1400, 1420, 1450, 1450, 1450].map(v => `<i style="--h:${(v - 1300) / 200 * 100}%"></i>`).join('')}</div><div class="sp-between"><span class="t-small t-muted">1 380 ₽</span><span class="t-small t-muted">1 450 ₽ · +5 %</span></div>`)}
    ${card('Расхождения инвентаризаций', `<div class="log"><div><time>25.10</time><span>Молоко 3,2 %: −1,2 л (${rub(120)})</span></div><div><time>25.10</time><span>Сироп «Ваниль»: −180 мл (${rub(115)})</span></div></div>`)}
    ${card('Топ списаний', `<div class="log"><div><time>неделя</time><span>Просрочка: 2,4 л молока</span></div><div><time>неделя</time><span>Брак: 6 стаканов</span></div></div>`)}</div>`, { h: 640 });
  const logPage = () => frame('log', 'Журнал действий', '', `<div class="card"><div class="log"><div><time>14:21</time><span>owner: смена PIN бариста</span></div><div><time>14:05</time><span>owner: поставка, молоко 3,2 %, 24 уп.</span></div><div><time>13:40</time><span>owner: скрыт ник «Орионыч»</span></div><div><time>09:12</time><span>owner: вход, новое устройство</span></div></div></div><p class="t-small t-muted">В журнале нет паролей, PIN и секретов.</p>`, { h: 420 });

  // ── Состояния ──
  const empty = () => frame('ing', 'Ингредиенты', btn('Добавить', 'primary', 'plus'), `<div class="empty">${ic('box')}<h3 class="t-h3">Пока ни одного ингредиента</h3><p>Добавьте то, что покупаете: зерно, молоко, сиропы, стаканы. Потом из них собираются техкарты, и появится себестоимость.</p><div class="actions">${btn('Добавить ингредиент', 'primary', 'plus')}${btn('Загрузить из CSV', 'secondary', 'download')}</div></div>`, { h: 420 });
  const loading = () => frame('stock', 'Остатки', '', `<div class="tbl" aria-busy="true">${Array.from({ length: 5 }, () => `<div class="tbl__row"><div class="skeleton sk-line" style="width:70%;height:16px"></div></div>`).join('')}</div><div class="sp-between"><span class="spinner"></span><span class="t-small t-muted">Считаем остатки…</span></div>`, { h: 420 });
  const errPage = () => frame('stock', 'Остатки', '', `${banner('error', 'alert', 'Не удалось загрузить данные. Показываем сохранённое от 13:58')}<div class="actions">${btn('Повторить', 'primary', 'refresh')}</div>${tbl('1.4fr 1fr', ['Ингредиент', 'Остаток'], ING.slice(0, 3).map(i => ({ c: [i.n, q(i.stock) + ' ' + i.u] })))}`, { h: 420 });
  const missing = () => frame('rec', 'Техкарты', '', `${banner('offline', 'alert', 'У техкарты «Раф карамельный» не хватает цен: Сироп «Карамель». Итог не считается')}${tbl('1.4fr 1fr 1fr', ['Ингредиент', 'Кол-во', 'Сумма'], [['Зерно эспрессо', '18 г', rub(18 * unitCost(ig('bean')))], ['Сироп «Карамель»', '20 мл', '<span class="badge badge--warn">нет цены</span>'], ['Стакан', '1 шт', rub(unitCost(ig('cup')))]].map(c => ({ c })), { right: [1, 2], foot: '<span>Себестоимость</span><span>не посчитана</span>' })}`, { h: 420 });
  const negative = () => frame('shift', 'Смена', '', `${banner('offline', 'alert', 'Остаток уйдёт в минус: крышка (−18 шт.), молоко (−1 200 мл). Возможно, не принята поставка или ошибка в вводе')}<div class="actions">${btn('Всё равно записать', 'primary', 'check')}${btn('Вернуться и поправить', 'secondary')}</div>`, { h: 360 });
  const conflict = () => frame('menu', 'Меню и цены', '', menuBody().slice(0, 1) === '' ? '' : `<div class="tbl" style="opacity:.5"><div class="tbl__row"><span>Капучино: цена 220 ₽</span></div></div>`, { h: 420, overlay: dialog(`<h3 class="t-h3">${ic('alert', 'ic--sm')} Запись изменилась</h3><p class="t-small t-muted" style="margin:var(--sp-3) 0">Пока вы правили цену, её изменил другой пользователь (14:12). Обновите, чтобы не затереть его правку.</p><div class="actions">${btn('Обновить', 'primary', 'refresh')}${btn('Оставить мою', 'ghost')}</div>`) });
  const confirmEnd = () => frame('game', 'Игра', '', `<div class="tbl" style="opacity:.5"><div class="tbl__row"><span>Сезон 3, день 12</span></div></div>`, { h: 420, overlay: dialog(`<h3 class="t-h3">${ic('alert', 'ic--sm')} Завершить сезон 3?</h3><p class="t-small t-muted" style="margin:var(--sp-3) 0">Значки получат топ-3 и победившее созвездие. Вернуть сезон нельзя. Чтобы продолжить, введите слово <b>ЗАВЕРШИТЬ</b>.</p><label class="field"><input class="input" value="ЗАВЕР"></label><div class="actions" style="margin-top:var(--sp-3)">${btn('Завершить сезон', 'danger', 'alert', 'disabled')}${btn('Отмена', 'ghost')}</div>`) });
  const longRow = () => frame('ing', 'Ингредиенты', '', tbl('1.5fr .9fr .9fr', ['Название', 'Цена упаковки', 'Цена за ед.'], [{ c: ['Сироп «Солёная карамель с ароматом печёного яблока и корицы» (сезонный, ограниченная партия)<span class="muted">бутылка 0,7 л · мл</span>', rub(1284.5), f(1.8, 3) + ' ₽/мл'] }, { c: ['Зерно эспрессо', rub(1450), f(1.48, 3) + ' ₽/г'] }]), { h: 300 });

  // Экран в телефонной рамке: тот же код, раскладка определяется шириной самого кабинета
  const mob = (fn, label, w) => { const d = document.createElement('div'); d.innerHTML = fn(); const a = d.firstElementChild; a.classList.add('adm--fill'); a.style.removeProperty('--h'); return `<div class="phone-cell"><div class="phone" style="--pw:${w || 390}px">${a.outerHTML}</div><span class="lbl">${label} · ${w || 390}</span></div>`; };

  // ── Сборка досок ──
  const P = (t, html, wide = true) => `<div class="panel" style="${wide ? 'flex-basis:100%' : ''}"><h3>${t}</h3>${html}</div>`;
  const BOARDS = {
    'adm-login': [`<div class="board__head"><h2 class="t-h1">Кабинет: вход</h2><p>Отдельный адрес, только для владельца. Пять неверных попыток дают паузу 15 минут. Пароль и логин не показываются нигде, кроме формы.</p></div>`, `<div class="grid">${['empty', 'wrong', 'block', 'exp'].map((s, i) => `<div class="panel"><h3>${['Пусто', 'Неверный пароль', 'Блок на 15 минут', 'Сессия закончилась'][i]}</h3>${loginCard(s)}</div>`).join('')}</div>`],
    'adm-game': [`<div class="board__head"><h2 class="t-h1">Кабинет: обзор и игра</h2><p>Меню слева одно на все экраны; на узком экране оно становится полосой вверху. Экран показан в ширине вашей рабочей области: уменьшите окно, чтобы увидеть телефонную раскладку.</p></div>`,
      `<div class="grid">${P('Обзор', overview())}${P('Игра: параметры, метка, PIN бариста', gameParams())}${P('Игра: журнал наград', gameRewards())}${P('Игра: игроки', gamePlayers())}${P('Игра: сезон', gameSeason())}</div>`],
    'adm-calc': [`<div class="board__head"><h2 class="t-h1">Калькулятор себестоимости и остатков</h2><p>Расчёты на экранах живые: цены и остатки одни на все разделы. Правила и формулы — в спецификации, раздел 13.3. Допущения: целевая доля себестоимости ${TARGET} %, срок покрытия закупки ${COVER} дней.</p></div>`,
      `<div class="grid">${P('Ингредиенты: список и карточка с расчётом цены за единицу', ingList())}${P('Техкарты: состав и разбивка себестоимости', recList())}${P('Меню и цены (измените цену в таблице)', menuPrices())}${P('Остатки и запас в днях', stockList())}${P('Поставки: новая средняя цена', delivery())}${P('Смена: продажи и списание', shift())}${P('Инвентаризация', inventory())}${P('Закупка', buy())}${P('Отчёты', rep())}${P('Журнал действий', logPage())}</div>`],
    'adm-states': [`<div class="board__head"><h2 class="t-h1">Кабинет: состояния и ошибки</h2><p>Пустое, загрузка, ошибка сети (показываем сохранённое), нет цен, остаток в минус, конфликт правок, подтверждение необратимого, длинное название.</p></div>`,
      `<div class="grid">${P('Пусто', empty(), false)}${P('Загрузка', loading(), false)}${P('Ошибка сети', errPage(), false)}${P('Не хватает цен', missing(), false)}${P('Остаток уйдёт в минус', negative(), false)}${P('Конфликт правок', conflict(), false)}${P('Необратимое: ввод слова', confirmEnd(), false)}${P('Длинное название', longRow(), false)}</div>`],
    'adm-mobile': [`<div class="board__head"><h2 class="t-h1">Кабинет на телефоне</h2><p>Тот же код, раскладка меняется по ширине самого кабинета. Таблицы превращаются в карточки, меню в полосу сверху, зоны нажатия не меньше 44 px.</p></div>`,
      `<div class="grid">${mob(overview, 'Обзор')}${mob(stockList, 'Остатки')}${mob(recList, 'Техкарта')}${mob(shift, 'Смена')}${mob(menuPrices, 'Меню и цены')}${mob(stockList, 'Остатки', 320)}</div>`],
  };
  function build() {
    Object.entries(BOARDS).forEach(([id, [head, body]]) => { const el = document.getElementById(id); if (el) el.innerHTML = head + body; });
    document.addEventListener('input', e => {
      const t = e.target.closest('[data-price]'); if (!t) return;
      const id = t.dataset.price, host = t.closest('[data-menu-body]'), caret = t.selectionStart;
      price[id] = Math.max(0, parseFloat(t.value.replace(',', '.')) || 0);
      document.querySelectorAll('[data-menu-body]').forEach(b => { b.innerHTML = menuBody(); });
      const n = host.querySelector(`[data-price="${id}"]`); if (n) { n.focus(); n.setSelectionRange(caret, caret); }
    });
  }
  document.addEventListener('DOMContentLoaded', build);
})();
