// Кабинет: «Закупка» (SPEC 14.8г-г, часть 6г3). Скрипт грузится после cabinet.js и stock.js и пользуется их кирпичиками (h, btn, card, modal, api, toast, field, numInput, qty, CAT).
'use strict';

Object.assign(ACTIONS, { 'purchase-ordered': 'Заказано изменено', 'purchase-mark': 'Список отмечен заказанным', 'purchase-settings': 'Параметры закупки' });
const PURCHASE_ERR = {
  'bad-qty': 'Число от 0 до 1 000 000, не больше трёх знаков после запятой', 'bad-range': 'Срок покрытия 1–60 дней, доставка 0–30', 'changed': 'Список изменился с момента показа. Мы пересчитали его, проверьте и отметьте ещё раз',
  'no-lines': 'В списке нечего отмечать', 'bad-item': 'Позиция не найдена или в архиве', 'bad-min-order': 'Минимальный заказ: целое число упаковок от 1 до 999',
};
Object.assign(ERR, { 'bad-min-order': PURCHASE_ERR['bad-min-order'] });
const purchaseErr = (j) => PURCHASE_ERR[j?.error] ?? errText(j);

let purchaseCat = '', purchaseSup = '';
const isNarrow = () => matchMedia('(max-width: 759px)').matches;

/** Формула строки: откуда взялось число («расход 8 000 × 8 дн. = 64 000 − остаток … − заказано …»). */
const purchaseFormula = (l, d) => {
  const base = l.reason === 'min' ? `минимум ${qty(l.min, l.unit)}` : `расход ${fmtNum.format(Math.round(l.perDay))} × ${d.horizon} дн. = ${fmtNum.format(Math.round(l.forecast))}`;
  return `${base} − остаток ${qty(l.qty, l.unit)} − заказано ${qty(l.ordered, l.unit)}`;
};

/** Текст для поставщика: без цен, по группам поставщиков, то, что показано с фильтрами. */
function purchaseText(lines) {
  const groups = new Map();
  for (const l of lines) { const k = l.supplier ?? 'Без поставщика'; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(l); }
  const day = dayText(new Date().toISOString().slice(0, 10));
  return [`Закупка на ${day}`, ...[...groups].map(([s, ls]) => `\n${s}:\n` + ls.map(l => `— ${l.name}: ${l.packs} уп. по ${qty(l.pack, l.unit)}`).join('\n'))].join('\n');
}

async function purchaseCopy(lines) {
  const text = purchaseText(lines);
  try { await navigator.clipboard.writeText(text); toast('Список закупки скопирован'); return; } catch { /* буфер недоступен: окно для ручного копирования */ }
  await modal((c, close) => {
    const ta = h('textarea', { class: 'input', rows: '9', readonly: true, 'aria-label': 'Список закупки' });
    ta.value = text;
    add(c, h('h3', { class: 't-h3' }, icon('copy', 'ic--sm'), ' Скопируйте вручную'), h('p', { class: 't-small t-muted' }, 'Браузер не дал доступ к буферу обмена. Выделите текст и скопируйте его.'), ta, h('div', { class: 'actions' }, btn('Закрыть', () => close(true), 'primary')));
    ta.focus(); ta.select();
  });
}

async function purchaseOrderedDialog(l) {
  await modal((c, close) => {
    const inp = numInput(`Заказано: ${l.name}`, l.ordered || '');
    const msg = h('div', { role: 'alert' });
    const save = btn('Сохранить', async () => {
      put(msg);
      const v = toNum(inp);
      const r = await api('POST', '/purchase/ordered', { item: l.item, qty: v ?? 0 });
      if (r.status === 200) { close(true); toast('Заказано сохранено'); route(); return; }
      if (r.json.error !== 'cancelled') put(msg, banner('error', 'alert', purchaseErr(r.json)));
    }, 'primary', 'check');
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') save.click(); });
    add(c, h('h3', { class: 't-h3' }, `Заказано: ${l.name}`), field(`Заказано, ${UNIT[l.unit]}`, inp, 'Уже заказано, но ещё не принято. Принятая поставка сама уменьшит число; 0 сбрасывает.'), msg, h('div', { class: 'actions' }, save, btn('Отмена', () => close(undefined), 'ghost')));
  });
}

