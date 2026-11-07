// Кабинет владельца: вход, обзор, игра (игроки, «Стойка», сезон, пост ВК), безопасность, журнал. Без зависимостей.
// Любой текст сервера (ники, названия, причины) попадает в страницу только через textContent.
'use strict';
const fmtCode = (c) => { const n = String(c ?? '').replace(/[\s-]/g, ''); return n.length === 6 ? n.slice(0, 3) + '-' + n.slice(3) : n; };

// в рамке iPhone 16 (/all) env() равен нулю, поэтому отступы под вырез и полосу «домой» ставим сами
if (/[?&]frame=1(&|$)/.test(location.search)) { document.documentElement.style.setProperty('--inset-top', '59px'); document.documentElement.style.setProperty('--inset-bottom', '34px'); }
const SESSION_KEY = 'luna.cabinet.session'; // sessionStorage: живёт, пока открыта вкладка
const TZ = 'Asia/Yekaterinburg';
const root = document.getElementById('root');

const store = {
  get() { try { return sessionStorage.getItem(SESSION_KEY); } catch { return null; } },
  set(v) { try { sessionStorage.setItem(SESSION_KEY, v); } catch { /* работаем без хранилища */ } },
  del() { try { sessionStorage.removeItem(SESSION_KEY); } catch { /* то же */ } },
};

// ── Разметка ──
function h(tag, attrs = {}, ...kids) {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v === false || v == null) continue;
    if (k === 'class') el.className = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) el.append(kid.nodeType ? kid : document.createTextNode(kid));
  return el;
}
const icon = (id, cls = '') => {
  const s = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  s.setAttribute('class', 'ic ' + cls); s.setAttribute('aria-hidden', 'true');
  const u = document.createElementNS('http://www.w3.org/2000/svg', 'use');
  u.setAttribute('href', '/ds/icons.svg#i-' + id); s.append(u);
  return s;
};
// Пустые значения (false, null) из условий в разметке не выводятся.
const put = (el, ...nodes) => el.replaceChildren(...nodes.flat().filter(n => n != null && n !== false));
const add = (el, ...nodes) => el.append(...nodes.flat().filter(n => n != null && n !== false));
const btn = (label, onclick, cls = 'secondary', ic, extra = {}) => h('button', { type: 'button', class: `btn btn--${cls} btn--md`, onclick, ...extra }, ic && icon(ic), label);
const banner = (kind, ic, text) => h('div', { class: `banner banner--${kind}`, role: 'status', style: 'border-radius:var(--r-md)' }, icon(ic), h('span', {}, text));
const card = (title, body, act) => h('section', { class: 'card stackc' }, h('div', { class: 'cardh' }, h('h3', {}, title), act), body);
const field = (label, input, hint) => h('label', { class: 'field' }, h('span', { class: 'field__label' }, label), input, hint && h('span', { class: 'field__hint' }, hint));
const empty = (ic, title, text) => h('div', { class: 'empty' }, icon(ic), h('h3', { class: 't-h3' }, title), h('p', {}, text));
const lvl = (kind, text) => h('span', { class: `lvl lvl--${kind}` }, text);

// ── Время ──
const fmtDT = new Intl.DateTimeFormat('ru', { timeZone: TZ, day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
const fmtD = new Intl.DateTimeFormat('ru', { timeZone: TZ, day: '2-digit', month: '2-digit', year: 'numeric' });
const dt = (ms) => fmtDT.format(ms);
const mmss = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(s % 60).padStart(2, '0'); };
// Игровой день: дата из поля ввода → момент начала дня по часам кофейни (смена дня и пояс из «Параметров»).
const dayStartOf = (iso, shift, clock) => { const [y, m, d] = iso.split('-').map(Number); return Date.UTC(y, m - 1, d + shift, clock.shiftHour, 0) - clock.offsetMin * 60_000; };
// Обратно: момент → дата игрового дня «ГГГГ-ММ-ДД».
const isoOfDay = (ms, clock) => new Date(ms + clock.offsetMin * 60_000 - clock.shiftHour * 3_600_000).toISOString().slice(0, 10);
const ZONES = [[120, 'Калининград'], [180, 'Москва'], [240, 'Самара'], [300, 'Екатеринбург'], [360, 'Омск'], [420, 'Красноярск'], [480, 'Иркутск'], [540, 'Якутск'], [600, 'Владивосток'], [660, 'Магадан'], [720, 'Камчатка']];
const zoneName = (m) => { const z = ZONES.find(x => x[0] === m); return `${z ? z[1] + ', ' : ''}UTC${m < 0 ? '−' : '+'}${Math.abs(m) / 60}`; };
const hh = (n) => String(n).padStart(2, '0') + ':00';

const ERR = {
  'bad-credentials': 'Логин или пароль не подошли', locked: 'Слишком много попыток', delay: 'Подождите немного и повторите', 'rate-limit': 'Слишком часто. Подождите минуту',
  'bad-password': 'Пароль не короче 12 знаков', 'bad-reason': 'Причина обязательна: от 3 до 120 знаков', 'bad-pin-format': 'PIN: ровно 6 цифр', 'bad-name': 'Имя: до 40 знаков',
  'season-overlap': 'Даты сезонов не должны пересекаться', 'season-gap': 'Сезон не может начаться раньше конца предыдущего плюс его интервал', 'season-started': 'Сезон уже начался, его нельзя изменить',
  'bad-gap': 'Интервал: от 0 до 60 дней', 'bad-team-name': 'Название: 2–16 знаков, буквы, цифры, пробел, дефис', 'team-name-taken': 'Такое название уже есть', 'bad-art': 'Рисунок слишком сложный: уберите часть линий', 'bad-team': 'Такого созвездия нет', 'bad-option': 'Такой награды нет в списке', 'not-waiting': 'Награду уже нельзя отменить: её состояние изменилось', 'bad-reason': 'Причина: до 80 знаков', 'bad-k': 'K: целое число от 0 до 200', 'bad-hour': 'Час смены дня: от 00:00 до 06:00', 'bad-zone': 'Такой часовой пояс не подходит', 'bad-query': 'Не получилось применить фильтр', 'bad-dates': 'Дата конца должна быть позже даты начала', 'bad-word': 'Введите слово ЗАВЕРШИТЬ', 'bad-winners': 'Победителей: от 1 до 3', 'bad-bonus': 'Звёзды созвездию: целое число от 0 до 50', 'already-closed': 'Сезон уже закрыт. Откройте его итоги в списке сезонов', 'not-running': 'Сезон ещё не начался: завершить можно только идущий', 'not-closed': 'Сезон ещё не закрыт', 'not-found': 'Не найдено, обновите страницу', offline: 'Нет сети. Попробуйте ещё раз',
};
const errText = (j) => ERR[j?.error] ?? 'Не получилось. Попробуйте ещё раз';

const ACTIONS = {
  login: 'Вход', logout: 'Выход', 'logout-all': 'Выход на всех устройствах', 'password-change': 'Смена пароля', 'nick-hide': 'Ник скрыт', 'nick-show': 'Ник показан', 'nick-reset': 'Ник сброшен',
  block: 'Игрок заблокирован', unblock: 'Блок снят', 'tag-on': 'Метка включена', 'tag-off': 'Метка выключена', 'pairing-code': 'Выдан код привязки', 'barista-add': 'Добавлен бариста',
  'barista-off': 'Бариста отключён', 'barista-on': 'Бариста включён', 'barista-unlock': 'Бариста разблокирован', 'barista-pin': 'Сменён PIN бариста', 'device-off': 'Устройство отключено',
  'device-on': 'Устройство включено', 'season-add': 'Сезон добавлен', 'season-edit': 'Сезон изменён', 'season-pause': 'Сезон на паузе', 'season-resume': 'Пауза снята',
  'param-k': 'Изменён K (наград в день)', 'reward-cancel': 'Награда отменена', 'reward-choice': 'Изменён выбор награды', 'reward-account': 'Изменена позиция учёта награды', 'reward-write-later': 'Награда списана позже', 'reward-skip-ack': 'Награда без списания проверена', 'team-rename': 'Переименовано созвездие', 'team-art': 'Изменён рисунок созвездия', 'season-close': 'Сезон завершён', 'winners-count': 'Изменено число победителей рейтинга', 'team-bonus': 'Изменены звёзды победившему созвездию', 'param-clock': 'Изменены час смены дня или пояс', 'param-clock-cancel': 'Смена часа или пояса отменена',
};

// ── Сеть ──
let onExpired = () => {};
async function raw(method, path, body) {
  const token = store.get();
  let res;
  try {
    res = await fetch('/api/owner' + path, { method, cache: 'no-store', headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
  } catch { return { status: 0, json: { error: 'offline' } }; }
  let json = {};
  try { json = await res.json(); } catch { /* пустой ответ */ }
  return { status: res.status, json };
}
// Повторный пароль: на 403 «reauth» спрашиваем пароль и повторяем действие один раз.
async function api(method, path, body) {
  let r = await raw(method, path, body);
  if (r.status === 401 && path !== '/login' && path !== '/reauth') { onExpired(); return r; }
  if (r.status === 403 && r.json.error === 'reauth') {
    if (await askPassword()) r = await raw(method, path, body); else return { status: 0, json: { error: 'cancelled' } };
  }
  return r;
}

// ── Окна поверх экрана ──
let host = null; // корень .adm, куда добавляются окна
function modal(build, guard) {
  return new Promise((resolve) => {
    const close = (v) => { ov.remove(); resolve(v); };
    // закрытие по фону и Esc может спросить подтверждение (guard вернёт true, если закрывать можно)
    const tryClose = async () => { if (!guard || await guard()) close(undefined); };
    const card = h('div', { class: 'card stackc', role: 'dialog', 'aria-modal': 'true' });
    const ov = h('div', { class: 'overlay overlay--center' }, h('div', { class: 'scrim', onclick: () => tryClose() }), card);
    build(card, close);
    (host ?? root).append(ov);
    const first = card.querySelector('input, textarea, button');
    if (first) first.focus();
    ov.addEventListener('keydown', (e) => { if (e.key === 'Escape') { e.stopPropagation(); tryClose(); } });
  });
}
function confirmDialog({ title, text, ok, danger = false, word = null }) {
  return modal((c, close) => {
    const inp = word ? h('input', { class: 'input', autocomplete: 'off', 'aria-label': 'Слово подтверждения' }) : null;
    const okb = btn(ok, () => close(true), danger ? 'danger' : 'primary', null, word ? { disabled: true } : {});
    if (inp) inp.addEventListener('input', () => { okb.disabled = inp.value.trim().toUpperCase() !== word; });
    add(c, h('h3', { class: 't-h3' }, icon(danger ? 'alert' : 'info', 'ic--sm'), ' ', title), h('p', { class: 't-small t-muted' }, text), inp && field(`Введите слово ${word}`, inp), h('div', { class: 'actions' }, okb, btn('Отмена', () => close(false), 'ghost')));
  });
}
function askText({ title, text, label, ok, minLen = 3, maxLen = 120, type = 'text', inputmode, autocomplete = 'off', hint }) {
  return modal((c, close) => {
    const err = h('p', { class: 'field__hint', role: 'alert' });
    const inp = h('input', { class: 'input', type, maxlength: maxLen, autocomplete, inputmode, 'aria-label': label });
    const go = () => { if (inp.value.trim().length < minLen) { err.textContent = hint ?? `Не короче ${minLen} знаков`; return; } close(inp.value.trim()); };
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
    add(c, h('h3', { class: 't-h3' }, title), text && h('p', { class: 't-small t-muted' }, text), field(label, inp), err, h('div', { class: 'actions' }, btn(ok, go, 'primary', 'check'), btn('Отмена', () => close(undefined), 'ghost')));
  });
}
// Пароль заново: подтверждает на сервере; true — можно продолжать.
function askPassword() {
  return modal((c, close) => {
    const err = h('p', { class: 'field__hint', role: 'alert' });
    const inp = h('input', { class: 'input', type: 'password', autocomplete: 'current-password', 'aria-label': 'Пароль' });
    const go = async () => {
      const r = await raw('POST', '/reauth', { password: inp.value });
      if (r.status === 200) return close(true);
      err.textContent = r.json.error === 'locked' ? `Слишком много попыток. Через ${mmss(r.json.waitMs)}` : r.json.error === 'bad-credentials' ? `Пароль не подошёл. Осталось попыток: ${r.json.left}` : errText(r.json);
      inp.value = ''; inp.focus();
    };
    inp.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); });
    add(c, h('h3', { class: 't-h3' }, icon('lock', 'ic--sm'), ' Введите пароль'), h('p', { class: 't-small t-muted' }, 'Для этого действия нужен пароль: прошло больше 5 минут. После ввода действие продолжится.'), field('Пароль', inp), err, h('div', { class: 'actions' }, btn('Подтвердить', go, 'primary', 'check'), btn('Отмена', () => close(false), 'ghost')));
  });
}
let toastTimer = null;
function toast(text, action) {
  document.querySelectorAll('.adm-toast').forEach(t => t.remove());
  clearTimeout(toastTimer);
  const t = h('div', { class: 'adm-toast', role: 'status' }, icon('check', 'ic--sm'), h('span', {}, text),
    action && btn(action.label, () => { t.remove(); action.run(); }, 'ghost', null, { class: 'btn btn--ghost btn--sm' }));
  (host ?? root).append(t);
  toastTimer = setTimeout(() => t.remove(), action ? 10_000 : 4000);
}

