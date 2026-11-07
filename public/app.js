// Приложение гостя «Фазы Луны». Без зависимостей. Любой текст игрока (ник) попадает в страницу только через textContent.
'use strict';

const TOKEN_KEY = 'luna.token';
const TAG_KEY = 'luna.tag';
const fmtCode = (c) => { const n = String(c ?? '').replace(/[\s-]/g, ''); return n.length === 6 ? n.slice(0, 3) + '-' + n.slice(3) : n; };
const CODE_KEY = 'luna.code'; // выданный код, пока гость не подтвердил, что сохранил его (sessionStorage)
const RATING_KEY = 'luna.rating'; // последний рейтинг для показа без сети (ключ + «.season» или «.week»)
const POLL_MS = 2000;
const root = document.getElementById('app');
const FRAMED = /[?&]frame=1(&|$)/.test(location.search); // рамка iPhone 16 на localhost (/phone)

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
const moon = (p, size = 120, from = p) => { // from — фаза, которую гость видел раньше: луна плавно доходит от неё до p
  const d = h('div'); d.style.setProperty('--moon-size', size + 'px');
  d.innerHTML = window.Luna ? window.Luna.moonSVG(from, { live: true }) : ''; // разметку луны строит наш moon.js, без пользовательских данных
  if (from !== p) moonTween(d, from, p);
  return d;
};
const loader = () => { const d = h('div', { 'data-loader': '1' }); d.innerHTML = window.Luna ? window.Luna.loaderSVG(72) : ''; return d; };
let timers = [];
let routed = true; // на экране сейчас экран с адресом (а не сообщение «Время вышло», «Не получилось» и т. п.)

// ── Движение (docs/ROUTES.md, «Как двигаются экраны») ──
// Время, кривые и расстояние берутся из токенов design/tokens.css; при «уменьшить движение» всё появляется сразу.
const reduceMotion = () => matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.dataset.motion === 'off';
const tokenVar = (name) => getComputedStyle(document.documentElement).getPropertyValue(name).trim();
const tokenMs = (name, fallback) => { const v = tokenVar(name); return v.endsWith('ms') ? parseFloat(v) : v.endsWith('s') ? parseFloat(v) * 1000 : fallback; };
const tokenPx = (name, fallback) => { const v = parseFloat(tokenVar(name)); return Number.isFinite(v) ? v : fallback; };
const LOADER_DELAY = 220; // быстрый ответ показывается без лунного лоадера: экран сразу меняется на готовый
let navKind = 'swap'; // как двигается следующий экран: forward, back, tab-r, tab-l, rise или swap (смена на месте)
let heldLoader = null; // отложенный показ лоадера
let painted = { path: null, loader: false }; // что нарисовано сейчас: одинаковый экран при обновлении не мигает
const seen = Object.create(null); // что гость уже видел: от этих значений числа, штампы и фаза плавно переходят к новым
const seenFrom = (key, now) => { const was = seen[key]; seen[key] = now; return was == null ? now : was; };

