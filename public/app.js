// Приложение гостя «Фазы Луны». Без зависимостей. Любой текст игрока (ник) попадает в страницу только через textContent.
'use strict';

const TOKEN_KEY = 'luna.token';
const TAG_KEY = 'luna.tag';
const CODE_KEY = 'luna.code'; // выданный код, пока гость не подтвердил, что сохранил его (sessionStorage)
const RATING_KEY = 'luna.rating'; // последний рейтинг для показа без сети (ключ + «.season» или «.week»)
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
function render(cls, nodes) { timers.forEach(clearInterval); timers = []; tabs.hidden = true; document.body.classList.remove('has-tabs'); root.replaceChildren(h('div', { class: cls }, nodes)); }
function show(...nodes) { render('col center', nodes); }
// Нижняя панель: Луна, Рейтинг, Созвездия, Награда, Профиль.
const TABS = [['home', 'i-moon', 'Луна', () => home()], ['rating', 'i-trophy', 'Рейтинг', () => rating()], ['teams', 'i-const', 'Созвездия', () => teams()], ['reward', 'i-gift', 'Награда', () => rewardTab()], ['profile', 'i-user', 'Профиль', () => profile()]];
let rewardsWaiting = 0; // сколько наград ждёт: значок на вкладке «Награда»
const tabs = h('nav', { class: 'tabbar tabbar--app', 'aria-label': 'Разделы игры', hidden: true });
document.body.append(tabs);
function showTab(active, cls, ...nodes) {
  render(cls, nodes);
  tabs.replaceChildren(...TABS.map(([id, ic, label, go]) =>
    h('button', { class: 'tab', type: 'button', 'aria-current': id === active ? 'page' : false, onclick: () => { if (id !== active) go(); } }, icon(ic), label,
      id === 'reward' && rewardsWaiting > 0 && h('span', { class: 'badge', 'aria-label': `Наград ждёт: ${rewardsWaiting}` }, String(rewardsWaiting)))));
  tabs.hidden = false; document.body.classList.add('has-tabs');
}
// Аватар строит наш moon.js по номеру, пользовательского текста в нём нет.
const avatar = (i, size) => { const s = h('span'); s.innerHTML = window.Luna ? window.Luna.avatarHTML(Number(i) | 0, size) : ''; return s.firstElementChild ?? s; };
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
  const row = h('div', { class: 'demo', role: 'group', 'aria-label': 'Созвездие' });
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
    btn('Начать', () => nick()),
    h('button', { class: 'link', type: 'button', onclick: () => recover() }, 'Уже играл? Введи код'),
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
    rules();
  });
  show(
    h('h1', { class: 't-h1' }, 'Как тебя зовут в игре?'),
    h('p', { class: 't-small t-muted t-balance' }, 'Ник видят другие игроки. Настоящее имя лучше не использовать. Мы храним ник, дни визитов и счёт.'),
    h('div', { class: 'stack' }, field,
      h('div', { class: 'field' }, h('span', { class: 'field__label' }, 'Созвездие'), pickTeam.node, h('span', { class: 'field__hint' }, 'Обязательно: без созвездия профиль не создаётся. Сменить потом можно раз в сезон и только в первой половине.')), go),
    h('button', { class: 'link', type: 'button', onclick: () => recover() }, 'Уже играл? Введи код'),
  );
  go.disabled = true;
  input.focus();
}

// Правила одним экраном и заметка про ник (SPEC 1, шаг 3).
function rules(after = () => (store.get(CODE_KEY, sessionStorage) ? codeScreen() : start())) {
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
    codeScreen(r.json.recoveryCode, start);
  });
  show(
    h('h1', { class: 't-h1' }, 'Уже играл?'),
    h('p', { class: 't-small t-muted t-balance' }, 'Введи код восстановления, и прогресс вернётся на этот телефон. После входа выдадим новый код, а старый перестанет работать.'),
    h('div', { class: 'stack' }, h('div', { class: 'field' + (error ? ' is-error' : '') }, h('label', { class: 'field__label', for: 'code' }, 'Код'), input, hint), go,
      btn('Назад', welcome, 'btn btn--ghost btn--lg btn--block')),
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
        if (r.status !== 200) return screenMessage('Не получилось', errText(r), btn('Назад', profile));
        store.set(CODE_KEY, r.json.recoveryCode, sessionStorage);
        codeScreen(r.json.recoveryCode, profile);
      }),
      btn('Отмена', profile, 'btn btn--ghost btn--lg btn--block')),
  );
}

