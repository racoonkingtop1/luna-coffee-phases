// Кабинет: «Импорт продаж» из кассы (SPEC 14.8г-ж, часть 6ж). Скрипт грузится после shift.js и пользуется его кирпичиками и кирпичиками cabinet.js и stock.js.
// Три шага: файл и столбцы → сопоставление названий → проверка и запись. Файл разбирает сервер; здесь только чтение и выбор.
'use strict';

Object.assign(ACTIONS, { 'shift-import': 'Импортированы продажи из кассы', 'cash-name-save': 'Изменено название в кассе', 'cash-name-delete': 'Удалено название в кассе' });
const IMP_ERR = {
  'bad-file': 'Не удалось прочитать файл: нет строк с данными или заголовка, либо это не XLSX и не CSV (старый .xls и файлы с паролем не читаются). Сохраните как XLSX или CSV и выберите снова', 'too-big': 'Файл слишком большой: до 5 МБ', 'too-many-rows': 'В файле больше 20 000 строк',
  'too-many-days': 'В файле больше 31 дня: разделите его', 'no-columns': 'Выберите столбцы «Название» и «Количество», у каждого свой', 'bad-day': 'Отметьте хотя бы один день', 'future-date': 'Будущий день импортировать нельзя',
  'no-rows': 'Нечего импортировать: ни одна строка не сопоставлена с позицией', 'dup-file': 'Этот файл уже импортирован за выбранный день', 'bad-size': 'Позиция недоступна, обновите страницу',
  'bad-name': 'Название кассы: от 1 до 60 знаков', 'bad-key': 'Ошибка повтора запроса, откройте вкладку заново', 'bad-qty': 'У позиции больше 999 порций за день: проверьте файл',
};
const IMP_ROW = { 'empty-name': 'нет названия', 'bad-qty': 'количество не число', 'frac-qty': 'дробное количество', 'bad-date': 'дата не распознана', 'bad-sum': 'сумма не число' };
const impErr = (j) => (j?.error === 'offline' ? 'Нет связи. Файл остался в окне, повторите' : IMP_ERR[j?.error] ?? errText(j));
const impPlural = (n, a, b, c) => { const m = n % 100, k = n % 10; return m > 10 && m < 20 ? c : k === 1 ? a : k > 1 && k < 5 ? b : c; };

/** Файл → текст: сначала строгий UTF-8, при ошибке Windows-1251 (так отдаёт большинство касс). */
async function impRead(file) {
  if (file.size > 5_000_000) throw Object.assign(new Error('too-big'), { code: 'too-big' });
  const buf = await file.arrayBuffer();
  if (/\.xlsx$/i.test(file.name)) {
    // Excel: сервер превращает первый лист в текст CSV
    let bin = '';
    const u = new Uint8Array(buf);
    for (let i = 0; i < u.length; i += 0x8000) bin += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
    const r = await api('POST', '/shifts/import/xlsx', { data: btoa(bin) });
    if (r.status !== 200) throw Object.assign(new Error(r.json?.error ?? 'bad-file'), { code: r.json?.error ?? 'bad-file' });
    return { text: r.json.text, enc: 'XLSX' };
  }
  if (/\.xls$/i.test(file.name)) throw Object.assign(new Error('bad-file'), { code: 'bad-file' });
  try { return { text: new TextDecoder('utf-8', { fatal: true }).decode(buf), enc: 'UTF-8' }; } catch { return { text: new TextDecoder('windows-1251').decode(buf), enc: 'Windows-1251' }; }
}

const impSwitch = (checked, label, onchange, disabled) => {
  const i = h('input', { type: 'checkbox', 'aria-label': label, checked: checked || null, disabled: disabled || null });
  i.addEventListener('change', () => onchange(i.checked));
  return h('label', { class: 'switch' }, i, h('span', { class: 'switch__track' }));
};

