// Кабинет: «Отчёты» (SPEC 14.8г-г, часть 6г4): маржа, расход, расхождения, период, выгрузка CSV. Скрипт грузится после purchase.js и пользуется кирпичиками cabinet.js и stock.js.
// Отчёты только читают данные; на телефоне (уже 760 px) их нет.
'use strict';

Object.assign(ACTIONS, { 'report-csv': 'Выгружен отчёт', 'cost-recalc': 'Пересчитан период', 'cost-recalc-undo': 'Пересчёт отменён' });
const REP_TABS = [['margin', 'Маржа'], ['usage', 'Расход'], ['inv', 'Расхождения']];
const REP_PERIODS = [['week', 'Неделя'], ['month', 'Месяц'], ['season', 'Сезон'], ['custom', 'Период…']];
const REP_ERR = {
  'bad-period': 'Выберите даты по порядку: «С» не позже «По», «По» не позже сегодняшнего дня, не больше 366 дней', 'no-season': 'Сейчас нет текущего сезона', 'no-data': 'Во вкладке нет данных, выгружать нечего',
  'bad-tab': 'Такой вкладки нет', 'nothing': 'Пересчитывать нечего: во всех строках периода себестоимость есть или цен всё ещё нет',
  'changed': 'Данные изменились, расчёт обновлён. Проверьте и нажмите ещё раз', 'not-latest': 'Отменить нельзя: строки изменились позже', 'already-undone': 'Этот пересчёт уже отменён',
  'owner-only': 'Пересчёт доступен только владельцу',
};
const repErr = (j) => (j?.error === 'offline' ? 'Нет связи. Данные не потеряны, повторите' : REP_ERR[j?.error] ?? errText(j));
const repPeriod = { kind: 'week', from: '', to: '' };
let repSeasonFrom = undefined;                           // undefined — ещё не знаем; null — сезона нет

const repQuery = (tab) => `tab=${tab}&period=${repPeriod.kind}` + (repPeriod.kind === 'custom' ? `&from=${repPeriod.from}&to=${repPeriod.to}` : '');
const repBody = (tab) => ({ tab, period: repPeriod.kind, ...(repPeriod.kind === 'custom' ? { from: repPeriod.from, to: repPeriod.to } : {}) });
const repPct = (n) => (n == null ? '—' : `${fmtNum.format(n)} %`);
const repMoney = (n) => (n == null ? '—' : fmtRub.format(n));
const repSigned = (n) => (n === 0 ? fmtRub.format(0) : `${n > 0 ? '+' : '−'}${fmtRub.format(Math.abs(n))}`);
const repPlural = (n, one, few, many = few) => (n % 10 === 1 && n % 100 !== 11 ? one : n % 10 >= 2 && n % 10 <= 4 && (n % 100 < 10 || n % 100 >= 20) ? few : many);
const repRange = (p) => `${dayText(p.from).slice(0, 5)}–${dayText(p.to).slice(0, 5)}`;

// Таблица в прокручиваемой обёртке: на 760–1040 px скроллится карточка, а не страница.
const repTable = (cols, head, rows, foot, right = []) => h('div', { class: 'rep-scroll' }, h('div', { class: 'tbl', style: `--cols:${cols}` },
  h('div', { class: 'tbl__head' }, head.map((t, i) => h('span', { class: right.includes(i) ? 'r' : '' }, t))),
  rows.map(cells => h('div', { class: 'tbl__row' }, cells.map((c, i) => h('span', { 'data-l': head[i], class: right.includes(i) ? 'r' : '' }, c)))),
  foot && h('div', { class: 'tbl__foot' }, foot.map(t => h('span', {}, t)))));