// ── Вход ──
function loginScreen(note) {
  host = null;
  const err = h('div', { role: 'alert' });
  const login = h('input', { class: 'input', autocomplete: 'username', 'aria-label': 'Логин', autocapitalize: 'none', spellcheck: 'false' });
  const pass = h('input', { class: 'input', type: 'password', autocomplete: 'current-password', 'aria-label': 'Пароль' });
  const eyeIcon = () => icon(pass.type === 'password' ? 'eye' : 'eye-off', 'ic--sm'); // глазик показывает действие: «показать» (открытый глаз) или «скрыть» (перечёркнутый)
  const eye = h('button', { type: 'button', class: 'btn btn--ghost btn--icon btn--sm', 'aria-label': 'Показать пароль', 'aria-pressed': 'false', onclick: () => { const on = pass.type === 'password'; pass.type = on ? 'text' : 'password'; eye.setAttribute('aria-pressed', String(on)); eye.setAttribute('aria-label', on ? 'Скрыть пароль' : 'Показать пароль'); put(eye, eyeIcon()); } }, eyeIcon());
  const caps = h('span', { class: 'field__hint' });
  pass.addEventListener('keyup', (e) => { put(caps, ...(e.getModifierState && e.getModifierState('CapsLock') ? [icon('alert', 'ic--sm'), 'Включён Caps Lock'] : [])); });
  const submit = btn('Войти', () => go(), 'primary', null, { class: 'btn btn--primary btn--md btn--block' });
  let timer = null;
  const lock = (ms) => {
    const until = Date.now() + ms;
    const text = h('span', {});
    put(err, h('div', { class: 'banner banner--offline', style: 'border-radius:var(--r-md)' }, icon('lock'), text));
    submit.disabled = true; login.disabled = true; pass.disabled = true;
    const tick = () => { const left = until - Date.now(); if (left <= 0) { clearInterval(timer); put(err, ); submit.disabled = login.disabled = pass.disabled = false; return; } text.textContent = `Слишком много попыток. Через ${mmss(left)}`; };
    clearInterval(timer); timer = setInterval(tick, 1000); tick();
  };
  async function go() {
    if (!login.value.trim() || !pass.value) { put(err, banner('warning', 'alert', 'Введите логин и пароль')); return; }
    submit.disabled = true;
    const r = await raw('POST', '/login', { login: login.value.trim(), password: pass.value });
    submit.disabled = false;
    if (r.status === 200) { store.set(r.json.token); pass.value = ''; return start(); }
    pass.value = '';
    if (r.json.error === 'locked') return lock(r.json.waitMs);
    if (r.json.error === 'invite-expired') { put(err, banner('warning', 'alert', 'Приглашение истекло, попросите владельца пригласить снова')); return; }
    put(err, banner('warning', 'alert', r.json.error === 'bad-credentials' ? `Логин или пароль не подошли. Осталось попыток: ${r.json.left}` : r.json.error === 'delay' ? `Подождите ${Math.ceil(r.json.waitMs / 1000)} с и повторите` : errText(r.json)));
    pass.focus();
  }
  [login, pass].forEach(i => i.addEventListener('keydown', (e) => { if (e.key === 'Enter') go(); }));
  put(root, h('div', { class: 'adm adm--bare sky' }, h('div', { class: 'adm__in' }, h('div', { class: 'card card--glass stackc', style: 'width:min(100%,340px)' },
    h('div', { class: 'sp-between' }, h('span', { class: 't-h3' }, icon('moon'), ' LunaCRM'), h('span', { class: 'tag' }, icon('lock', 'ic--sm'), 'вход')),
    note && banner('info', 'clock', note), err,
    field('Логин', login), field('Пароль', h('span', { class: 'inunit' }, pass, h('span', { class: 'inunit__act' }, eye)), caps), submit))));
  login.focus();
}

// ── Каркас ──
// Меню по SPEC 13.2а: в нём только пункты, у которых в приложении уже есть экран. Вкладки внутри пункта (у «Склада» и «Игры») лежат на самих экранах.
// Нижняя панель: закреплённые пункты и «Ещё» со всем остальным.
// Печать всегда на светлых токенах: бумага белая, а светлый текст тёмной темы на ней не виден (6г3 «Закупка», 6г4)
let themeBeforePrint = null;
addEventListener('beforeprint', () => { themeBeforePrint = document.documentElement.getAttribute('data-theme'); document.documentElement.setAttribute('data-theme', 'light'); });
addEventListener('afterprint', () => { if (themeBeforePrint) document.documentElement.setAttribute('data-theme', themeBeforePrint); themeBeforePrint = null; });

const NAV = [
  ['Каждый день', [['overview', 'home', 'Обзор'], ['shift', 'cup', 'Смена'], ['stock', 'box', 'Склад']]],
  ['Управление', [['menu', 'book', 'Меню и техкарты'], ['buy', 'cart', 'Закупка'], ['rep', 'chart2', 'Отчёты', true], ['game', 'moon', 'Игра']]],
  ['Система', [['sys', 'cog', 'Настройки'], ['log', 'log', 'Журнал']]],
];
const ITEMS = NAV.flatMap(([, items]) => items);
const PINNED = ['overview', 'stock', 'shift'];
const TABS = [...PINNED.map(id => ITEMS.find(x => x[0] === id)), ['more', 'menu', 'Ещё']];
// Прежние адреса экранов, ставших вкладками, ведут на новые (SPEC 13.2а)
const ALIAS = { deliv: ['stock', 'deliv'], wo: ['stock', 'wo'], inv: ['stock', 'inv'], ing: ['stock', 'items'], prod: ['stock', 'prod'], rec: ['menu', 'rec'], imp: ['shift', 'imp'], refs: ['sys', 'refs'], safe: ['sys', 'safe'] };
const OLD_SUB = { stock: { deliveries: 'deliv', suppliers: 'sup' } };
// Число позиций склада «Критично»: бейдж у «Склада»; обновляют «Обзор», «Склад» и вход
let stockLow = 0;
let me = null;

async function logoutDialog() {
  const choice = await modal((c, close) => add(c, 
    h('h3', { class: 't-h3' }, 'Выйти из кабинета?'),
    h('div', { class: 'stackc' }, btn('Выйти на этом устройстве', () => close('one'), 'primary', 'lock'), btn('Выйти на всех устройствах', () => close('all'), 'secondary', 'lock'), btn('Отмена', () => close(undefined), 'ghost'))));
  if (choice === 'one') { await raw('POST', '/logout'); store.del(); loginScreen(); }
  if (choice === 'all') { const r = await api('POST', '/logout-all'); if (r.status === 200) { store.del(); loginScreen(); } else if (r.json.error !== 'cancelled') toast(errText(r.json)); }
}

// Роль из ответа сервера (SPEC 14.8г-д): у управляющего меню короче, «Игра» только на просмотр, из «Настроек» только «Мой пароль»
const isMgr = () => me?.role === 'manager';
const MGR_HIDDEN = ['log'];
const navGroups = () => (isMgr() ? NAV.map(([g, items]) => [g, items.filter(([id]) => !MGR_HIDDEN.includes(id))]).filter(([, items]) => items.length) : NAV);
const navLabel = (id, t) => (isMgr() && id === 'sys' ? 'Мой пароль' : t);

const lowBadge = () => stockLow > 0 && h('span', { class: 'badge badge--danger', 'aria-label': `Критично: ${stockLow}` }, stockLow > 9 ? '9+' : String(stockLow));
const acctBlock = () => h('div', { class: 'adm__acct' }, h('div', { class: 'who' }, h('span', { class: 'avatar avatar--tx' }, (me?.login ?? '?').slice(0, 1).toUpperCase()), h('div', { class: 'row__main' }, h('b', { class: 't-clip' }, me?.name ?? me?.login ?? ''), h('span', { class: 't-small t-muted' }, isMgr() ? 'Управляющий' : 'Владелец'))),
  h('button', { type: 'button', class: 'adm__nav adm__nav--out', onclick: logoutDialog }, icon('logout'), h('span', {}, 'Выйти')));
const navLink = ([id, ic, t, dsk], active) => h('a', { class: 'adm__nav', href: '#/' + id, 'aria-current': id === active ? 'page' : null, 'data-dsk': dsk ? '' : null }, icon(ic), h('span', {}, navLabel(id, t)), id === 'game' && isMgr() && h('span', { class: 'badge badge--soft' }, 'просмотр'), id === 'stock' && lowBadge());

// Свёрнутое боковое меню (кабинет от 1100 px): выбор помнится на этом устройстве
const FOLD_KEY = 'luna.cabinet.fold';
const foldRead = () => { try { return localStorage.getItem(FOLD_KEY) === '1'; } catch { return false; } };
const foldSave = (on) => { try { localStorage.setItem(FOLD_KEY, on ? '1' : '0'); } catch { /* без запоминания тоже работает */ } };

// Подсказка с названием пункта у свёрнутого меню: один элемент на кабинет, слева у неё уголок
function sideTips(adm, tip) {
  const show = (e) => {
    const item = e.target.closest?.('.adm__side .adm__nav');
    const fold = adm.querySelector('.adm__fold');
    if (!item || !adm.classList.contains('adm--fold') || getComputedStyle(fold).display === 'none') return;
    const a = adm.getBoundingClientRect(), r = item.getBoundingClientRect();
    tip.textContent = item.querySelector(':scope > span:not(.badge):not(.tag)')?.textContent ?? item.textContent.trim();
    tip.style.top = `${r.top - a.top + r.height / 2}px`; tip.style.left = `${r.right - a.left + 10}px`;
    tip.classList.add('is-on');
  };
  const hide = () => tip.classList.remove('is-on');
  adm.addEventListener('mouseover', show); adm.addEventListener('focusin', show);
  adm.addEventListener('mouseout', (e) => { if (e.target.closest?.('.adm__side .adm__nav')) hide(); });
  adm.addEventListener('focusout', hide);
}

function shell(active, title, actions, body) {
  const foldText = h('span', {}, 'Свернуть');
  const fold = h('button', { type: 'button', class: 'adm__nav adm__fold', 'aria-expanded': 'true' }, icon('panel'), foldText);
  const side = h('div', { class: 'adm__side' }, h('div', { class: 'adm__sidein' },
    h('div', { class: 'adm__brand' }, icon('moon'), h('span', {}, 'LunaCRM')),
    h('nav', { class: 'adm__navs', 'aria-label': 'Разделы кабинета' }, navGroups().flatMap(([g, items]) => [h('div', { class: 'adm__grp' }, g), ...items.map(x => navLink(x, active))])),
    fold, acctBlock()));
  const tabActive = PINNED.includes(active) ? active : 'more';
  const tabs = h('nav', { class: 'adm__tabs', 'aria-label': 'Разделы', style: `grid-template-columns:repeat(${TABS.length},1fr)` },
    TABS.map(([id, ic, t]) => h('a', { class: 'adm__tab', href: '#/' + id, 'aria-current': id === tabActive ? 'page' : null }, icon(ic), h('span', {}, t), id === 'stock' && lowBadge())));
  const main = h('main', { class: 'adm__main' }, h('header', { class: 'adm__head' }, h('h2', { class: 't-h2' }, title), actions && h('div', { class: 'actions' }, actions)), body);
  const tip = h('div', { class: 'adm__tip', role: 'presentation' });
  const adm = h('div', { class: 'adm adm--fill adm--touch-0' }, h('div', { class: 'adm__in' }, side, main, tabs), tip);
  const paintFold = (on) => { adm.classList.toggle('adm--fold', on); foldText.textContent = on ? 'Развернуть' : 'Свернуть'; fold.setAttribute('aria-label', on ? 'Развернуть меню' : 'Свернуть меню'); fold.setAttribute('aria-expanded', String(!on)); tip.classList.remove('is-on'); };
  paintFold(foldRead());
  fold.addEventListener('click', () => { const on = !adm.classList.contains('adm--fold'); paintFold(on); foldSave(on); });
  sideTips(adm, tip);
  host = adm;
  put(root, adm);
  return main;
}