function render(cls, nodes, withTabs = false) {
  clearTimeout(heldLoader); heldLoader = null;
  const isLoader = nodes.length === 1 && nodes[0]?.dataset?.loader === '1';
  if (isLoader && root.firstElementChild) { // экран, откуда пришли, остаётся, пока не придёт ответ (или не пройдёт LOADER_DELAY)
    routed = true;
    heldLoader = setTimeout(() => { heldLoader = null; paint(cls, nodes, withTabs, true); }, LOADER_DELAY);
    return;
  }
  paint(cls, nodes, withTabs, isLoader);
}
function paint(cls, nodes, withTabs, isLoader) {
  routed = true; timers.forEach(clearInterval); timers = [];
  const kind = navKind; navKind = 'swap';
  root.querySelectorAll(':scope > .screen-out').forEach(n => n.remove());
  const prev = root.firstElementChild;
  const rect = prev?.getBoundingClientRect();
  const same = painted.path === current && !painted.loader && !isLoader;
  painted = { path: current, loader: isLoader };
  tabs.classList.toggle('is-off', !withTabs); tabs.inert = !withTabs;
  document.body.classList.toggle('has-tabs', withTabs);
  const next = h('div', { class: cls }, nodes);
  [...root.children].forEach(c => { if (c !== prev) c.remove(); });
  root.append(next);
  for (const el of next.querySelectorAll('[data-w]')) requestAnimationFrame(() => requestAnimationFrame(() => el.style.setProperty('--w', el.dataset.w))); // полоски заполняются, а не появляются готовыми
  if (reduceMotion()) { prev?.remove(); return; }
  if (kind === 'swap' && same) { prev?.remove(); return; } // обновление того же экрана (опрос сервера): без анимации
  if (kind !== 'swap') { window.scrollTo(0, 0); reveal(next); }
  const D = tokenMs('--dur-slow', 420), F = tokenMs('--dur-fast', 120), B = tokenMs('--dur-base', 220), X = tokenPx('--slide', 32);
  const ease = tokenVar('--ease-out') || 'ease-out', easeIo = tokenVar('--ease-inout') || 'ease-in-out';
  const to = (dx, dy = 0) => ({ transform: `translate(${dx}px, ${dy}px)` });
  const MOVE = {
    forward: [[{ ...to(X), opacity: 0 }, { ...to(0), opacity: 1 }], [{ ...to(0), opacity: 1 }, { ...to(-X / 2), opacity: 0 }], D],
    back: [[{ ...to(-X), opacity: 0 }, { ...to(0), opacity: 1 }], [{ ...to(0), opacity: 1 }, { ...to(X / 2), opacity: 0 }], D],
    'tab-r': [[{ ...to(X / 2), opacity: 0 }, { ...to(0), opacity: 1 }], [{ ...to(0), opacity: 1 }, { ...to(-X / 4), opacity: 0 }], B],
    'tab-l': [[{ ...to(-X / 2), opacity: 0 }, { ...to(0), opacity: 1 }], [{ ...to(0), opacity: 1 }, { ...to(X / 4), opacity: 0 }], B],
    rise: [[{ ...to(0, X / 2), opacity: 0 }, { ...to(0), opacity: 1 }], [{ opacity: 1 }, { opacity: 0 }], D],
    swap: [[{ opacity: 0 }, { opacity: 1 }], [{ opacity: 1 }, { opacity: 0 }], B],
  };
  const [inKeys, outKeys, ms] = MOVE[kind] ?? MOVE.swap;
  next.animate(inKeys, { duration: ms, easing: ease, fill: 'backwards' });
  if (!prev) return;
  for (const n of prev.querySelectorAll('.reveal, .is-new, .count-up')) n.classList.remove('reveal', 'is-new', 'count-up'); // чтобы уходящий экран не проигрывал свои появления заново
  prev.classList.add('screen-out'); prev.setAttribute('aria-hidden', 'true'); prev.inert = true;
  prev.style.cssText = `top:${rect.top}px;left:${rect.left}px;width:${rect.width}px`;
  const out = prev.animate(outKeys, { duration: kind === 'swap' ? F : Math.min(ms, B), easing: easeIo, fill: 'forwards' });
  out.onfinish = () => prev.remove();
  setTimeout(() => prev.remove(), ms + 200);
}
/** Элементы экрана появляются друг за другом (задержка из токена --stagger). */
function reveal(node) {
  Array.from(node.children).forEach((el, i) => { el.classList.add('reveal'); el.style.setProperty('--i', String(Math.min(i, 8))); });
  node.querySelectorAll('.rating > .row').forEach((el, i) => { el.classList.add('reveal'); el.style.setProperty('--i', String(Math.min(i + 2, 12))); }); // строки рейтинга каскадом
}
function show(...nodes) { render('col center', nodes); }
// Нижняя панель: Луна, Рейтинг, Созвездия, Награда, Профиль (id, значок, подпись, адрес).
const TABS = [['home', 'i-moon', 'Луна', '/home'], ['rating', 'i-trophy', 'Рейтинг', '/rating'], ['teams', 'i-const', 'Созвездия', '/teams'], ['reward', 'i-gift', 'Награда', '/reward'], ['profile', 'i-user', 'Профиль', '/profile']];
let rewardsWaiting = 0; // сколько наград ждёт: значок на вкладке «Награда»
let tabActive = null;
const tabBtns = TABS.map(([id, ic, label, path]) => h('button', { class: 'tab', type: 'button', 'data-tab': id, onclick: () => { if (id !== tabActive) nav(path); } }, icon(ic), label));
const tabInd = h('i', { class: 'tabbar__ind', 'aria-hidden': 'true' }); // бегунок под выбранной вкладкой
const tabs = h('nav', { class: 'tabbar tabbar--app is-off', 'aria-label': 'Разделы игры', inert: true }, tabBtns, tabInd);
document.body.append(tabs);
/** Подсветка вкладки и значок награды. Вкладки строятся один раз, поэтому бегунок и значок переходят плавно. */
function paintTabs(active) {
  const i = TABS.findIndex(t => t[0] === active);
  tabActive = active;
  tabBtns.forEach((b, k) => (k === i ? b.setAttribute('aria-current', 'page') : b.removeAttribute('aria-current')));
  tabInd.classList.toggle('is-still', tabs.classList.contains('is-off')); // пока панель скрыта, бегунок встаёт на место без перехода
  tabInd.style.setProperty('--i', String(Math.max(0, i)));
  const holder = tabBtns[3];
  let badge = holder.querySelector('.badge');
  if (rewardsWaiting > 0) {
    const text = String(rewardsWaiting);
    if (!badge) { badge = h('span', { class: 'badge is-new' }); holder.append(badge); }
    else if (badge.textContent !== text) { badge.classList.remove('is-new'); void badge.offsetWidth; badge.classList.add('is-new'); }
    badge.textContent = text; badge.setAttribute('aria-label', `Наград ждёт: ${rewardsWaiting}`);
  } else badge?.remove();
}
// Подсказки над нижней панелью («Профиль сохранён»)
const toastHost = h('div', { class: 'toasts', 'aria-live': 'polite' });
document.body.append(toastHost);
function toast(text, kind = 'success') {
  const t = h('div', { class: 'toast toast--' + kind, role: kind === 'error' ? 'alert' : 'status' },
    icon(kind === 'error' ? 'i-alert' : kind === 'info' ? 'i-info' : 'i-check'), h('div', { class: 'toast__body' }, h('strong', {}, text)));
  toastHost.append(t);
  setTimeout(() => { t.classList.add('is-leaving'); setTimeout(() => t.remove(), 260); }, 2600);
}
// Звёзды всплеска берёт из спрайта рядом с приложением (moon.js рассчитан на встроенный спрайт холста)
function sparks(n = 22) {
  if (!window.Luna?.burst || reduceMotion()) return;
  window.Luna.burst(root, n, {});
  root.querySelectorAll('.spark use').forEach(u => u.setAttribute('href', '/ds/icons.svg#i-star-f'));
}
/** Число, которое при смене плавно «докручивается» от показанного раньше значения (key — что именно показываем). */
function countNum(to, key) {
  const from = seenFrom(key, to);
  const el = h('span', { class: 'count-num' }, String(from));
  if (from === to || reduceMotion()) { el.textContent = String(to); return el; }
  const ms = tokenMs('--dur-lunar', 1400), delay = tokenMs('--dur-slow', 420);
  const t0 = performance.now() + delay;
  const step = (t) => { const k = Math.min(1, Math.max(0, (t - t0) / ms)); el.textContent = String(Math.round(from + (to - from) * (1 - (1 - k) ** 3))); if (k < 1) requestAnimationFrame(step); else el.classList.add('count-up'); };
  requestAnimationFrame(step);
  return el;
}
/** Луна плавно переходит от показанной раньше фазы к новой (по токенам --dur-lunar). */
function moonTween(host, from, to) {
  const path = host.querySelector('clipPath path');
  if (!path || !window.Luna?.phasePath || from === to || reduceMotion()) return;
  const ms = tokenMs('--dur-lunar', 1400), t0 = performance.now() + tokenMs('--dur-slow', 420);
  const step = (t) => {
    const k = Math.min(1, Math.max(0, (t - t0) / ms)), e = k < .5 ? 2 * k * k : 1 - (-2 * k + 2) ** 2 / 2;
    const { d, flip } = window.Luna.phasePath(from + (to - from) * e);
    path.setAttribute('d', d);
    if (flip) path.setAttribute('transform', 'translate(100 0) scale(-1 1)'); else path.removeAttribute('transform');
    if (k < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

// ── Маршруты ──
// У каждого экрана есть адрес после «#». Кнопки переходят только через nav(адрес): так «Назад» браузера, перезагрузка и журнал переходов (панели рамки)
// работают одинаково. kind: tab — вкладка нижней панели и gate — обязательный шаг (заменяют запись истории); page — обычный экран (новая запись).
// auth — нужен профиль; guest — только без профиля; keep — после перезагрузки страницы открывается тот же экран. Карта «кнопка → адрес»: docs/ROUTES.md.
const ROUTES = [
  { path: '/welcome', kind: 'gate', guest: true, group: 'Вход', title: 'Приветствие', open: () => welcome() },
  { path: '/nick', kind: 'page', guest: true, group: 'Вход', title: 'Ник и созвездие', open: () => nick() },
  { path: '/recover', kind: 'page', guest: true, group: 'Вход', title: 'Вход по коду', open: () => recover() },
  { path: '/rules', kind: 'page', group: 'Вход', title: 'Правила (после создания профиля)', open: () => rules() },
  { path: '/code', kind: 'gate', auth: true, group: 'Вход', title: 'Код восстановления (после входа)', open: () => codeScreen() },
  { path: '/team', kind: 'gate', auth: true, group: 'Вход', title: 'Обязательное созвездие', open: () => teamRequired() },
  { path: '/stamp/wait', kind: 'page', auth: true, group: 'Штамп', title: 'Жду бариста', open: () => waiting(true) },
  { path: '/stamp/done', kind: 'page', auth: true, group: 'Штамп', title: 'Штамп поставлен', open: () => stamped() },
  { path: '/home', kind: 'tab', auth: true, keep: true, group: 'Вкладки', title: 'Луна (главная)', open: () => home() },
  { path: '/rating', kind: 'tab', auth: true, keep: true, group: 'Вкладки', title: 'Рейтинг: сезон', open: () => rating('season') },
  { path: '/rating/week', kind: 'tab', auth: true, keep: true, group: 'Вкладки', title: 'Рейтинг: неделя', open: () => rating('week') },
  { path: '/teams', kind: 'tab', auth: true, keep: true, group: 'Вкладки', title: 'Созвездия', open: () => teams() },
  { path: '/reward', kind: 'tab', auth: true, keep: true, group: 'Вкладки', title: 'Награда', open: () => rewardTab() },
  { path: '/profile', kind: 'tab', auth: true, keep: true, group: 'Вкладки', title: 'Профиль', open: () => profile() },
  { path: '/reward/rules', kind: 'page', auth: true, keep: true, group: 'Награда', title: 'Правила (из «Награды»)', open: () => rules(goto('/reward')) },
  { path: '/reward/:id', kind: 'page', auth: true, keep: true, group: 'Награда', title: 'Показать код бариста', open: (id) => rewardShow(/^\d+$/.test(id) ? Number(id) : id) },
  { path: '/season', kind: 'page', auth: true, keep: true, group: 'Сезон', title: 'Итоги сезона', open: () => seasonResult() },
  { path: '/profile/edit', kind: 'page', auth: true, keep: true, group: 'Профиль', title: 'Изменить профиль', open: () => editProfile() },
  { path: '/profile/badges', kind: 'page', auth: true, keep: true, group: 'Профиль', title: 'Значки и зал славы', open: () => badgesScreen() },
  { path: '/profile/rules', kind: 'page', auth: true, keep: true, group: 'Профиль', title: 'Правила (из «Профиля»)', open: () => rules(goto('/profile')) },
  { path: '/profile/about', kind: 'page', auth: true, keep: true, group: 'Профиль', title: 'О данных', open: () => about() },
  { path: '/profile/code', kind: 'page', auth: true, keep: true, group: 'Профиль', title: 'Выпустить новый код?', open: () => newCode() },
  { path: '/profile/code/show', kind: 'page', auth: true, group: 'Профиль', title: 'Новый код', open: () => codeScreen(undefined, goto('/profile')) },
  { path: '/profile/delete', kind: 'page', auth: true, keep: true, group: 'Профиль', title: 'Удалить профиль?', open: () => confirmDelete() },
];
let current = null; // адрес открытого экрана
const navLog = []; // последние переходы: { by — что нажали, from, to, how } (смотрят панели рамки)
function match(path) {
  const b = String(path).split('/');
  for (const r of ROUTES) {
    const a = r.path.split('/');
    if (a.length !== b.length) continue;
    const args = [];
    try { if (a.every((s, i) => (s[0] === ':' ? b[i] !== '' && args.push(decodeURIComponent(b[i])) : s === b[i]))) return { r, args }; } catch { /* плохой адрес */ }
  }
  return null;
}
/** Показать экран по адресу, историю браузера не трогает. false — такого адреса нет. */
function open(path, force = false) {
  const m = match(path);
  if (!m) return false;
  const has = !!store.get(TOKEN_KEY);
  if (!force && m.r.auth && !has) { nav('/welcome', { replace: true }); return true; }
  if (!force && m.r.guest && has) { nav('/home', { replace: true }); return true; }
  current = path; m.r.open(...m.args);
  return true;
}
/** Перейти на экран: новая запись истории (page) или замена текущей (tab, gate, replace). Возврат на экран, с которого пришли, — это «Назад» браузера. */
function nav(path, { replace = false, force = false, silent = false } = {}) { // force — без проверок профиля, silent — только адрес, без показа (для панелей рамки)
  const m = match(path);
  if (!m) return nav('/home', { replace: true });
  let by = ''; try { by = (window.event?.target?.closest?.('button, a')?.textContent ?? '').trim().slice(0, 40); } catch { /* журнал не обязателен */ }
  const st = history.state || {};
  const back = path !== current && !replace && !force && st.prev === path;
  navLog.push({ by, from: current, to: path, how: back ? 'назад' : replace || m.r.kind !== 'page' ? 'замена' : 'вперёд' });
  if (navLog.length > 30) navLog.shift();
  if (back) { navKind = 'back'; return history.back(); } // popstate покажет экран заново
  if (path !== current) {
    try {
      if (replace || m.r.kind !== 'page') history.replaceState({ prev: st.prev ?? null }, '', '#' + path);
      else history.pushState({ prev: current }, '', '#' + path);
    } catch { /* без истории экран всё равно открывается */ }
  }
  if (silent) { current = path; return true; }
  navKind = kindFor(path, m);
  return open(path, force);
}
const tabIndex = (path) => TABS.findIndex(t => path === t[3] || String(path).startsWith(t[3] + '/'));
/** Как двигается экран: вкладка — в сторону вкладки, обычный экран — вперёд, возврат — назад, шаг входа — подъём; та же вкладка — смена на месте. */
function kindFor(path, m) {
  const from = current ? match(current) : null;
  if (!from) return 'rise';
  if (m.r.kind === 'tab') {
    if (from.r.kind === 'tab') { const a = tabIndex(current), b = tabIndex(path); return a === b ? 'swap' : b > a ? 'tab-r' : 'tab-l'; }
    return from.r.kind === 'page' ? 'back' : 'rise';
  }
  return m.r.kind === 'page' ? 'forward' : 'rise';
}
const goto = (path, opts) => () => nav(path, opts); // для onclick
const goBack = (fallback) => nav(history.state?.prev || fallback); // «Назад»: на экран, откуда пришли
const retry = () => open(current); // «Повторить»: тот же экран ещё раз
window.addEventListener('popstate', () => { navKind = 'back'; if (!open(location.hash.slice(1))) start(); });
function showTab(active, cls, ...nodes) {
  paintTabs(active); // вкладка подсвечивается сразу, не дожидаясь ответа сервера
  render(cls, nodes, true);
}
// Аватар строит наш moon.js по номеру, пользовательского текста в нём нет.
const avatar = (i, size) => { const s = h('span'); s.innerHTML = window.Luna ? window.Luna.avatarHTML(Number(i) | 0, size) : ''; return s.firstElementChild ?? s; };
const every = (fn, ms) => { fn(); timers.push(setInterval(fn, ms)); };

// ── Сеть ──
async function api(method, path, body) {
  const token = store.get(TOKEN_KEY);
  if (FRAMED) { // «живая игра» рамки (phone-live.js): панель отвечает вместо сервера; null — режим другой, идёт обычный запрос
    try { const hook = window.parent.__lunaLiveApi; const live = hook && await hook(method, path, body, token); if (live) return live; } catch { /* без панели — обычная сеть */ }
  }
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
  'tag-off': 'Метка сейчас недоступна. Скажи бариста.',
  'tag-check-not-configured': 'Метка пока не подключена. Скажи бариста.',
  'bad-nick': 'Ник: 3–16 знаков, буквы, цифры, пробел или дефис.',
  'nick-taken': 'Этот ник занят. Выбери другой.',
  'nick-reserved': 'Этот ник нельзя использовать. Выбери другой.',
  'nick-rude': 'Этот ник не подходит. Выбери другой.',
  'bad-code': 'Код не подошёл. Проверь, нет ли опечатки: в коде нет нулей и похожих букв.',
  'recovery-not-configured': 'Восстановление пока не подключено. Скажи бариста.',
  'not-pending': 'Заявки уже нет.',
  'nick-limit': 'Ник уже менялся в этом сезоне. Следующая смена будет в новом сезоне.',
  'bad-avatar': 'Такого значка нет. Выбери из списка.',
  'bad-team': 'Такого созвездия нет. Выбери из списка.',
  'team-required': 'Выбери созвездие, чтобы продолжить.',
  'team-locked': 'Созвездие уже не сменить в этом сезоне.',
  'team-limit': 'В этом сезоне созвездие уже менялось.',
  unauthorized: 'Профиль не найден. Создай новый.',
};
const errText = (r) => ERRORS[r.json.error] ?? 'Что-то пошло не так. Попробуй ещё раз.';

// ── Созвездия (SPEC 14.8в) ──
const TEAM_NAMES = { 1: 'Орион', 2: 'Лира', 3: 'Лебедь', 4: 'Дракон' };
const TEAM_ART = {}; // рисунки созвездий (список фигур) или нет записи
const TEAM_COLOR = { 1: 'var(--team-orion)', 2: 'var(--team-lyra)', 3: 'var(--team-cygnus)', 4: 'var(--team-draco)' };
/** Названия созвездий задаёт владелец: подтягиваем с сервера (без входа), при ошибке остаются прежние. */
async function loadTeamNames() {
  const r = await api('GET', '/team-names');
  if (r.status === 200) for (const t of r.json.teams) { TEAM_NAMES[t.id] = t.name; TEAM_ART[t.id] = t.art ?? null; }
}
/** Ряд кнопок выбора созвездия; get() — выбранное (или null), `locked` — все кнопки недоступны, onPick — после выбора. */
function teamPicker(current, locked = false, onPick = () => {}) {
  let chosen = current ?? null;
  const row = h('div', { class: 'chips', role: 'group', 'aria-label': 'Созвездие' });
  for (const id of [1, 2, 3, 4]) {
    row.append(h('button', { class: 'chip chip--select', type: 'button', style: `--chip-c:${TEAM_COLOR[id]}`, 'aria-pressed': String(id === chosen), disabled: locked,
      onclick: () => { chosen = id; row.querySelectorAll('button').forEach((b, k) => b.setAttribute('aria-pressed', String(k + 1 === chosen))); onPick(chosen); } },
      h('span', { class: 'chip__dot' }), TEAM_NAMES[id]));
  }
  return { node: row, get: () => chosen };
}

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
  if (location.pathname === '/t' || location.search) history.replaceState(null, '', '/' + location.hash); // ссылка не остаётся в адресе (экран после «#» остаётся)
}
const dropTag = () => { tag = null; store.del(TAG_KEY, sessionStorage); };

const fmtLeft = (ms) => { const s = Math.max(0, Math.ceil(ms / 1000)); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`; };
const fmtTime = (ms) => new Date(ms).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });

// ── Экраны ──
function screenMessage(title, text, ...actions) {
  show(moon(0.25, 96), h('h1', { class: 't-h1' }, title), h('p', { class: 't-body t-muted t-balance' }, text),
    h('div', { class: 'stack' }, actions));
  routed = false; // сообщение без своего адреса: адрес остаётся от экрана, из которого оно пришло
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
    btn('Начать', goto('/nick')),
    h('button', { class: 'link', type: 'button', onclick: goto('/recover') }, 'Уже играл? Введи код'),
  );
}

function nick(error = '') {
  const input = h('input', { class: 'input', id: 'nick', maxlength: '16', autocomplete: 'off', autocapitalize: 'words', placeholder: 'Например, Звёздочка', 'aria-describedby': 'nick-hint' });
  const hint = h('span', { class: 'field__hint', id: 'nick-hint' }, error || '3–16 знаков: буквы, цифры, пробел, дефис');
  const field = h('div', { class: 'field' + (error ? ' is-error' : '') }, h('label', { class: 'field__label', for: 'nick' }, 'Твой ник'), input, hint);
  const pickTeam = teamPicker(null, false, () => { go.disabled = false; });
  const go = btn('Создать профиль', async () => {
    go.setAttribute('aria-busy', 'true');
    const r = await api('POST', '/join', { nick: input.value, team: pickTeam.get() });
    go.removeAttribute('aria-busy');
    if (r.status !== 201) return nick(errText(r));
    store.set(TOKEN_KEY, r.json.token);
    if (r.json.recoveryCode) store.set(CODE_KEY, r.json.recoveryCode, sessionStorage);
    nav('/rules', { replace: true });
  });
  show(
    h('h1', { class: 't-h1' }, 'Как тебя зовут в игре?'),
    h('p', { class: 't-small t-muted t-balance' }, 'Ник видят другие игроки. Настоящее имя лучше не использовать. Мы храним ник, дни визитов и счёт.'),
    h('div', { class: 'stack' }, field,
      h('div', { class: 'field' }, h('span', { class: 'field__label' }, 'Созвездие'), pickTeam.node, h('span', { class: 'field__hint' }, 'Обязательно: без созвездия профиль не создаётся. Сменить потом можно раз в сезон и только в первой половине.')), go),
    h('button', { class: 'link', type: 'button', onclick: goto('/recover') }, 'Уже играл? Введи код'),
  );
  go.disabled = true;
  input.focus();
}

// Правила одним экраном и заметка про ник (SPEC 1, шаг 3).
function rules(after = () => (store.get(CODE_KEY, sessionStorage) ? nav('/code', { replace: true }) : start())) {
  show(
    h('h1', { class: 't-h1' }, 'Как играть'),
    h('ul', { class: 'rules t-body t-balance' },
      h('li', {}, 'Платишь за заказ и прикладываешь телефон к метке на стойке.'),
      h('li', {}, 'Бариста подтверждает, и на карте появляется штамп. Между штампами проходит 30 минут.'),
      h('li', {}, 'День, в который был штамп, считается визитом. Визиты открывают фазы Луны и звёзды.'),
      h('li', {}, 'Набрал 8 штампов на карте: награда появится сама, покажи её код бариста. Она действует 30 дней.')),
    h('div', { class: 'banner banner--info', role: 'note' }, 'Не используй настоящее имя: ник виден другим игрокам и может попасть в пост группы ВК, если ты сам это включишь.'),
    btn('Понятно', after),
  );
}

// Код восстановления: показан один раз, гость подтверждает, что сохранил (4 последних символа).
function codeScreen(code = store.get(CODE_KEY, sessionStorage), after = start) {
  if (!code) return after();
  const tail = code.replace(/\s/g, '').slice(-4);
  const input = h('input', { class: 'input code-in', id: 'tail', maxlength: '4', autocomplete: 'off', autocapitalize: 'characters', 'aria-label': 'Последние 4 символа кода' });
  const go = btn('Я сохранил код', () => { store.del(CODE_KEY, sessionStorage); after(); });
  go.disabled = true;
  input.addEventListener('input', () => { go.disabled = input.value.trim().toUpperCase() !== tail; });
  show(
    h('h1', { class: 't-h2 nick-big' }, 'Твой код восстановления'),
    h('p', { class: 'code-big', 'aria-label': 'Код восстановления' }, code),
    h('p', { class: 't-small t-muted t-balance' }, 'Код нужен, чтобы перенести прогресс на другой телефон. Без него при очистке браузера прогресс потеряется. Запиши его или сделай снимок экрана: потом показать этот код нельзя, можно только выпустить новый.'),
    h('div', { class: 'field' }, h('label', { class: 'field__label', for: 'tail' }, 'Введи последние 4 символа, чтобы подтвердить'), input),
    go,
  );
}

// «Уже играл?»: ввод кода, новый секрет и новый код.
function recover(error = '') {
  const input = h('input', { class: 'input code-in', id: 'code', autocomplete: 'off', autocapitalize: 'characters', maxlength: '14', 'aria-label': 'Код восстановления', 'aria-invalid': error ? 'true' : false });
  const hint = h('span', { class: 'field__hint' }, error || '12 символов, например K7Q2 M9XA T4WE');
  const go = btn('Войти', async () => {
    go.setAttribute('aria-busy', 'true');
    const r = await api('POST', '/recover', { code: input.value });
    go.removeAttribute('aria-busy');
    if (r.status !== 200) return recover(errText(r));
    store.set(TOKEN_KEY, r.json.token);
    store.set(CODE_KEY, r.json.recoveryCode, sessionStorage);
    nav('/code', { replace: true });
  });
  show(
    h('h1', { class: 't-h1' }, 'Уже играл?'),
    h('p', { class: 't-small t-muted t-balance' }, 'Введи код восстановления, и прогресс вернётся на этот телефон. После входа выдадим новый код, а старый перестанет работать.'),
    h('div', { class: 'stack' }, h('div', { class: 'field' + (error ? ' is-error' : '') }, h('label', { class: 'field__label', for: 'code' }, 'Код'), input, hint), go,
      btn('Назад', goto('/welcome'), 'btn btn--ghost btn--lg btn--block')),
  );
  input.focus();
}

function newCode() {
  show(
    h('h1', { class: 't-h1' }, 'Выпустить новый код?'),
    h('p', { class: 't-body t-muted t-balance' }, 'Прежний код перестанет работать. Новый покажем один раз.'),
    h('div', { class: 'stack' },
      btn('Выпустить', async () => {
        const r = await api('POST', '/recovery-code');
        if (r.status !== 200) return screenMessage('Не получилось', errText(r), btn('Назад', goto('/profile')));
        store.set(CODE_KEY, r.json.recoveryCode, sessionStorage);
        nav('/profile/code/show', { replace: true });
      }),
      btn('Отмена', goto('/profile'), 'btn btn--ghost btn--lg btn--block')),
  );
}

function about() {
  show(
    h('h1', { class: 't-h1' }, 'О данных'),
    h('div', { class: 'stack t-body t-balance' },
      h('p', {}, 'Игра не просит имя, телефон и почту. Мы храним твой ник, дни визитов и счёт.'),
      h('p', {}, 'Ник виден другим игрокам. В пост группы ВК он попадёт, только если ты сам это включишь. Не используй настоящее имя.'),
      h('p', {}, 'Код восстановления нужен, чтобы перенести прогресс на другой телефон. Без него прогресс при очистке браузера потеряется.')),
    btn('Назад', goto('/profile'), 'btn btn--ghost btn--lg btn--block'),
  );
}

// Касание метки: проверка окна, заявка, ожидание.
async function touch() {
  show(loader(), h('p', { class: 't-body t-muted' }, 'Проверяю метку…'));
  const r = await api('POST', '/stamp-request', tag);
  if (r.status !== 200 && r.status !== 201) {
    if (r.json.error !== 'offline') dropTag(); // ссылка сгорела или негодна; без сети её можно повторить
    if (r.status === 401) return nav('/welcome', { replace: true });
    return screenMessage('Не получилось', errText(r), btn('Понятно', goto('/home', { replace: true })));
  }
  dropTag();
  nav('/stamp/wait', { replace: true });
}

// strict: экран открыт по адресу (перезагрузка, «Назад»), заявки уже может не быть: тогда на главную.
function waiting(strict = false) {
  const left = h('span', { class: 'timer' });
  let first = strict;
  show(
    h('div', { class: 'moon-wrap' }, h('span', { class: 'orbit', 'aria-hidden': 'true' }), moon(0.25, 120)),
    h('h1', { class: 't-h1' }, 'Жду бариста'),
    h('p', { class: 't-body t-muted t-balance' }, 'Бариста увидит твой ник и подтвердит штамп. Покажи, что ты на месте.'),
    h('p', { class: 't-small t-muted' }, 'Заявка действует ещё ', left),
    btn('Назад', goto('/home'), 'btn btn--ghost btn--lg btn--block'),
    btn('Отменить заявку', async () => { await api('DELETE', '/request'); nav('/home'); toast('Заявка отменена', 'info'); }, 'btn btn--ghost btn--lg btn--block'),
  );
  every(async () => {
    const r = await api('GET', '/request');
    if (r.status === 401) return nav('/welcome', { replace: true });
    const q = r.json.request;
    const wasFirst = first; first = false;
    if (!q) return wasFirst && r.status === 200 ? nav('/home', { replace: true }) : undefined;
    left.textContent = fmtLeft(q.expiresAt - Date.now());
    if (q.status === 'confirmed') return nav('/stamp/done', { replace: true });
    if (q.status === 'rejected') return screenMessage('Бариста не подтвердил штамп', 'Если это ошибка, подойди к бариста.', btn('Понятно', goto('/home', { replace: true })));
    if (q.status === 'cancelled') return nav('/home', { replace: true });
    if (q.status === 'expired') {
      return screenMessage('Время вышло', 'Приложи телефон к метке снова.', btn('Понятно', goto('/home', { replace: true })));
    }
  }, POLL_MS);
}

async function stamped() {
  const r = await api('GET', '/me');
  const news = r.status === 200 ? phaseNews(r.json) : null;
  if (news) return show(...phaseNodes(r.json, news, false, goto('/home')));
  show(
    moon(phaseP(r.json.phase), 140),
    h('h1', { class: 't-h1' }, 'Штамп поставлен!'),
    h('p', { class: 't-script' }, 'до встречи в Луне Кофе'),
    btn('Отлично', goto('/home')),
  );
  setTimeout(() => sparks(22), tokenMs('--dur-base', 220));
}

const phaseP = (n) => (n ?? 0) / 16; // 8 фаз: от новолуния (0) до полнолуния (0.5)
const PHASE_NAMES = ['', 'новолуние', 'молодая', 'серп', 'первая четверть', 'растущая', 'прибывающая', 'почти полная', 'полнолуние']; // SPEC 3
const PHASE_KEY = 'luna.phase.seen'; // последняя показанная фаза и звёзды на этом телефоне: {nick, phase, stars}
const phaseText = (n) => 'Фаза ' + n + ' из 8 · ' + PHASE_NAMES[n];
/** Новая фаза с прошлого показа или null (SPEC 3, «Смена фазы»). Первое открытие, новый сезон (фаза стала меньше) и пауза между сезонами: тихо. */
function phaseNews(me) {
  let saved = null; try { saved = JSON.parse(store.get(PHASE_KEY)); } catch { /* нет записи */ }
  const to = me.phase ?? 0, prev = saved && saved.nick === me.nick ? Number(saved.phase) : null;
  store.set(PHASE_KEY, JSON.stringify({ nick: me.nick, phase: to, stars: me.stars ?? 0 }));
  return prev !== null && to > prev && me.seasonState === 'running' ? { from: prev, to, stars: Math.max(0, (me.stars ?? 0) - Number(saved.stars ?? 0)) } : null;
}
/** Событие «новая фаза»: волны, вспышка луны, плашка с названием. away — гость узнал о ней позже, при открытии игры. */
function phaseNodes(me, n, away, onDone) {
  const chips = h('div', { class: 'chips reveal', style: '--i:3;justify-content:center' },
    n.stars > 0 && h('span', { class: 'chip' }, icon('i-star', 'ic--sm'), '+' + starsText(n.stars)),
    !away && h('span', { class: 'chip' }, icon('i-cup', 'ic--sm'), '+1 штамп'));
  setTimeout(() => sparks(22), tokenMs('--dur-base', 220));
  return [
    h('div', { class: 'moon-wrap moon-wrap--new' }, [0, 1, 2].map(i => h('span', { class: 'wave', style: '--i:' + i })), moon(phaseP(n.to), 140, phaseP(n.from))),
    away ? h('p', { class: 'phase-pill', role: 'status' }, icon('i-moon', 'ic--sm'), 'Новая фаза: ' + PHASE_NAMES[n.to]) : h('h1', { class: 't-h1 reveal', style: '--i:1' }, 'Новая фаза!'),
    away ? h('h1', { class: 't-h1 reveal', style: '--i:1' }, 'Фаза ' + n.to + ' из 8') : h('p', { class: 'phase-pill', role: 'status' }, icon('i-moon', 'ic--sm'), phaseText(n.to)),
    h('p', { class: 't-script reveal', style: '--i:2' }, away ? 'пока тебя не было, бариста подтвердил визит' : (me.visits ?? 0) + '-й визит засчитан'),
    chips,
    btn(away ? 'Смотреть' : 'Отлично', onDone),
  ];
}

const SEASON = {
  none: 'Сезон ещё не начался. Штампы пока не ставятся.',
  paused: 'Сезон на паузе. Штампы пока не ставятся.',
  between: 'Между сезонами штамп ставится, а визиты и звёзды вернутся с новым сезоном.',
};

const BLOCKED = 'Для этого профиля рейтинг и награды отключены. Если это ошибка, подойди к бариста.';

// ── Награда: талон с кодом на 30 дней (SPEC 4, 14.8а) ──
const DAY_MS = 86_400_000;
const REWARD_POLL_MS = 5000;
const fmtDate = (ms) => new Date(ms).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long' });
const daysLeft = (ms) => Math.max(0, Math.ceil((ms - Date.now()) / DAY_MS));
const REWARD_CAP = { card: 'Награда за карту штампов', 'full-moon': 'Приз полнолуния', place: 'Награда за место в рейтинге' };
const REWARD_OUTCOME = {
  issued: ['Награда выдана', 'Приятного кофе! Награда выдана один раз.'],
  expired: ['Срок награды вышел', 'Награда действовала 30 дней и закончилась. Если это ошибка, подойди к бариста.'],
  cancelled: ['Награда отменена', 'Если это ошибка, подойди к бариста.'],
};
const CLOSED_TEXT = {
  issued: (w) => `Выдана ${fmtDate(w.issuedAt)}, ${fmtTime(w.issuedAt)}`,
  expired: () => 'Срок вышел',
  cancelled: () => 'Отменена',
};
const cardStamps = (n, who = '') => { // штампы, которых гость ещё не видел, ставятся с анимацией
  const was = who ? Math.min(seenFrom('stamps:' + who, n), n) : n;
  return h('div', { class: 'stamps', role: 'img', 'aria-label': `Штампов на карте: ${n} из 8` },
    Array.from({ length: 8 }, (_, i) => h('div', { class: 'stamp' + (i < n ? ' is-full' : '') + (i >= was && i < n ? ' is-new' : '') }, icon('i-cup'))));
};
const validUntil = (w) => `Действует до ${fmtDate(w.expiresAt)} · осталось ${daysLeft(w.expiresAt)} дн.`;
const rewardHowto = () => h('div', { class: 'card stack' },
  h('p', { class: 't-small' }, 'Награду выдаёт бариста вместе с покупкой, приходить можно в любой день до конца срока. Если сегодня награды закончились, бариста попросит прийти завтра: код сохранится. Штампы не сгорают при смене сезона.'),
  h('button', { class: 'link', type: 'button', onclick: goto('/reward/rules') }, 'Как это работает'));

async function rewardTab() {
  showTab('reward', 'col', loader());
  const [r, m] = await Promise.all([api('GET', '/rewards'), api('GET', '/me')]);
  if (r.status === 401 || m.status === 401) { store.del(TOKEN_KEY); return nav('/welcome', { replace: true }); }
  const bad = r.status !== 200 ? r : m.status !== 200 ? m : null;
  if (bad) return showTab('reward', 'col', h('h1', { class: 't-h2' }, 'Награда'), h('p', { class: 't-body t-muted' }, errText(bad)), btn('Повторить', retry));
  const me = m.json, { waiting, closed } = r.json;
  rewardsWaiting = waiting.length;
  const left = 8 - me.cardStamps;
  showTab('reward', 'col',
    h('h1', { class: 't-h2' }, 'Награда'),
    me.blocked && h('div', { class: 'banner banner--warning', role: 'status' }, BLOCKED),
    ...waiting.map(w => h('div', { class: 'card card--glow reward' },
      icon('i-gift', 'ic--lg'),
      h('p', { class: 't-cap' }, REWARD_CAP[w.kind] ?? w.kindName),
      h('div', { class: 'reward__code', 'aria-label': 'Код награды' }, fmtCode(w.code)),
      h('h2', { class: 't-h2' }, w.text),
      h('p', { class: 't-small' }, validUntil(w)),
      btn('Показать код бариста', goto(`/reward/${w.id}`)))),
    waiting.length === 0 && h('div', { class: 'card' }, h('p', { class: 't-small t-muted' }, 'Наград, которые ждут, пока нет.')),
    h('div', { class: 'card stack' }, h('p', { class: 't-cap' }, 'Карта штампов'), cardStamps(me.cardStamps, me.nick),
      h('p', { class: 't-small' }, left === 1 ? '7 из 8 штампов. Ещё один, и награда появится сама' : `${me.cardStamps} из 8 штампов`),
      h('div', { class: 'progress', style: 'width:100%' }, h('i', { style: '--w:0%', 'data-w': `${Math.round(me.cardStamps / 8 * 100)}%` }))),
    closed.length > 0 && h('div', { class: 'card' }, h('p', { class: 't-cap' }, 'Прошлые награды'),
      closed.map(w => h('div', { class: 'reward-closed' }, h('span', {}, w.text), h('span', { class: 't-small t-muted' }, CLOSED_TEXT[w.status](w))))),
    rewardHowto(),
  );
  const snap = JSON.stringify([waiting, closed, me.cardStamps, me.blocked]);
  timers.push(setInterval(async () => {
    const [a, b] = await Promise.all([api('GET', '/rewards'), api('GET', '/me')]);
    if (a.status === 200 && b.status === 200 && JSON.stringify([a.json.waiting, a.json.closed, b.json.cardStamps, b.json.blocked]) !== snap) open('/reward');
  }, REWARD_POLL_MS));
}

// Экран «покажи бариста»: ник, код, срок. Итог (выдана, срок вышел, отменена) гость видит сам, список обновляется раз в 5 секунд.
async function rewardShow(id) {
  const [r, m] = await Promise.all([api('GET', '/rewards'), api('GET', '/me')]);
  if (r.status !== 200 || m.status !== 200) return nav('/reward', { replace: true });
  const w = r.json.waiting.find(x => x.id === id);
  if (!w) { const c = r.json.closed.find(x => x.id === id); return c ? rewardOutcome(c.status) : nav('/reward', { replace: true }); }
  const me = m.json;
  const offline = h('div', { class: 'banner banner--offline', role: 'status', style: 'display:none' }, icon('i-wifi-off'), 'Нет связи. Показываю последние данные');
  render('col', [
    h('div', { class: 'who' }, h('button', { class: 'btn btn--ghost btn--icon', type: 'button', 'aria-label': 'Назад', onclick: goto('/reward') }, icon('i-chev', 'ic--flip')), h('h1', { class: 't-h3' }, 'Награда')),
    offline,
    h('div', { class: 'card card--glow reward' }, avatar(me.avatar, 'lg'), h('strong', { class: 't-h3 nick-big' }, me.nick),
      h('p', { class: 't-cap' }, 'Покажи бариста'),
      h('div', { class: 'reward__code', 'aria-label': 'Код награды' }, fmtCode(w.code)),
      h('p', { class: 't-small t-balance' }, h('strong', {}, 'Награда: '), w.text),
      h('p', { class: 't-small' }, validUntil(w)),
      h('p', { class: 't-small' }, 'Бариста введёт код на своём телефоне. Вводить PIN на этом экране не нужно.')),
    h('div', { class: 'card' }, h('p', { class: 't-small' }, 'Приходить можно в любой день до конца срока. Если сегодня награды закончились, бариста попросит прийти завтра: код сохранится.')),
  ]);
  timers.push(setInterval(async () => {
    const a = await api('GET', '/rewards');
    offline.style.display = a.status === 0 ? '' : 'none';
    if (a.status === 401) { store.del(TOKEN_KEY); return nav('/welcome', { replace: true }); }
    if (a.status !== 200 || a.json.waiting.some(x => x.id === id)) return;
    const c = a.json.closed.find(x => x.id === id);
    c ? rewardOutcome(c.status) : nav('/reward', { replace: true });
  }, REWARD_POLL_MS));
}

function rewardOutcome(status) {
  const [title, text] = REWARD_OUTCOME[status] ?? REWARD_OUTCOME.cancelled;
  screenMessage(title, text, btn('К моей Луне', goto('/home')));
}
const NICK_RESET = 'Твой ник не подошёл. Выбери новый.';

// ── Итоги сезона, значки и зал славы (SPEC 14.8б) ──
const REWARD_CAP_PLACE = 'Награда за место';
const badgeText = (b) => (b.kind === 'winner' ? `Победитель · ${b.place} место · сезон ${b.seasonId}` : b.kind === 'team' ? `Победившее созвездие · ${TEAM_NAMES[b.place] ?? ''} · сезон ${b.seasonId}` : `Полнолуние · сезон ${b.seasonId}`);
const badgeIcon = (b) => (b.kind === 'winner' ? 'i-trophy' : b.kind === 'team' ? 'i-const' : 'i-moon');
const starsText = (n) => { const a = n % 100, b = n % 10; return `${n} ${a > 10 && a < 20 ? 'звёзд' : b === 1 ? 'звезда' : b > 1 && b < 5 ? 'звезды' : 'звёзд'}`; };

async function seasonResult() {
  const back = () => goBack('/home'); // на экран, откуда пришли (главная или рейтинг)
  show(loader());
  const r = await api('GET', '/season-result');
  if (r.status === 401) { store.del(TOKEN_KEY); return nav('/welcome', { replace: true }); }
  if (r.status !== 200) return screenMessage('Нет связи', errText(r), btn('Повторить', retry), btn('Назад', back, 'btn btn--ghost btn--lg btn--block'));
  const d = r.json;
  const head = (title) => h('div', { class: 'who' }, h('button', { class: 'btn btn--ghost btn--icon', type: 'button', 'aria-label': 'Назад', onclick: back }, icon('i-chev', 'ic--flip')), h('h1', { class: 't-h3' }, title));
  if (!d.season) return render('col', [head('Итоги сезона'), h('div', { class: 'card' }, h('p', { class: 't-small t-muted' }, 'Закрытых сезонов пока нет. Итоги появятся, когда закончится первый сезон.'))]);
  render('col', [
    head(`Итоги сезона ${d.season.id}`),
    h('div', { class: 'card card--glow', style: 'text-align:center;display:grid;gap:var(--sp-2);justify-items:center' },
      moon(0.5, 96),
      d.me ? h('p', { class: 't-script' }, `ты на ${d.me.place} месте из ${d.total}`) : h('p', { class: 't-script' }, 'В этом сезоне у тебя не было звёзд'),
      d.me
        ? h('div', { class: 'chips' }, h('span', { class: 'chip' }, icon('i-star', 'ic--sm'), starsText(d.me.stars)), h('span', { class: 'chip' }, icon('i-moon', 'ic--sm'), `${d.me.visits} визитов`))
        : h('p', { class: 't-small t-muted t-balance' }, 'Новый сезон скоро начнётся. Штампы на карте сохранились')),
    d.team && h('div', { class: 'card stack' }, h('strong', {}, 'Созвездие-победитель'),
      h('div', { class: 'winner', style: `--chip-c:${TEAM_COLOR[d.team.winner.id]}` },
        TEAM_ART[d.team.winner.id] ? TeamArt.node(TEAM_ART[d.team.winner.id], 'team-art--lg') : icon('i-const'),
        h('strong', { class: 't-h3' }, d.team.winner.name),
        d.team.mine && h('span', { class: 't-small' }, d.team.mine.id === d.team.winner.id ? `Твоё созвездие ${d.team.mine.name} победило` : `Твоё созвездие ${d.team.mine.name} заняло ${d.team.mine.place} место`)),
      d.team.bonus > 0 && h('p', { class: 't-small' }, icon('i-star', 'ic--sm'), ` Бонус созвездия: +${d.team.bonus} ★ в следующем сезоне. Значок «Победившее созвездие» уже в профиле`),
      d.team.needVisits > 0 && h('p', { class: 't-small t-muted' }, `Нужно ${d.team.needVisits} визита в созвездии, чтобы получить значок и бонус`)),
    d.reward && h('div', { class: 'card card--glow stack' },
      h('strong', {}, REWARD_CAP_PLACE),
      h('p', { class: 't-small' }, `${d.reward.text} · ${validUntil(d.reward)}`),
      h('button', { class: 'btn btn--primary btn--block', type: 'button', onclick: goto('/reward') }, icon('i-gift'), 'Награда за место: показать код')),
    h('div', { class: 'card' }, h('strong', {}, 'Победители рейтинга'),
      d.winners.length ? h('div', { class: 'rating' }, d.winners.map(w => ratingRow({ ...w, me: false }))) : h('p', { class: 't-small t-muted' }, 'Победителей нет')),
    btn('К моей Луне', goto('/home')),
  ]);
}

async function badgesScreen() {
  show(loader());
  const r = await api('GET', '/season-result');
  if (r.status === 401) { store.del(TOKEN_KEY); return nav('/welcome', { replace: true }); }
  if (r.status !== 200) return screenMessage('Нет связи', errText(r), btn('Повторить', retry), btn('Назад', goto('/profile'), 'btn btn--ghost btn--lg btn--block'));
  const { badges, hall } = r.json;
  render('col', [
    h('div', { class: 'who' }, h('button', { class: 'btn btn--ghost btn--icon', type: 'button', 'aria-label': 'Назад', onclick: goto('/profile') }, icon('i-chev', 'ic--flip')), h('h1', { class: 't-h3' }, 'Значки и зал славы')),
    h('div', { class: 'card' }, h('strong', {}, 'Значки'),
      badges.length ? h('div', { class: 'chips', style: 'margin-top:var(--sp-3)' }, badges.map(b => h('span', { class: 'chip' }, icon(badgeIcon(b), 'ic--sm'), badgeText(b))))
        : h('p', { class: 't-small t-muted', style: 'margin-top:var(--sp-2)' }, 'Значков пока нет. Они приходят за полнолуние, за победу в рейтинге и за победу твоего созвездия (нужно 3 визита в нём).')),
    h('div', { class: 'card' }, h('strong', {}, 'Зал славы'),
      hall.length ? h('div', { class: 'stack', style: 'margin-top:var(--sp-2)' }, hall.map(x => h('div', { class: 't-small' }, `Сезон ${x.seasonId}: ${x.place} место из ${x.total}, ${starsText(x.stars)}`)))
        : h('p', { class: 't-small t-muted', style: 'margin-top:var(--sp-2)' }, 'Здесь появятся итоги сезонов, в которых ты набрал звёзды.')),
  ]);
}

async function home() {
  show(loader());
  const r = await api('GET', '/me');
  if (r.status === 401) { store.del(TOKEN_KEY); return nav('/welcome', { replace: true }); }
  if (r.status !== 200) return screenMessage('Нет связи', errText(r), btn('Повторить', retry));
  const me = r.json;
  rewardsWaiting = me.rewardsWaiting ?? 0;
  const stamps = cardStamps(me.cardStamps, me.nick);
  const news = phaseNews(me);
  if (news) return showTab('home', 'col center', ...phaseNodes(me, news, true, () => home()));
  const lastPhase = seenFrom('phase:' + me.nick, me.phase ?? 0);
  // Между сезонами показываем итоги последнего закрытого сезона
  const done = me.seasonState === 'between' ? await api('GET', '/season-result') : null;
  const last = done?.status === 200 ? done.json.season : null;
  showTab('home', 'col center',
    moon(phaseP(me.phase), 140, phaseP(lastPhase)),
    h('h1', { class: 't-h1 nick-big' }, me.nick),
    h('p', { class: 'phase-label' }, me.phase > 0 ? phaseText(me.phase) : 'Первый визит откроет первую фазу'),
    SEASON[me.seasonState] && h('div', { class: 'banner banner--info', role: 'status' }, SEASON[me.seasonState]),
    me.blocked && h('div', { class: 'banner banner--warning', role: 'status' }, BLOCKED),
    me.nickReset && h('div', { class: 'banner banner--info', role: 'status' }, NICK_RESET, ' ', h('a', { href: '#/profile', onclick: (e) => { e.preventDefault(); nav('/profile'); } }, 'Выбрать')),
    last && h('div', { class: 'card stack' }, h('p', { class: 't-small' }, `Сезон ${last.id} закончился. Звёзды и визиты начнутся заново в новом сезоне.`),
      h('button', { class: 'link', type: 'button', onclick: goto('/season') }, `Итоги сезона ${last.id}`)),
    h('div', { class: 'stats' },
      h('div', { class: 'card stat' }, h('span', { class: 'stat__v' }, icon('i-moon'), countNum(me.visits, 'visits:' + me.nick)), h('span', { class: 't-small t-muted' }, 'визитов в сезоне')),
      h('div', { class: 'card stat' }, h('span', { class: 'stat__v' }, icon('i-star-f'), countNum(me.stars, 'stars:' + me.nick)), h('span', { class: 't-small t-muted' }, 'звёзд'))),
    h('div', { class: 'card stack' }, h('p', { class: 't-small t-muted' }, `Карта: ${me.cardStamps} из 8 штампов`), stamps),
    rewardsWaiting > 0 && !me.blocked && h('div', { class: 'stack' },
      h('button', { class: 'btn btn--primary btn--lg btn--block', type: 'button', onclick: goto('/reward') }, icon('i-gift'), 'Награда ждёт: показать код'),
      h('p', { class: 't-small t-muted t-balance' }, 'Награду выдаёт бариста вместе с покупкой. Действует 30 дней')),
    h('p', { class: 't-body t-muted t-balance' }, me.nextStampAt
      ? `Следующий штамп через ${Math.max(1, Math.ceil((me.nextStampAt - Date.now()) / 60_000))} мин`
      : 'Приложи телефон к метке на стойке, когда платишь за заказ.'),
  );
}

// Профиль: аватар, ник, флажок «в постах ВК», код, правила, данные, удаление.
async function profile() {
  showTab('profile', 'col center', loader());
  await loadTeamNames();
  const r = await api('GET', '/me');
  if (r.status === 401) { store.del(TOKEN_KEY); return nav('/welcome', { replace: true }); }
  if (r.status !== 200) return showTab('profile', 'col center', h('h1', { class: 't-h2' }, 'Профиль'), h('p', { class: 't-body t-muted' }, errText(r)), btn('Повторить', retry));
  const me = r.json;
  const flagText = (on) => (on ? 'Включено: ник может попасть в пост. Выключить можно в любой момент' : 'Выключено: твоего ника в постах не будет');
  const flag = h('input', { type: 'checkbox', checked: me.showInPosts, 'aria-describedby': 'flag-hint' });
  const flagHint = h('span', { class: 't-small', id: 'flag-hint' }, flagText(me.showInPosts));
  flag.addEventListener('change', async () => {
    flag.disabled = true;
    const on = flag.checked;
    const u = await api('PATCH', '/profile', { showInPosts: on });
    flag.disabled = false;
    if (u.status !== 200) { flag.checked = !on; flagHint.textContent = errText(u); return; }
    flagHint.textContent = flagText(on);
    toast(on ? 'Ник может попасть в пост' : 'Тебя не будет в постах', 'info');
  });
  const link = (label, sub, go) => h('button', { class: 'linkrow', type: 'button', onclick: go }, h('span', {}, label, sub && h('small', {}, sub)), icon('i-chev'));
  showTab('profile', 'col',
    h('div', { class: 'card who' }, avatar(me.avatar, 'lg'), h('div', { class: 'row__main' }, h('strong', { class: 't-h3 t-clip' }, me.nick), h('span', { class: 't-small t-muted' }, `Визитов в сезоне: ${me.visits}`)),
      h('button', { class: 'btn btn--secondary btn--sm', type: 'button', onclick: goto('/profile/edit') }, 'Изменить')),
    h('div', { class: 'card' }, h('label', { class: 'switch' }, flag, h('span', { class: 'switch__track' }), h('span', {}, 'Показывать меня в постах ВК', h('br'), flagHint))),
    h('div', { class: 'card stack' }, h('div', {}, h('strong', {}, 'Код восстановления'), h('div', { class: 't-small t-muted' }, 'Нужен для переноса на другой телефон')),
      h('button', { class: 'btn btn--secondary', type: 'button', onclick: goto('/profile/code') }, icon('i-refresh'), 'Выпустить новый код')),
    link('Значки и зал славы', 'Победы в рейтинге и полнолуния', goto('/profile/badges')),
    link('Правила игры', '', goto('/profile/rules')),
    link('О данных', 'Что мы храним', goto('/profile/about')),
    h('button', { class: 'btn btn--danger btn--block', type: 'button', onclick: goto('/profile/delete') }, icon('i-trash'), 'Удалить мой профиль'),
  );
}

// Вкладка «Созвездия»: командный счёт «на активного участника».
async function teams() {
  showTab('teams', 'col', loader());
  await loadTeamNames();
  const r = await api('GET', '/teams');
  if (r.status === 401) { store.del(TOKEN_KEY); return nav('/welcome', { replace: true }); }
  if (r.status !== 200) return showTab('teams', 'col', h('div', { class: 'banner banner--warning', role: 'alert' }, errText(r)), btn('Повторить', retry));
  const d = r.json;
  const best = Math.max(...d.teams.map(t => t.score), 0);
  const card = (t) => h('div', { class: 'card team-card' + (t.mine ? ' is-mine' : ''), style: `--chip-c:${TEAM_COLOR[t.id]}` },
    h('div', { class: 'team-card__head' }, TEAM_ART[t.id] ? TeamArt.node(TEAM_ART[t.id]) : icon('i-const'),
      h('div', { class: 'row__main' }, h('strong', { class: 't-h3' }, t.name),
        h('span', { class: 't-small' }, t.active ? `${t.active} ${t.active % 10 === 1 && t.active !== 11 ? 'активный игрок' : 'активных'} · счёт ${String(t.score).replace('.', ',')} ★` : 'нет активных игроков · счёт 0')),
      t.mine && h('span', { class: 'tag' }, 'твоё'), t.place && h('span', { class: t.place === 1 ? 'badge' : 'badge badge--soft' }, String(t.place))),
    h('div', { class: 'team-bar' }, h('i', { style: '--w:0%', 'data-w': `${best ? Math.round(t.score / best * 100) : 0}%` })));
  showTab('teams', 'col',
    h('h1', { class: 't-h2' }, 'Созвездия'),
    d.state === 'none' || d.state === 'between' ? h('div', { class: 'banner banner--info', role: 'status' }, 'Сезона сейчас нет. Счёт начнётся вместе с новым сезоном.') : null,
    h('div', { class: 'stack' }, d.teams.map(card)),
    h('p', { class: 't-small t-muted t-balance' }, 'Счёт = звёзды / число активных игроков, поэтому большая команда не выигрывает только числом. Победившее созвездие получает значок, а его участники с 3 визитами ещё и бонус звёзд в следующем сезоне.'),
    h('button', { class: 'link', type: 'button', onclick: goto('/profile/edit') },
      d.mine == null ? 'Выбрать созвездие' : 'Сменить созвездие'));
}

// Правка профиля: аватар свободно, ник и созвездие раз в сезон. Открывается по адресу /profile/edit и сама берёт профиль.
async function editProfile(me) {
  if (!me) {
    const m = await api('GET', '/me');
    if (m.status === 401) { store.del(TOKEN_KEY); return nav('/welcome', { replace: true }); }
    if (m.status !== 200) return screenMessage('Нет связи', errText(m), btn('Повторить', retry), btn('Назад', () => goBack('/profile'), 'btn btn--ghost btn--lg btn--block'));
    me = m.json;
  }
  const tv = await api('GET', '/teams');
  const tinfo = tv.status === 200 ? tv.json : { change: 'open', day: null, lastDay: null };
  const locked = tinfo.change === 'limit' || tinfo.change === 'locked';
  const pickTeam = teamPicker(me.team, locked);
  const teamHint = tinfo.change === 'first' ? 'Выбери созвездие. Первый выбор свободный'
    : tinfo.change === 'limit' ? 'В этом сезоне созвездие уже менялось'
    : tinfo.change === 'locked' ? `После ${tinfo.lastDay}-го дня сезона созвездие менять нельзя`
    : `Созвездие можно сменить до ${tinfo.lastDay}-го дня сезона${tinfo.day ? `. Сейчас день ${tinfo.day}` : ''}. Звёзды останутся у тебя, в командный счёт пойдут с этого момента`;
  let chosen = me.avatar;
  const pick = h('div', { class: 'avatar-pick' });
  for (let i = 0; i < 12; i++) {
    pick.append(h('button', { type: 'button', 'aria-pressed': i === chosen ? 'true' : 'false', 'aria-label': `Аватар ${i + 1}`, onclick: () => { chosen = i; pick.querySelectorAll('button').forEach((b, k) => b.setAttribute('aria-pressed', String(k === i))); } }, avatar(i)));
  }
  const input = h('input', { class: 'input', id: 'nick', maxlength: '16', autocomplete: 'off', autocapitalize: 'words', value: me.nick, disabled: me.nickLocked && !me.nickReset, 'aria-describedby': 'nick-hint' });
  const hint = h('span', { class: 'field__hint', id: 'nick-hint' }, icon(me.nickLocked && !me.nickReset ? 'i-lock' : 'i-info', 'ic--sm'),
    me.nickReset ? 'Выбери новый ник. Эта смена не тратит «раз в сезон»' : me.nickLocked ? 'Ник уже менялся в этом сезоне. Следующая смена будет в новом сезоне' : 'Ник меняется раз в сезон. Прежний ник до конца сезона никто не займёт');
  const field = h('div', { class: 'field' }, h('label', { class: 'field__label', for: 'nick' }, 'Ник'), input, hint);
  const go = btn('Сохранить', async () => {
    const body = {};
    if (chosen !== me.avatar) body.avatar = chosen;
    if ((!me.nickLocked || me.nickReset) && input.value.trim() !== me.nick) body.nick = input.value;
    if (!locked && pickTeam.get() && pickTeam.get() !== me.team) body.team = pickTeam.get();
    if (!Object.keys(body).length) return nav('/profile');
    go.setAttribute('aria-busy', 'true');
    const r = await api('PATCH', '/profile', body);
    go.removeAttribute('aria-busy');
    if (r.status !== 200) { field.classList.add('is-error'); hint.replaceChildren(icon('i-alert', 'ic--sm'), errText(r)); return; }
    nav('/profile'); toast('Профиль сохранён');
  });
  showTab('profile', 'col',
    h('h1', { class: 't-h2' }, 'Изменить профиль'),
    h('div', { class: 'field' }, h('span', { class: 'field__label' }, 'Аватар'), pick, h('span', { class: 'field__hint' }, 'Аватар можно менять свободно.')),
    field,
    h('div', { class: 'field' }, h('span', { class: 'field__label' }, 'Созвездие'), pickTeam.node, h('span', { class: 'field__hint' }, icon(locked ? 'i-lock' : 'i-info', 'ic--sm'), teamHint)),
    go, btn('Отмена', () => goBack('/profile'), 'btn btn--ghost btn--lg btn--block'));
}

// Рейтинг сезона: топ-20, строка «это ты» подсвечена; без сети — последний сохранённый.
function ratingRow(r) {
  return h('div', { class: 'row' + (r.me ? ' row--me' : '') },
    h('span', { class: 'row__rank', 'data-top': r.place <= 3 ? String(r.place) : false }, String(r.place)),
    avatar(r.avatar, 'sm'),
    h('div', { class: 'row__main' }, h('span', { class: 't-clip' }, h('strong', {}, r.nick), r.me && ' ', r.me && h('span', { class: 'tag' }, 'это ты'))),
    h('span', { class: 'row__score t-num' }, icon('i-star', 'ic--sm'), String(r.stars)));
}
const PLAYERS = (n) => { const a = n % 100, b = n % 10; return `${n} ${a > 10 && a < 20 ? 'игроков' : b === 1 ? 'игрок' : b > 1 && b < 5 ? 'игрока' : 'игроков'}`; };

async function rating(scope = 'season') {
  showTab('rating', 'col center', loader());
  const key = RATING_KEY + '.' + scope;
  const r = await api('GET', scope === 'week' ? '/rating?scope=week' : '/rating');
  if (r.status === 401) { store.del(TOKEN_KEY); return nav('/welcome', { replace: true }); }
  let data = null, savedAt = null;
  if (r.status === 200) { data = r.json; store.set(key, JSON.stringify({ at: Date.now(), data })); }
  else { try { const c = JSON.parse(store.get(key)); data = c.data; savedAt = c.at; } catch { /* сохранённого нет */ } }
  const seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Период рейтинга' },
    ...[['season', 'Сезон'], ['week', 'Неделя']].map(([k, t]) => h('button', { type: 'button', 'aria-pressed': String(k === scope), onclick: k === scope ? null : k === 'week' ? goto('/rating/week') : goto('/rating') }, t)));
  const title = h('div', { class: 'rating-head' }, h('h1', { class: 't-h2' }, 'Рейтинг'), seg);
  if (!data) return showTab('rating', 'col center', title, h('p', { class: 't-body t-muted' }, errText(r)), btn('Повторить', retry));
  const empty = (head, text) => h('div', { class: 'state' }, h('div', { class: 'state__art' }, icon('i-trophy', 'ic--lg')), h('h2', { class: 't-h2' }, head), h('p', { class: 't-small t-balance' }, text));
  let body;
  if (data.state === 'none') body = empty('Сезон ещё не начался', 'Рейтинг появится вместе с сезоном.');
  else if (data.state === 'between') body = h('div', { class: 'stack' }, empty('Сезон закончился', 'Новый рейтинг появится, когда начнётся новый сезон.'), btn('Итоги сезона', goto('/season')));
  else if (!data.top.length) body = scope === 'week' ? empty('На этой неделе пока никого нет', 'Звёзды недели появятся после первых визитов.') : empty('Пока никого нет', 'Сезон только начался. Будь первым, кто зажжёт звезду.');
  else {
    const rows = data.top.map(ratingRow);
    if (data.me && !data.top.some(x => x.me)) rows.push(h('hr', { class: 'divider' }), ratingRow(data.me));
    body = h('div', { class: 'card card--glass rating' }, rows);
  }
  showTab('rating', 'col',
    savedAt && h('div', { class: 'banner banner--offline', role: 'status' }, icon('i-wifi-off'), `Нет сети. Показываю сохранённое от ${fmtTime(savedAt)}`),
    title, body,
    data.total > 0 && h('p', { class: 't-small t-muted rating-note' }, scope === 'week' && data.week
      ? `Неделя ${data.week.n} из ${data.week.of} · дни ${data.week.fromDay}–${data.week.toDay} · идёт день ${data.week.dayOfWeek} из ${data.week.len}`
      : `${PLAYERS(data.total)} · звёзды за сезон`));
}

function confirmDelete() {
  show(
    h('h1', { class: 't-h1' }, 'Удалить профиль?'),
    h('p', { class: 't-body t-muted t-balance' }, 'Ник, визиты, штампы и звёзды сотрутся без возврата. Заявка, которая ждёт бариста, отменится.'),
    h('div', { class: 'stack' },
      btn('Отмена', goto('/profile'), 'btn btn--ghost btn--lg btn--block'),
      btn('Удалить', async () => {
        const r = await api('DELETE', '/me');
        if (r.status !== 200 && r.status !== 401) return screenMessage('Не получилось', errText(r), btn('Назад', goto('/profile')));
        store.del(TOKEN_KEY); dropTag();
        screenMessage('Профиль удалён', 'Если захочешь сыграть снова, начнёшь с нуля.', btn('Хорошо', goto('/welcome', { replace: true })));
      }, 'btn btn--danger btn--lg btn--block')),
  );
}

// Старый профиль без созвездия: выбрать обязательно, пропустить нельзя (SPEC 14.8в).
function teamRequired(error = '') {
  const pick = teamPicker(null, false, () => { go.disabled = false; });
  const go = btn('Сохранить и продолжить', async () => {
    go.setAttribute('aria-busy', 'true');
    const r = await api('PATCH', '/profile', { team: pick.get() });
    go.removeAttribute('aria-busy');
    if (r.status === 401) { store.del(TOKEN_KEY); return nav('/welcome', { replace: true }); }
    if (r.status !== 200) return teamRequired(errText(r));
    start();
  });
  go.disabled = true;
  show(
    h('h1', { class: 't-h1' }, 'В какое созвездие ты идёшь?'),
    h('p', { class: 't-body t-muted t-balance' }, 'Теперь у каждого игрока есть созвездие: его звёзды идут в командный счёт. Твои звёзды и штампы остаются с тобой. Первый выбор бесплатный, потом сменить можно раз в сезон.'),
    error ? h('div', { class: 'banner banner--warning', role: 'alert' }, error) : null,
    h('div', { class: 'field' }, h('span', { class: 'field__label' }, 'Созвездие'), pick.node, h('span', { class: 'field__hint' }, 'Пропустить нельзя. Сменить потом можно раз в сезон и только в первой половине.')),
    go,
  );
}

// ── Запуск ──
async function start() {
  const hasProfile = !!store.get(TOKEN_KEY);
  await loadTeamNames();
  if (hasProfile && store.get(CODE_KEY, sessionStorage)) return nav('/code', { replace: true });
  if (hasProfile) {
    const me = await api('GET', '/me');
    if (me.status === 200 && me.json.team == null) return nav('/team', { replace: true });
  }
  if (tag) {
    const peek = await api('POST', '/tag-peek', tag); // запоминаем время первого открытия: от него идёт окно 10 минут
    if (peek.status !== 200) { dropTag(); return screenMessage('Не получилось', errText(peek), btn('Понятно', goto(hasProfile ? '/home' : '/welcome', { replace: true }))); }
    if (hasProfile) return touch();
    return nav('/welcome', { replace: true });
  }
  if (!hasProfile) return nav('/welcome', { replace: true });
  const want = match(location.hash.slice(1)); // после перезагрузки возвращаем тот же экран, если он для этого годится
  return nav(want?.r.keep ? location.hash.slice(1) : '/home', { replace: true });
}

// В рамке iPhone 16 (localhost, /phone) системных отступов нет: оставляем место под Dynamic Island (59 px сверху) и полосу «домой» (34 px снизу).
if (/[?&]frame=1(&|$)/.test(location.search)) { document.documentElement.style.setProperty('--inset-top', '59px'); document.documentElement.style.setProperty('--inset-bottom', '34px'); window.__lunaDev = { store, loader, btn, ROUTES, nav, open, navLog, state: () => ({ path: current, routed, prev: history.state?.prev ?? null }) }; } // __lunaDev: панели переключателей рамки (phone-dev.js) берут отсюда то, что не видно через window
takeTagFromUrl();
document.addEventListener('visibilitychange', () => { if (!document.hidden && store.get(TOKEN_KEY) && !tag && routed && current === '/home') open('/home'); });
if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(() => {});
window.addEventListener('DOMContentLoaded', () => { if (window.Luna) start(); else window.addEventListener('load', start); });
