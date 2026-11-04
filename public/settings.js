// Кабинет: «Настройки» (SPEC 14.8г-д, часть 6д1): общие параметры расчёта и подписи категорий склада.
// Скрипт грузится после cabinet.js, stock.js и purchase.js и пользуется их кирпичиками (h, btn, card, api, toast, field, numInput, toNum, CAT, isNarrow).
// Пишет только владелец; на телефоне значения только для просмотра (SPEC 13.2).
'use strict';

Object.assign(ACTIONS, { 'settings-save': 'Изменены настройки расчёта', 'category-rename': 'Категория переименована' });
const SET_ERR = {
  'bad-value': 'Проверьте поля: доли 1–100 %, покрытие 1–60 дней, доставка 0–30, целые числа',
  'bad-share': 'Красная граница должна быть выше целевой',
  'bad-name': 'Введите название до 30 знаков, разные у всех категорий',
  'bad-category': 'Такой категории нет',
};
const setErr = (j) => (j?.error === 'offline' ? 'Нет связи. Значения в полях остались, повторите' : SET_ERR[j?.error] ?? errText(j));
const SET_TABS = [['general', 'Общие'], ['refs', 'Справочники']];

async function pageSettings(body, sub = 'general', alive) {
  const tab = SET_TABS.some(t => t[0] === sub) ? sub : 'general';
  const r = await api('GET', '/settings');
  if (r.status !== 200) {
    put(body, h('div', { class: 'state state--error' }, icon('alert', 'ic--lg'), h('h2', { class: 't-h2' }, 'Не удалось загрузить настройки'), h('p', { class: 't-small' }, 'Данные не потеряны. Проверьте сеть и повторите.'), btn('Повторить', () => route(), 'primary', 'refresh')));
    return { title: 'Настройки' };
  }
  const d = r.json, narrow = isNarrow();
  const tabs = h('div', { class: 'tabs', role: 'tablist' }, SET_TABS.map(([id, t]) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(id === tab), onclick: () => go('sys', id) }, t)));
  const panel = tab === 'refs' ? settingsRefs(d, narrow) : settingsGeneral(d, narrow);
  put(body, tabs, panel);
  void alive;
  return { title: 'Настройки' };
}

function settingsGeneral(d, narrow) {
  const c = d.calc;
  const rows = [['target', 'Целевая доля себестоимости', '%', 'Подсказка цены и зелёная зона на «Меню и цены» (1–100)', 1, 100], ['crit', 'Красная граница', '%', 'Выше неё позиция попадает в «Требует внимания» (выше целевой)', 1, 100],
    ['cover', 'Срок покрытия закупки', 'дн.', 'На сколько дней вперёд закупаем (1–60)', 1, 60], ['delivery', 'Срок доставки', 'дн.', 'Сколько дней едет заказ (0–30)', 0, 30]];
  const note = h('p', { class: 't-small t-muted' }, 'Новые значения сразу работают в «Меню и ценах», «Требует внимания» и «Закупке». Записанные смены и снимки себестоимости не меняются.');
  if (narrow) {
    return h('div', { class: 'stackc' }, card('Параметры расчёта', h('div', { class: 'calc' }, rows.map(([k, t, u]) => h('div', {}, h('span', {}, t), h('b', {}, `${c[k]} ${u}`))))),
      banner('info', 'info', 'Менять настройки можно на компьютере'), note);
  }
  const inputs = Object.fromEntries(rows.map(([k, t]) => [k, numInput(t, c[k], { inputmode: 'numeric' })]));
  const msg = h('div', { role: 'alert' });
  const save = btn('Сохранить', async () => {
    put(msg);
    const res = await api('POST', '/settings/calc', Object.fromEntries(rows.map(([k]) => [k, toNum(inputs[k])])));
    if (res.status === 200) { toast('Настройки сохранены'); route(); } else if (res.json.error !== 'cancelled') put(msg, banner('error', 'alert', setErr(res.json)));
  }, 'primary', 'check');
  const dirty = () => { save.disabled = rows.every(([k]) => toNum(inputs[k]) === c[k]); };
  for (const i of Object.values(inputs)) i.addEventListener('input', dirty);
  dirty();
  return h('div', { class: 'stackc' }, card('Параметры расчёта', h('div', { class: 'stackc' },
    h('div', { class: 'fgrid' }, rows.map(([k, t, u, hint]) => field(`${t}, ${u}`, inputs[k], hint))), msg, h('div', { class: 'actions' }, save))), note);
}

function settingsRefs(d, narrow) {
  const list = d.categories;
  const inputs = Object.fromEntries(list.map(x => [x.key, h('input', { class: 'input', autocomplete: 'off', maxlength: '30', 'aria-label': `Название категории «${x.name}»`, value: x.name, disabled: narrow || null })]));
  const msg = h('div', { role: 'alert' });
  const save = btn('Сохранить названия', async () => {
    put(msg);
    const names = Object.fromEntries(list.map(x => [x.key, inputs[x.key].value]));
    const res = await api('POST', '/settings/categories', { names });
    if (res.status === 200) { Object.assign(CAT, Object.fromEntries(res.json.categories.map(x => [x.key, x.name]))); toast('Названия сохранены'); route(); } else if (res.json.error !== 'cancelled') put(msg, banner('error', 'alert', setErr(res.json)));
  }, 'primary', 'check');
  const dirty = () => { save.disabled = list.every(x => inputs[x.key].value.trim().replace(/\s+/g, ' ') === x.name); };
  for (const i of Object.values(inputs)) i.addEventListener('input', dirty);
  dirty();
  const rows = h('div', { class: 'tbl', style: '--cols:1.6fr .8fr' }, h('div', { class: 'tbl__head' }, h('span', {}, 'Категория склада'), h('span', { class: 'r' }, 'Позиций')),
    list.map(x => h('div', { class: 'tbl__row' }, h('span', { 'data-l': 'Категория' }, inputs[x.key]), h('span', { 'data-l': 'Позиций', class: 'r' }, String(x.count)))));
  return h('div', { class: 'stackc' }, card('Категории склада', h('div', { class: 'stackc' }, rows, msg, !narrow && h('div', { class: 'actions' }, save))),
    h('p', { class: 't-small t-muted' }, narrow ? 'Переименовывать категории можно на компьютере.' : 'Четыре встроенные категории переименовать можно, удалить нельзя: по ним работают фильтры склада и закупки. Позиции и отчёты не меняются, меняется только подпись.'));
}