// «Ещё»: то, чего нет в нижней панели, с теми же группами и порядком, что в меню; внизу блок аккаунта
async function pageMore(body) {
  const groups = navGroups().map(([g, items]) => [g, items.filter(([id]) => !PINNED.includes(id))]).filter(([, items]) => items.length);
  put(body, h('div', { class: 'drawer' }, groups.flatMap(([g, items]) => [h('div', { class: 'adm__grp' }, g), ...items.map(x => navLink(x, null))]), acctBlock()));
  return { title: 'Ещё' };
}

// ── Маршрутизация ──
const go = (id, sub) => { location.hash = '#/' + id + (sub ? '/' + sub : ''); };
let renderToken = 0;
async function route() {
  if (!store.get()) return loginScreen();
  const [id = 'overview', sub] = location.hash.replace(/^#\//, '').split('/');
  const moved = ALIAS[id] ?? (OLD_SUB[id]?.[sub] && [id, OLD_SUB[id][sub]]);
  if (moved) { location.replace(location.pathname + '#/' + moved.join('/')); return; }
  const mine = ++renderToken;
  const pages = { overview: pageOverview, game: pageGame, stock: pageStock, shift: pageShift, menu: pageMenu, buy: pagePurchase, rep: pageReports, sys: pageSettings, more: pageMore, log: pageLog };
  const page = isMgr() && MGR_HIDDEN.includes(id) ? async (b) => { put(b, empty('lock', 'Только владелец', 'Этот раздел доступен владельцу. Свой пароль можно сменить в разделе «Мой пароль».')); return { title: 'Журнал' }; } : (pages[id] ?? pageOverview);
  const body = h('div', { class: 'stackc' });
  const info = await page(body, sub, () => mine === renderToken);
  if (mine !== renderToken) return;
  const main = shell(id in pages ? id : 'overview', info.title, info.actions, body);
  void main;
}
// «Задайте свой пароль»: после входа с временным паролем открыт только он (SPEC 14.8г-д)
function firstPasswordScreen() {
  host = null;
  const err = h('div', { role: 'alert' });
  const a = h('input', { class: 'input', type: 'password', autocomplete: 'new-password', 'aria-label': 'Новый пароль' });
  const b = h('input', { class: 'input', type: 'password', autocomplete: 'new-password', 'aria-label': 'Ещё раз' });
  const save = btn('Сохранить и войти', async () => {
    if ([...a.value].length < 12) { put(err, banner('warning', 'alert', `Не хватает ${12 - [...a.value].length} знаков: пароль не короче 12`)); return; }
    if (a.value !== b.value) { put(err, banner('warning', 'alert', 'Пароли не совпадают')); return; }
    save.disabled = true;
    const r = await raw('POST', '/password', { password: a.value });
    save.disabled = false;
    if (r.status === 200) { a.value = b.value = ''; return start(); }
    if (r.status === 401 || r.status === 403) { store.del(); return loginScreen('Сессия закончилась. Войдите снова'); }
    put(err, banner('warning', 'alert', r.json.error === 'bad-password' ? 'Пароль не короче 12 знаков' : errText(r.json)));
  }, 'primary', null, { class: 'btn btn--primary btn--md btn--block' });
  [a, b].forEach(i => i.addEventListener('keydown', (e) => { if (e.key === 'Enter') save.click(); }));
  put(root, h('div', { class: 'adm adm--bare sky' }, h('div', { class: 'adm__in' }, h('div', { class: 'card card--glass stackc', style: 'width:min(100%,340px)' },
    h('h3', { class: 't-h3' }, 'Задайте свой пароль'), h('p', { class: 't-small t-muted' }, 'Временный пароль больше не подойдёт. Придумайте свой: не короче 12 знаков.'),
    field('Новый пароль', a), field('Ещё раз', b), err, save, btn('Выйти', async () => { await raw('POST', '/logout'); store.del(); loginScreen(); }, 'ghost')))));
  a.focus();
}
async function start() {
  const r = await raw('GET', '/me');
  if (r.status !== 200) { store.del(); return loginScreen(r.status === 401 ? null : errText(r.json)); }
  me = r.json;
  if (me.mustChange) return firstPasswordScreen();
  if (me.categories) Object.assign(CAT, me.categories);
  const st = await api('GET', '/stock');
  stockLow = st.status === 200 ? st.json.summary.low : 0;
  if (!location.hash) location.hash = '#/overview'; else route();
}
onExpired = () => { store.del(); loginScreen('Сессия закончилась. Войдите снова'); };
window.addEventListener('hashchange', route);

// Страницы получают пустой контейнер `body`, заполняют его и возвращают { title, actions }.
async function loadOr(body, path, retry) {
  const r = await api('GET', path);
  if (r.status === 200) return r.json;
  if (r.status !== 401) put(body, h('div', { class: 'state state--error' }, icon('alert', 'ic--lg'), h('h2', { class: 't-h2' }, 'Не получилось загрузить'), h('p', { class: 't-small' }, errText(r.json)), btn('Повторить', retry, 'primary', 'refresh')));
  return null;
}

// ── Обзор ──
async function pageOverview(body) {
  const redo = () => route();
  const o = await loadOr(body, '/overview', redo);
  if (!o) return { title: 'Обзор' };
  stockLow = o.stock.low;
  const kpi = (l, v, d) => h('div', { class: 'card kpi' }, h('span', { class: 'kpi__l' }, l), h('span', { class: 'kpi__v' }, v), h('span', { class: 'kpi__d' }, d));
  const tagCard = card('Метка на стойке', h('div', { class: 'stackc' },
    h('div', { class: 'sp-between' }, lvl(o.tag.enabled ? 'ok' : 'crit', o.tag.enabled ? 'Включена' : 'Выключена'), h('span', { class: 't-small t-muted' }, o.tag.lastAt ? `последнее касание ${dt(o.tag.lastAt)}` : 'касаний пока не было')),
    h('div', { class: 'calc' }, h('div', {}, h('span', {}, 'Касаний сегодня'), h('b', {}, String(o.tag.touchesToday)))),
    isMgr() ? null : o.tag.enabled ? btn('Выключить метку…', () => setTag(false), 'secondary', 'lock')
      : [h('p', { class: 't-small t-muted' }, 'Гости видят «Метка сейчас недоступна». Визиты не засчитываются.'), btn('Включить метку', () => setTag(true), 'primary', 'lock')]));
  async function setTag(on) {
    if (!on && !(await confirmDialog({ title: 'Выключить метку?', text: 'Гости увидят «Метка сейчас недоступна», визиты и штампы по метке не засчитываются. Включить обратно можно в любой момент.', ok: 'Выключить', danger: true }))) return;
    const r = await api('POST', '/tag', { enabled: on });
    if (r.status !== 200) return toast(errText(r.json));
    await route();
    toast(on ? 'Метка включена' : 'Метка выключена', on ? null : { label: 'Вернуть', run: async () => { await api('POST', '/tag', { enabled: true }); route(); } });
  }
  const seasonText = { running: 'Сезон идёт', paused: 'Сезон на паузе', between: 'Сезон закончился, следующий не назначен', none: 'Первый сезон ещё не запущен' }[o.season.state];
  const todo = o.season.state === 'none'
    ? card('С чего начать', h('div', { class: 'todo' }, h('div', {}, icon('moon', 'ic--sm'), h('span', {}, h('b', {}, isMgr() ? 'Первый сезон игры запускает владелец' : 'Запустите первый сезон'), isMgr() ? '' : ' игры'), !isMgr() && btn('Запустить сезон', () => go('game', 'season')))))
    : card('Игра', h('div', { class: 'todo' }, h('div', {}, icon(o.season.state === 'paused' ? 'alert' : 'moon', 'ic--sm'), h('span', {}, seasonText), !isMgr() && btn('Открыть', () => go('game', 'season'))),
      h('div', {}, icon('qr', 'ic--sm'), h('span', {}, o.pending ? `Ждут штамп: ${o.pending}` : 'Заявок на штамп нет'))));
  const events = o.events.length
    ? h('div', { class: 'log' }, o.events.map(e => h('div', {}, h('time', {}, dt(e.at)), h('span', {}, ACTIONS[e.action] ?? e.action, e.target && [': ', h('b', {}, e.target)]))))
    : empty('log', 'Событий пока нет', 'Действия владельца появятся здесь.');
  const att = o.attention ?? { buy: [], price: [] };
  const attRow = (ic, text, label, run) => h('div', {}, icon(ic, 'ic--sm'), h('span', {}, text), btn(label, run, 'secondary'));
  const attention = [
    o.rewards.noUsage > 0 && attRow('alert', [h('b', {}, `Награды без списания: ${o.rewards.noUsage}`), ': позиция учёта в архиве, не задана или не выбран напиток'], 'Открыть журнал', () => { rewardFilter.nowo = true; go('game', 'rewards'); }),
    ...att.buy.slice(0, 3).map(i => attRow('alert', [h('b', {}, i.name), ': критично, пора заказывать'], 'В закупку', () => go('buy'))),
    att.buy.length > 3 && attRow('alert', `и ещё ${att.buy.length - 3} на исходе`, 'В закупку', () => go('buy')),
    ...att.price.slice(0, 3).map(x => attRow('alert', [h('b', {}, x.volume ? `${x.name} ${x.volume} мл` : x.name), `: себестоимость ${fmtNum.format(x.share)} % цены`], 'Цена', () => go('menu', 'prices'))),
    att.price.length > 3 && attRow('alert', `и ещё ${att.price.length - 3} с высокой себестоимостью`, 'Цена', () => go('menu', 'prices')),
  ].filter(Boolean);
  put(body, 
    !o.tag.enabled && banner('offline', 'lock', 'Метка выключена. Гости видят «Метка сейчас недоступна»'),
    h('div', { class: 'kpis' }, kpi('Визиты сегодня', String(o.visitsToday), `за неделю ${o.visitsWeek}`), kpi('Активные игроки', String(o.activePlayers), 'был визит за 14 дней'), kpi('Ждут штамп', String(o.pending), 'на «Стойке»'), kpi('Награды сегодня', `${o.rewards.issuedToday} из ${o.rewards.k}`, o.rewards.waiting ? `${o.rewards.waiting} ждут выдачи` : 'никто не ждёт'), kpi('Смены сегодня', String(o.shifts?.today ?? 0), o.shifts?.today ? `порций ${o.shifts.portions}` : 'смен ещё не было'), kpi('Игроков всего', String(o.players), 'с профилем'), kpi('Позиции на исходе', String(o.stock.low), o.stock.expiring ? `истекает срок: ${o.stock.expiring}` : 'сроки в порядке')),
    attention.length > 0 && card('Требует внимания', h('div', { class: 'todo' }, attention)),
    h('div', { class: 'split2' }, todo, tagCard), card('Последние события', events));
  return { title: 'Обзор' };
}

// ── Игра ──
const GAME_TABS = [['params', 'Параметры'], ['prizes', 'Награды'], ['rewards', 'Журнал наград'], ['players', 'Игроки'], ['stand', 'Устройства и бариста'], ['season', 'Сезон'], ['post', 'Пост ВК'], ['stamps', 'Журнал штампов']];
// Управляющему «Игра» только на просмотр: параметры, журнал наград, игроки без действий, сезон без кнопок, журнал штампов
const MGR_GAME = ['params', 'rewards', 'players', 'season', 'stamps'];
async function pageGame(body, sub = 'players', alive) {
  const tabList = isMgr() ? GAME_TABS.filter(t => MGR_GAME.includes(t[0])) : GAME_TABS;
  const tab = tabList.some(t => t[0] === sub) ? sub : (isMgr() ? 'params' : 'players');
  const tabs = h('div', { class: 'tabs', role: 'tablist' }, tabList.map(([id, t]) => h('button', { type: 'button', role: 'tab', 'aria-selected': String(id === tab), onclick: () => go('game', id) }, t)));
  const panel = h('div', { class: 'stackc' });
  put(body, isMgr() && banner('info', 'lock', 'Вы управляющий: игру можно смотреть, а менять параметры, награды и игроков может владелец'), tabs, panel);
  await ({ params: tabParams, prizes: tabPrizes, rewards: tabRewards, players: tabPlayers, stand: tabStand, season: tabSeason, post: tabPost, stamps: tabStamps }[tab])(panel, alive);
  return { title: 'Игра' };
}

let playerQuery = '';
async function tabPlayers(panel) {
  const list = h('div', {});
  const q = h('input', { class: 'input', type: 'search', inputmode: 'search', 'aria-label': 'Поиск по нику', placeholder: 'Ник или его часть', value: playerQuery, maxlength: '40' });
  let t = null;
  q.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { playerQuery = q.value.trim(); load(0); }, 250); });
  put(panel, field('Поиск', q), list);
  async function load(offset) {
    const r = await api('GET', `/players?limit=30&offset=${offset}&q=${encodeURIComponent(playerQuery)}`);
    if (r.status !== 200) { put(list, banner('warning', 'alert', errText(r.json)), btn('Повторить', () => load(offset), 'primary', 'refresh')); return; }
    const { players, total } = r.json;
    if (!players.length) { put(list, playerQuery ? empty('search', 'Никого не нашли', 'Проверьте написание ника или сбросьте поиск.') : empty('user', 'Игроков пока нет', 'Профили появятся, когда гости зайдут в игру.')); return; }
    const rows = players.map(p => h('div', isMgr() ? { class: 'tbl__row' } : { class: 'tbl__row is-click', role: 'button', tabindex: '0', onclick: () => playerDialog(p, () => load(offset)), onkeydown: (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); playerDialog(p, () => load(offset)); } } },
      h('span', { 'data-l': 'Ник', class: 'nick' }, p.nick, p.hidden && h('span', { class: 'muted' }, p.nickReset ? 'ник сброшен, ждёт новый' : 'ник скрыт')),
      h('span', { 'data-l': 'Созвездие' }, p.team ?? '—'),
      h('span', { 'data-l': 'Статус' }, p.blocked ? h('span', { class: 'badge badge--danger' }, 'заблокирован') : h('span', { class: 'badge badge--soft' }, 'играет')),
      h('span', { 'data-l': 'Визиты', class: 'r' }, String(p.visits)), h('span', { 'data-l': 'Звёзды', class: 'r' }, String(p.stars))));
    const more = [];
    if (offset > 0) more.push(btn('Назад', () => load(Math.max(0, offset - 30)), 'ghost'));
    if (offset + 30 < total) more.push(btn('Дальше', () => load(offset + 30), 'secondary'));
    put(list, h('div', { class: 'tbl', style: '--cols:2fr 1fr 1fr .6fr .6fr' }, h('div', { class: 'tbl__head' }, h('span', {}, 'Ник'), h('span', {}, 'Созвездие'), h('span', {}, 'Статус'), h('span', { class: 'r' }, 'Визиты'), h('span', { class: 'r' }, 'Звёзды')), rows),
      h('div', { class: 'pager' }, h('span', { class: 't-small t-muted' }, `${offset + 1}–${offset + players.length} из ${total}`), h('span', { class: 'actions' }, more)));
  }
  await load(0);
}

