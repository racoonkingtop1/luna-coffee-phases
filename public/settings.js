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

Object.assign(ACTIONS, { 'user-invite': 'Приглашён пользователь', 'user-revoke': 'Приглашение отозвано', 'user-off': 'Пользователь отключён', 'user-on': 'Пользователь включён', 'role-change': 'Роль изменена' });
Object.assign(ERR, { 'owner-only': 'Это действие доступно только владельцу', 'must-change': 'Сначала задайте свой пароль' });
const USER_ERR = {
  'bad-name': 'Введите имя до 40 знаков', 'bad-login': 'Логин: латиница, цифры и дефис, от 3 до 32 знаков', 'login-taken': 'Такой логин занят',
  'last-owner': 'Нельзя: это единственный владелец', 'self': 'Себя менять нельзя', 'bad-state': 'Состояние уже изменилось, страница обновлена', 'not-found': 'Пользователь не найден',
};
const userErr = (j) => (j?.error === 'offline' ? 'Нет связи. Повторите' : USER_ERR[j?.error] ?? errText(j));

// «Мой пароль» — всё, что управляющему доступно в «Настройках» (SPEC 14.8г-д)
function pageMyPassword(body) {
  const a = h('input', { class: 'input', type: 'password', autocomplete: 'new-password', 'aria-label': 'Новый пароль' });
  const b = h('input', { class: 'input', type: 'password', autocomplete: 'new-password', 'aria-label': 'Ещё раз' });
  const msg = h('div', { role: 'alert' });
  const save = btn('Сменить пароль', async () => {
    if ([...a.value].length < 12) { put(msg, banner('warning', 'alert', 'Пароль не короче 12 знаков')); return; }
    if (a.value !== b.value) { put(msg, banner('warning', 'alert', 'Пароли не совпадают')); return; }
    const r = await api('POST', '/password', { password: a.value });
    if (r.status === 200) { a.value = b.value = ''; put(msg, banner('success', 'check', 'Пароль изменён. Другие устройства вышли.')); } else if (r.json.error !== 'cancelled') put(msg, banner('error', 'alert', errText(r.json)));
  }, 'primary', 'lock');
  put(body, card('Смена пароля', h('div', { class: 'stackc' }, field('Новый пароль', a, 'Не короче 12 знаков'), field('Ещё раз', b), msg, h('div', { class: 'actions' }, save))),
    h('p', { class: 't-small t-muted' }, 'Роли, резервные копии, PIN и выгрузка данных доступны только владельцу.'));
  return { title: 'Мой пароль' };
}

async function pageSettings(body, sub = 'general', alive) {
  if (isMgr()) return pageMyPassword(body);
  const tab = SET_TABS.some(t => t[0] === sub) ? sub : 'general';
  const r = await api('GET', '/settings');
  if (r.status !== 200) {
    put(body, h('div', { class: 'state state--error' }, icon('alert', 'ic--lg'), h('h2', { class: 't-h2' }, 'Не удалось загрузить настройки'), h('p', { class: 't-small' }, 'Данные не потеряны. Проверьте сеть и повторите.'), btn('Повторить', () => route(), 'primary', 'refresh')));
    return { title: 'Настройки' };
  }
  const d = r.json, narrow = isNarrow();
  const tabs = h('div', { class: 'tabs', role: 'tablist' }, SET_TABS.map(([id, t]) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(id === tab), onclick: () => go('sys', id) }, t)));
  let panel;
  if (tab === 'refs') panel = settingsRefs(d, narrow);
  else {
    const u = await api('GET', '/users');
    panel = h('div', { class: 'stackc' }, settingsGeneral(d, narrow), u.status === 200 ? usersCard(u.json, narrow) : banner('warning', 'alert', `Не удалось загрузить пользователей: ${userErr(u.json)}`));
  }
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

// ── Пользователи и роли (SPEC 14.8г-д, 6д2): только владелец; всё со свежим паролем, на телефоне только просмотр ──
const ROLE_NAME = { owner: 'Владелец', manager: 'Управляющий' };
function userStatus(u) {
  if (u.status === 'disabled') return 'отключён';
  if (u.status === 'invited') return `приглашён до ${dt(u.inviteUntil)}`;
  if (u.status === 'expired') return `приглашение истекло ${dt(u.inviteUntil)}`;
  return u.lastLogin ? `вход ${dt(u.lastLogin)}` : 'ещё не входил';
}

