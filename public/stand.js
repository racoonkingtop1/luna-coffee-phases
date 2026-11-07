// «Стойка» бариста: привязка устройства, имя и PIN, список «Ждут штамп», выдача награды по коду. Без зависимостей.
// Ник гостя и любой текст сервера попадают в страницу только через textContent.
'use strict';

// В рамке iPhone 16 (/stand-phone на localhost) env() равен нулю: место под Dynamic Island и полосу «домой» ставим сами.
if (/[?&]frame=1(&|$)/.test(location.search)) { document.documentElement.style.setProperty('--inset-top', '59px'); document.documentElement.style.setProperty('--inset-bottom', '34px'); }

const DEVICE_KEY ='luna.stand.device';
const SESSION_KEY = 'luna.stand.session';
const POLL_MS = 3000;
const GAP_MIN = 30;
const CARD_SIZE = 8;
const PIN_MIN = 6, PIN_MAX = 6, PIN_DOTS = 6;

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
const fmtTime = (ms) => new Date(ms).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
const fmtDate = (ms) => new Date(ms).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' });
const minutesAgo = (ms) => { const m = Math.floor(ms / 60_000); return m < 1 ? 'только что' : `${m} мин назад`; };

// ── Привязка устройства ──
function unbound(text = 'Попроси у владельца код привязки и введи его здесь.') {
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

// Две вкладки «Стойки»: штампы и код награды.
const standTabs = (active) => h('div', { class: 'seg', role: 'group', 'aria-label': 'Раздел' },
  ['Ждут штамп', 'Код награды'].map((label, i) => h('button', { type: 'button', 'aria-pressed': String(i === active), onclick: () => { if (i !== active) (i === 0 ? stamps : rewardCode)(); } }, label)));

function stamps() {
  const me = session();
  if (!me) return start();
  const list = h('div', { class: 'stackc' });
  const head = h('div', { class: 'who' }, h('span', { class: 'avatar avatar--tx' }, [...me.name][0] ?? ''), h('div', {}, h('b', {}, me.name)));
  const count = h('h2', { class: 't-h3' }, 'Ждут штамп');
  screen('Ждут штамп', btn('Выйти', logout, 'btn btn--ghost btn--sm'), head, standTabs(0), count, list);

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

// ── Код награды (SPEC 4, 14.8а) ──
const CODE_RE = /^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{4}$|^[23456789ABCDEFGHJKMNPQRSTUVWXYZ]{6}$/;   // 4 знака — награды старого образца
const CODE_TEXT = 'Шесть знаков, дефис ставится сам. Нет букв O, I, L и цифр 0, 1';
const normCode = (s) => String(s).toUpperCase().replace(/[^0-9A-Z]/g, '').slice(0, 6);
const fmtCode = (c) => { const n = String(c ?? '').replace(/[\s-]/g, ''); return n.length === 6 ? n.slice(0, 3) + '-' + n.slice(3) : n; };

function rewardCode(error = '', value = '') {
  const me = session();
  if (!me) return start();
  const input = h('input', { class: 'input code-in', id: 'rcode', maxlength: '7', inputmode: 'text', autocapitalize: 'characters', autocomplete: 'off', value: fmtCode(value), 'aria-label': 'Код награды', 'aria-describedby': 'rcode-hint', 'aria-invalid': error ? 'true' : false });
  const hint = h('span', { class: 'field__hint', id: 'rcode-hint' }, error ? [icon('alert', 'ic--sm'), error] : CODE_TEXT);
  const go = btn('Найти', () => submit(), 'btn btn--primary btn--lg btn--block');
  const sync = () => { go.disabled = normCode(input.value).length < 4; };
  const submit = () => {
    const code = normCode(input.value);
    if (!CODE_RE.test(code)) return rewardCode('Код не найден. Проверь код на экране гостя', input.value);
    findReward(code);
  };
  input.addEventListener('input', () => {   // дефис ставится сам после 3-го знака; поиск стартует на 6-м знаке
    const n = normCode(input.value);
    input.value = n.length > 3 ? n.slice(0, 3) + '-' + n.slice(3) : n;
    sync(); if (n.length === 6) submit();
  });
  input.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });
  screen('Код награды', btn('Выйти', logout, 'btn btn--ghost btn--sm'),
    h('div', { class: 'who' }, h('span', { class: 'avatar avatar--tx' }, [...me.name][0] ?? ''), h('div', {}, h('b', {}, me.name))),
    standTabs(1),
    h('div', { class: 'field' + (error ? ' is-error' : '') }, h('label', { class: 'field__label', for: 'rcode' }, 'Код награды гостя'), input, hint),
    go,
    h('p', { class: 't-small', style: 'color:var(--warning)' }, 'Не показывай этот экран гостям.'));
  sync();
  input.focus();
}