function repHead(tab, p) {
  const seasonOff = repSeasonFrom === null;
  const seg = h('div', { class: 'seg seg--fit', role: 'group', 'aria-label': 'Период' }, REP_PERIODS.map(([id, t]) => h('button', {
    type: 'button', 'aria-pressed': String(repPeriod.kind === id), disabled: id === 'season' && seasonOff, title: id === 'season' && seasonOff ? 'Нет текущего сезона' : null,
    onclick: () => { if (id === 'custom') return repPeriodDialog(); repPeriod.kind = id; route(); },
  }, t)));
  const tabs = h('div', { class: 'tabs', role: 'tablist' }, REP_TABS.map(([id, t]) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(id === tab), onclick: () => go('rep', id === 'margin' ? '' : id) }, t)));
  return [seg, tabs, h('p', { class: 't-small t-muted' }, `${repRange(p)}, игровые дни. Отчёт только читает данные и ничего не меняет.`)];
}

// ── «Маржа» ──
function repMargin(d, p) {
  if (!d.shifts) return [empty('cup', 'За период нет смен', 'Запишите смену, и здесь появятся выручка, себестоимость и маржа по позициям.'), btn('Ввести смену', () => go('shift'), 'primary', 'plus')];
  const t = d.total, L = d.loyalty;
  return [
    d.noCostLines > 0 && banner('warning', 'alert', `Не хватает цен в ${d.noCostLines} ${repPlural(d.noCostLines, 'строке', 'строках')} смен (${d.missing.join(', ')}). Маржа по ним не посчитана.`),
    d.noCostLines > 0 && !isMgr() && h('div', { class: 'actions' }, btn('Пересчитать период', () => repRecalcDialog(), 'secondary', 'refresh')),
    d.lastRecalc && !isMgr() && h('div', { class: 'sp-between' }, h('span', { class: 't-small t-muted' }, `Последний пересчёт ${dt(d.lastRecalc.at)}: ${d.lastRecalc.lines} ${repPlural(d.lastRecalc.lines, 'строка', 'строки', 'строк')}, маржа ${repSigned((d.lastRecalc.afterKop - d.lastRecalc.beforeKop) / 100)}.`), btn('Отменить пересчёт', () => repRecalcUndo(d.lastRecalc.id), 'ghost')),
    repTable('1.6fr .7fr 1fr 1fr 1fr .8fr', ['Позиция', 'Порций', 'Выручка', 'Себестоимость', 'Маржа', 'Доля себест.'],
      d.rows.map(r => [h('span', {}, r.name, r.partial && h('span', { class: 'muted' }, 'часть строк без цен')), String(r.portions), repMoney(r.revenue), repMoney(r.cost), repMoney(r.margin), repPct(r.share)]),
      [`Итого${d.noCostLines ? ' (без строк без цен)' : ''}`, repMoney(t.margin)], [1, 2, 3, 4, 5]),
    h('p', { class: 't-small t-muted' }, `Порций ${t.portions}, выручка ${repMoney(t.revenue)}, себестоимость ${repMoney(t.cost)}, доля ${repPct(t.share)}. Выручка по прейскуранту, себестоимость по снимкам смен: цены и техкарты потом не меняют прошлое.`),
    d.fact && d.fact.diff !== 0 && h('p', { class: 't-small t-muted' }, `Факт ${d.fact.diff > 0 ? 'ниже' : 'выше'} прейскуранта на ${repMoney(Math.abs(d.fact.diff))} в ${d.fact.shifts} ${repPlural(d.fact.shifts, 'смене', 'сменах')} (скидки и акции).`),
    card('Стоимость программы лояльности', h('div', { class: 'stackc' },
      L.count || L.skipped ? [h('div', { class: 'big' }, repMoney(L.total)),
        h('span', { class: 't-small t-muted' }, L.count ? `${L.count} ${repPlural(L.count, 'награда', 'награды', 'наград')} по ${repMoney(L.avg)} в среднем, ${repPct(L.share)} выручки. Это расход сырья на бесплатные напитки.` : 'Награды со списанием за период не выдавались.'),
        L.skipped > 0 && h('span', { class: 't-small t-muted' }, `Выдано без списания: ${L.skipped}, их стоимость неизвестна и в сумму не входит.`)]
        : h('span', { class: 't-small t-muted' }, 'За период награды не выдавались.'))),
  ];
}

