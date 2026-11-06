// Кабинет: «Смена» (SPEC 14.8г-г, часть 6г2). Скрипт грузится после cabinet.js и stock.js и пользуется их кирпичиками (h, btn, card, modal, api, toast, fmtRub, newKey…).
'use strict';

// Вкладки «Смены» в порядке холста; «Импорт продаж» живёт в import.js (SPEC 14.8г-ж)
const SHIFT_TABS = [['now', 'Смена'], ['log', 'Журнал смен'], ['imp', 'Импорт продаж']];
const SHIFT_DRAFT = 'luna.shift.draft';
const SHIFT_MAX = 999;

Object.assign(ACTIONS, { 'shift-add': 'Смена записана', 'shift-reverse': 'Смена отменена' });
const SHIFT_ERR = {
  'no-lines': 'Введите число проданных порций хотя бы у одной позиции', 'dup-line': 'Размер повторяется в документе', 'bad-qty': 'Порций: целое число от 1 до 999',
  'mod-bad': 'Добавок не больше, чем порций, и она должна подходить к размеру', 'future-date': 'Будущую дату выбрать нельзя', 'bad-revenue': 'Выручка: от 0 до 1 000 000 ₽, до двух знаков после запятой',
  'bad-comment': 'Комментарий: до 120 знаков', 'already-reversed': 'Смена уже отменена', 'bad-range': 'Период: не больше 93 дней, начало не позже конца', 'bad-line': 'Позиция не найдена, обновите страницу',
  'no-recipe': 'У части позиций нет техкарты',
};
const shiftErr = (j) => SHIFT_ERR[j?.error] ?? errText(j);
const shiftNote = (r) => [r.missing?.length && `не хватает цен: ${r.missing.join(', ')}`, r.negative?.length && `остаток в минусе: ${r.negative.join(', ')}`].filter(Boolean).join('; ');
const shiftSize = (name, volume) => (volume ? `${name} ${volume} мл` : name);

const shiftDraftRead = () => { try { const d = JSON.parse(localStorage.getItem(SHIFT_DRAFT) ?? 'null'); return d && typeof d === 'object' ? d : {}; } catch { return {}; } };
const shiftDraftSave = (d) => { try { if (d) localStorage.setItem(SHIFT_DRAFT, JSON.stringify(d)); else localStorage.removeItem(SHIFT_DRAFT); } catch { /* без черновика тоже работает */ } };

async function pageShift(body, sub = 'now', alive) {
  const tab = SHIFT_TABS.some(t => t[0] === sub) ? sub : 'now';
  const tabs = h('div', { class: 'tabs', role: 'tablist' }, SHIFT_TABS.map(([id, t]) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(id === tab), onclick: () => go('shift', id) }, t)));
  const panel = h('div', { class: 'stackc' });
  put(body, tabs, panel);
  await (tab === 'log' ? tabShiftLog : tab === 'imp' ? tabShiftImport : tabShiftNow)(panel, alive);
  return { title: 'Смена' };
}

const shiftFail = (panel, j) => put(panel, h('div', { class: 'state state--error' }, icon('alert', 'ic--lg'), h('h2', { class: 't-h2' }, 'Не получилось загрузить'), h('p', { class: 't-small' }, shiftErr(j)), btn('Повторить', () => route(), 'primary', 'refresh')));

// Счётчик порций: − / число / +, число целое, пусто = 0
function shiftStepper(label, onChange) {
  const inp = h('input', { class: 'input', inputmode: 'numeric', autocomplete: 'off', 'aria-label': label, placeholder: '0', maxlength: '3' });
  const cur = () => parseInt(inp.value, 10) || 0;
  const set = (n, quiet) => { n = Math.max(0, Math.min(SHIFT_MAX, n)); inp.value = n ? String(n) : ''; if (!quiet) onChange(n); };
  inp.addEventListener('input', () => { const n = Math.min(SHIFT_MAX, parseInt(inp.value.replace(/\D/g, ''), 10) || 0); if (inp.value.trim() !== '' && String(n) !== inp.value.trim()) inp.value = n ? String(n) : ''; onChange(n); });
  const el = h('span', { class: 'stepin' }, h('button', { type: 'button', 'aria-label': `Меньше: ${label}`, onclick: () => set(cur() - 1) }, '−'), inp, h('button', { type: 'button', 'aria-label': `Больше: ${label}`, onclick: () => set(cur() + 1) }, '+'));
  return { el, set, cur };
}