async function playerDialog(p, reload) {
  const act = async (path, body, okText) => {
    const r = await api('POST', `/players/${p.id}/${path}`, body);
    if (r.status === 200) { toast(okText); reload(); } else if (r.json.error !== 'cancelled') toast(errText(r.json));
  };
  await modal((c, close) => {
    const run = (fn) => async () => { close(); await fn(); };
    add(c, h('h3', { class: 't-h3 nick' }, p.nick),
      h('p', { class: 't-small t-muted' }, `Созвездие: ${p.team ?? 'не выбрано'}. Визитов в сезоне: ${p.visits}, звёзд: ${p.stars}`),
      p.blocked && banner('warning', 'alert', `Заблокирован. Причина: ${p.blockReason ?? '—'}`),
      p.nickReset && banner('info', 'info', 'Ник сброшен: игрок выберет новый при следующем открытии.'),
      h('div', { class: 'stackc' },
        p.hidden && !p.nickReset ? btn('Показать ник', run(() => act('hide', { hidden: false }, 'Ник показан')), 'secondary', 'eye-off')
          : !p.hidden && btn('Скрыть ник', run(() => act('hide', { hidden: true }, 'Ник скрыт: другие видят «Игрок №…»')), 'secondary', 'eye-off'),
        !p.nickReset && btn('Сбросить ник…', run(async () => { if (await confirmDialog({ title: 'Сбросить ник?', text: 'Ник скроется у всех, а игроку при следующем открытии предложат выбрать новый. Эта смена бесплатная.', ok: 'Сбросить', danger: true })) await act('reset-nick', {}, 'Ник сброшен'); }), 'secondary', 'refresh'),
        p.blocked ? btn('Снять блок', run(() => act('block', { blocked: false }, 'Блок снят')), 'primary', 'lock')
          : btn('Заблокировать…', run(async () => { const reason = await askText({ title: 'Заблокировать игрока?', text: 'Из рейтинга и постов игрок исчезнет, штампы и звёзды перестанут начисляться. Ждущая заявка отменится. Причину видите только вы.', label: 'Причина', ok: 'Заблокировать', hint: 'Причина обязательна, от 3 знаков' }); if (reason) await act('block', { blocked: true, reason }, 'Игрок заблокирован'); }), 'danger', 'lock'),
        btn('Закрыть', () => close(), 'ghost')));
  });
}

async function tabStand(panel) {
  const r = await api('GET', '/stand');
  if (r.status !== 200) { put(panel, banner('warning', 'alert', errText(r.json)), btn('Повторить', () => route(), 'primary', 'refresh')); return; }
  const { baristas, devices } = r.json;
  const code = h('div', { class: 'stackc' }, h('p', { class: 't-small t-muted' }, 'Код одноразовый, действует 30 минут. Введите его на планшете или телефоне бариста.'));
  const codeBtn = btn('Выдать код привязки', async () => {
    const c = await api('POST', '/pairing-code');
    if (c.status !== 201) return toast(errText(c.json));
    put(code, h('pre', { class: 'code-out' }, c.json.code), h('p', { class: 't-small t-muted' }, 'Код виден только сейчас. Новый можно выдать в любой момент.'));
  }, 'primary', 'qr');

  const name = h('input', { class: 'input', maxlength: '40', autocomplete: 'off', 'aria-label': 'Имя бариста' });
  const pin = h('input', { class: 'input', inputmode: 'numeric', autocomplete: 'off', maxlength: '6', pattern: '[0-9]{6}', 'aria-label': 'PIN', type: 'password' });
  const add = btn('Добавить', async () => {
    const a = await api('POST', '/baristas', { name: name.value, pin: pin.value });
    if (a.status === 201) { toast('Бариста добавлен'); route(); } else toast(errText(a.json));
  }, 'primary', 'plus');

  const call = async (path, body, ok) => { const x = await api('POST', path, body); if (x.status === 200) { toast(ok); route(); } else if (x.json.error !== 'cancelled') toast(errText(x.json)); };
  const bRows = baristas.map(b => h('div', { class: 'tbl__row' },
    h('span', { 'data-l': 'Бариста', class: 'nick' }, b.name),
    h('span', { 'data-l': 'Статус' }, b.disabled ? h('span', { class: 'badge badge--soft' }, 'отключён') : b.lockedUntil ? h('span', { class: 'badge badge--danger' }, `блок до ${dt(b.lockedUntil)}`) : h('span', { class: 'badge badge--success' }, 'работает')),
    h('span', { 'data-l': '', class: 'act' }, h('span', { class: 'row-act' },
      b.lockedUntil && btn('Разблокировать', () => call(`/baristas/${b.id}/unlock`, {}, 'Бариста разблокирован')),
      btn('Сменить PIN', async () => { const v = await askText({ title: `Новый PIN: ${b.name}`, label: 'PIN, 6 цифр', ok: 'Сменить', minLen: 6, maxLen: 6, type: 'password', inputmode: 'numeric', hint: 'PIN: ровно 6 цифр' }); if (v) call(`/baristas/${b.id}/pin`, { pin: v }, 'PIN сменён, бариста войдёт заново'); }),
      btn(b.disabled ? 'Включить' : 'Отключить', async () => { if (b.disabled || await confirmDialog({ title: `Отключить: ${b.name}?`, text: 'Бариста сразу выйдет из «Стойки» и не сможет войти, пока вы не включите доступ.', ok: 'Отключить', danger: true })) call(`/baristas/${b.id}/disable`, { disabled: !b.disabled }, b.disabled ? 'Бариста включён' : 'Бариста отключён'); }, b.disabled ? 'secondary' : 'ghost')))));
  const dRows = devices.map(d => h('div', { class: 'tbl__row' },
    h('span', { 'data-l': 'Устройство', class: 'nick' }, d.name, h('span', { class: 'muted' }, `привязано ${dt(d.createdAt)}`)),
    h('span', { 'data-l': 'Статус' }, d.disabled ? h('span', { class: 'badge badge--soft' }, 'отключено') : h('span', { class: 'badge badge--success' }, 'работает')),
    h('span', { 'data-l': '', class: 'act' }, btn(d.disabled ? 'Включить' : 'Отключить', async () => { if (d.disabled || await confirmDialog({ title: `Отключить: ${d.name}?`, text: 'Все входы на этом устройстве закроются.', ok: 'Отключить', danger: true })) call(`/devices/${d.id}/disable`, { disabled: !d.disabled }, d.disabled ? 'Устройство включено' : 'Устройство отключено'); }, 'ghost'))));
  const table = (cols, heads, rows, emptyText) => rows.length ? h('div', { class: 'tbl', style: `--cols:${cols}` }, h('div', { class: 'tbl__head' }, heads.map(x => h('span', {}, x))), rows) : empty('user', emptyText, '');
  put(panel, 
    h('div', { class: 'split2 split2--even' }, card('Привязать устройство', code, codeBtn),
      card('Добавить бариста', h('div', { class: 'stackc' }, field('Имя', name), field('Личный PIN', pin, 'Ровно 6 цифр. Бариста вводит его при входе на «Стойку».'), add))),
    card('Бариста', table('1.4fr 1.2fr 2fr', ['Имя', 'Статус', ''], bRows, 'Бариста пока нет')),
    card('Устройства «Стойки»', table('1.6fr 1fr 1fr', ['Устройство', 'Статус', ''], dRows, 'Устройств пока нет')));
}