function about() {
  show(
    h('h1', { class: 't-h1' }, 'О данных'),
    h('div', { class: 'stack t-body t-balance' },
      h('p', {}, 'Игра не просит имя, телефон и почту. Мы храним твой ник, дни визитов и счёт.'),
      h('p', {}, 'Ник виден другим игрокам. В пост группы ВК он попадёт, только если ты сам это включишь. Не используй настоящее имя.'),
      h('p', {}, 'Код восстановления нужен, чтобы перенести прогресс на другой телефон. Без него прогресс при очистке браузера потеряется.')),
    btn('Назад', profile, 'btn btn--ghost btn--lg btn--block'),
  );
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
    btn('Отменить заявку', async () => { await api('DELETE', '/request'); home(); }, 'btn btn--ghost btn--lg btn--block'),
  );
  every(async () => {
    const r = await api('GET', '/request');
    if (r.status === 401) return welcome();
    const q = r.json.request;
    if (!q) return;
    left.textContent = fmtLeft(q.expiresAt - Date.now());
    if (q.status === 'confirmed') return stamped();
    if (q.status === 'rejected') return screenMessage('Бариста не подтвердил штамп', 'Если это ошибка, подойди к бариста.', btn('Понятно', home));
    if (q.status === 'cancelled') return home();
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
const cardStamps = (n) => h('div', { class: 'stamps', role: 'img', 'aria-label': `Штампов на карте: ${n} из 8` },
  Array.from({ length: 8 }, (_, i) => h('div', { class: 'stamp' + (i < n ? ' is-full' : '') }, icon('i-cup'))));
const validUntil = (w) => `Действует до ${fmtDate(w.expiresAt)} · осталось ${daysLeft(w.expiresAt)} дн.`;
const rewardHowto = () => h('div', { class: 'card stack' },
  h('p', { class: 't-small' }, 'Награду выдаёт бариста вместе с покупкой, приходить можно в любой день до конца срока. Если сегодня награды закончились, бариста попросит прийти завтра: код сохранится. Штампы не сгорают при смене сезона.'),
  h('button', { class: 'link', type: 'button', onclick: () => rules(rewardTab) }, 'Как это работает'));

async function rewardTab() {
  showTab('reward', 'col', loader());
  const [r, m] = await Promise.all([api('GET', '/rewards'), api('GET', '/me')]);
  if (r.status === 401 || m.status === 401) { store.del(TOKEN_KEY); return welcome(); }
  const bad = r.status !== 200 ? r : m.status !== 200 ? m : null;
  if (bad) return showTab('reward', 'col', h('h1', { class: 't-h2' }, 'Награда'), h('p', { class: 't-body t-muted' }, errText(bad)), btn('Повторить', rewardTab));
  const me = m.json, { waiting, closed } = r.json;
  rewardsWaiting = waiting.length;
  const left = 8 - me.cardStamps;
  showTab('reward', 'col',
    h('h1', { class: 't-h2' }, 'Награда'),
    me.blocked && h('div', { class: 'banner banner--warning', role: 'status' }, BLOCKED),
    ...waiting.map(w => h('div', { class: 'card card--glow reward' },
      icon('i-gift', 'ic--lg'),
      h('p', { class: 't-cap' }, REWARD_CAP[w.kind] ?? w.kindName),
      h('div', { class: 'reward__code', 'aria-label': 'Код награды' }, w.code),
      h('h2', { class: 't-h2' }, w.text),
      h('p', { class: 't-small' }, validUntil(w)),
      btn('Показать код бариста', () => rewardShow(w.id)))),
    waiting.length === 0 && h('div', { class: 'card' }, h('p', { class: 't-small t-muted' }, 'Наград, которые ждут, пока нет.')),
    h('div', { class: 'card stack' }, h('p', { class: 't-cap' }, 'Карта штампов'), cardStamps(me.cardStamps),
      h('p', { class: 't-small' }, left === 1 ? '7 из 8 штампов. Ещё один, и награда появится сама' : `${me.cardStamps} из 8 штампов`),
      h('div', { class: 'progress', style: 'width:100%' }, h('i', { style: `--w:${Math.round(me.cardStamps / 8 * 100)}%` }))),
    closed.length > 0 && h('div', { class: 'card' }, h('p', { class: 't-cap' }, 'Прошлые награды'),
      closed.map(w => h('div', { class: 'reward-closed' }, h('span', {}, w.text), h('span', { class: 't-small t-muted' }, CLOSED_TEXT[w.status](w))))),
    rewardHowto(),
  );
  const snap = JSON.stringify([waiting, closed, me.cardStamps, me.blocked]);
  timers.push(setInterval(async () => {
    const [a, b] = await Promise.all([api('GET', '/rewards'), api('GET', '/me')]);
    if (a.status === 200 && b.status === 200 && JSON.stringify([a.json.waiting, a.json.closed, b.json.cardStamps, b.json.blocked]) !== snap) rewardTab();
  }, REWARD_POLL_MS));
}

// Экран «покажи бариста»: ник, код, срок. Итог (выдана, срок вышел, отменена) гость видит сам, список обновляется раз в 5 секунд.
async function rewardShow(id) {
  const [r, m] = await Promise.all([api('GET', '/rewards'), api('GET', '/me')]);
  if (r.status !== 200 || m.status !== 200) return rewardTab();
  const w = r.json.waiting.find(x => x.id === id);
  if (!w) { const c = r.json.closed.find(x => x.id === id); return c ? rewardOutcome(c.status) : rewardTab(); }
  const me = m.json;
  const offline = h('div', { class: 'banner banner--offline', role: 'status', style: 'display:none' }, icon('i-wifi-off'), 'Нет связи. Показываю последние данные');
  render('col', [
    h('div', { class: 'who' }, h('button', { class: 'btn btn--ghost btn--icon', type: 'button', 'aria-label': 'Назад', onclick: rewardTab }, icon('i-chev', 'ic--flip')), h('h1', { class: 't-h3' }, 'Награда')),
    offline,
    h('div', { class: 'card card--glow reward' }, avatar(me.avatar, 'lg'), h('strong', { class: 't-h3 nick-big' }, me.nick),
      h('p', { class: 't-cap' }, 'Покажи бариста'),
      h('div', { class: 'reward__code', 'aria-label': 'Код награды' }, w.code),
      h('p', { class: 't-small t-balance' }, h('strong', {}, 'Награда: '), w.text),
      h('p', { class: 't-small' }, validUntil(w)),
      h('p', { class: 't-small' }, 'Бариста введёт код на своём телефоне. Вводить PIN на этом экране не нужно.')),
    h('div', { class: 'card' }, h('p', { class: 't-small' }, 'Приходить можно в любой день до конца срока. Если сегодня награды закончились, бариста попросит прийти завтра: код сохранится.')),
  ]);
  timers.push(setInterval(async () => {
    const a = await api('GET', '/rewards');
    offline.style.display = a.status === 0 ? '' : 'none';
    if (a.status === 401) { store.del(TOKEN_KEY); return welcome(); }
    if (a.status !== 200 || a.json.waiting.some(x => x.id === id)) return;
    const c = a.json.closed.find(x => x.id === id);
    c ? rewardOutcome(c.status) : rewardTab();
  }, REWARD_POLL_MS));
}

function rewardOutcome(status) {
  const [title, text] = REWARD_OUTCOME[status] ?? REWARD_OUTCOME.cancelled;
  screenMessage(title, text, btn('К моей Луне', home));
}
const NICK_RESET = 'Твой ник не подошёл. Выбери новый.';

// ── Итоги сезона, значки и зал славы (SPEC 14.8б) ──
const REWARD_CAP_PLACE = 'Награда за место';
const badgeText = (b) => (b.kind === 'winner' ? `Победитель · ${b.place} место · сезон ${b.seasonId}` : b.kind === 'team' ? `Победившее созвездие · ${TEAM_NAMES[b.place] ?? ''} · сезон ${b.seasonId}` : `Полнолуние · сезон ${b.seasonId}`);
const badgeIcon = (b) => (b.kind === 'winner' ? 'i-trophy' : b.kind === 'team' ? 'i-const' : 'i-moon');
const starsText = (n) => { const a = n % 100, b = n % 10; return `${n} ${a > 10 && a < 20 ? 'звёзд' : b === 1 ? 'звезда' : b > 1 && b < 5 ? 'звезды' : 'звёзд'}`; };

async function seasonResult(back = home) {
  show(loader());
  const r = await api('GET', '/season-result');
  if (r.status === 401) { store.del(TOKEN_KEY); return welcome(); }
  if (r.status !== 200) return screenMessage('Нет связи', errText(r), btn('Повторить', () => seasonResult(back)), btn('Назад', back, 'btn btn--ghost btn--lg btn--block'));
  const d = r.json;
  const head = (title) => h('div', { class: 'who' }, h('button', { class: 'btn btn--ghost btn--icon', type: 'button', 'aria-label': 'Назад', onclick: back }, icon('i-chev', 'ic--flip')), h('h1', { class: 't-h3' }, title));
  if (!d.season) return render('col', [head('Итоги сезона'), h('div', { class: 'card' }, h('p', { class: 't-small t-muted' }, 'Закрытых сезонов пока нет. Итоги появятся, когда закончится первый сезон.'))]);
  render('col', [
    head(`Итоги сезона ${d.season.id}`),
    h('div', { class: 'card card--glow', style: 'text-align:center;display:grid;gap:var(--sp-2);justify-items:center' },
      moon(0.5, 96),
      d.me ? h('p', { class: 't-script' }, `ты на ${d.me.place} месте из ${d.total}`) : h('p', { class: 't-script' }, 'В этом сезоне у тебя не было звёзд'),
      d.me
        ? h('div', { class: 'demo' }, h('span', { class: 'chip' }, icon('i-star', 'ic--sm'), starsText(d.me.stars)), h('span', { class: 'chip' }, icon('i-moon', 'ic--sm'), `${d.me.visits} визитов`))
        : h('p', { class: 't-small t-muted t-balance' }, 'Новый сезон скоро начнётся. Штампы на карте сохранились')),
    d.team && h('div', { class: 'card stack' }, h('strong', {}, 'Созвездие-победитель'),
      h('div', { class: 'row__main' }, h('span', { class: 'chip', style: `--chip-c:${TEAM_COLOR[d.team.winner.id]}` }, h('span', { class: 'chip__dot' }), d.team.winner.name),
        d.team.mine && h('span', { class: 't-small' }, d.team.mine.id === d.team.winner.id ? `Твоё созвездие ${d.team.mine.name} победило` : `Твоё созвездие ${d.team.mine.name} заняло ${d.team.mine.place} место`)),
      d.team.bonus > 0 && h('p', { class: 't-small' }, icon('i-star', 'ic--sm'), ` Бонус созвездия: +${d.team.bonus} ★ в следующем сезоне. Значок «Победившее созвездие» уже в профиле`),
      d.team.needVisits > 0 && h('p', { class: 't-small t-muted' }, `Нужно ${d.team.needVisits} визита в созвездии, чтобы получить значок и бонус`)),
    d.reward && h('div', { class: 'card card--glow stack' },
      h('strong', {}, REWARD_CAP_PLACE),
      h('p', { class: 't-small' }, `${d.reward.text} · ${validUntil(d.reward)}`),
      h('button', { class: 'btn btn--primary btn--block', type: 'button', onclick: rewardTab }, icon('i-gift'), 'Награда за место: показать код')),
    h('div', { class: 'card' }, h('strong', {}, 'Победители рейтинга'),
      d.winners.length ? h('div', { class: 'rating' }, d.winners.map(w => ratingRow({ ...w, me: false }))) : h('p', { class: 't-small t-muted' }, 'Победителей нет')),
    btn('К моей Луне', home),
  ]);
}

async function badgesScreen() {
  show(loader());
  const r = await api('GET', '/season-result');
  if (r.status === 401) { store.del(TOKEN_KEY); return welcome(); }
  if (r.status !== 200) return screenMessage('Нет связи', errText(r), btn('Повторить', badgesScreen), btn('Назад', profile, 'btn btn--ghost btn--lg btn--block'));
  const { badges, hall } = r.json;
  render('col', [
    h('div', { class: 'who' }, h('button', { class: 'btn btn--ghost btn--icon', type: 'button', 'aria-label': 'Назад', onclick: profile }, icon('i-chev', 'ic--flip')), h('h1', { class: 't-h3' }, 'Значки и зал славы')),
    h('div', { class: 'card' }, h('strong', {}, 'Значки'),
      badges.length ? h('div', { class: 'demo', style: 'margin-top:var(--sp-3)' }, badges.map(b => h('span', { class: 'chip' }, icon(badgeIcon(b), 'ic--sm'), badgeText(b))))
        : h('p', { class: 't-small t-muted', style: 'margin-top:var(--sp-2)' }, 'Значков пока нет. Они приходят за полнолуние, за победу в рейтинге и за победу твоего созвездия (нужно 3 визита в нём).')),
    h('div', { class: 'card' }, h('strong', {}, 'Зал славы'),
      hall.length ? h('div', { class: 'stack', style: 'margin-top:var(--sp-2)' }, hall.map(x => h('div', { class: 't-small' }, `Сезон ${x.seasonId}: ${x.place} место из ${x.total}, ${starsText(x.stars)}`)))
        : h('p', { class: 't-small t-muted', style: 'margin-top:var(--sp-2)' }, 'Здесь появятся итоги сезонов, в которых ты набрал звёзды.')),
  ]);
}

async function home() {
  show(loader());
  const r = await api('GET', '/me');
  if (r.status === 401) { store.del(TOKEN_KEY); return welcome(); }
  if (r.status !== 200) return screenMessage('Нет связи', errText(r), btn('Повторить', home));
  const me = r.json;
  rewardsWaiting = me.rewardsWaiting ?? 0;
  const stamps = cardStamps(me.cardStamps);
  // Между сезонами показываем итоги последнего закрытого сезона
  const done = me.seasonState === 'between' ? await api('GET', '/season-result') : null;
  const last = done?.status === 200 ? done.json.season : null;
  showTab('home', 'col center',
    moon(phaseP(me.phase), 140),
    h('h1', { class: 't-h1 nick-big' }, me.nick),
    SEASON[me.seasonState] && h('div', { class: 'banner banner--info', role: 'status' }, SEASON[me.seasonState]),
    me.blocked && h('div', { class: 'banner banner--warning', role: 'status' }, BLOCKED),
    me.nickReset && h('div', { class: 'banner banner--info', role: 'status' }, NICK_RESET, ' ', h('a', { href: '#profile', onclick: (e) => { e.preventDefault(); profile(); } }, 'Выбрать')),
    last && h('div', { class: 'card stack' }, h('p', { class: 't-small' }, `Сезон ${last.id} закончился. Звёзды и визиты начнутся заново в новом сезоне.`),
      h('button', { class: 'link', type: 'button', onclick: () => seasonResult(home) }, `Итоги сезона ${last.id}`)),
    h('div', { class: 'stats' },
      h('div', { class: 'card stat' }, h('span', { class: 'stat__v' }, icon('i-moon'), String(me.visits)), h('span', { class: 't-small t-muted' }, 'визитов в сезоне')),
      h('div', { class: 'card stat' }, h('span', { class: 'stat__v' }, icon('i-star-f'), String(me.stars)), h('span', { class: 't-small t-muted' }, 'звёзд'))),
    h('div', { class: 'card stack' }, h('p', { class: 't-small t-muted' }, `Карта: ${me.cardStamps} из 8 штампов`), stamps),
    rewardsWaiting > 0 && !me.blocked && h('div', { class: 'stack' },
      h('button', { class: 'btn btn--primary btn--lg btn--block', type: 'button', onclick: rewardTab }, icon('i-gift'), 'Награда ждёт: показать код'),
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
  if (r.status === 401) { store.del(TOKEN_KEY); return welcome(); }
  if (r.status !== 200) return showTab('profile', 'col center', h('h1', { class: 't-h2' }, 'Профиль'), h('p', { class: 't-body t-muted' }, errText(r)), btn('Повторить', profile));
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
  });
  const link = (label, sub, go) => h('button', { class: 'linkrow', type: 'button', onclick: go }, h('span', {}, label, sub && h('small', {}, sub)), icon('i-chev'));
  showTab('profile', 'col',
    h('div', { class: 'card who' }, avatar(me.avatar, 'lg'), h('div', { class: 'row__main' }, h('strong', { class: 't-h3 t-clip' }, me.nick), h('span', { class: 't-small t-muted' }, `Визитов в сезоне: ${me.visits}`)),
      h('button', { class: 'btn btn--secondary btn--sm', type: 'button', onclick: () => editProfile(me) }, 'Изменить')),
    h('div', { class: 'card' }, h('label', { class: 'switch' }, flag, h('span', { class: 'switch__track' }), h('span', {}, 'Показывать меня в постах ВК', h('br'), flagHint))),
    h('div', { class: 'card stack' }, h('div', {}, h('strong', {}, 'Код восстановления'), h('div', { class: 't-small t-muted' }, 'Нужен для переноса на другой телефон')),
      h('button', { class: 'btn btn--secondary', type: 'button', onclick: newCode }, icon('i-refresh'), 'Выпустить новый код')),
    link('Значки и зал славы', 'Победы в рейтинге и полнолуния', badgesScreen),
    link('Правила игры', '', () => rules(profile)),
    link('О данных', 'Что мы храним', about),
    h('button', { class: 'btn btn--danger btn--block', type: 'button', onclick: confirmDelete }, icon('i-trash'), 'Удалить мой профиль'),
  );
}

// Вкладка «Созвездия»: командный счёт «на активного участника».
async function teams() {
  showTab('teams', 'col', loader());
  await loadTeamNames();
  const r = await api('GET', '/teams');
  if (r.status === 401) { store.del(TOKEN_KEY); return welcome(); }
  if (r.status !== 200) return showTab('teams', 'col', h('div', { class: 'banner banner--warning', role: 'alert' }, errText(r)), btn('Повторить', teams));
  const d = r.json;
  const best = Math.max(...d.teams.map(t => t.score), 0);
  const card = (t) => h('div', { class: 'card team-card' + (t.mine ? ' is-mine' : ''), style: `--chip-c:${TEAM_COLOR[t.id]}` },
    h('div', { class: 'team-card__head' }, TEAM_ART[t.id] ? TeamArt.node(TEAM_ART[t.id]) : icon('i-const'),
      h('div', { class: 'row__main' }, h('strong', { class: 't-h3' }, t.name),
        h('span', { class: 't-small' }, t.active ? `${t.active} ${t.active % 10 === 1 && t.active !== 11 ? 'активный игрок' : 'активных'} · счёт ${String(t.score).replace('.', ',')} ★` : 'нет активных игроков · счёт 0')),
      t.mine && h('span', { class: 'tag' }, 'твоё'), t.place && h('span', { class: t.place === 1 ? 'badge' : 'badge badge--soft' }, String(t.place))),
    h('div', { class: 'team-bar' }, h('i', { style: `--w:${best ? Math.round(t.score / best * 100) : 0}%` })));
  showTab('teams', 'col',
    h('h1', { class: 't-h2' }, 'Созвездия'),
    d.state === 'none' || d.state === 'between' ? h('div', { class: 'banner banner--info', role: 'status' }, 'Сезона сейчас нет. Счёт начнётся вместе с новым сезоном.') : null,
    h('div', { class: 'stack' }, d.teams.map(card)),
    h('p', { class: 't-small t-muted t-balance' }, 'Счёт = звёзды / число активных игроков, поэтому большая команда не выигрывает только числом. Победившее созвездие получает значок, а его участники с 3 визитами ещё и бонус звёзд в следующем сезоне.'),
    h('button', { class: 'link', type: 'button', onclick: async () => { const m = await api('GET', '/me'); if (m.status === 200) editProfile(m.json); } },
      d.mine == null ? 'Выбрать созвездие' : 'Сменить созвездие'));
}

// Правка профиля: аватар свободно, ник и созвездие раз в сезон.
async function editProfile(me) {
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
    if (!Object.keys(body).length) return profile();
    go.setAttribute('aria-busy', 'true');
    const r = await api('PATCH', '/profile', body);
    go.removeAttribute('aria-busy');
    if (r.status !== 200) { field.classList.add('is-error'); hint.replaceChildren(icon('i-alert', 'ic--sm'), errText(r)); return; }
    profile();
  });
  showTab('profile', 'col',
    h('h1', { class: 't-h2' }, 'Изменить профиль'),
    h('div', { class: 'field' }, h('span', { class: 'field__label' }, 'Аватар'), pick, h('span', { class: 'field__hint' }, 'Аватар можно менять свободно.')),
    field,
    h('div', { class: 'field' }, h('span', { class: 'field__label' }, 'Созвездие'), pickTeam.node, h('span', { class: 'field__hint' }, icon(locked ? 'i-lock' : 'i-info', 'ic--sm'), teamHint)),
    go, btn('Отмена', profile, 'btn btn--ghost btn--lg btn--block'));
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
  if (r.status === 401) { store.del(TOKEN_KEY); return welcome(); }
  let data = null, savedAt = null;
  if (r.status === 200) { data = r.json; store.set(key, JSON.stringify({ at: Date.now(), data })); }
  else { try { const c = JSON.parse(store.get(key)); data = c.data; savedAt = c.at; } catch { /* сохранённого нет */ } }
  const seg = h('div', { class: 'seg', role: 'group', 'aria-label': 'Период рейтинга' },
    ...[['season', 'Сезон'], ['week', 'Неделя']].map(([k, t]) => h('button', { type: 'button', 'aria-pressed': String(k === scope), onclick: () => k !== scope && rating(k) }, t)));
  const title = h('div', { class: 'rating-head' }, h('h1', { class: 't-h2' }, 'Рейтинг'), seg);
  if (!data) return showTab('rating', 'col center', title, h('p', { class: 't-body t-muted' }, errText(r)), btn('Повторить', () => rating(scope)));
  const empty = (head, text) => h('div', { class: 'state' }, h('div', { class: 'state__art' }, icon('i-trophy', 'ic--lg')), h('h2', { class: 't-h2' }, head), h('p', { class: 't-small t-balance' }, text));
  let body;
  if (data.state === 'none') body = empty('Сезон ещё не начался', 'Рейтинг появится вместе с сезоном.');
  else if (data.state === 'between') body = h('div', { class: 'stack' }, empty('Сезон закончился', 'Новый рейтинг появится, когда начнётся новый сезон.'), btn('Итоги сезона', () => seasonResult(rating)));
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
      btn('Отмена', profile, 'btn btn--ghost btn--lg btn--block'),
      btn('Удалить', async () => {
        const r = await api('DELETE', '/me');
        if (r.status !== 200 && r.status !== 401) return screenMessage('Не получилось', errText(r), btn('Назад', profile));
        store.del(TOKEN_KEY); dropTag();
        screenMessage('Профиль удалён', 'Если захочешь сыграть снова, начнёшь с нуля.', btn('Хорошо', welcome));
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
    if (r.status === 401) { store.del(TOKEN_KEY); return welcome(); }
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
  if (hasProfile && store.get(CODE_KEY, sessionStorage)) return codeScreen();
  if (hasProfile) {
    const me = await api('GET', '/me');
    if (me.status === 200 && me.json.team == null) return teamRequired();
  }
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
