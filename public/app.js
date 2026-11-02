// Приложение гостя «Фазы Луны». Без зависимостей. Любой текст игрока (ник) попадает в страницу только через textContent.
'use strict';

const TOKEN_KEY = 'luna.token';
const TAG_KEY = 'luna.tag';
const POLL_MS = 2000;
const root = document.getElementById('app');

// ── Хранилище (в приватном режиме может не работать) ──
const store = {
  get(k, area = localStorage) { try { return area.getItem(k); } catch { return null; } },
  set(k, v, area = localStorage) { try { area.setItem(k, v); } catch { /* страница работает и без хранилища */ } },
  del(k, area = localStorage) { try { area.removeItem(k); } catch { /* то же */ } },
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
  u.setAttribute('href', '/ds/icons.svg#' + id); s.append(u);
  return s;
};
const moon = (p, size = 120) => {
  const d = h('div'); d.style.setProperty('--moon-size', size + 'px');
  d.innerHTML = window.Luna ? window.Luna.moonSVG(p, { live: true }) : ''; // разметку луны строит наш moon.js, без пользовательских данных
  return d;
};
const loader = () => { const d = h('div'); d.innerHTML = window.Luna ? window.Luna.loaderSVG(72) : ''; return d; };
let timers = [];
function show(...nodes) { timers.forEach(clearInterval); timers = []; root.replaceChildren(h('div', { class: 'col center' }, nodes)); }
const every = (fn, ms) => { fn(); timers.push(setInterval(fn, ms)); };