// Параметры игры: K, час смены игрового дня, часовой пояс, метка (SPEC 14.4, 14.5).
async function tabParams(panel) {
  const r = await api('GET', '/params');
  if (r.status !== 200) { put(panel, banner('warning', 'alert', errText(r.json)), btn('Повторить', () => route(), 'primary', 'refresh')); return; }
  const p = r.json;
  const k = h('input', { class: 'input', type: 'number', inputmode: 'numeric', min: '0', max: '200', step: '1', value: String(p.k), 'aria-label': 'Наград в день, K' });
  const hour = h('select', { class: 'input', 'aria-label': 'Смена игрового дня' }, [0, 1, 2, 3, 4, 5, 6].map(n => h('option', { value: String(n), selected: n === p.shiftHour }, hh(n))));
  const zones = ZONES.some(z => z[0] === p.offsetMin) ? ZONES : [...ZONES, [p.offsetMin, '']];
  const zone = h('select', { class: 'input', 'aria-label': 'Часовой пояс' }, zones.map(([m]) => h('option', { value: String(m), selected: m === p.offsetMin }, zoneName(m))));
  const msg = h('div', { role: 'alert' });
  const save = btn('Сохранить', async () => {
    const body = { k: Number(k.value), shiftHour: Number(hour.value), offsetMin: Number(zone.value) };
    if (k.value.trim() === '' || !Number.isInteger(body.k) || body.k < 0 || body.k > 200) { put(msg, banner('warning', 'alert', errText({ error: 'bad-k' }))); return; }
    const clockChanged = body.shiftHour !== p.shiftHour || body.offsetMin !== p.offsetMin;
    if (clockChanged && !(await confirmDialog({ title: 'Изменить игровой день?', text: `Новые значения: смена в ${hh(body.shiftHour)}, ${zoneName(body.offsetMin)}. Они вступят в силу с ближайшей границы игрового дня. Уже засчитанные визиты не пересчитываются.`, ok: 'Изменить' }))) return;
    const x = await api('POST', '/params', body);
    if (x.status === 200) { toast('Параметры сохранены'); route(); } else if (x.json.error !== 'cancelled') put(msg, banner('warning', 'alert', errText(x.json)));
  }, 'primary', 'check');
  async function tag(on) {
    if (!on && !(await confirmDialog({ title: 'Выключить метку?', text: 'Гости увидят «Метка сейчас недоступна», визиты и штампы по метке не засчитываются. Включить обратно можно в любой момент.', ok: 'Выключить', danger: true }))) return;
    const x = await api('POST', '/tag', { enabled: on });
    if (x.status === 200) { toast(on ? 'Метка включена' : 'Метка выключена'); route(); } else toast(errText(x.json));
  }
  if (isMgr()) k.disabled = hour.disabled = zone.disabled = true;
  put(panel,
    p.pending && banner('info', 'clock', `Смена вступит в силу ${dt(p.pending.from)}: ${hh(p.pending.shiftHour)}, ${zoneName(p.pending.offsetMin)}. Пока действуют прежние значения.`),
    p.k < p.issuedToday && banner('offline', 'alert', `Сегодня выдано ${p.issuedToday}, а K = ${p.k}. Новые выдачи до завтра не проходят: награды ждут, выданное остаётся`),
    h('div', { class: 'split2 split2--even' },
      card('Лимит и игровой день', h('div', { class: 'stackc' },
        field('Наград в день, K', k, '0–200. Все виды наград вместе. Сверх лимита награда ждёт следующего игрового дня, гость ничего не теряет'),
        h('div', { class: 'fgrid' }, field('Смена игрового дня', hour, 'Визит до этого часа считается вчерашним'), field('Часовой пояс', zone)),
        h('p', { class: 't-small t-muted' }, 'Смена часа или пояса действует с ближайшей границы игрового дня. Уже засчитанные визиты не пересчитываются.'),
        msg, !isMgr() && h('div', { class: 'actions' }, save))),
      card('Метка', h('div', { class: 'stackc' },
        h('div', { class: 'sp-between' }, lvl(p.tagEnabled ? 'ok' : 'crit', p.tagEnabled ? 'Принимает касания' : 'Выключена')),
        h('p', { class: 't-small t-muted' }, 'Выключение просит подтверждения. Гости увидят «Метка сейчас недоступна».'),
        isMgr() ? h('span', { class: 'tag' }, icon('lock', 'ic--sm'), 'Только владелец') : btn(p.tagEnabled ? 'Выключить метку…' : 'Включить метку', () => tag(!p.tagEnabled), p.tagEnabled ? 'secondary' : 'primary', 'lock')))));
}

// «Награды»: для каждого вида награда выбирается из готового списка (SPEC 4, 14.8а).
async function tabPrizes(panel) {
  const r = await api('GET', '/reward-options');
  if (r.status !== 200) { put(panel, banner('warning', 'alert', errText(r.json)), btn('Повторить', () => route(), 'primary', 'refresh')); return; }
  const { options, kinds, choices, accounts, winners, teamBonus, teamNames, defaultTeamNames, teamArt } = r.json;
  const menuRes = await api('GET', '/menu'), menuItems = menuRes.status === 200 ? menuRes.json.items : [];
  const HINT = { card: 'Награда появляется сама на последнем штампе карты и живёт 30 дней', 'full-moon': 'Приз появляется сам на 22-м визите, один раз за сезон, живёт 30 дней и приходит со значком',
    place: 'Создаётся при закрытии сезона, одна на всех победителей, живёт 30 дней. Победители получают и значок' };
  const winnersIn = h('input', { class: 'input', type: 'number', inputmode: 'numeric', min: '1', max: '3', step: '1', value: String(winners), 'aria-label': 'Победителей рейтинга' });
  const bonusIn = h('input', { class: 'input', type: 'number', inputmode: 'numeric', min: '0', max: '50', step: '1', value: String(teamBonus), 'aria-label': 'Звёзды участникам победившего созвездия' });
  const nameIns = teamNames.map((n, i) => h('input', { class: 'input', maxlength: '16', value: n, placeholder: defaultTeamNames[i], 'aria-label': 'Название созвездия ' + (i + 1) }));
  // Рисунки созвездий (SPEC 14.8в, правка 5б): окно рисования общее с холстом (design/teamart.js), сохраняется сразу, отдельно от названий
  const TEAM_COL = ['var(--team-orion)', 'var(--team-lyra)', 'var(--team-cygnus)', 'var(--team-draco)'];
  const arts = [...teamArt];
  const artCells = nameIns.map(() => h('span', { class: 'teamrow__art' }));
  const actCells = nameIns.map(() => h('span', { class: 'teamrow__act' }));
  const teamLabel = (i) => nameIns[i].value.trim() || defaultTeamNames[i];
  const paintRow = (i) => {
    const has = arts[i];
    put(artCells[i], has ? TeamArt.node(has) : icon('const'));
    put(actCells[i], btn(has ? 'Изменить рисунок' : 'Нарисовать', () => drawArt(i), 'secondary', 'pencil', { 'aria-label': (has ? 'Изменить рисунок: ' : 'Нарисовать: ') + teamLabel(i) }),
      has && btn('Убрать', () => dropArt(i), 'ghost', 'trash', { 'aria-label': 'Убрать рисунок: ' + teamLabel(i) }));
  };
  const leaveArt = () => confirmDialog({ title: 'Выйти без сохранения?', text: 'Рисунок не сохранён: после выхода правки пропадут.', ok: 'Выйти без сохранения', danger: true });
  async function drawArt(i) {
    let pad = null;
    const saved = await modal((c, close) => {
      c.classList.add('dlg--art');
      pad = TeamArt.pad({ shapes: arts[i] || [], sprite: '/ds/icons.svg' });
      const msg = h('div', { role: 'alert' });
      const save = btn('Сохранить рисунок', async () => {
        put(msg);
        const art = pad.get();
        if (!art.length) { put(msg, banner('warning', 'alert', 'Нарисуйте хотя бы одну линию или нажмите «Убрать» у созвездия')); return; }
        save.disabled = true;
        const x = await api('POST', '/team-art', { team: i + 1, art });
        save.disabled = false;
        if (x.status === 200) { arts[i] = art; close(true); }
        else if (x.json.error !== 'cancelled') put(msg, banner('error', 'alert', x.json.error === 'bad-art' ? errText(x.json) : 'Не удалось сохранить. Рисунок в окне не пропал, повторите'));
      }, 'primary', 'check');
      const exit = async () => { if (!pad.dirty() || await leaveArt()) close(undefined); };
      add(c, h('h3', { class: 't-h3' }, icon('pencil', 'ic--sm'), ' Рисунок созвездия: ' + teamLabel(i)),
        h('p', { class: 't-small t-muted' }, 'Один цвет и без фона, как значки. Цвет задан местом созвездия и не меняется.'),
        h('div', { style: '--chip-c:' + TEAM_COL[i] }, pad.node), msg, h('div', { class: 'actions' }, save, btn('Отмена', exit, 'ghost')));
    }, async () => !pad || !pad.dirty() || await leaveArt());
    if (saved) { paintRow(i); toast('Рисунок сохранён. Гость увидит его при следующем открытии вкладки «Созвездия»'); }
  }
  async function dropArt(i) {
    if (!await confirmDialog({ title: 'Убрать рисунок созвездия?', text: teamLabel(i) + ' снова получит общий значок. Нарисовать новый можно в любой момент.', ok: 'Убрать рисунок', danger: true })) return;
    const x = await api('POST', '/team-art', { team: i + 1, art: null });
    if (x.status === 200) { arts[i] = null; paintRow(i); toast('Рисунок убран'); } else if (x.json.error !== 'cancelled') toast(errText(x.json));
  }
  nameIns.forEach((_, i) => paintRow(i));
  const selects = Object.fromEntries(kinds.map(k => [k.kind, h('select', { class: 'input', 'aria-label': 'Награда: ' + k.name }, options.map((o, i) => h('option', { value: String(i), selected: i === choices[k.kind] }, o)))]));
  // Позиция учёта (SPEC 14.8г-в): нужна, только если награда не «Любой напиток»; список — живые позиции нужного вида из общего меню
  const ACC_ROLE = { 'Два напитка': 'drink', 'Десерт': 'dessert', 'Любой напиток и десерт': 'dessert' };
  const ACC_HINT = { 'Два напитка': 'Спишется две порции этой позиции', 'Десерт': 'Спишется одна порция', 'Любой напиток и десерт': 'Десерт к напитку, который выберет бариста' };
  const accBox = {}, accSel = {}, accInit = Object.fromEntries(kinds.map(k => [k.kind, accounts[k.kind].sizeId]));
  const sizeOptions = (role) => menuItems.filter(i => i.kind === role).flatMap(i => i.sizes.map(x => ({ id: x.id, label: x.volume ? `${i.name} ${x.volume} мл` : i.name })));
  const paintAcc = (k) => {
    const text = options[Number(selects[k.kind].value)], role = ACC_ROLE[text] ?? null, info = accounts[k.kind];
    if (!role) { accSel[k.kind] = null; put(accBox[k.kind], h('p', { class: 't-small t-muted' }, icon('info', 'ic--sm'), ' Позиция учёта: напиток выберет бариста при выдаче. Цен и остатков он не видит')); return; }
    const opts = sizeOptions(role), stale = info.sizeId && !opts.some(o => o.id === info.sizeId);
    const sel = h('select', { class: 'input', 'aria-label': 'Позиция учёта: ' + k.name }, h('option', { value: '' }, '— не выбрана —'),
      stale && h('option', { value: String(info.sizeId) }, `${info.label}${info.archived ? ' (в архиве)' : ''}`), opts.map(o => h('option', { value: String(o.id) }, o.label)));
    sel.value = info.sizeId ? String(info.sizeId) : '';
    const warn = () => (sel.value === '' ? 'Позиция не задана: награда выдаётся, но склад не списывается, и в «Требует внимания» появится строка'
      : stale && info.archived && Number(sel.value) === info.sizeId ? 'Позиция в архиве: выберите другую. Пока не выбрана, награда выдаётся без списания' : '');
    const hint = h('span', { class: 'field__hint' }), setHint = () => { const w = warn(); hint.replaceChildren(...(w ? [icon('alert', 'ic--sm'), w] : [ACC_HINT[text]])); };
    sel.addEventListener('change', setHint); setHint();
    accSel[k.kind] = sel;
    put(accBox[k.kind], h('label', { class: 'field' }, h('span', { class: 'field__label' }, role === 'drink' ? 'Позиция учёта: напиток' : 'Позиция учёта: десерт'), sel, hint));
  };
  const msg = h('div', { role: 'alert' });
  const save = btn('Сохранить', async () => {
    const w = Number(winnersIn.value);
    if (winnersIn.value.trim() === '' || !Number.isInteger(w) || w < 1 || w > 3) { put(msg, banner('warning', 'alert', errText({ error: 'bad-winners' }))); return; }
    const tb = Number(bonusIn.value);
    if (bonusIn.value.trim() === '' || !Number.isInteger(tb) || tb < 0 || tb > 50) { put(msg, banner('warning', 'alert', errText({ error: 'bad-bonus' }))); return; }
    const acc = {};
    for (const [kind, key] of [['card', 'card'], ['full-moon', 'fullMoon'], ['place', 'place']]) { const sel = accSel[kind]; if (!sel) continue; const v = sel.value === '' ? null : Number(sel.value); if (v !== accInit[kind]) acc[key] = v; }
    const x = await api('POST', '/reward-options', { teamBonus: tb, teamNames: nameIns.map(i => i.value), card: Number(selects.card.value), fullMoon: Number(selects['full-moon'].value), place: Number(selects.place.value), winners: w, accounts: acc });
    if (x.status === 200) { toast('Сохранено. Действует для новых наград'); route(); } else if (x.json.error !== 'cancelled') put(msg, banner('warning', 'alert', errText(x.json)));
  }, 'primary', 'check');
  for (const k of kinds) { accBox[k.kind] = h('div', {}); selects[k.kind].addEventListener('change', () => paintAcc(k)); paintAcc(k); }
  put(panel,
    banner('info', 'info', 'Выбор действует для новых наград. Уже созданные хранят свой текст. Позиция учёта нужна, только если награда не «Любой напиток»: «Два напитка» — позиция × 2, «Десерт» — позиция, «Любой напиток и десерт» — десерт к напитку, который выберет бариста. В списке только позиции нужного вида (напиток или десерт): вид задаётся в техкарте'),
    h('div', { class: 'split2 split2--even' },
      kinds.map(k => card(k.name, h('div', { class: 'stackc' }, field('Награда', selects[k.kind], HINT[k.kind]), accBox[k.kind],
        k.kind === 'place' && field('Победителей рейтинга', winnersIn, '1–3. Берёт сезон при создании: правка действует на сезоны, созданные после неё')))),
      card('Победившее созвездие', h('div', { class: 'stackc' }, field('Звёзды участникам в следующем сезоне', bonusIn, '0–50. Получают игроки с 3 и более визитами в этом созвездии. Зачисляются в следующий сезон при первом обращении после его начала и в счёт созвездий не входят. Значок получают те же игроки'))),
      card('Названия и рисунки созвездий', h('div', { class: 'stackc' }, nameIns.map((inp, k) => h('div', { class: 'teamrow', style: `--chip-c:${TEAM_COL[k]}` }, field('Созвездие ' + (k + 1), inp, k === 0 ? '2–16 знаков: буквы, цифры, пробел, дефис. Повторы запрещены' : 'Пустое поле возвращает название по умолчанию'), artCells[k], actCells[k])),
        h('p', { class: 't-small t-muted' }, 'Цвета закреплены за местом и не меняются. Новое название сразу видно гостям, в списке игроков, журнале и значках прошлых сезонов. Рисунок одноцветный, без фона: гость видит его на карточке созвездия. Названия сохраняет кнопка «Сохранить» внизу, рисунок сохраняется сразу в своём окне. Оба события попадают в журнал действий.'))),
      card('Позже', h('p', { class: 't-small t-muted' }, 'Число штампов на карту и звёзды за фазы появятся вместе с калькулятором.'))),
    msg, h('div', { class: 'actions' }, save));
}

