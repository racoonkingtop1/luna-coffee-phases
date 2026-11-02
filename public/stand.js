// «Стойка» бариста: привязка устройства, имя и PIN, список «Ждут штамп». Без зависимостей.
// Ник гостя и любой текст сервера попадают в страницу только через textContent.
'use strict';

const DEVICE_KEY = 'luna.stand.device';
const SESSION_KEY = 'luna.stand.session';
const POLL_MS = 3000;
const GAP_MIN = 30;
const CARD_SIZE = 8;
const PIN_MIN = 4, PIN_MAX = 8, PIN_DOTS = 6;

const app = document.getElementById('app');
const titleEl = document.getElementById('title');
const barRight = document.getElementById('bar-right');
const bannerEl = document.getElementById('banner');

const store = {
  get(k) { try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v) { try { localStorage.setItem(k, v); } catch { /* работаем без хранилища */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* то же */ } },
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
const btn = (label, onclick, cls = 'btn btn--primary btn--lg btn--block', ic) => h('button', { class: cls, type: 'button', onclick }, ic && icon(ic), label);

let timers = [];
function screen(title, right, ...nodes) {
  timers.forEach(clearInterval); timers = [];
  titleEl.textContent = title;
  barRight.replaceChildren(right ?? h('span', { class: 'tag' }, icon('lock', 'ic--sm'), 'Стойка'));
  setBanner(null);
  app.className = 'stand__main';
  app.replaceChildren(...nodes.flat().filter(Boolean));
}
function centered(title, kind, heading, text, ...actions) {
  screen(title, null, h('div', { class: `state state--${kind === 'lock' ? 'error' : kind}` },
    h('div', { class: 'state__art' }, icon(kind === 'ok' ? 'check' : kind === 'lock' ? 'lock' : 'alert', 'ic--lg')),
    h('h2', { class: 't-h2' }, heading),
    h('p', { class: 't-small t-balance' }, text),
    h('div', { class: 'state__actions' }, actions)));
  app.classList.add('is-center');
}
function setBanner(text) {
  bannerEl.replaceChildren(text ? h('div', { class: 'banner banner--offline', role: 'status' }, icon('wifi-off'), text) : '');
}
const every = (fn, ms) => { fn(); timers.push(setInterval(fn, ms)); };

// ── Сеть ──
async function api(method, path, { body, token } = {}) {
  let res;
  try {
    res = await fetch('/api/stand' + path, {
      method, cache: 'no-store',
      headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch { return { status: 0, json: { error: 'offline' } }; }
  let json = {};
  try { json = await res.json(); } catch { /* пустой ответ */ }
  return { status: res.status, json };
}
const deviceToken = () => store.get(DEVICE_KEY);
const session = () => { try { return JSON.parse(store.get(SESSION_KEY) ?? 'null'); } catch { return null; } };
const asDevice = (method, path, body) => api(method, path, { body, token: deviceToken() });
const asBarista = (method, path, body) => api(method, path, { body, token: session()?.token });

const fmtWait = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const minutesAgo = (ms) => { const m = Math.floor(ms / 60_000); return m < 1 ? 'только что' : `${m} мин назад`; };

// ── Привязка устройства ──
function unbound(text = 'Это устройство не подключено. Попроси у владельца код привязки.') {
  centered('Привязка', 'error', 'Это устройство не подключено', text, btn('Ввести код привязки', () => bind()));
}

function bind(error = '') {
  const input = h('input', { class: 'input code-in', id: 'code', inputmode: 'text', autocomplete: 'off', autocapitalize: 'characters', 'aria-label': 'Код привязки', 'aria-describedby': 'code-hint', 'aria-invalid': error ? 'true' : false });
  const hint = h('span', { class: 'field__hint', id: 'code-hint' }, error ? [icon('alert', 'ic--sm'), error] : 'Код выдаёт владелец в кабинете');
  const go = btn('Привязать устройство', async () => {
    go.setAttribute('aria-busy', 'true');
    const r = await api('POST', '/pair', { body: { code: input.value.replace(/\s+/g, ''), name: 'Стойка' } });
    go.removeAttribute('aria-busy');
    if (r.status === 201) { store.set(DEVICE_KEY, r.json.token); return centered('Привязка', 'ok', 'Устройство подключено', 'Теперь выбери своё имя и введи PIN.', btn('Выбрать имя', who)); }
    bind(r.json.error === 'bad-code' ? 'Код не подошёл: он мог истечь (30 минут) или уже использован'
      : r.json.error === 'rate-limit' ? 'Слишком часто. Подожди минуту.'
      : r.json.error === 'offline' ? 'Нет сети. Проверь интернет и попробуй ещё раз.' : 'Что-то пошло не так. Попробуй ещё раз.');
  });
  screen('Привязка', h('span', { class: 'tag' }, 'нужен код'),
    h('div', { class: 'field' + (error ? ' is-error' : '') }, h('label', { class: 'field__label', for: 'code' }, 'Код привязки'), input, hint),
    go, deviceToken() ? btn('Назад', () => start(), 'btn btn--ghost btn--block') : null);
  input.focus();
}

// ── Имя и PIN ──
async function who() {
  const r = await asDevice('GET', '/baristas');
  if (r.status === 401) return unbound();
  if (r.status !== 200) return centered('Стойка', 'warn', 'Нет связи', 'Проверь интернет и попробуй ещё раз.', btn('Повторить', who));
  const list = r.json.baristas;
  screen('Стойка', h('span', { class: 'tag' }, 'смена бариста'), h('div', { class: 'stackc' },
    h('p', { class: 't-body t-muted', style: 'text-align:center' }, list.length ? 'Кто сейчас за стойкой?' : 'Бариста пока не добавлены. Попроси владельца добавить тебя.'),
    list.map(b => btn(b.name, () => pin(b), 'btn btn--secondary btn--lg btn--block')),
    list.length ? h('p', { class: 't-small t-muted', style: 'text-align:center' }, 'Нет в списке? Попроси владельца добавить тебя.') : null));
  // в кнопке имя уже вставлено через textContent; значок-инициал добавляем отдельным узлом
  app.querySelectorAll('.stackc > button').forEach(b => b.prepend(h('span', { class: 'avatar avatar--tx' }, [...b.textContent][0] ?? '')));
}

const PIN_TEXT = {
  'bad-pin': (r) => `PIN не подошёл. Осталось попыток: ${r.json.left ?? ''}`.trim(),
  offline: () => 'Нет сети. Проверь интернет и попробуй ещё раз.',
  'rate-limit': () => 'Слишком часто. Подожди минуту.',
};

function pin(barista, note = '', error = '') {
  let digits = '';
  const dots = h('div', { class: 'pin-dots', role: 'img' });
  const msg = h('p', { class: 't-small pin-msg' + (error ? ' is-err' : ''), role: 'status' }, error || ' ');
  const enter = btn('Войти', submit, 'btn btn--primary btn--lg btn--block');
  const paint = () => {
    dots.replaceChildren(...Array.from({ length: Math.max(PIN_DOTS, digits.length) }, (_, i) => h('i', { class: i < digits.length ? 'is-on' : '' })));
    dots.setAttribute('aria-label', `Введено цифр: ${digits.length}`);
    enter.disabled = digits.length < PIN_MIN;
  };
  async function submit() {
    if (digits.length < PIN_MIN) return;
    enter.setAttribute('aria-busy', 'true'); enter.disabled = true;
    const r = await asDevice('POST', '/login', { baristaId: barista.id, pin: digits });
    if (r.status === 200) { store.set(SESSION_KEY, JSON.stringify({ token: r.json.token, name: r.json.name })); return stamps(); }
    if (r.json.error === 'locked') return locked(r.json.waitMs);
    if (r.json.error === 'bad-device') return unbound();
    if (r.json.error === 'bad-barista') return centered('Стойка', 'error', 'Доступ отключён', 'Владелец отключил твой доступ. Обратись к владельцу.', btn('Закрыть', who));
    pin(barista, note, (PIN_TEXT[r.json.error] ?? (() => 'Что-то пошло не так. Попробуй ещё раз.'))(r));
  }
  const key = (k) => {
    if (k === 'clr') digits = ''; else if (k === 'del') digits = digits.slice(0, -1);
    else if (digits.length < PIN_MAX) digits += k;
    paint();
  };
  const keypad = h('div', { class: 'keypad', role: 'group', 'aria-label': 'Цифры PIN' },
    [1, 2, 3, 4, 5, 6, 7, 8, 9].map(n => h('button', { type: 'button', 'aria-label': String(n), onclick: () => key(String(n)) }, String(n))),
    h('button', { type: 'button', class: 'is-aux', 'aria-label': 'Очистить', onclick: () => key('clr') }, icon('x')),
    h('button', { type: 'button', 'aria-label': '0', onclick: () => key('0') }, '0'),
    h('button', { type: 'button', class: 'is-aux', 'aria-label': 'Стереть', onclick: () => key('del') }, icon('chev')));
  screen('Стойка', h('span', { class: 'tag' }, 'смена бариста'), h('div', { class: 'pinbox' },
    h('p', { class: 't-body t-muted', style: 'text-align:center' }, note, `${barista.name}, введи свой PIN`),
    dots, msg, keypad, enter, btn('Это не я', who, 'btn btn--ghost btn--block')));
  paint();
}

function locked(waitMs) {
  const until = Date.now() + waitMs;
  const left = h('b', { class: 't-num' }, fmtWait(waitMs));
  centered('Стойка', 'lock', 'Слишком много попыток', '', btn('Выйти', who, 'btn btn--secondary btn--lg'));
  const p = app.querySelector('.state p'); p.append('Подожди ', left, ' или попроси владельца разблокировать.');
  timers.push(setInterval(() => { left.textContent = fmtWait(until - Date.now()); }, 1000));
}

// ── Ждут штамп ──
let listed = [];
function endSession(note = 'Сессия закончилась. ') {
  store.del(SESSION_KEY);
  who().then(() => { const p = app.querySelector('.t-muted'); if (p) p.prepend(note); });
}

function stamps() {
  const me = session();
  if (!me) return start();
  const list = h('div', { class: 'stackc' });
  const head = h('div', { class: 'who' }, h('span', { class: 'avatar avatar--tx' }, [...me.name][0] ?? ''), h('div', {}, h('b', {}, me.name)));
  const count = h('h2', { class: 't-h3' }, 'Ждут штамп');
  screen('Ждут штамп', btn('Выйти', logout, 'btn btn--ghost btn--sm'), head, count, list);

  async function refresh() {
    const r = await asBarista('GET', '/requests');
    if (r.status === 401) return endSession();
    if (r.status !== 200) { setBanner('Нет сети. Подтвердить штамп нельзя'); list.replaceChildren(h('p', { class: 't-small t-muted' }, 'Заявки могли отмениться или истечь. Сеть вернётся, список обновится сам.')); return; }
    setBanner(null);
    listed = r.json.requests;
    count.textContent = `Ждут штамп · ${listed.length}`;
    list.replaceChildren(...(listed.length ? listed.map(card) : [h('div', { class: 'empty' }, icon('clock'), h('h3', { class: 't-h3' }, 'Заявок нет'), h('p', {}, 'Гость приложит телефон к метке, и заявка появится здесь.'))]));
  }
  every(refresh, POLL_MS);
}

function card(r) {
  return h('div', { class: 'card' },
    h('div', { class: 'who' }, h('span', { class: 'avatar avatar--tx' }, [...r.nick][0] ?? ''),
      h('div', { class: 'row__main' }, h('strong', { class: 't-h3 t-clip' }, r.nick),
        h('span', { class: 't-small' }, `${minutesAgo(Date.now() - r.createdAt)} · на карте ${r.cardStamps} из ${CARD_SIZE}`))),
    h('div', { class: 'actions' }, btn('Подтвердить', () => confirm(r), 'btn btn--primary btn--lg', 'check'), btn('Отклонить', () => rejectSheet(r), 'btn btn--secondary btn--lg', 'x')));
}

const back = () => btn('К списку', stamps);

async function confirm(r) {
  const res = await asBarista('POST', `/requests/${r.id}/confirm`);
  const e = res.json.error;
  if (res.status === 200) {
    const full = res.json.cardReady;
    return centered('Выдача', 'ok', 'Штамп поставлен', `${r.nick} · ${full ? `карта заполнена (${CARD_SIZE} из ${CARD_SIZE})` : `на карте ${r.cardStamps + 1} из ${CARD_SIZE}`} · ${res.json.visit ? 'визит дня засчитан' : 'визит сегодня уже был'}`, back());
  }
  if (res.status === 401) return endSession();
  if (e === 'too-soon') return centered('Выдача', 'error', 'Ещё рано', `Между штампами нужно ${GAP_MIN} минут. Подожди ещё ${Math.ceil(res.json.waitMs / 60_000)} мин.`, back());
  if (e === 'blocked' || e === 'season-paused' || e === 'no-season') return centered('Выдача', 'error', 'Подтвердить нельзя', 'Профиль гостя заблокирован или сезон не идёт. Штамп не поставлен.', back());
  if (e === 'not-pending' || e === 'expired' || e === 'not-found') return centered('Выдача', 'error', 'Заявка отменена', 'Гость отменил заявку, она истекла или профиль удалён.', back());
  centered('Выдача', 'warn', 'Не удалось подтвердить', 'Нет ответа от сервера. Повтор безопасен: штамп поставится один раз.', btn('Повторить', () => confirm(r)), btn('К списку', stamps, 'btn btn--ghost btn--block'));
}

const REASONS = [['unpaid', 'Не оплачено'], ['wrong-guest', 'Не тот гость'], ['multi-profile', 'Подозрение на несколько профилей'], ['other', 'Другое']];

function rejectSheet(r) {
  screen('Отклонить штамп', null, h('p', { class: 't-small t-muted' }, 'Причина (гость увидит только «Бариста не подтвердил»):'),
    h('div', { class: 'stackc' }, REASONS.map(([code, label]) => btn(label, () => reject(r, code), 'btn btn--secondary btn--lg btn--block'))),
    btn('Назад', stamps, 'btn btn--ghost btn--block'));
}

async function reject(r, reason) {
  const res = await asBarista('POST', `/requests/${r.id}/reject`, { reason });
  if (res.status === 401) return endSession();
  if (res.status === 200) return centered('Выдача', 'warn', 'Штамп отклонён', 'Гость увидит: «Бариста не подтвердил штамп». Причина записана в журнал.', back());
  if (res.json.error === 'not-pending') return centered('Выдача', 'error', 'Заявка отменена', 'Гость отменил заявку, она истекла или профиль удалён.', back());
  centered('Выдача', 'warn', 'Не удалось отклонить', 'Нет ответа от сервера. Повтор безопасен.', btn('Повторить', () => reject(r, reason)), btn('К списку', stamps, 'btn btn--ghost btn--block'));
}

async function logout() {
  await asBarista('POST', '/logout');
  store.del(SESSION_KEY);
  who();
}

// ── Старт ──
function start() {
  if (!deviceToken()) return unbound();
  if (session()) return stamps();
  who();
}
// Экран не гаснет, пока «Стойка» открыта (если браузер это умеет).
const keepAwake = () => { try { navigator.wakeLock?.request('screen').catch(() => {}); } catch { /* не критично */ } };
document.addEventListener('visibilitychange', () => { if (!document.hidden) keepAwake(); });
keepAwake();
start();