// ── «Расход» ──
let repPricesAll = false;
function repUsage(d) {
  const prices = repPricesAll ? d.prices : d.prices.slice(0, 10);
  return [
    !d.shifts && banner('info', 'info', 'За период нет смен, расхода по продажам нет. Показаны только списания и закупочные цены.'),
    card('Расход позиций склада', d.rows.length
      ? h('div', { class: 'stackc' }, repTable('1.6fr 1fr 1fr .8fr', ['Позиция', 'Израсходовано', 'Стоимость', 'Доля'],
        d.rows.map(r => [h('span', {}, r.name, r.noPrice && h('span', { class: 'muted' }, 'нет цены')), qty(r.qty, r.unit), repMoney(r.cost), repPct(r.share)]), ['Итого', repMoney(d.total)], [1, 2, 3]),
        h('span', { class: 't-small t-muted' }, 'Продажи, награды игры, производство и списания. Приход в расход не входит.'))
      : h('span', { class: 't-small t-muted' }, 'Расхода за период нет.')),
    card('Списания по причинам', d.writeoffs.length
      ? repTable('1.6fr .8fr 1fr', ['Причина', 'Записей', 'Сумма'],
        d.writeoffs.map(w => [h('span', {}, REASON[w.reason] ?? w.reason, w.reason === 'other' && d.otherComments.length > 0 && h('span', { class: 'muted' }, d.otherComments.join(' · '))), String(w.count), repMoney(w.total)]), ['Итого списано', repMoney(d.writeoffTotal)], [1, 2])
      : h('span', { class: 't-small t-muted' }, 'Списаний за период не было.')),
    card('Динамика закупочных цен', d.prices.length
      ? h('div', { class: 'stackc' }, repTable('1.6fr 1fr 1fr .9fr', ['Позиция', 'Первая поставка', 'Последняя', 'Изменение'],
        prices.map(x => [h('span', {}, x.name, x.jump && h('span', { class: 'muted' }, 'скачок цены'), x.noPrice && h('span', { class: 'muted' }, 'нет цены')), repMoney(x.first), repMoney(x.last), x.change == null ? '—' : `${x.change > 0 ? '+' : x.change < 0 ? '−' : ''}${fmtNum.format(Math.abs(x.change))} %`]), null, [1, 2, 3]),
        d.prices.length > 10 && btn(repPricesAll ? 'Показать первые 10' : `Показать все (${d.prices.length})`, () => { repPricesAll = !repPricesAll; route(); }, 'ghost'),
        h('span', { class: 't-small t-muted' }, 'Цена упаковки по приходам за период. Позиция с одной поставкой: изменения нет.'))
      : h('span', { class: 't-small t-muted' }, 'Поставок за период не было.')),
  ];
}

// ── «Расхождения» ──
function repInv(d) {
  if (!d.docs.length) return [empty('log', 'Инвентаризаций за период не было', 'Посчитайте остатки на «Складе», и расхождения появятся здесь.'), btn('Начать инвентаризацию', () => go('stock', 'inv'), 'primary', 'plus')];
  return [
    repTable('1fr .6fr 1fr 1fr 1fr', ['Дата', 'Строк', 'Недостача', 'Излишек', 'Итог'],
      d.docs.map(x => [dayText(x.day), String(x.lines), x.short ? repMoney(x.short) : '—', x.over ? repMoney(x.over) : '—', repSigned(x.net)]), ['Итого', repSigned(d.total.net)], [1, 2, 3, 4]),
    card('Что чаще всего не сходится', d.top.length
      ? h('div', { class: 'stackc' }, repTable('1.6fr .7fr 1fr', ['Позиция', 'Раз', 'Недостача'], d.top.map(x => [x.name, String(x.count), `−${repMoney(x.short)}`]), null, [1, 2]),
        h('span', { class: 't-small t-muted' }, 'Излишек не считается прибылью: это ошибка учёта или недописанный приход. Оценка по закупочной цене без потерь.'))
      : h('span', { class: 't-small t-muted' }, 'Недостач за период не было.')),
  ];
}