// «Журнал наград»: награды-талоны, период по дате создания, отмена владельцем (SPEC 14.8а).
const REWARD_STATUS = { waiting: ['ждёт', 'info'], issued: ['выдана', 'success'], cancelled: ['отменена', 'soft'], expired: ['срок вышел', 'warn'] };
const rewardFilter = { period: 'all', statuses: new Set(), q: '', nowo: false };
const USAGE_WHY = { 'not-set': 'позиция учёта не задана', archived: 'позиция в архиве', 'no-pick': 'не выбран напиток', 'no-menu': 'в меню нет напитков', empty: 'у размера пустой состав' };
const usageName = (u) => `${u.name ?? 'позиция'}${u.volume ? ' ' + u.volume + ' мл' : ''}${u.portions > 1 ? ' × ' + u.portions : ''}`;
const usageText = (u) => (u.state === 'written' ? `${u.late ? 'Списано позже' : 'Списано'}: ${usageName(u)} · ${u.noPrice ? 'нет цены' : fmtRub.format(u.cost)}`
  : `${u.checked ? 'Без списания, проверено' : 'Без списания'}: ${USAGE_WHY[u.reason] ?? 'причина не указана'}${u.name ? ' (' + usageName(u) + ')' : ''}`);
// Списать сейчас: позиция нужного вида из живых; расход записывается на день выдачи (SPEC 14.8г-в)
async function writeLaterDialog(w, u) {
  const m = await api('GET', '/menu');
  if (m.status !== 200) { toast('Не получилось загрузить меню'); return false; }
  const role = u.role === 'dessert' ? 'dessert' : 'drink';
  const opts = m.json.items.filter(i => i.kind === role).flatMap(i => i.sizes.map(x => ({ id: x.id, label: x.volume ? `${i.name} ${x.volume} мл` : i.name })));
  return modal((c, close) => {
    const sel = h('select', { class: 'input', 'aria-label': 'Позиция меню и размер' }, opts.map(o => h('option', { value: String(o.id) }, o.label)));
    const msg = h('div', { role: 'alert' });
    const go = btn('Списать', async () => {
      put(msg);
      if (!opts.length) { put(msg, banner('warning', 'alert', 'Выберите позицию из меню')); return; }
      const r = await api('POST', `/reward-usage/${u.id}/write`, { sizeId: Number(sel.value) });
      if (r.status === 200) { close(true); return; }
      if (r.json.error === 'not-skipped') { close(true); toast('Эта награда уже обработана'); return; }
      if (r.json.error !== 'cancelled') put(msg, banner('error', 'alert', r.json.error === 'bad-pick' ? 'Выберите позицию из меню' : r.json.error === 'empty' ? 'У этого размера пустой состав: списывать нечего' : errText(r.json)));
    }, 'primary', 'check');
    add(c, h('h3', { class: 't-h3' }, icon('box', 'ic--sm'), ' Списать сейчас'),
      h('p', { class: 't-small t-muted' }, `${w.nick} · ${w.kindName} · ${w.text} · код ${fmtCode(w.code)} · выдана ${dt(w.issuedAt)}. Расход запишется по техкарте на день выдачи, выручка 0.`),
      field('Позиция меню и размер', sel, 'В списке только позиции не из архива'), h('p', { class: 't-small' }, 'Остаток склада может уйти в минус, это подсветится.'), msg,
      h('div', { class: 'actions' }, go, btn('Отмена', () => close(undefined), 'ghost')));
  });
}
async function skipAckDialog(w, u) {
  if (!(await confirmDialog({ title: 'Не списывать эту награду?', text: `${w.nick} · ${w.kindName} · ${w.text} · код ${fmtCode(w.code)}. Склад не изменится. Запись останется в журнале с пометкой «без списания, проверено», строка уйдёт из «Требует внимания».`, ok: 'Не списывать' }))) return false;
  const r = await api('POST', `/reward-usage/${u.id}/ack`, {});
  if (r.status === 200) return true;
  if (r.json.error === 'not-skipped') { toast('Эта награда уже обработана'); return true; }
  if (r.json.error !== 'cancelled') toast(errText(r.json));
  return false;
}
async function tabRewards(panel) {
  const list = h('div', {});
  const PERIODS = [['today', 'Сегодня'], ['yesterday', 'Вчера'], ['week', 'Неделя'], ['all', 'Всё время']];
  const seg = h('div', { class: 'seg seg--fit', role: 'group', 'aria-label': 'Период' }, PERIODS.map(([id, x]) => h('button', { type: 'button', 'aria-pressed': String(rewardFilter.period === id), onclick: () => { rewardFilter.period = id; seg.querySelectorAll('button').forEach((b, i) => b.setAttribute('aria-pressed', String(PERIODS[i][0] === id))); load(0); } }, x)));
  const chips = h('div', { class: 'chips', role: 'group', 'aria-label': 'Состояние' }, Object.entries(REWARD_STATUS).map(([id, [x]]) => h('button', { type: 'button', class: 'chip chip--select', 'aria-pressed': String(rewardFilter.statuses.has(id)), onclick: (e) => { const b = e.currentTarget; if (rewardFilter.statuses.has(id)) rewardFilter.statuses.delete(id); else rewardFilter.statuses.add(id); b.setAttribute('aria-pressed', String(rewardFilter.statuses.has(id))); load(0); } }, x[0].toUpperCase() + x.slice(1))));
  const q = h('input', { class: 'input', type: 'search', inputmode: 'search', 'aria-label': 'Ник или код', placeholder: 'Ник или код', value: rewardFilter.q, maxlength: '40' });
  let timer = null;
  q.addEventListener('input', () => { clearTimeout(timer); timer = setTimeout(() => { rewardFilter.q = q.value.trim(); load(0); }, 250); });
  const nowoChip = h('button', { type: 'button', class: 'chip chip--select', 'aria-pressed': String(rewardFilter.nowo), onclick: (e) => { rewardFilter.nowo = !rewardFilter.nowo; e.currentTarget.setAttribute('aria-pressed', String(rewardFilter.nowo)); load(0); } }, 'Без списания');
  chips.append(nowoChip);
  put(panel, h('div', { class: 'filterbar' }, seg, chips, field('Поиск', q)), h('p', { class: 't-small t-muted' }, 'Период считается по дате создания награды. Ни одно состояние не выбрано: показаны все. «Отменить» есть только у наград, которые ждут. «Без списания» показывает награды, по которым часть не списана со склада.'), list);
  async function cancel(w) {
    const reason = await askText({ title: 'Отменить награду?', text: `${w.nick} · ${w.kindName} · ${w.text} · код ${fmtCode(w.code)}. Гость увидит «Награда отменена. Если это ошибка, подойди к бариста». Вернуть награду нельзя.`, label: 'Причина (по желанию, видна только в журнале)', ok: 'Отменить награду', minLen: 0, maxLen: 80 });
    if (reason === undefined) return;
    const x = await api('POST', `/rewards/${w.id}/cancel`, { reason });
    if (x.status === 200) toast('Награда отменена'); else if (x.json.error !== 'cancelled') toast(errText(x.json));
    load(0);
  }
  async function load(offset) {
    const qs = `period=${rewardFilter.period}&statuses=${[...rewardFilter.statuses].join(',')}&q=${encodeURIComponent(rewardFilter.q)}${rewardFilter.nowo ? '&nowo=1' : ''}&limit=30&offset=${offset}`;
    const r = await api('GET', '/rewards?' + qs);
    if (r.status !== 200) { put(list, banner('warning', 'alert', errText(r.json)), btn('Повторить', () => load(offset), 'primary', 'refresh')); return; }
    const { items, total, issuedToday, k, waiting, noUsage } = r.json;
    const sum = h('p', { class: 't-small t-muted' }, `Выдано сегодня: ${issuedToday} из ${k} · ждут ${waiting}${noUsage ? ` · без списания, не проверено: ${noUsage}` : ''}`);
    if (!items.length) { put(list, sum, empty('gift', 'Наград по этим условиям нет', 'Снимите состояние или смените период.')); return; }
    const when = (w) => w.status === 'issued' ? `${w.issuedBy ?? 'владелец'} · ${dt(w.issuedAt)}` : w.status === 'cancelled' ? `владелец · ${dt(w.cancelledAt)}${w.cancelReason ? ': ' + w.cancelReason : ''}` : w.status === 'expired' ? `срок вышел ${dt(w.expiresAt)}` : `до ${dt(w.expiresAt)}`;
    const rows = items.map(w => h('div', { class: 'tbl__row' },
      h('span', { 'data-l': 'Создана' }, dt(w.createdAt)), h('span', { 'data-l': 'Игрок', class: 'nick' }, w.nick),
      h('span', { 'data-l': 'Награда' }, h('b', {}, w.kindName), h('span', { class: 'muted' }, w.text)),
      h('span', { 'data-l': 'Код', class: 't-num' }, fmtCode(w.code)),
      h('span', { 'data-l': 'Статус' }, h('span', { class: `badge badge--${REWARD_STATUS[w.status][1]}` }, REWARD_STATUS[w.status][0])),
      h('span', { 'data-l': 'Срок или выдача' }, when(w), w.status === 'issued' && (w.usage.length ? w.usage.map(u => h('span', { class: 'muted' }, usageText(u))) : h('span', { class: 'muted' }, 'Выдана до подключения склада'))),
      h('span', { class: 'r actions' }, isMgr() ? null : w.status === 'waiting' ? btn('Отменить', () => cancel(w), 'ghost') : w.usage.filter(u => u.state === 'skipped' && !u.checked).flatMap(u => [btn('Списать сейчас', async () => { if (await writeLaterDialog(w, u)) { toast('Списано'); load(offset); } }, 'secondary'), btn('Не списывать', async () => { if (await skipAckDialog(w, u)) { toast('Отмечено: без списания'); load(offset); } }, 'ghost')]))));
    const more = [];
    if (offset > 0) more.push(btn('Назад', () => load(Math.max(0, offset - 30)), 'ghost'));
    if (offset + 30 < total) more.push(btn('Дальше', () => load(offset + 30), 'secondary'));
    put(list, h('div', { class: 'tbl', style: '--cols:1fr 1.2fr 1.4fr .6fr .8fr 1.8fr 190px' }, h('div', { class: 'tbl__head' }, ['Создана', 'Игрок', 'Награда', 'Код', 'Статус', 'Срок или выдача', ''].map(x => h('span', {}, x))), rows),
      sum,
      h('div', { class: 'pager' }, h('span', { class: 't-small t-muted' }, `${offset + 1}–${offset + items.length} из ${total}`), h('span', { class: 'actions' }, more)));
  }
  await load(0);
}