// ── Сеть ──
async function api(method, path, body) {
  const token = store.get(TOKEN_KEY);
  let res;
  try {
    res = await fetch('/api/guest' + path, {
      method, cache: 'no-store',
      headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch { return { status: 0, json: { error: 'offline' } }; }
  let json = {};
  try { json = await res.json(); } catch { /* пустой ответ */ }
  return { status: res.status, json };
}

const ERRORS = {
  offline: 'Нет связи. Проверь интернет и попробуй ещё раз.',
  'bad-tag': 'Метка не распознана. Попробуй ещё раз.',
  'tag-replayed': 'Эта ссылка уже сработала. Приложи телефон к метке ещё раз.',
  'link-expired': 'Ссылка устарела. Приложи телефон к метке снова.',
  'rate-limit': 'Слишком часто. Подожди минуту.',
  'tag-check-not-configured': 'Метка пока не подключена. Скажи бариста.',
  'bad-nick': 'Ник: 3–16 знаков, буквы, цифры, пробел или дефис.',
  unauthorized: 'Профиль не найден. Создай новый.',
};
const errText = (r) => ERRORS[r.json.error] ?? 'Что-то пошло не так. Попробуй ещё раз.';

// ── Метка ──
let tag = null; // { picc, cmac }, живёт только в памяти и в sessionStorage этой вкладки

function takeTagFromUrl() {
  const q = new URLSearchParams(location.search);
  if (location.pathname === '/t' && q.get('e') && q.get('c')) {
    tag = { picc: q.get('e'), cmac: q.get('c') };
    store.set(TAG_KEY, JSON.stringify(tag), sessionStorage);
  } else {
    try { tag = JSON.parse(store.get(TAG_KEY, sessionStorage) ?? 'null'); } catch { tag = null; }
  }
  if (location.pathname === '/t' || location.search) history.replaceState(null, '', '/'); // ссылка не остаётся в адресе
}
const dropTag = () => { tag = null; store.del(TAG_KEY, sessionStorage); };

const fmtLeft = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const fmtTime = (ms) => new Date(ms).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });

// ── Экраны ──
function screenMessage(title, text, ...actions) {
  show(moon(0.25, 96), h('h1', { class: 't-h1' }, title), h('p', { class: 't-body t-muted t-balance' }, text),
    h('div', { class: 'stack' }, actions));
}
const btn = (label, onclick, cls = 'btn btn--primary btn--lg btn--block') => h('button', { class: cls, type: 'button', onclick }, label);

function welcome() {
  const hasTag = !!tag;
  show(
    h('div', { class: 'logo-ring' }, moon(0.5, 84)),
    h('div', { class: 'wordmark' }, h('span', {}, 'Луна'), h('span', {}, 'Кофе')),
    h('p', { class: 't-script' }, 'твоя любимая кофейня в городе'),
    h('p', { class: 't-body t-muted t-balance' }, 'Приходи, собирай фазы Луны и звёзды. Без телефона и почты: достаточно ника.'),
    hasTag && h('div', { class: 'banner banner--info', role: 'status' }, 'Метка прочитана. Создай профиль, и штамп запросим сразу.'),
    btn('Начать', nick),
  );
}

function nick(error = '') {
  const input = h('input', { class: 'input', id: 'nick', maxlength: '16', autocomplete: 'off', autocapitalize: 'words', placeholder: 'Например, Звёздочка', 'aria-describedby': 'nick-hint' });
  const hint = h('span', { class: 'field__hint', id: 'nick-hint' }, error || '3–16 знаков: буквы, цифры, пробел, дефис');
  const field = h('div', { class: 'field' + (error ? ' is-error' : '') }, h('label', { class: 'field__label', for: 'nick' }, 'Твой ник'), input, hint);
  const go = btn('Создать профиль', async () => {
    go.setAttribute('aria-busy', 'true');
    const r = await api('POST', '/join', { nick: input.value });
    go.removeAttribute('aria-busy');
    if (r.status !== 201) return nick(errText(r));
    store.set(TOKEN_KEY, r.json.token);
    start();
  });
  show(
    h('h1', { class: 't-h1' }, 'Как тебя зовут в игре?'),
    h('p', { class: 't-small t-muted t-balance' }, 'Ник видят другие игроки. Настоящее имя лучше не использовать. Мы храним ник, дни визитов и счёт.'),
    h('div', { class: 'stack' }, field, go),
  );
  input.focus();
}

// Касание метки: проверка окна, заявка, ожидание.
async function touch() {
  show(loader(), h('p', { class: 't-body t-muted' }, 'Проверяю метку…'));
  const r = await api('POST', '/stamp-request', tag);
  if (r.status !== 200 && r.status !== 201) {
    if (r.json.error !== 'offline') dropTag(); // ссылка сгорела или негодна; без сети её можно повторить
    if (r.status === 401) return welcome();
    return screenMessage('Не получилось', errText(r), btn('Понятно', home));
  }
  dropTag();
  waiting();
}

function waiting() {
  const left = h('span', { class: 'timer' });
  show(
    moon(0.25, 120),
    h('h1', { class: 't-h1' }, 'Жду бариста'),
    h('p', { class: 't-body t-muted t-balance' }, 'Бариста увидит твой ник и подтвердит штамп. Покажи, что ты на месте.'),
    h('p', { class: 't-small t-muted' }, 'Заявка действует ещё ', left),
    btn('Назад', home, 'btn btn--ghost btn--lg btn--block'),
  );
  every(async () => {
    const r = await api('GET', '/request');
    if (r.status === 401) return welcome();
    const q = r.json.request;
    if (!q) return;
    left.textContent = fmtLeft(q.expiresAt - Date.now());
    if (q.status === 'confirmed') return stamped();
    if (q.status === 'rejected') return screenMessage('Бариста не подтвердил штамп', 'Если это ошибка, подойди к бариста.', btn('Понятно', home));
    if (q.status === 'expired') {
      return screenMessage('Время вышло', 'Приложи телефон к метке снова.', btn('Понятно', home));
    }
  }, POLL_MS);
}

async function stamped() {
  const r = await api('GET', '/me');
  show(
    moon(phaseP(r.json.phase), 140),
    h('h1', { class: 't-h1' }, 'Штамп поставлен!'),
    h('p', { class: 't-script' }, 'до встречи в Луне Кофе'),
    btn('Отлично', home),
  );
  if (window.Luna?.burst) window.Luna.burst(root, 22, {});
}

const phaseP = (n) => (n ?? 0) / 16; // 8 фаз: от новолуния (0) до полнолуния (0.5)

const SEASON = {
  none: 'Сезон ещё не начался. Штампы пока не ставятся.',
  paused: 'Сезон на паузе. Штампы пока не ставятся.',
  between: 'Между сезонами штамп ставится, а визиты и звёзды вернутся с новым сезоном.',
};

async function home() {
  show(loader());
  const r = await api('GET', '/me');
  if (r.status === 401) { store.del(TOKEN_KEY); return welcome(); }
  if (r.status !== 200) return screenMessage('Нет связи', errText(r), btn('Повторить', home));
  const me = r.json;
  const stamps = h('div', { class: 'stamps', role: 'img', 'aria-label': `Штампов на карте: ${me.cardStamps} из 8` },
    Array.from({ length: 8 }, (_, i) => h('div', { class: 'stamp' + (i < me.cardStamps ? ' is-full' : '') }, icon('i-cup'))));
  show(
    moon(phaseP(me.phase), 140),
    h('h1', { class: 't-h1 nick-big' }, me.nick),
    SEASON[me.seasonState] && h('div', { class: 'banner banner--info', role: 'status' }, SEASON[me.seasonState]),
    h('div', { class: 'stats' },
      h('div', { class: 'card stat' }, h('span', { class: 'stat__v' }, icon('i-moon'), String(me.visits)), h('span', { class: 't-small t-muted' }, 'визитов в сезоне')),
      h('div', { class: 'card stat' }, h('span', { class: 'stat__v' }, icon('i-star-f'), String(me.stars)), h('span', { class: 't-small t-muted' }, 'звёзд'))),
    h('div', { class: 'card stack' }, h('p', { class: 't-small t-muted' }, `Карта: ${me.cardStamps} из 8 штампов`), stamps),
    h('p', { class: 't-body t-muted t-balance' }, 'Приложи телефон к метке на стойке, когда платишь за заказ.'),
    h('button', { class: 'link', type: 'button', onclick: confirmDelete }, 'Удалить мой профиль'),
  );
}

function confirmDelete() {
  show(
    h('h1', { class: 't-h1' }, 'Удалить профиль?'),
    h('p', { class: 't-body t-muted t-balance' }, 'Ник, визиты, штампы и звёзды сотрутся без возврата. Заявка, которая ждёт бариста, отменится.'),
    h('div', { class: 'stack' },
      btn('Отмена', home, 'btn btn--ghost btn--lg btn--block'),
      btn('Удалить', async () => {
        const r = await api('DELETE', '/me');
        if (r.status !== 200 && r.status !== 401) return screenMessage('Не получилось', errText(r), btn('Назад', home));
        store.del(TOKEN_KEY); dropTag();
        screenMessage('Профиль удалён', 'Если захочешь сыграть снова, начнёшь с нуля.', btn('Хорошо', welcome));
      }, 'btn btn--danger btn--lg btn--block')),
  );
}

// ── Запуск ──
async function start() {
  const hasProfile = !!store.get(TOKEN_KEY);
  if (tag) {
    const peek = await api('POST', '/tag-peek', tag); // запоминаем время первого открытия: от него идёт окно 10 минут
    if (peek.status !== 200) { dropTag(); return screenMessage('Не получилось', errText(peek), btn('Понятно', hasProfile ? home : welcome)); }
    if (hasProfile) return touch();
    return welcome();
  }
  return hasProfile ? home() : welcome();
}

takeTagFromUrl();
document.addEventListener('visibilitychange', () => { if (!document.hidden && store.get(TOKEN_KEY) && !tag && document.querySelector('.stamps')) home(); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
window.addEventListener('DOMContentLoaded', () => { if (window.Luna) start(); else window.addEventListener('load', start); });