async function pageReports(body, sub) {
  const tab = sub === 'usage' || sub === 'inv' ? sub : 'margin';
  if (isNarrow()) {
    put(body, empty('chart2', 'Отчёты открываются на компьютере', 'Таблицам нужна ширина экрана. Откройте кабинет на компьютере или планшете в горизонтальном положении.'));
    return { title: 'Отчёты' };
  }
  const exportBtn = (off) => btn('Скачать CSV', () => repCsvDialog(tab, d?.period), 'secondary', 'download', { disabled: off });
  let d = null;
  const r = await api('GET', '/reports?' + repQuery(tab));
  if (r.status === 200) { d = r.json; repSeasonFrom = d.seasonFrom; }
  else if (r.json.error === 'no-season') { repSeasonFrom = null; repPeriod.kind = 'week'; return pageReports(body, sub); }
  else if (r.json.error === 'bad-period') { repPeriod.kind = 'week'; toast(repErr(r.json)); return pageReports(body, sub); }
  if (!d) {
    put(body, h('div', { class: 'state state--error' }, icon('alert', 'ic--lg'), h('h2', { class: 't-h2' }, 'Не удалось загрузить отчёт'), h('p', { class: 't-small' }, repErr(r.json)), btn('Повторить', () => route(), 'primary', 'refresh')));
    return { title: 'Отчёты', actions: [exportBtn(true)] };
  }
  const none = tab === 'margin' ? !d.shifts : tab === 'usage' ? !d.rows.length && !d.writeoffs.length && !d.prices.length : !d.docs.length;
  put(body, repHead(tab, d.period), tab === 'margin' ? repMargin(d, d.period) : tab === 'usage' ? repUsage(d) : repInv(d));
  return { title: 'Отчёты', actions: [exportBtn(none)] };
}

// ── Свой период ──
async function repPeriodDialog() {
  const t = new Date().toISOString().slice(0, 10);
  const from = h('input', { class: 'input', type: 'date', 'aria-label': 'С', value: repPeriod.from, max: t }), to = h('input', { class: 'input', type: 'date', 'aria-label': 'По', value: repPeriod.to, max: t });
  if (!repPeriod.to) { const e = new Date(); to.value = e.toISOString().slice(0, 10); e.setDate(e.getDate() - 6); from.value = e.toISOString().slice(0, 10); }
  const msg = h('div', { role: 'alert' });
  const ok = await modal((c, close) => {
    const check = () => {
      const bad = !from.value || !to.value || from.value > to.value || (Date.parse(to.value) - Date.parse(from.value)) / 86_400_000 + 1 > 366;
      put(msg, bad && from.value && to.value && banner('error', 'alert', from.value > to.value ? '«С» позже «По». Выберите даты по порядку; «По» не позже сегодняшнего дня.' : repErr({ error: 'bad-period' })));
      go_.disabled = bad;
    };
    const go_ = btn('Показать', () => close(true), 'primary', 'check');
    from.addEventListener('input', check); to.addEventListener('input', check);
    add(c, h('h3', { class: 't-h3' }, icon('clock', 'ic--sm'), ' Свой период'), h('div', { class: 'fgrid' }, field('С', from), field('По', to)), msg,
      h('p', { class: 't-small t-muted' }, 'Не больше 366 дней. «По» не позже сегодняшнего игрового дня.'), h('div', { class: 'actions' }, go_, btn('Отмена', () => close(false), 'ghost')));
    check();
  });
  if (!ok) return;
  repPeriod.kind = 'custom'; repPeriod.from = from.value; repPeriod.to = to.value;
  route();
}

// ── Выгрузка CSV ──
// Пароль нужен, если последний ввод был больше 5 минут назад (раздел безопасности): окно спрашивает его само и продолжает выгрузку.
function repDownload(name, text) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
  const a = h('a', { href: url, download: name });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