async function tabShiftImport(panel) {
  if (isNarrow()) { put(panel, empty('download', 'Импорт открывается на компьютере', 'Здесь много связанных полей и широкие таблицы, на телефоне их легко испортить. Откройте кабинет на компьютере или планшете.')); return; }
  const mr = await api('GET', '/shifts/menu');
  if (mr.status !== 200) return shiftFail(panel, mr.json);
  const sizes = mr.json.items.flatMap(m => m.sizes.filter(s => s.hasRecipe).map(s => ({ id: s.id, label: shiftSize(m.name, s.volume) })));
  const S = { key: newKey(), fileName: '', text: '', enc: '', pv: null, cols: null, days: new Set(), day: null, map: new Map(), force: false, dayInit: false };
  const root = h('div', { class: 'stackc' });
  const STEPS = ['1. Файл и столбцы', '2. Сопоставление', '3. Проверка'];
  const head = (step) => h('div', { class: 'tabs', role: 'tablist' }, STEPS.map((t, i) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(i === step), disabled: i > step ? true : null, onclick: () => (i < step ? show(i) : null) }, t)));
  const show = (step) => { put(root, head(step), [stepFile, stepMap, stepCheck][step]()); };
  put(panel, root);

  // Названия на выбранных днях: число порций по каждому названию
  const picked = () => (S.pv?.names ?? []).map(n => ({ ...n, qty: [...S.days].reduce((a, d) => a + (n.byDay[d] ?? 0), 0) })).filter(n => n.qty !== 0);
  const mapOf = (n) => S.map.get(n.key);

  async function load(msg) {
    const r = await api('POST', '/shifts/import/preview', { text: S.text, columns: S.cols ?? undefined, day: S.day ?? undefined });
    if (r.status !== 200) { if (r.json.error !== 'cancelled') put(msg, banner('error', 'alert', impErr(r.json))); return false; }
    S.pv = r.json; S.cols = r.json.columns;
    const ok = r.json.days.filter(d => !d.future).map(d => d.day);
    if (r.json.hasDate) { if (!S.dayInit) { S.days = new Set(ok); S.dayInit = true; } else S.days = new Set([...S.days].filter(d => ok.includes(d))); }
    else { S.day = S.day ?? r.json.days[0]?.day ?? null; S.days = new Set(S.day && ok.includes(S.day) ? [S.day] : []); }
    for (const n of r.json.names) if (!S.map.has(n.key)) S.map.set(n.key, { size: n.size, remember: n.size !== null && n.source !== 'saved' });
    return true;
  }

  async function chosen(file, msg) {
    put(msg);
    try {
      const t = await impRead(file);
      Object.assign(S, { text: t.text, enc: t.enc, fileName: file.name, cols: null, day: null, days: new Set(), map: new Map(), force: false, dayInit: false, key: newKey(), pv: null });
    } catch (e) { put(msg, banner('error', 'alert', impErr({ error: e.code }))); return; }
    if (await load(msg)) show(0);
  }

  function stepFile() {
    const msg = h('div', { role: 'alert' });
    const input = h('input', { type: 'file', accept: '.xlsx,.csv,.txt,text/csv,text/plain,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet', hidden: true, 'aria-label': 'Файл XLSX или CSV' });
    input.addEventListener('change', () => { if (input.files[0]) chosen(input.files[0], msg); });
    const drop = h('div', { class: 'card stackc', style: 'text-align:center;justify-items:center;border-style:dashed' }, icon('download', 'ic--lg'), h('b', {}, S.pv ? `Файл: ${S.fileName}` : 'Перетащите файл XLSX или CSV или выберите'),
      h('span', { class: 't-small t-muted' }, 'Excel (XLSX, первый лист) или CSV: UTF-8 или Windows-1251, разделитель «;», запятая или табуляция, до 5 МБ'), btn(S.pv ? 'Выбрать другой файл' : 'Выбрать файл', () => input.click(), S.pv ? 'secondary' : 'primary', 'plus'), input);
    drop.addEventListener('dragover', (e) => { e.preventDefault(); });
    drop.addEventListener('drop', (e) => { e.preventDefault(); const f = e.dataTransfer?.files?.[0]; if (f) chosen(f, msg); });
    const pv = S.pv;
    if (!pv) return h('div', { class: 'stackc' }, msg, drop, banner('info', 'info', 'Файл разбирается на сервере и не сохраняется: в базе остаются только смены и отпечаток файла для защиты от повторного импорта'));

    const colSel = (f, label, required) => {
      const s = h('select', { class: 'input', 'aria-label': label }, h('option', { value: '' }, required ? '— выберите —' : '— не использовать —'),
        pv.headers.map((t, i) => h('option', { value: String(i), selected: pv.columns[f] === i }, t || `Столбец ${i + 1}`)));
      s.addEventListener('change', async () => {
        S.cols = { ...pv.columns, [f]: s.value === '' ? null : Number(s.value) };
        if (f === 'date') S.dayInit = false;
        const m = h('div'); if (await load(m)) show(0); else put(msg, m);
      });
      return field(label, s, f === 'sum' ? 'Если выбран, выручка смены берётся из файла, иначе по прейскуранту' : f === 'date' ? 'Если выбран, файл разбивается по дням' : null);
    };
    const days = pv.hasDate
      ? h('div', { class: 'stackc' }, h('p', { class: 't-small t-muted' }, pv.days.length > 1 ? `В файле дней: ${pv.days.length}. Отметьте дни: для каждого будет своя смена. Неотмеченные строки не импортируются.` : 'В файле один день.'),
        h('div', { class: 'tbl', style: '--cols:.8fr .7fr .8fr 2fr' }, h('div', { class: 'tbl__head' }, ['День', 'Строк', 'В смену', 'Примечание'].map(t => h('span', {}, t))),
          pv.days.map(d => h('div', { class: 'tbl__row' }, h('span', { 'data-l': 'День' }, dayText(d.day)), h('span', { 'data-l': 'Строк' }, String(d.rows)),
            h('span', { 'data-l': 'В смену' }, impSwitch(S.days.has(d.day), `Импортировать ${dayText(d.day)}`, (on) => { if (on) S.days.add(d.day); else S.days.delete(d.day); next.disabled = !S.days.size; }, d.future)),
            h('span', { 'data-l': 'Примечание', class: 't-small t-muted' }, d.future ? 'будущий день, импортировать нельзя' : d.dup ? `файл уже импортирован в смену ${d.dup.number}` : d.existing ? `за день уже смен: ${d.existing}` : '—')))))
      : (() => { const date = h('input', { class: 'input', type: 'date', 'aria-label': 'Игровой день', value: S.day ?? '', max: pv.today });
        date.addEventListener('change', async () => { S.day = date.value || null; const m = h('div'); if (await load(m)) show(0); else put(msg, m); });
        return field('Игровой день', date, 'В файле нет столбца с датой: все строки пойдут в смену этого дня'); })();
    const errs = pv.errors.count ? banner('warning', 'alert', `Строк с ошибками: ${pv.errors.count}, они в импорт не попадут. ${pv.errors.samples.slice(0, 3).map(e => `Строка ${e.line}: ${IMP_ROW[e.reason] ?? e.reason}`).join('; ')}`) : null;
    const next = btn('Дальше', () => show(1), 'primary', null, { disabled: !pv.ready || !S.days.size });
    return h('div', { class: 'stackc' }, msg, drop,
      h('p', { class: 't-small t-muted' }, `${pv.rows} ${impPlural(pv.rows, 'строка', 'строки', 'строк')}, кодировка ${S.enc}, разделитель ${pv.delimiter === '\t' ? 'табуляция' : '«' + pv.delimiter + '»'}. Столбцы подобраны по заголовкам, проверьте. Выбор запомнится.`),
      pv.ready ? null : banner('warning', 'alert', 'Не нашли столбцы «Название» и «Количество». Выберите их ниже'),
      colSel('name', 'Название', true), colSel('qty', 'Количество', true), colSel('date', 'Дата (необязательно)', false), colSel('sum', 'Сумма (необязательно)', false),
      pv.ready ? days : null, errs, h('div', { class: 'actions' }, next, btn('Отмена', () => go('shift', 'now'), 'ghost')));
  }

  function stepMap() {
    const names = picked();
    const rows = names.map(n => {
      const cur = mapOf(n);
      const sel = h('select', { class: 'input', 'aria-label': `Позиция для «${n.name}»` }, h('option', { value: '' }, '— пропустить —'), sizes.map(s => h('option', { value: String(s.id), selected: cur.size === s.id }, s.label)));
      const rem = h('span', {});
      const paint = () => put(rem, impSwitch(mapOf(n).remember, `Запомнить «${n.name}»`, (on) => { mapOf(n).remember = on; }, mapOf(n).size === null));
      sel.addEventListener('change', () => { const v = sel.value === '' ? null : Number(sel.value); mapOf(n).size = v; mapOf(n).remember = v !== null && n.source !== 'saved'; paint(); row.classList.toggle('is-warn', v === null); });
      const row = h('div', { class: `tbl__row ${cur.size === null ? 'is-warn' : ''}` }, h('span', { 'data-l': 'В кассе' }, n.name), h('span', { 'data-l': 'Позиция и размер' }, sel), h('span', { 'data-l': 'Порций', class: 'r' }, String(n.qty)), h('span', { 'data-l': 'Запомнить' }, rem));
      paint();
      return row;
    });
    return h('div', { class: 'stackc' }, h('p', { class: 't-small t-muted' }, `Файл ${S.fileName}. Сопоставьте названия кассы с позициями меню. Непонятные не попадут в смену. Запомненные названия подставятся в следующий раз и правятся в «Настройки → Справочники».`),
      names.length ? h('div', { class: 'tbl', style: '--cols:1.4fr 1.6fr .6fr .8fr' }, h('div', { class: 'tbl__head' }, h('span', {}, 'В кассе'), h('span', {}, 'Позиция и размер'), h('span', { class: 'r' }, 'Порций'), h('span', {}, 'Запомнить')), rows)
        : banner('warning', 'alert', 'За выбранные дни нет подходящих строк'),
      h('div', { class: 'actions' }, btn('Дальше', () => show(2), 'primary'), btn('Назад', () => show(0), 'secondary')));
  }

  function stepCheck() {
    const names = picked(), msg = h('div', { role: 'alert' });
    const days = [...S.days].sort().map(d => ({ day: d, info: S.pv.days.find(x => x.day === d), qty: names.filter(n => mapOf(n).size !== null && (n.byDay[d] ?? 0) > 0).reduce((a, n) => a + n.byDay[d], 0) }));
    const mapped = names.filter(n => mapOf(n).size !== null && n.qty > 0), skipped = names.filter(n => mapOf(n).size === null || n.qty <= 0);
    const dups = days.filter(d => d.info?.dup);
    const portions = days.reduce((a, d) => a + d.qty, 0);
    const kpi = (l, v, d) => h('div', { class: 'card kpi' }, h('span', { class: 'kpi__l' }, l), h('span', { class: 'kpi__v' }, String(v)), h('span', { class: 'kpi__d' }, d));
    const go1 = btn(S.force || dups.length ? 'Импортировать всё равно' : `Импортировать ${portions} ${impPlural(portions, 'порцию', 'порции', 'порций')}`, () => submit(go1, msg), 'primary', 'check', { disabled: !portions });
    return h('div', { class: 'stackc' },
      h('div', { class: 'kpis' }, kpi('Строк в файле', S.pv.rows, S.fileName), kpi('Порций в смены', portions, `смен: ${days.filter(d => d.qty > 0).length}`), kpi('Пропущено названий', skipped.length, skipped.length ? 'не попадут в смены' : 'всё сопоставлено')),
      h('div', { class: 'tbl', style: '--cols:.8fr .8fr 2.4fr' }, h('div', { class: 'tbl__head' }, ['День', 'Порций', 'Примечание'].map(t => h('span', {}, t))),
        days.map(d => h('div', { class: 'tbl__row' }, h('span', { 'data-l': 'День' }, dayText(d.day)), h('span', { 'data-l': 'Порций' }, String(d.qty)),
          h('span', { 'data-l': 'Примечание', class: 't-small t-muted' }, d.qty === 0 ? 'нечего записывать, смены не будет' : d.info?.dup ? `файл уже импортирован в смену ${d.info.dup.number}: будет дополнение` : d.info?.existing ? `за день уже смен: ${d.info.existing}` : '—')))),
      dups.length ? banner('warning', 'alert', `Этот файл уже импортирован за ${dups.map(d => dayText(d.day)).join(', ')}. Импортировать ещё раз? Смены запишутся как «Дополнение»`) : null,
      skipped.length ? banner('offline', 'alert', `Не попадут в смены: ${skipped.map(n => `«${n.name}» (${n.qty})`).join(', ')}. Вернитесь и сопоставьте или импортируйте без них`) : null,
      banner('info', 'info', 'Добавки из кассы не учитываются: расход считается по базовому составу. Ошибку исправит отмена импорта и смена вручную'),
      msg, h('div', { class: 'actions' }, go1, btn('Назад', () => show(1), 'secondary')));
  }

  async function submit(button, msg) {
    put(msg); button.disabled = true;
    const dups = [...S.days].some(d => S.pv.days.find(x => x.day === d)?.dup);
    const res = await api('POST', '/shifts/import', { text: S.text, columns: S.cols, days: [...S.days].sort(), file: S.fileName, key: S.key, force: dups || S.force || undefined,
      map: [...S.map].map(([key, v]) => ({ key, size: v.size, remember: !!v.remember && v.size !== null })) });
    button.disabled = false;
    if (res.status === 200 || res.status === 201) { await done(res.json); return; }
    if (res.status === 0) { put(msg, banner('offline', 'wifi-off', 'Нет сети. Файл остался в окне. Нажмите «Импортировать» ещё раз: повтор безопасен, дублей не будет')); return; }
    if (res.json.error === 'cancelled') return;
    if (res.json.error === 'no-recipe') {
      await modal((c, close) => add(c, h('h3', { class: 't-h3' }, icon('alert', 'ic--sm'), ' Нет техкарты для:'), h('ul', {}, (res.json.items ?? []).map(n => h('li', {}, n))),
        h('p', { class: 't-small t-muted' }, 'Ничего не записано. Создайте техкарту в «Меню и техкарты» или пропустите эти позиции на шаге «Сопоставление».'), h('div', { class: 'actions' }, btn('К меню и техкартам', () => { close(); go('menu', 'rec'); }, 'primary', 'book'), btn('Назад', () => close(undefined), 'ghost'))));
      return;
    }
    if (res.json.error === 'dup-file') { const l = await load(h('div')); if (l) { S.force = true; show(2); } return; }
    put(msg, banner('error', 'alert', impErr(res.json)));
  }

  async function done(r) {
    const total = r.shifts.reduce((a, s) => a + s.portions, 0);
    const state = new Map(r.shifts.map(s => [s.id, false]));
    const rowsBox = h('div', { class: 'stackc' });
    const paint = () => put(rowsBox, h('div', { class: 'tbl', style: '--cols:.8fr 1fr .8fr 1fr 1fr' }, h('div', { class: 'tbl__head' }, ['День', 'Смена', 'Порций', 'Выручка', ''].map(t => h('span', {}, t))),
      r.shifts.map(s => h('div', { class: `tbl__row ${state.get(s.id) ? 'is-off' : ''}` }, h('span', { 'data-l': 'День' }, dayText(s.day)), h('span', { 'data-l': 'Смена' }, `Смена ${s.number}`), h('span', { 'data-l': 'Порций' }, String(s.portions)),
        h('span', { 'data-l': 'Выручка' }, fmtRub.format(s.fact ?? s.list)),
        state.get(s.id) ? h('span', { class: 'badge badge--soft' }, 'отменена') : btn('Отменить', async () => { const why = await askText({ title: 'Отменить смену?', text: 'Расход вернётся на склад в те же партии. Остальные смены этого файла не изменятся. Причина необязательна.', label: 'Причина', ok: 'Отменить смену', minLen: 0 }); if (why === undefined) return; const x = await api('POST', `/shifts/${s.id}/reverse`, { why }); if (x.status === 200) { state.set(s.id, true); paint(); toast('Смена отменена, остатки вернулись'); } else if (x.json.error !== 'cancelled') toast(shiftErr(x.json)); }, 'ghost', null, { class: 'btn btn--ghost btn--sm' })))));
    paint();
    const notes = [...new Set(r.shifts.flatMap(s => [s.missing?.length && `не хватает цен: ${s.missing.join(', ')}`, s.negative?.length && `остаток в минусе: ${s.negative.join(', ')}`]).filter(Boolean))];
    put(root, h('div', { class: 'state' }, icon('check', 'ic--lg'), h('h2', { class: 't-h2' }, 'Импорт выполнен'),
      h('p', { class: 't-small' }, `Импортировано ${total} ${impPlural(total, 'порция', 'порции', 'порций')} в ${r.shifts.length} ${impPlural(r.shifts.length, 'смену', 'смены', 'смен')}.${r.skipped.length ? ` Пропущено названий: ${r.skipped.length} (${r.skipped.map(x => `«${x.name}»`).join(', ')}).` : ''}`)),
      notes.length ? banner('offline', 'alert', `Внимание: ${notes.join('; ')}`) : null, rowsBox,
      h('div', { class: 'actions' }, btn('Журнал смен', () => go('shift', 'log'), 'primary', 'book'), btn('Импортировать ещё файл', () => route(), 'secondary', 'plus')));
  }

  show(0);
}