const toRewardCode = () => btn('Ввести другой код', () => rewardCode());
const closeBtn = () => btn('Закрыть', () => rewardCode());

function pauseCodes(waitMs) {
  const until = Date.now() + waitMs;
  const left = h('b', { class: 't-num' }, fmtWait(waitMs));
  centered('Код награды', 'lock', 'Подожди и введи код ещё раз', '', closeBtn());
  app.querySelector('.state p').append('Было 10 неверных кодов за 10 минут. Устройство на паузе: ', left, '.');
  timers.push(setInterval(() => { left.textContent = fmtWait(until - Date.now()); }, 1000));
}

async function findReward(code) {
  const res = await asBarista('POST', '/rewards/find', { code });
  if (res.status === 401) return endSession();
  if (res.status === 429 && res.json.error === 'code-pause') return pauseCodes(res.json.waitMs);
  if (res.status === 404) return rewardCode('Код не найден. Проверь код на экране гостя', code);
  if (res.status !== 200) return centered('Код награды', 'warn', 'Нет сети', 'Награды без сети не выдаём: она могла быть выдана на другом устройстве или отменена. Сеть вернётся — продолжим.', btn('Повторить', () => findReward(code)), closeBtn());
  rewardCard(res.json);
}

function rewardState(w) {
  if (w.status === 'issued') return centered('Выдача', 'warn', 'Уже выдана', `Эта награда уже выдана в ${fmtTime(w.issuedAt)}${w.issuedBy ? ` (${w.issuedBy})` : ''}. Второй раз не выдаём.`, closeBtn());
  if (w.status === 'expired') return centered('Выдача', 'warn', 'Срок награды вышел', 'Прошло больше 30 дней. Награду выдать нельзя, штампы не возвращаются.', closeBtn());
  if (w.blocked) return centered('Выдача', 'error', 'Награды отключены', 'Для этого профиля награды отключены. Код сохранён, срок идёт.', closeBtn());
  return false;
}

// Выбор напитка при выдаче (SPEC 14.8г-в): поиск и один плоский ряд напитков, затем размер. Цен и остатков бариста не видит.
async function loadDrinks() {
  const res = await asBarista('GET', '/menu');
  return res.status === 200 ? res.json.items : null;
}
const sizeText = (s) => (s.volume ? `${s.volume} мл` : 'Порция');