async function repCsvDialog(tab, p) {
  const me_ = await raw('GET', '/me');
  let needPass = me_.status === 200 ? !me_.json.fresh : true;
  const msg = h('div', { role: 'alert' }), pass = h('input', { class: 'input', type: 'password', autocomplete: 'current-password', 'aria-label': 'Пароль' });
  const name = REP_TABS.find(x => x[0] === tab)[1];
  const passField = h('div', {}, field('Пароль', pass, 'Нужен, если последний ввод был больше 5 минут назад'));
  passField.hidden = !needPass;
  await modal((c, close) => {
    const run = btn('Скачать CSV', async () => {
      put(msg); run.disabled = true;
      if (needPass && !passField.hidden) {
        const a = await raw('POST', '/reauth', { password: pass.value });
        if (a.status !== 200) {
          put(msg, banner('error', 'alert', a.json.error === 'locked' ? `Слишком много попыток. Через ${mmss(a.json.waitMs)}` : a.json.error === 'bad-credentials' ? `Пароль не подошёл. Осталось попыток: ${a.json.left}` : repErr(a.json)));
          pass.value = ''; sync(); pass.focus(); return;
        }
      }
      const r = await raw('POST', '/reports/csv', repBody(tab));
      if (r.status === 200) { repDownload(r.json.name, r.json.text); close(true); toast(`Файл скачан: ${r.json.rows} ${repPlural(r.json.rows, 'строка', 'строки', 'строк')}`); return; }
      if (r.status === 401) { close(false); onExpired(); return; }
      if (r.status === 403 && r.json.error === 'reauth') { needPass = true; passField.hidden = false; put(msg, banner('info', 'info', 'Прошло больше 5 минут: введите пароль, выгрузка продолжится')); pass.value = ''; sync(); pass.focus(); return; }
      put(msg, banner('error', 'alert', r.json.error === 'offline' ? 'Файл не скачан, ничего не изменено. Проверьте сеть и повторите' : repErr(r.json)));
      sync();
    }, 'primary', 'download');
    const sync = () => { run.disabled = needPass && !passField.hidden && !pass.value; };
    pass.addEventListener('input', sync);
    pass.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !run.disabled) run.click(); });
    add(c, h('h3', { class: 't-h3' }, icon('download', 'ic--sm'), ' Выгрузка CSV'),
      h('p', { class: 't-small t-muted' }, `Вкладка «${name}» за ${repRange(p)}. В файле нет ников и данных игроков. Формат: «;» между столбцами, UTF-8, суммы в рублях.`),
      passField, msg, h('div', { class: 'actions' }, run, btn('Отмена', () => close(false), 'ghost')));
    sync();
  });
}