// Журнал штампов: подтверждения и отклонения; причину отклонения видит только владелец.
const REJECT_TEXT = { unpaid: 'не оплачено', 'wrong-guest': 'не тот гость', 'multi-profile': 'несколько профилей', other: 'другое' };
const stampFilter = { period: 'today', kinds: new Set(), q: '' };
async function tabStamps(panel) {
  const list = h('div', {});
  const PERIODS = [['today', 'Сегодня'], ['yesterday', 'Вчера'], ['week', 'Неделя']];
  const seg = h('div', { class: 'seg seg--fit', role: 'group', 'aria-label': 'Период' }, PERIODS.map(([id, t]) => h('button', { type: 'button', 'aria-pressed': String(stampFilter.period === id), onclick: () => { stampFilter.period = id; seg.querySelectorAll('button').forEach((b, i) => b.setAttribute('aria-pressed', String(PERIODS[i][0] === id))); load(0); } }, t)));
  const chips = h('div', { class: 'chips', role: 'group', 'aria-label': 'Тип' }, [['confirmed', 'Подтверждение'], ['rejected', 'Отклонение']].map(([id, t]) => h('button', { type: 'button', class: 'chip chip--select', 'aria-pressed': String(stampFilter.kinds.has(id)), onclick: (e) => { const b = e.currentTarget; if (stampFilter.kinds.has(id)) stampFilter.kinds.delete(id); else stampFilter.kinds.add(id); b.setAttribute('aria-pressed', String(stampFilter.kinds.has(id))); load(0); } }, t)));
  const q = h('input', { class: 'input', type: 'search', inputmode: 'search', 'aria-label': 'Поиск по нику', placeholder: 'Ник', value: stampFilter.q, maxlength: '40' });
  let t = null;
  q.addEventListener('input', () => { clearTimeout(t); t = setTimeout(() => { stampFilter.q = q.value.trim(); load(0); }, 250); });
  put(panel, h('div', { class: 'filterbar' }, seg, chips, field('Поиск', q)), list);
  async function load(offset) {
    const qs = `period=${stampFilter.period}&kinds=${[...stampFilter.kinds].join(',')}&q=${encodeURIComponent(stampFilter.q)}&limit=30&offset=${offset}`;
    const r = await api('GET', '/stamp-log?' + qs);
    if (r.status !== 200) { put(list, banner('warning', 'alert', errText(r.json)), btn('Повторить', () => load(offset), 'primary', 'refresh')); return; }
    const { items, total, confirmed, byBarista } = r.json;
    if (!items.length) { put(list, empty('log', 'Штампов за этот период нет', 'Смените период или сбросьте фильтры.')); return; }
    const rows = items.map(i => h('div', { class: 'tbl__row' },
      h('span', { 'data-l': 'Время' }, dt(i.at)), h('span', { 'data-l': 'Игрок', class: 'nick' }, i.nick), h('span', { 'data-l': 'Созвездие' }, i.team ?? '—'),
      h('span', { 'data-l': 'Источник' }, i.kind === 'rejected' ? `отклонено: ${REJECT_TEXT[i.reason] ?? 'другое'}` : 'подтверждение'),
      h('span', { 'data-l': 'Штампы', class: 'r' }, i.kind === 'rejected' ? '—' : '+1'),
      h('span', { 'data-l': 'Бариста' }, i.barista ?? '—'),
      h('span', { 'data-l': 'Визит', class: 'r' }, i.visit == null ? '—' : i.visit ? 'да' : 'нет')));
    const more = [];
    if (offset > 0) more.push(btn('Назад', () => load(Math.max(0, offset - 30)), 'ghost'));
    if (offset + 30 < total) more.push(btn('Дальше', () => load(offset + 30), 'secondary'));
    put(list, h('div', { class: 'tbl', style: '--cols:1fr 1.3fr 1fr 1.6fr .6fr 1fr .6fr' }, h('div', { class: 'tbl__head' }, ['Время', 'Игрок', 'Созвездие', 'Источник', 'Штампы', 'Бариста', 'Визит'].map((x, n) => h('span', { class: n === 4 || n === 6 ? 'r' : '' }, x))), rows),
      h('p', { class: 't-small t-muted' }, `Подтверждено за период: ${confirmed}`, byBarista.length ? ` · ${byBarista.map(b => `${b.name} ${b.count}`).join(' · ')}` : ''),
      h('div', { class: 'pager' }, h('span', { class: 't-small t-muted' }, `${offset + 1}–${offset + items.length} из ${total}`), h('span', { class: 'actions' }, more)),
      h('p', { class: 't-small t-muted' }, 'Колонка «Визит»: да, если штамп стал первым за игровой день. Причину отклонения видите только вы, гость её не видит.'));
  }
  await load(0);
}

// Форма сезона: дни включительно, интервал после сезона; используется для нового и для ещё не начатого сезона.
function seasonFields(clock, s) {
  const from = h('input', { class: 'input', type: 'date', value: s ? isoOfDay(s.startsAt, clock) : isoOfDay(Date.now(), clock), 'aria-label': 'Первый день' });
  const to = h('input', { class: 'input', type: 'date', value: s ? isoOfDay(s.endsAt - 1, clock) : '', 'aria-label': 'Последний день' });
  const gap = h('input', { class: 'input', type: 'number', inputmode: 'numeric', min: '0', max: '60', step: '1', value: String(s?.gapAfterDays ?? 3), 'aria-label': 'Интервал после сезона' });
  const el = h('div', { class: 'stackc' },
    h('div', { class: 'fgrid' }, field('Первый день', from, `Игровой день меняется в ${hh(clock.shiftHour)}`), field('Последний день', to, 'Включительно')),
    field('Интервал после сезона, дней', gap, '0–60. Следующий сезон не начнётся раньше конца этого плюс интервал'));
  const values = () => {
    if (!from.value || !to.value) return { error: 'Укажите оба дня' };
    const g = Number(gap.value);
    if (gap.value.trim() === '' || !Number.isInteger(g) || g < 0 || g > 60) return { error: errText({ error: 'bad-gap' }) };
    return { startsAt: dayStartOf(from.value, 0, clock), endsAt: dayStartOf(to.value, 1, clock), gapAfterDays: g };
  };
  return { el, values };
}

// Завершение сезона: слово и пароль в одном окне (SPEC 14.8б). Возвращает итог закрытого сезона или undefined.
const END_WORD = 'ЗАВЕРШИТЬ';
function endSeasonDialog(s) {
  return modal((c, close) => {
    const word = h('input', { class: 'input', autocomplete: 'off', 'aria-label': 'Слово подтверждения' });
    const pw = h('input', { class: 'input', type: 'password', autocomplete: 'current-password', 'aria-label': 'Пароль' });
    const err = h('p', { class: 'field__hint', role: 'alert' });
    const go = btn('Завершить сезон', async () => {
      go.disabled = true; err.textContent = '';
      const a = await raw('POST', '/reauth', { password: pw.value });
      if (a.status === 401 && a.json.error === 'unauthorized') { close(undefined); onExpired(); return; }
      if (a.status !== 200) {
        err.textContent = a.json.error === 'locked' ? `Слишком много попыток. Через ${mmss(a.json.waitMs)}` : a.json.error === 'bad-credentials' ? `Неверный пароль. Осталось попыток: ${a.json.left}` : errText(a.json);
        pw.value = ''; pw.focus(); sync(); return;
      }
      const x = await raw('POST', `/seasons/${s.id}/close`, { word: END_WORD });
      if (x.status === 200) return close(x.json.summary);
      err.textContent = errText(x.json); sync();
    }, 'danger', 'alert', { disabled: true });
    const sync = () => { go.disabled = word.value.trim().toUpperCase() !== END_WORD || !pw.value; };
    word.addEventListener('input', sync); pw.addEventListener('input', sync);
    add(c, h('h3', { class: 't-h3' }, icon('alert', 'ic--sm'), ` Завершить сезон ${s.id}?`),
      h('p', { class: 't-small t-muted' }, 'Победители рейтинга получат значок и награду за место на 30 дней, созвездие-победитель получит значок. Вернуть сезон нельзя. Введите слово ЗАВЕРШИТЬ и пароль.'),
      field(`Введите слово ${END_WORD}`, word), field('Пароль', pw, 'Нужен для необратимых действий'), err,
      h('div', { class: 'actions' }, go, btn('Отмена', () => close(undefined), 'ghost')));
  });
}

// Итог закрытого сезона: победители с кодами наград и числа (SPEC 14.8б).
const REWARD_STATE = { waiting: 'ждёт выдачи', issued: 'выдана', cancelled: 'отменена', expired: 'срок вышел' };
function summaryView(sum, fresh) {
  const kpi = (l, v) => h('div', { class: 'card kpi' }, h('span', { class: 'kpi__l' }, l), h('span', { class: 'kpi__v' }, String(v)));
  return [
    banner(fresh ? 'success' : 'info', fresh ? 'check' : 'info', fresh
      ? `Сезон ${sum.id} закрыт. Значки и награды за место созданы, штампы игроков сохранены`
      : `Итоги сезона ${sum.id}: закрыт ${dt(sum.closedAt)}, ${sum.closedBy === 'date' ? 'по дате' : 'досрочно'}`),
    h('div', { class: 'split2 split2--even' },
      card('Победители рейтинга', sum.winners.length
        ? h('ol', { class: 't-small stackc', style: 'padding-left:20px' }, sum.winners.map(w => h('li', {}, `${w.nick}${w.hidden ? ' (ник скрыт)' : ''} ★ ${w.stars} · код `, h('span', { class: 't-num' }, w.code ? fmtCode(w.code) : '—'), w.rewardStatus ? ` · ${REWARD_STATE[w.rewardStatus]}` : '')))
        : h('p', { class: 't-small t-muted' }, 'Победителей нет: никто не набрал звёзд. Штампы игроков сохранены.')),
      card('Итоги', h('div', { class: 'kpis' }, kpi('Созвездие-победитель', sum.team ? `${sum.team.name} · ${String(sum.team.score).replace('.', ',')} ★` : 'нет'), kpi('Получат бонус звёзд', sum.team ? sum.team.members : 0), kpi('Игроков со звёздами', sum.players), kpi('Значков выдано', sum.badges), kpi('Наград за место создано', sum.placeRewards), kpi('Наград выдано за сезон', sum.issuedRewards), kpi('Визитов за сезон', sum.visits)))),
    h('p', { class: 't-small t-muted' }, 'Награда за место живёт 30 дней с момента закрытия и выдаётся на «Стойке» по коду. Участники победившего созвездия (от 3 визитов в нём) получают значок и бонус звёзд в следующем сезоне.'),
  ];
}