function rewardCard(w, notice = '') {
  if (rewardState(w) !== false) return;
  const cancelled = w.status === 'cancelled';
  const needDrink = !cancelled && !!w.plan?.pick;
  const pick = { item: null, size: null, q: '' };
  let items = null, st = needDrink ? 'load' : 'ok';
  const issue = btn('Выдать', () => issueReward(w, { sizeId: pick.size }), 'btn btn--primary btn--lg', 'check');
  issue.style.flex = '1';
  const free = btn('Выдать без списания', () => issueReward(w, { skip: true }), 'btn btn--ghost btn--block');
  const drinkBox = h('div', { class: 'stackc' }), chipsBox = h('div', { class: 'chips', role: 'group', 'aria-label': 'Напиток' }), sizeBox = h('div', {});
  const sync = () => {
    issue.disabled = cancelled || (needDrink && (st !== 'ok' || (items.length > 0 && pick.size == null)));
    free.style.display = needDrink && st !== 'load' && !(st === 'ok' && items.length === 0) ? '' : 'none';
  };
  const paintSizes = () => {
    if (!pick.item) { sizeBox.replaceChildren(h('p', { class: 't-small t-muted' }, 'Найди или выбери напиток, затем размер. Цен и остатков здесь нет')); return; }
    sizeBox.replaceChildren(h('div', { class: 'field' }, h('span', { class: 'field__label' }, 'Размер'),
      h('div', { class: 'seg', role: 'group', 'aria-label': 'Размер' }, pick.item.sizes.map(s => h('button', { type: 'button', 'aria-pressed': String(pick.size === s.id), onclick: () => { pick.size = s.id; paintSizes(); sync(); } }, sizeText(s))))));
  };
  const paintChips = () => {
    const q = pick.q.trim().toLowerCase(), list = items.filter(x => !q || x.name.toLowerCase().includes(q));
    chipsBox.replaceChildren(...(list.length ? list.map(x => h('button', { type: 'button', class: 'chip chip--select', 'aria-pressed': String(pick.item === x),
      onclick: () => { pick.item = x; pick.size = x.sizes.length === 1 ? x.sizes[0].id : null; paintChips(); paintSizes(); sync(); } }, x.name)) : [h('span', { class: 't-small t-muted' }, 'Ничего не найдено')]));
  };
  const paintDrinks = () => {
    if (st === 'load') { drinkBox.replaceChildren(h('p', { class: 't-small t-muted' }, 'Загружаю меню…')); return; }
    if (st === 'fail') { drinkBox.replaceChildren(h('p', { class: 't-small' }, 'Не удалось загрузить меню. Повтори или выдай без списания'), btn('Повторить', () => loadPick(), 'btn btn--secondary btn--block', 'refresh')); return; }
    if (!items.length) { drinkBox.replaceChildren(h('p', { class: 't-small t-muted' }, 'В меню нет напитков. Награда выдастся без списания')); return; }
    const search = h('input', { class: 'input', type: 'search', inputmode: 'search', autocomplete: 'off', 'aria-label': 'Найти в меню', placeholder: 'Найти в меню' });
    search.addEventListener('input', () => { pick.q = search.value; paintChips(); });
    drinkBox.replaceChildren(h('b', {}, 'Что выдали'), search, chipsBox, sizeBox);
    paintChips(); paintSizes();
  };
  async function loadPick() { st = 'load'; paintDrinks(); sync(); const list = await loadDrinks(); items = list; st = list ? 'ok' : 'fail'; paintDrinks(); sync(); }
  const preset = (w.plan?.preset ?? []).filter(p => p.label && !cancelled).map(p => h('p', { class: 't-small' }, p.role === 'dessert' && w.plan.pick ? `Десерт спишется: ${p.label}` : `Спишется: ${p.label}${p.portions > 1 ? ` × ${p.portions}` : ''}`));
  screen('Выдача', btn('Назад', () => rewardCode(), 'btn btn--ghost btn--sm'),
    h('div', { class: 'card card--glow' },
      cancelled && h('div', { class: 'banner banner--offline', role: 'status' }, icon('alert'), 'Награда отменена владельцем. Выдавать не нужно'),
      notice && h('div', { class: 'banner banner--offline', role: 'alert' }, icon('alert'), notice),
      h('div', { class: 'who' }, h('span', { class: 'avatar avatar--tx' }, [...w.nick][0] ?? ''),
        h('div', { class: 'row__main' }, h('strong', { class: 't-h3 t-clip' }, w.nick), h('span', { class: 't-small' }, `${w.kindName} · код ${fmtCode(w.code)}`))),
      h('div', { class: 'divider' }),
      h('div', { class: 'chips' }, icon('gift'), h('strong', {}, `Награда: ${w.text}`)),
      needDrink && drinkBox, preset,
      !cancelled && h('p', { class: 't-small' }, `Действует до ${fmtDate(w.expiresAt)} · выдавай вместе с покупкой`)),
    h('div', { class: 'chips', style: 'width:100%' }, issue, btn('Закрыть', () => rewardCode(), 'btn btn--secondary btn--lg')),
    needDrink && free);
  sync();
  if (needDrink) loadPick();
}

async function issueReward(w, body = {}) {
  const res = await asBarista('POST', `/rewards/${w.id}/issue`, body);
  const e = res.json.error;
  if (res.status === 200) return centered('Готово', 'ok', 'Награда выдана', `${w.nick} · ${fmtTime(res.json.issuedAt)} · выдала ${session()?.name ?? ''}`.replace(/ выдала $/, ''), toRewardCode());
  if (res.status === 401) return endSession();
  if (e === 'cap') return centered('Выдача', 'error', 'На сегодня награды закончились', `Выдано ${res.json.k} из ${res.json.k}. Код сохранён, гость может прийти завтра.`, closeBtn());
  if (e === 'already-issued') return centered('Выдача', 'warn', 'Уже выдана', `Эта награда уже выдана в ${fmtTime(res.json.issuedAt)}. Второй раз не выдаём.`, closeBtn());
  if (e === 'expired') return rewardState({ status: 'expired' });
  if (e === 'blocked') return rewardState({ status: 'waiting', blocked: true });
  if (e === 'cancelled') return rewardCard({ ...w, status: 'cancelled' });
  if (e === 'not-found') return rewardCode('Код не найден. Проверь код на экране гостя');
  if (e === 'bad-pick' || e === 'pick-required') return rewardCard(w, 'Выбери напиток из списка и размер, потом нажми «Выдать»');
  centered('Выдача', 'warn', 'Не удалось выдать', 'Нет ответа от сервера. Повтор безопасен: награда выдастся один раз и спишется один раз.', btn('Повторить', () => issueReward(w, body)), closeBtn());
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