// ── Вкладка «Смена» ──
async function tabShiftNow(panel) {
  const [mr, dr] = await Promise.all([api('GET', '/shifts/menu'), api('GET', '/shifts/day')]);
  if (mr.status !== 200) return shiftFail(panel, mr.json);
  if (dr.status !== 200) return shiftFail(panel, dr.json);
  const menu = mr.json.items;
  if (!menu.length) { put(panel, empty('cup', 'Пока нечего продавать', 'Опишите напитки и десерты в «Меню и техкарты»: размеры, цены и состав. Потом здесь вводится число проданных порций.')); return; }

  const draft = shiftDraftRead();
  const state = { day: draft.day ?? dr.json.day, comment: draft.comment ?? '', revenue: draft.revenue ?? '', qty: draft.qty ?? {}, mods: draft.mods ?? {}, key: draft.key ?? newKey() };
  const sizes = new Map(menu.flatMap(m => m.sizes.map(s => [s.id, { ...s, item: m }])));
  for (const id of Object.keys(state.qty)) if (!sizes.has(Number(id))) { delete state.qty[id]; delete state.mods[id]; }
  const save = () => { const any = Object.values(state.qty).some(n => n > 0) || state.comment || state.revenue; shiftDraftSave(any ? state : null); };

  const date = h('input', { class: 'input', type: 'date', 'aria-label': 'Игровой день', value: state.day, max: dr.json.day });
  const comment = h('input', { class: 'input', maxlength: '120', autocomplete: 'off', 'aria-label': 'Комментарий', placeholder: 'Например: праздничный день', value: state.comment });
  const revenue = numInput('Фактическая выручка', state.revenue);
  const rewardBox = h('div', {}), numberBox = h('span', { class: 'field__hint' }), totals = h('div', { class: 'calc' }), msg = h('div', { role: 'alert' });

  const paintDay = (d) => {
    put(rewardBox, h('div', { class: 'calc' }, h('div', {}, h('span', {}, 'Наградами игры (списано при выдаче, выручка 0)'), h('b', {}, `${d.rewards.count} шт. · ${d.rewards.noPrice ? 'не хватает цен' : fmtRub.format(d.rewards.cost)}`))),
      d.rewards.unwritten > 0 && banner('offline', 'alert', `${d.rewards.unwritten} наград за день выданы без списания. Проверьте их в «Игра → Награды»: расход по ним не записан.`));
    put(numberBox, d.shifts ? `Это будет смена ${d.nextNumber} · дополнение` : `Это будет смена ${d.nextNumber}`);
  };
  paintDay(dr.json);

  const inputs = new Map(), modBoxes = new Map(), modInputs = new Map();
  const lineCount = () => Object.values(state.qty).reduce((a, n) => a + (n > 0 ? 1 : 0), 0);
  const sum = () => {
    let portions = 0, list = 0;
    for (const [id, n] of Object.entries(state.qty)) {
      if (!(n > 0)) continue;
      const s = sizes.get(Number(id));
      portions += n; list += n * s.price;
      for (const [mid, c] of Object.entries(state.mods[id] ?? {})) list += c * (s.mods.find(m => m.id === Number(mid))?.plus ?? 0);
    }
    return { portions, list: Math.round(list * 100) / 100 };
  };
  const send = btn('Записать смену', () => submit(), 'primary', 'check', { disabled: true });
  const repaint = () => {
    const t = sum(), fact = toNum(revenue);
    put(totals, h('div', {}, h('span', {}, 'Порций'), h('b', {}, String(t.portions))), h('div', {}, h('span', {}, 'Выручка по прейскуранту'), h('b', {}, fmtRub.format(t.list))),
      fact !== null && Number.isFinite(fact) && t.list > 0 && h('div', {}, h('span', {}, fact <= t.list ? 'Скидки и акции' : 'Сверх прейскуранта'), h('b', {}, fmtRub.format(Math.abs(t.list - fact)))));
    send.disabled = t.portions === 0;
    save();
  };
  const setQty = (sid, n) => {
    if (n > 0) state.qty[sid] = n; else { delete state.qty[sid]; delete state.mods[sid]; }
    const box = modBoxes.get(sid);
    if (box) box.hidden = !(n > 0);
    for (const [mid, c] of Object.entries(state.mods[sid] ?? {})) if (c > n) { if (n > 0) state.mods[sid][mid] = n; else delete state.mods[sid][mid]; modInputs.get(`${sid}:${mid}`)?.set(Math.min(c, n), true); }
    if (n === 0) for (const k of modInputs.keys()) if (k.startsWith(`${sid}:`)) modInputs.get(k).set(0, true);
    repaint();
  };
  const setMod = (sid, mid, c) => {
    const max = state.qty[sid] ?? 0;
    if (c > max) { c = max; modInputs.get(`${sid}:${mid}`).set(c, true); }
    state.mods[sid] = { ...(state.mods[sid] ?? {}) };
    if (c > 0) state.mods[sid][mid] = c; else delete state.mods[sid][mid];
    repaint();
  };

  const find = h('input', { class: 'input', type: 'search', inputmode: 'search', 'aria-label': 'Найти позицию', placeholder: 'Найти позицию', maxlength: '60' });
  const blocks = menu.map(m => {
    const rows = m.sizes.map(s => {
      const st = shiftStepper(`Продано: ${shiftSize(m.name, s.volume)}`, (n) => setQty(s.id, n));
      inputs.set(s.id, st);
      const mods = s.mods.map(d => {
        const ms = shiftStepper(`Из них ${d.name}: ${shiftSize(m.name, s.volume)}`, (c) => setMod(s.id, d.id, c));
        modInputs.set(`${s.id}:${d.id}`, ms);
        return h('div', { class: 'sp-between t-small' }, h('span', { class: 't-muted' }, `из них ${d.name}${d.plus ? ` (+${fmtRub.format(d.plus)})` : ''}`), ms.el);
      });
      const box = h('div', { class: 'stackc', style: 'padding-left:var(--sp-4)' }, mods);
      box.hidden = true;
      if (mods.length) modBoxes.set(s.id, box);
      return h('div', { class: 'stackc' }, h('div', { class: 'sp-between' }, h('span', {}, `${s.volume ? s.volume + ' мл' : 'порция'}`, h('span', { class: 't-small t-muted' }, ` · ${fmtRub.format(s.price)}${s.hasRecipe ? '' : ' · нет техкарты'}`)), st.el), mods.length ? box : null);
    });
    return { m, el: h('div', { class: 'stackc' }, h('b', {}, m.name), rows) };
  });
  // восстановить черновик в поля
  for (const [sid, n] of Object.entries(state.qty)) { inputs.get(Number(sid)).set(n, true); const box = modBoxes.get(Number(sid)); if (box) box.hidden = false; }
  for (const [sid, ms] of Object.entries(state.mods)) for (const [mid, c] of Object.entries(ms)) modInputs.get(`${sid}:${mid}`)?.set(c, true);
  find.addEventListener('input', () => { const q = find.value.toLowerCase().replace(/ё/g, 'е').trim(); blocks.forEach(b => { b.el.hidden = !!q && !b.m.name.toLowerCase().replace(/ё/g, 'е').includes(q); }); });
  date.addEventListener('change', async () => {
    state.day = date.value || dr.json.day; save();
    const r = await api('GET', `/shifts/day?day=${encodeURIComponent(state.day)}`);
    if (r.status === 200) paintDay(r.json); else put(rewardBox, banner('error', 'alert', shiftErr(r.json)));
  });
  comment.addEventListener('input', () => { state.comment = comment.value; save(); });
  revenue.addEventListener('input', () => { state.revenue = revenue.value; repaint(); });
  if (state.day !== dr.json.day) date.dispatchEvent(new Event('change'));

  async function submit() {
    put(msg);
    const lines = Object.entries(state.qty).filter(([, n]) => n > 0).map(([sid, n]) => ({ size: Number(sid), qty: n, mods: Object.entries(state.mods[sid] ?? {}).filter(([, c]) => c > 0).map(([mid, c]) => ({ id: Number(mid), count: c })) }));
    save();
    send.disabled = true;
    const res = await api('POST', '/shifts', { date: date.value || undefined, comment: comment.value, revenue: toNum(revenue), lines, key: state.key });
    send.disabled = false;
    if (res.status === 200 || res.status === 201) {
      shiftDraftSave(null);
      const r = res.json, note = shiftNote(r);
      await route();
      toast(`Смена записана: ${r.portions} порций, выручка ${fmtRub.format(r.fact ?? r.list)}${note ? '. Внимание: ' + note : ''}`, { label: 'Отменить', run: () => reverseShiftDialog(r.id) });
      return;
    }
    if (res.status === 0) { put(msg, banner('offline', 'wifi-off', 'Нет сети. Смена не отправлена, черновик сохранён на этом устройстве. Нажмите «Записать смену» ещё раз: повтор безопасен')); return; }
    if (res.json.error === 'cancelled') return;
    if (res.json.error === 'no-recipe') {
      await modal((c, close) => add(c, h('h3', { class: 't-h3' }, icon('alert', 'ic--sm'), ' Нет техкарты для:'), h('ul', {}, res.json.items.map(n => h('li', {}, n))),
        h('p', { class: 't-small t-muted' }, 'Смена не записана. Создайте техкарту в «Меню и техкарты» или уберите эти позиции из смены.'), h('div', { class: 'actions' }, btn('К меню и техкартам', () => { close(); go('menu', 'rec'); }, 'primary', 'book'), btn('Назад к смене', () => close(undefined), 'ghost'))));
      return;
    }
    put(msg, banner('error', 'alert', shiftErr(res.json)));
  }

  put(panel,
    h('div', { class: 'fgrid' }, field('Игровой день', date, 'Не в будущем'), field('Номер', numberBox), field('Комментарий', comment, 'Необязательно, до 120 знаков')),
    rewardBox,
    card('Продано', h('div', { class: 'stackc' }, field('Поиск', find), h('div', { class: 'shift-grid' }, blocks.map(b => b.el)),
      field('Фактическая выручка, ₽', h('span', { class: 'inunit' }, revenue, h('span', {}, '₽')), 'Необязательно. Если были скидки; иначе по прейскуранту'), totals, msg, h('div', { class: 'actions' }, send))),
    h('p', { class: 't-small t-muted' }, 'Сырьё списывается по техкартам с самых старых партий. Если чего-то не хватает, остаток уйдёт в минус с предупреждением. Ошибку в смене гасит «Отменить» (обратная запись).'));
  repaint();
}