let purchaseMarkKey = null;
async function purchaseMark(lines, total) {
  const ok = await confirmDialog({ title: 'Отметить заказанным?', text: `К «Заказано» добавятся количества по ${lines.length} показанным позициям${total ? ` на ${fmtRub.format(total)}` : ''}. Позиции уйдут из списка. Принятая поставка сама уменьшит «Заказано», а число можно поправить в строке.`, ok: 'Отметить' });
  if (!ok) return;
  purchaseMarkKey ??= newKey();
  const r = await api('POST', '/purchase/mark', { lines: lines.map(l => ({ item: l.item, packs: l.packs })), key: purchaseMarkKey });
  if (r.status === 200) { purchaseMarkKey = null; toast(`Отмечено заказанным: ${lines.length} позиций`); route(); return; }
  if (r.status === 0) { toast('Не удалось сохранить: нет сети. Нажмите «Отметить заказанным» ещё раз, повтор безопасен'); return; }
  if (r.json.error === 'cancelled') return;
  purchaseMarkKey = null;
  toast(purchaseErr(r.json));
  if (r.json.error === 'changed') route();
}

async function pagePurchase(body, sub, alive) {
  const r = await api('GET', '/purchase');
  if (r.status !== 200) {
    put(body, h('div', { class: 'state state--error' }, icon('alert', 'ic--lg'), h('h2', { class: 't-h2' }, 'Не удалось загрузить закупку'), h('p', { class: 't-small' }, 'Данные не потеряны. Проверьте сеть и повторите.'), btn('Повторить', () => route(), 'primary', 'refresh')));
    return { title: 'Закупка' };
  }
  const d = r.json, narrow = isNarrow(), canPrint = matchMedia('(min-width: 1041px)').matches;
  if (!d.items) {
    put(body, empty('box', 'Сначала добавьте позиции на склад', 'Закупка считается по остаткам и расходу позиций склада.'), btn('Добавить позицию', () => go('stock', 'items'), 'primary', 'plus'));
    return { title: 'Закупка' };
  }
  const intro = h('p', { class: 't-small t-muted' }, `К закупке = максимум из минимума и расхода за ${d.horizon} дн. (покрытие ${d.cover} + доставка ${d.delivery}), минус остаток, минус уже заказанное, вверх до целых упаковок, но не меньше минимального заказа позиции.`);
  const params = narrow ? null : (() => {
    const cover = numInput('Срок покрытия', d.cover, { inputmode: 'numeric' }), del = numInput('Срок доставки', d.delivery, { inputmode: 'numeric' }), msg = h('div', { role: 'alert' });
    const save = btn('Сохранить', async () => {
      put(msg);
      const res = await api('POST', '/purchase/settings', { cover: toNum(cover), delivery: toNum(del) });
      if (res.status === 200) { toast('Параметры сохранены, список пересчитан'); route(); } else if (res.json.error !== 'cancelled') put(msg, banner('error', 'alert', purchaseErr(res.json)));
    }, 'secondary', 'check');
    return card('Параметры расчёта', h('div', { class: 'stackc' }, h('div', { class: 'fgrid' }, field('Срок покрытия, дн.', cover, 'На сколько дней вперёд закупаем (1–60)'), field('Срок доставки, дн.', del, 'Сколько дней едет заказ (0–30)')), msg, h('div', { class: 'actions' }, save)));
  })();

  if (!d.lines.length) {
    put(body, intro, params, d.noForecast.length > 0 && banner('info', 'info', `${d.noForecast.length} позиций без прогноза и без минимума: ${d.noForecast.join(', ')}. Задайте минимум или норму на «Складе».`),
      empty('cart', 'Нечего заказывать', `Остатки и заказанное покрывают ${d.horizon} дней вперёд и минимумы. Список появится, когда запас начнёт кончаться.`));
    return { title: 'Закупка' };
  }

  const sups = [...new Set(d.lines.map(l => l.supplier ?? ''))];
  if (purchaseSup !== '' && purchaseSup !== '-' && !sups.includes(purchaseSup)) purchaseSup = '';
  const shown = () => d.lines.filter(l => (!purchaseCat || l.category === purchaseCat) && (purchaseSup === '' || (purchaseSup === '-' ? l.supplier === null : l.supplier === purchaseSup)));
  const list = h('div', { class: 'stackc' }), head = h('div', { class: 'actions' });
  const paint = () => {
    const L = shown(), total = L.reduce((s, l) => s + (l.sum ?? 0), 0), noPrice = L.filter(l => l.sum === null);
    put(head, !narrow && btn('Отметить заказанным', () => purchaseMark(L, total), 'primary', 'check', { disabled: !L.length }), btn('Копировать', () => purchaseCopy(L), 'secondary', 'copy', { disabled: !L.length }), canPrint && btn('Печать', () => print(), 'secondary', 'log', { disabled: !L.length }));
    const cats = [['', 'Все', d.lines.length], ...Object.entries(CAT).map(([k, t]) => [k, t, d.lines.filter(l => l.category === k).length])];
    const tabs = h('div', { class: 'tabs', role: 'tablist' }, cats.map(([k, t, n]) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(k === purchaseCat), onclick: () => { purchaseCat = k; paint(); } }, t, ' ', h('span', { class: 'tabs__n' }, String(n)))));
    const sel = select('Поставщик', [['', 'Все поставщики'], ...sups.filter(s => s).map(s => [s, s]), ...(sups.includes('') ? [['-', 'Без поставщика']] : [])], purchaseSup);
    sel.addEventListener('change', () => { purchaseSup = sel.value; paint(); });
    put(list, tabs, field('Поставщик', sel),
      L.length ? h('div', { class: 'tbl', style: '--cols:1.4fr .7fr 1.4fr 1.1fr .8fr .9fr' }, h('div', { class: 'tbl__head' }, ['Позиция', 'Остаток', 'Заказано', 'Купить', 'Мин. заказ', 'Сумма'].map((t, i) => h('span', { class: i === 5 ? 'r' : '' }, t))),
        L.map(l => h('div', { class: 'tbl__row' },
          h('span', { 'data-l': 'Позиция' }, l.name, h('span', { class: 'muted' }, `${CAT[l.category]} · ${l.supplier ?? 'без поставщика'}`), h('span', { class: 'muted' }, purchaseFormula(l, d))),
          h('span', { 'data-l': 'Остаток' }, qty(l.qty, l.unit)),
          h('span', { 'data-l': 'Заказано' }, l.ordered ? qty(l.ordered, l.unit) : '—', !narrow && btn('Изменить', () => purchaseOrderedDialog(l), 'ghost', null, { class: 'btn btn--ghost btn--sm', style: 'white-space:nowrap', 'aria-label': `Заказано: ${l.name}` })),
          h('span', { 'data-l': 'Купить' }, `${l.packs} × ${qty(l.pack, l.unit)}`, l.raised && h('span', { class: 'muted' }, 'добрали до минимального заказа')),
          h('span', { 'data-l': 'Мин. заказ' }, `${l.minOrder} уп.`),
          h('span', { 'data-l': 'Сумма', class: 'r' }, l.sum === null ? '—' : fmtRub.format(l.sum)))),
        h('div', { class: 'tbl__foot' }, h('span', {}, `Итого к закупке${noPrice.length ? ` (без ${noPrice.length} поз.)` : ''}`), h('span', {}, fmtRub.format(total))))
        : h('div', { class: 'tbl__empty' }, 'По этим фильтрам ничего не нужно заказывать'),
      d.missing.length > 0 && banner('warning', 'alert', `Не хватает цен: ${d.missing.join(', ')}. Итог без этих позиций.`),
      d.noForecast.length > 0 && banner('info', 'info', `${d.noForecast.length} позиций без прогноза и без минимума: ${d.noForecast.join(', ')}. Задайте минимум или норму на «Складе».`));
  };
  paint();
  put(body, head, intro, params, list);
  return { title: 'Закупка' };
}