function usersCard({ users, me }, narrow) {
  const run = async (path, body, okText, reload = true) => {
    const r = await api('POST', `/users/${path}`, body);
    if (r.status === 200) { if (okText) toast(okText); if (reload) await route(); return r.json; }
    if (r.json.error !== 'cancelled') toast(userErr(r.json));
    if (r.json.error === 'bad-state' || r.json.error === 'not-found') route();
    return null;
  };
  const roleSelect = (u) => {
    const s = h('select', { class: 'input', 'aria-label': `Роль: ${u.name ?? u.login}` }, ['manager', 'owner'].map(r => h('option', { value: r, selected: r === u.role }, ROLE_NAME[r])));
    s.addEventListener('change', async () => {
      const role = s.value;
      if (await confirmDialog({ title: `Сделать ${u.name ?? u.login}: ${ROLE_NAME[role].toLowerCase()}?`, text: 'Сессии этого человека закроются, ему придётся войти заново. Действие записывается в журнал.', ok: 'Изменить роль' })) await run(`${u.id}/role`, { role }, 'Роль изменена');
      else s.value = u.role;
    });
    return s;
  };
  const actions = (u) => {
    if (u.id === me) return h('span', { class: 'muted' }, 'это вы');
    const out = [];
    if (u.status === 'active') out.push(btn('Отключить', async () => { if (await confirmDialog({ title: `Отключить ${u.name ?? u.login}?`, text: 'Сессии закроются, вход станет невозможен. Включить обратно можно в любой момент.', ok: 'Отключить', danger: true })) await run(`${u.id}/disabled`, { disabled: true }, `${u.name ?? u.login} отключён: сессии закрыты`); }, 'ghost'));
    if (u.status === 'disabled') out.push(btn('Включить', () => run(`${u.id}/disabled`, { disabled: false }, 'Доступ возвращён'), 'ghost'));
    if (u.status === 'expired') out.push(btn('Пригласить снова', async () => { const j = await run(`${u.id}/reinvite`, {}, null, false); if (j) { await route(); inviteResult(j); } }, 'ghost'));
    if (u.status === 'invited' || u.status === 'expired') out.push(btn('Отозвать', async () => { if (await confirmDialog({ title: `Отозвать приглашение для ${u.name ?? u.login}?`, text: 'Временный пароль перестанет действовать.', ok: 'Отозвать', danger: true })) await run(`${u.id}/revoke`, {}, 'Приглашение отозвано'); }, 'ghost'));
    return out;
  };
  const rows = users.map(u => h('div', { class: 'tbl__row' },
    h('span', { 'data-l': 'Пользователь' }, h('b', {}, u.name ?? u.login), h('span', { class: 'muted' }, `${u.login} · ${userStatus(u)}`)),
    h('span', { 'data-l': 'Роль' }, u.id === me || narrow ? ROLE_NAME[u.role] : roleSelect(u)),
    h('span', { class: 'r actions' }, narrow ? null : actions(u))));
  return card('Пользователи и роли', h('div', { class: 'stackc' },
    h('div', { class: 'tbl', style: '--cols:1.4fr 1fr 1.2fr' }, h('div', { class: 'tbl__head' }, h('span', {}, 'Пользователь'), h('span', {}, 'Роль'), h('span', {})), rows),
    !narrow && h('div', { class: 'actions' }, btn('Пригласить', () => inviteDialog(), 'secondary', 'plus')),
    h('p', { class: 't-small t-muted' }, 'Отключение, смена роли и приглашение просят пароль. Управляющий: калькулятор полностью, игра только просмотр, из «Системы» только свой пароль.')));
}

async function inviteDialog() {
  const name = h('input', { class: 'input', autocomplete: 'off', maxlength: '40', 'aria-label': 'Имя' });
  const login = h('input', { class: 'input', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', maxlength: '32', 'aria-label': 'Логин' });
  const msg = h('div', { role: 'alert' });
  const made = await modal((c, close) => {
    const go = btn('Создать приглашение', async () => {
      put(msg);
      go.disabled = true;
      const r = await api('POST', '/users', { name: name.value, login: login.value.trim() });
      go.disabled = false;
      if (r.status === 200) return close(r.json);
      if (r.json.error !== 'cancelled') put(msg, banner('error', 'alert', userErr(r.json)));
    }, 'primary', 'check');
    add(c, h('h3', { class: 't-h3' }, icon('plus', 'ic--sm'), ' Пригласить управляющего'),
      h('div', { class: 'stackc' }, field('Имя', name), field('Логин', login, 'Латиница, цифры и дефис'), field('Роль', h('select', { class: 'input', 'aria-label': 'Роль' }, h('option', {}, 'Управляющий')), 'Калькулятор полностью, игра только просмотр, из «Системы» только свой пароль')),
      h('p', { class: 't-small t-muted' }, 'Система создаст одноразовый пароль. Приглашение действует 24 часа.'), msg, h('div', { class: 'actions' }, go, btn('Отмена', () => close(undefined), 'ghost')));
  });
  if (made) { await route(); await inviteResult(made); }
}

// Окно с паролем: пароль виден только здесь, один раз
function inviteResult(j) {
  return modal((c, close) => add(c, h('h3', { class: 't-h3' }, icon('check', 'ic--sm'), ' Приглашение создано'),
    h('p', { class: 't-small t-muted' }, 'Передайте логин и временный пароль лично. Пароль показывается один раз и после закрытия окна его не восстановить.'),
    h('div', { class: 'card card--glow', style: 'text-align:center;display:grid;gap:var(--sp-2)' }, h('p', { class: 't-small t-muted' }, 'Логин'), h('b', { class: 't-mono' }, j.login), h('p', { class: 't-small t-muted' }, 'Временный пароль'), h('b', { class: 't-mono t-accent', style: 'font-size:var(--fs-24)' }, j.tempPassword)),
    banner('info', 'clock', `Действует до ${dt(j.inviteUntil)}. При первом входе пользователь задаст свой пароль`),
    h('div', { class: 'actions' }, btn('Копировать', async () => { try { await navigator.clipboard.writeText(`Логин: ${j.login}\nВременный пароль: ${j.tempPassword}`); toast('Скопировано'); } catch { toast('Не удалось скопировать, перепишите вручную'); } }, 'secondary', 'copy'), btn('Готово', () => close(true), 'primary'))));
}