// ── Вкладка «Журнал смен» ──
async function tabShiftLog(panel) {
  const dr = await api('GET', '/shifts/day');
  if (dr.status !== 200) return shiftFail(panel, dr.json);
  const end = dr.json.day, start = new Date(Date.parse(end + 'T00:00:00Z') - 13 * 86_400_000).toISOString().slice(0, 10);
  const from = h('input', { class: 'input', type: 'date', 'aria-label': 'С', value: start, max: end }), to = h('input', { class: 'input', type: 'date', 'aria-label': 'По', value: end, max: end });
  const list = h('div', { class: 'stackc' });
  const paint = async () => {
    put(list, h('div', { class: 'sp-between' }, h('span', { class: 'spinner' }), h('span', { class: 't-small t-muted' }, 'Загружаем…')));
    const r = await api('GET', `/shifts?from=${from.value}&to=${to.value}`);
    if (r.status !== 200) { put(list, banner('error', 'alert', shiftErr(r.json)), btn('Повторить', paint, 'primary', 'refresh')); return; }
    if (!r.json.items.length) { put(list, empty('cup', 'За этот период смен нет', 'Запишите смену: введите число проданных порций, и остатки спишутся по техкартам.'), btn('Записать смену', () => go('shift', 'now'), 'primary', 'check')); return; }
    put(list, h('div', { class: 'tbl', style: '--cols:.7fr 1.1fr .6fr .6fr 1fr 1fr .6fr 1fr' }, h('div', { class: 'tbl__head' }, ['День', 'Смена', 'Строк', 'Порций', 'Выручка', 'Себестоимость', 'Доля', ''].map(t => h('span', {}, t))),
      r.json.items.map(s => {
        const det = h('div', { class: 'stackc t-small', hidden: true, style: 'grid-column:1/-1;padding:var(--sp-2) 0' },
          s.comment && h('span', { class: 't-muted' }, `Комментарий: ${s.comment}`),
          s.lines.map(l => h('span', {}, `${shiftSize(l.name, l.volume)}: ${l.portions} × ${fmtRub.format(l.price)}`, l.mods.map(m => ` · ${m.name} ${m.count}`).join(''), l.cost === null ? ` · не хватает цен: ${l.missing.join(', ')}` : ` · себестоимость ${fmtRub.format(l.cost)}`)),
          s.login && h('span', { class: 't-muted' }, `${dt(s.at)} · ${s.login}`));
        const row = h('div', { class: `tbl__row is-click ${s.reversed ? 'is-off' : ''}`, role: 'button', tabindex: '0', 'aria-expanded': 'false', onclick: (e) => { if (e.target.closest('button')) return; det.hidden = !det.hidden; row.setAttribute('aria-expanded', String(!det.hidden)); }, onkeydown: (e) => { if ((e.key === 'Enter' || e.key === ' ') && e.target === row) { e.preventDefault(); row.click(); } } },
          h('span', { 'data-l': 'День' }, dayText(s.day)), h('span', { 'data-l': 'Смена' }, `Смена ${s.number}`, s.number > 1 && h('span', { class: 'muted' }, 'дополнение'), s.source === 'import' && h('span', { class: 'muted' }, 'импорт')),
          h('span', { 'data-l': 'Строк' }, String(s.lines.length)), h('span', { 'data-l': 'Порций' }, String(s.portions)),
          h('span', { 'data-l': 'Выручка' }, fmtRub.format(s.fact ?? s.list), s.fact !== null && s.fact !== s.list && h('span', { class: 'muted' }, `прейскурант ${fmtRub.format(s.list)}`)),
          h('span', { 'data-l': 'Себестоимость' }, s.cost === null ? h('span', { class: 'muted' }, `не хватает цен: ${s.missing.join(', ')}`) : fmtRub.format(s.cost)),
          h('span', { 'data-l': 'Доля' }, s.share === null ? '—' : `${fmtNum.format(s.share)} %`),
          s.reversed ? h('span', { class: 'badge badge--soft' }, 'отменена') : btn('Отменить', () => reverseShiftDialog(s.id), 'ghost', null, { class: 'btn btn--ghost btn--sm' }));
        return h('div', { class: 'stackc' }, row, det);
      })),
      h('p', { class: 't-small t-muted' }, 'Нажмите строку: откроются позиции смены и снимок цен. Отмена возвращает расход в партии и остаток полуфабриката, запись не удаляется.'));
  };
  from.addEventListener('change', paint); to.addEventListener('change', paint);
  put(panel, h('div', { class: 'fgrid' }, field('С', from), field('По', to)), list);
  await paint();
}

async function reverseShiftDialog(id) {
  const why = await askText({ title: 'Отменить смену?', text: 'Расход вернётся на склад в те же партии, остаток полуфабриката вернётся. Запись остаётся в журнале с пометкой «отменена». Причина необязательна.', label: 'Причина', ok: 'Отменить смену', minLen: 0 });
  if (why === undefined) return;
  const r = await api('POST', `/shifts/${id}/reverse`, { why });
  if (r.status === 200) { await route(); toast('Смена отменена, остатки вернулись'); } else if (r.json.error !== 'cancelled') toast(shiftErr(r.json));
}