// ── Пересчёт периода (SPEC 14.8г-е) ──
// Сначала расчёт до записи, потом запись со свежим паролем; прежнее хранится, пересчёт можно отменить.
async function repRecalcUndo(id) {
  if (!(await confirmDialog({ title: 'Отменить пересчёт?', text: 'Пересчитанные строки снова останутся без себестоимости, маржа по ним не посчитана. Запись попадёт в журнал.', ok: 'Отменить пересчёт' }))) return;
  const r = await api('POST', `/reports/recalc/${id}/undo`, {});
  if (r.status === 200) { toast('Пересчёт отменён'); route(); } else if (r.json.error !== 'cancelled') { toast(repErr(r.json)); if (r.json.error === 'not-latest' || r.json.error === 'already-undone') route(); }
}
async function repRecalcDialog() {
  const pv = await api('POST', '/reports/recalc/preview', repBody('margin'));
  if (pv.status !== 200) { if (pv.json.error !== 'cancelled') toast(repErr(pv.json)); return; }
  const d = pv.json;
  if (!d.lines) {
    await modal((c, close) => add(c, h('h3', { class: 't-h3' }, icon('check', 'ic--sm'), ' Пересчитывать нечего'),
      h('p', { class: 't-small t-muted' }, d.stillMissing.length ? `Цены у позиций ещё нет: ${d.stillMissing.join(', ')}. Добавьте поставку с ценой и повторите.` : `За ${repRange(d.period)} во всех строках смен себестоимость уже есть. Цены и техкарты прошлое не меняют.`),
      h('div', { class: 'actions' }, btn('Понятно', () => close(true), 'primary'))));
    return;
  }
  const me_ = await raw('GET', '/me');
  let needPass = me_.status === 200 ? !me_.json.fresh : true;
  const key = crypto.randomUUID();
  const msg = h('div', { role: 'alert' }), pass = h('input', { class: 'input', type: 'password', autocomplete: 'current-password', 'aria-label': 'Пароль' });
  const passField = h('div', {}, field('Пароль', pass, 'Нужен, если последний ввод был больше 5 минут назад'));
  passField.hidden = !needPass;
  const done = await modal((c, close) => {
    const run = btn('Пересчитать', async () => {
      put(msg); run.disabled = true;
      if (needPass && !passField.hidden) {
        const a = await raw('POST', '/reauth', { password: pass.value });
        if (a.status !== 200) {
          put(msg, banner('error', 'alert', a.json.error === 'locked' ? `Слишком много попыток. Через ${mmss(a.json.waitMs)}` : a.json.error === 'bad-credentials' ? `Пароль не подошёл. Осталось попыток: ${a.json.left}` : repErr(a.json)));
          pass.value = ''; sync(); pass.focus(); return;
        }
      }
      const r = await raw('POST', '/reports/recalc', { ...repBody('margin'), key, expect: { lines: d.lines, afterKop: d.afterKop } });
      if (r.status === 200) { close(r.json); return; }
      if (r.status === 401) { close(null); onExpired(); return; }
      if (r.status === 403 && r.json.error === 'reauth') { needPass = true; passField.hidden = false; put(msg, banner('info', 'info', 'Прошло больше 5 минут: введите пароль, пересчёт продолжится')); pass.value = ''; sync(); pass.focus(); return; }
      if (r.json.error === 'changed') { close('again'); return; }
      put(msg, banner('error', 'alert', r.json.error === 'offline' ? 'Не удалось пересчитать. Данные не потеряны, повторите' : repErr(r.json)));
      sync();
    }, 'primary', 'refresh');
    const sync = () => { run.disabled = needPass && !passField.hidden && !pass.value; };
    pass.addEventListener('input', sync);
    pass.addEventListener('keydown', (e) => { if (e.key === 'Enter' && !run.disabled) run.click(); });
    const row = (l, v) => h('div', {}, h('span', {}, l), h('b', {}, v));
    add(c, h('h3', { class: 't-h3' }, icon('refresh', 'ic--sm'), ' Пересчитать период'),
      h('p', { class: 't-small t-muted' }, `${repRange(d.period)}. Пересчитаются только строки без себестоимости по нынешним ценам. Строки, у которых она уже была, не меняются.`),
      h('div', { class: 'calc' }, row('Строк без себестоимости', `${d.noCostLines} ${repPlural(d.noCostLines, 'строка', 'строки', 'строк')}`), row('Получат цену', `${d.lines} в ${d.shifts} ${repPlural(d.shifts, 'смене', 'сменах')}`),
        row('Останутся без цены', d.stuckLines ? `${d.stuckLines}: ${d.stillMissing.join(', ')}` : '0'), row('Маржа за период', `${repMoney(d.beforeKop / 100)} → ${repMoney(d.afterKop / 100)}`)),
      banner('info', 'info', 'Остатки и расход склада не меняются: во вкладке «Расход» эти строки останутся без стоимости'),
      passField, msg, h('div', { class: 'actions' }, run, btn('Отмена', () => close(null), 'ghost')));
    sync();
  });
  if (done === 'again') { toast(repErr({ error: 'changed' })); return repRecalcDialog(); }
  if (!done) return;
  await route();
  toast(`Пересчитано: ${done.lines} ${repPlural(done.lines, 'строка', 'строки', 'строк')} в ${done.shifts} ${repPlural(done.shifts, 'смене', 'сменах')}, маржа ${repSigned((done.afterKop - done.beforeKop) / 100)}`, { label: 'Отменить', run: () => repRecalcUndo(done.id) });
}