async function tabSeason(panel) {
  const [r, pr] = await Promise.all([api('GET', '/seasons'), api('GET', '/params')]);
  if (r.status !== 200 || pr.status !== 200) { put(panel, banner('warning', 'alert', errText((r.status !== 200 ? r : pr).json)), btn('Повторить', () => route(), 'primary', 'refresh')); return; }
  const { state, seasons } = r.json;
  const clock = { offsetMin: pr.json.offsetMin, shiftHour: pr.json.shiftHour };
  const msg = h('div', { role: 'alert' });
  const form = seasonFields(clock, null);
  const create = btn('Запустить сезон', async () => {
    const v = form.values();
    if (v.error) { put(msg, banner('warning', 'alert', v.error)); return; }
    const x = await api('POST', '/seasons', v);
    if (x.status === 201) { toast('Сезон добавлен'); route(); } else put(msg, banner('warning', 'alert', errText(x.json)));
  }, 'primary', 'moon');
  const range = (s) => `${fmtD.format(s.startsAt)} — ${fmtD.format(s.endsAt - 1)}`;
  const label = { running: 'Идёт', paused: 'На паузе', between: 'Между сезонами', none: 'Не запущен' }[state];
  const now = Date.now();
  const pausedNow = seasons.find(s => s.paused);
  const edit = async (s) => {
    await modal((c, close) => {
      const f = seasonFields(clock, s), m = h('div', { role: 'alert' });
      add(c, h('h3', { class: 't-h3' }, `Сезон ${s.id}`), f.el, m, h('div', { class: 'actions' },
        btn('Сохранить', async () => {
          const v = f.values();
          if (v.error) { put(m, banner('warning', 'alert', v.error)); return; }
          const x = await api('POST', `/seasons/${s.id}`, v);
          if (x.status === 200) { close(true); toast('Сезон изменён'); route(); } else if (x.json.error !== 'cancelled') put(m, banner('warning', 'alert', errText(x.json)));
        }, 'primary', 'check'), btn('Отмена', () => close(false), 'ghost')));
    });
  };
  const pause = async (s, paused) => {
    if (paused && !(await confirmDialog({ title: `Приостановить сезон ${s.id}?`, text: 'Заявки на штампы не создаются, визиты не засчитываются. Дни паузы не входят в длину сезона: конец сезона и следующие сезоны сдвинутся на целые сутки паузы (начатые сутки считаются). Снять паузу можете только вы.', ok: 'Приостановить', danger: true }))) return;
    const x = await api('POST', `/seasons/${s.id}/pause`, { paused });
    if (x.status === 200) { toast(paused ? 'Сезон на паузе' : `Пауза снята. Окончание сдвинулось на ${x.json.shiftDays} дн.`); route(); } else if (x.json.error !== 'cancelled') toast(errText(x.json));
  };
  const showSummary = (sum, fresh) => put(panel, ...summaryView(sum, fresh), h('div', { class: 'actions' }, btn('К сезонам', () => route(), 'primary', 'moon')));
  const openSummary = async (s) => {
    const x = await api('GET', `/seasons/${s.id}/summary`);
    if (x.status === 200) showSummary(x.json, false); else toast(errText(x.json));
  };
  const endSeason = async (s) => {
    const sum = await endSeasonDialog(s);
    if (sum) { toast('Сезон завершён'); showSummary(sum, true); }
  };
  const rows = seasons.map(s => {
    const cur = s.startsAt <= now && (s.endsAt > now || s.paused) && !s.closedAt;
    return h('div', { class: 'tbl__row' },
      h('span', { 'data-l': 'Сезон' }, `Сезон ${s.id}`, h('span', { class: 'muted' }, range(s), s.gapAfterDays ? ` · интервал ${s.gapAfterDays} дн.` : '', s.pausedDays ? ` · пауза ${s.pausedDays} дн.` : '')),
      h('span', { 'data-l': 'Статус' }, cur ? (s.paused ? h('span', { class: 'badge badge--danger' }, 'на паузе') : h('span', { class: 'badge badge--success' }, 'идёт')) : s.startsAt > now ? h('span', { class: 'badge badge--soft' }, 'скоро') : h('span', { class: 'badge badge--soft' }, s.closedAt ? 'закрыт' : 'закончился')),
      h('span', { 'data-l': '', class: 'act' }, isMgr() ? (s.closedAt && btn('Итоги', () => openSummary(s), 'secondary')) : cur ? (s.paused ? btn('Продолжить', () => pause(s, false), 'primary') : btn('Пауза…', () => pause(s, true), 'secondary')) : s.closedAt ? btn('Итоги', () => openSummary(s), 'secondary') : s.startsAt > now && btn('Изменить', () => edit(s), 'secondary')));
  });
  put(panel,
    state === 'paused' && banner('offline', 'alert', `Сезон на паузе: заявки на штампы не создаются, визиты не засчитываются.${pausedNow?.pauseFrom ? ` Пауза с ${dt(pausedNow.pauseFrom)}.` : ''} Дни паузы сдвинут окончание и следующие сезоны`),
    card('Состояние', h('div', { class: 'sp-between' }, lvl(state === 'running' ? 'ok' : state === 'paused' ? 'crit' : 'few', label))),
    seasons.length ? card('Сезоны', h('div', { class: 'tbl', style: '--cols:2fr 1fr 1.2fr' }, h('div', { class: 'tbl__head' }, h('span', {}, 'Сезон'), h('span', {}, 'Статус'), h('span', {}, '')), rows)) : empty('moon', 'Сезонов ещё не было', isMgr() ? 'Первый сезон запускает владелец.' : 'Запустите первый: укажите первый и последний день.'),
    isMgr() && h('div', { class: 'stackc' }, h('span', { class: 'tag' }, icon('lock', 'ic--sm'), 'Только владелец'), h('p', { class: 't-small t-muted' }, 'Запускать, приостанавливать, изменять и завершать сезон может только владелец.')),
    !isMgr() && (state === 'running' || state === 'paused') && (() => { const cs = seasons.find(s => s.startsAt <= now && (s.endsAt > now || s.paused) && !s.closedAt); return cs && card(`Завершить сезон ${cs.id}`, h('div', { class: 'stackc' },
      h('p', { class: 't-small t-muted' }, `Сезон закончится сам ${fmtD.format(cs.endsAt - 1)}. Эта кнопка нужна для досрочного завершения: победители рейтинга получат значок и награду за место (30 дней). Нужны слово-подтверждение и пароль.`),
      btn('Завершить сезон…', () => endSeason(cs), 'danger', 'alert'))); })(),
    !isMgr() && card('Новый сезон', h('div', { class: 'stackc' }, form.el, msg, create)));
}

async function tabPost(panel) {
  const week = h('select', { class: 'input', 'aria-label': 'Неделя' });
  const lim = h('select', { class: 'input', 'aria-label': 'Сколько мест' }, [5, 10, 20].map(n => h('option', { value: String(n), selected: n === 10 }, `Топ-${n}`)));
  const out = h('div', { class: 'stackc' });
  let weeks = null;
  async function load() {
    const q = `?limit=${lim.value}` + (week.value ? `&week=${week.value}` : '');
    const r = await api('GET', '/top-week' + q);
    if (r.status !== 200) { put(out, banner('warning', 'alert', errText(r.json)), btn('Повторить', load, 'primary', 'refresh')); return; }
    const p = r.json;
    if (!p.week) { put(out, empty('chart', p.state === 'none' ? 'Сезона ещё нет' : 'Недели нет', 'Пост появится, когда начнётся сезон.')); return; }
    if (!weeks) { weeks = p.week.of; put(week, ...Array.from({ length: weeks }, (_, i) => h('option', { value: String(i + 1), selected: i + 1 === p.week.n }, `Неделя ${i + 1} из ${weeks}`))); }
    const ta = h('textarea', { class: 'input post-out', readonly: true, 'aria-label': 'Текст поста' });
    ta.value = p.text;
    const copy = btn('Скопировать', async () => {
      try { await navigator.clipboard.writeText(p.text); toast('Текст скопирован'); }
      catch { ta.focus(); ta.select(); toast('Выделено: нажмите «Копировать» в меню'); }
    }, 'primary', 'copy');
    put(out, 
      banner('info', 'info', `Попало ${p.optedIn} из ${p.total}: остальные не включили «в постах ВК» или скрыты.`),
      p.items.length ? ta : empty('user', 'Пока некого показать', 'Игроки появятся здесь, когда наберут звёзды и включат «в постах ВК».'), p.items.length && copy);
  }
  put(panel, h('div', { class: 'fgrid' }, field('Неделя', week), field('Места', lim)), out);
  week.addEventListener('change', load); lim.addEventListener('change', load);
  await load();
}

// ── Безопасность ──
async function pageSafe(body) {
  const a = h('input', { class: 'input', type: 'password', autocomplete: 'new-password', 'aria-label': 'Новый пароль' });
  const b = h('input', { class: 'input', type: 'password', autocomplete: 'new-password', 'aria-label': 'Ещё раз' });
  const msg = h('div', { role: 'alert' });
  const change = btn('Сменить пароль', async () => {
    if ([...a.value].length < 12) { put(msg, banner('warning', 'alert', 'Пароль не короче 12 знаков')); return; }
    if (a.value !== b.value) { put(msg, banner('warning', 'alert', 'Пароли не совпали')); return; }
    const r = await api('POST', '/password', { password: a.value });
    if (r.status === 200) { a.value = b.value = ''; put(msg, banner('success', 'check', 'Пароль сменён. Другие устройства вышли.')); }
    else if (r.json.error !== 'cancelled') put(msg, banner('warning', 'alert', errText(r.json)));
  }, 'primary', 'lock');
  put(body, h('div', { class: 'split2 split2--even' },
    card('Смена пароля', h('div', { class: 'stackc' }, field('Новый пароль', a, 'Не короче 12 знаков. Менеджер паролей поможет.'), field('Ещё раз', b), msg, change)),
    card('Сессии', h('div', { class: 'stackc' }, h('p', { class: 't-small t-muted' }, 'Сессия закрывается через 30 минут без действий и в любом случае через 12 часов. Перед опасными действиями кабинет просит пароль заново.'),
      btn('Выйти на всех устройствах', logoutAll, 'danger', 'lock')))));
  async function logoutAll() {
    if (!(await confirmDialog({ title: 'Выйти на всех устройствах?', text: 'Все сессии кабинета закроются, включая эту. Потребуется пароль.', ok: 'Выйти везде', danger: true }))) return;
    const r = await api('POST', '/logout-all');
    if (r.status === 200) { store.del(); loginScreen(); } else if (r.json.error !== 'cancelled') toast(errText(r.json));
  }
  return { title: 'Безопасность' };
}

// ── Журнал ──
async function pageLog(body) {
  const r = await loadOr(body, '/audit', () => route());
  if (!r) return { title: 'Журнал' };
  put(body, r.items.length ? card('Действия', h('div', { class: 'log' }, r.items.map(e => h('div', {}, h('time', {}, dt(e.at)), h('span', {}, e.role === 'manager' && h('span', { class: 'muted' }, `Управляющий ${e.name ?? e.login}: `), ACTIONS[e.action] ?? e.action, e.target && [': ', h('b', {}, e.target)], e.detail && h('span', { class: 'muted' }, ` · ${e.detail}`)))))) : empty('log', 'Журнал пуст', 'Здесь будут действия владельца.'));
  return { title: 'Журнал действий' };
}

// Прокрутка вкладок: при выборе вкладки страница перерисовывается, и полоса вкладок возвращалась к началу.
// Запоминаем положение при нажатии и возвращаем его только что построенной полосе (окно ожидания 1,5 с на загрузку данных).
let tabsKeep = null;
document.addEventListener('click', (e) => {
  const b = e.target instanceof Element ? e.target.closest('.tabs > button') : null;
  if (b) tabsKeep = { left: b.parentElement.scrollLeft, at: Date.now() };
}, true);
new MutationObserver((list) => {
  if (!tabsKeep || Date.now() - tabsKeep.at > 1500) return;
  for (const m of list) for (const n of m.addedNodes) {
    if (!(n instanceof Element)) continue;
    for (const t of n.matches('.tabs') ? [n] : n.querySelectorAll('.tabs')) if (t.scrollWidth > t.clientWidth) t.scrollLeft = tabsKeep.left;
  }
}).observe(root, { childList: true, subtree: true });

// Остальные скрипты кабинета (stock.js, menu.js…) подключены с defer и выполняются после этого файла: стартуем, когда все загружены.
const boot = () => { if (store.get()) start(); else loginScreen(); };
if (document.readyState === 'complete') boot(); else document.addEventListener('DOMContentLoaded', boot);
