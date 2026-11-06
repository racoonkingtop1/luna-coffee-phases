// Панели переключателей по бокам рамки iPhone 16 (только localhost, только для разработки).
// Слева: где сейчас приложение, журнал переходов, все маршруты, сообщения без адреса, сценарии и анимации.
// Справа: состояния (демо-данные вместо сервера), сеть, метка, тема, вырез. У каждой группы указано, какие маршруты она меняет.
// Приложение внутри рамки не меняется: панели подменяют его функцию api() и переходят по его маршрутам (рамка того же происхождения).
(function () {
  'use strict';
  var frame = document.getElementById('app');
  var KEY = 'luna.phonedev.2';
  var DAY = 86400000, MIN = 60000;

  // ── Состояние панелей (запоминается в этом браузере) ──
  var S = {
    data: 'live',          // 'live' — живая игра (phone-live.js), 'demo' — данные из переключателей панели, 'server' — настоящий сервер
    net: 'ok',             // ok | offline | slow | error | expired (401)
    profile: true,         // в демо есть профиль (токен в памяти); не запоминается
    tagResult: 'ok',       // ответ на метку: ok | replayed | expired | bad | limit
    season: 'active',      // active | none | paused | between
    stamps: 3, phase: 2, visits: 5, stars: 12,
    waiting: 0,            // наград ждёт (0–2)
    closed: true,          // есть закрытые награды
    blocked: false, nickReset: false, nickLocked: false, team: 2, showInPosts: false, cooldown: false,
    rating: 'full',        // full | empty | outside | nobody
    request: 'pending',    // none | pending | confirmed | rejected | expired | cancelled
    teamChange: 'open',    // first | open | limit | locked
    badges: true, closedSeason: true,
    theme: 'dark', island: true, scale: 'auto'
  };
  try { var saved = JSON.parse(localStorage.getItem(KEY) || 'null'); if (saved) for (var k in saved) if (k in S) S[k] = saved[k]; } catch (e) { /* без хранилища панели работают, но не запоминают */ }
  S.profile = true;
  function persist() { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { /* то же */ } }

  var win = function () { return frame.contentWindow; };
  var ready = function () { var w = win(); try { return !!(w && w.home && w.api && w.__lunaDev && w.__lunaDev.nav && w.document.getElementById('app')); } catch (e) { return false; } };
  var ev = function (name) { return win().__lunaDev[name]; }; // const-переменные приложения не видны через window: app.js отдаёт нужные в рамке

  // ── Демо-данные ──
  var NICKS = ['Звёздочка', 'Полнолуние', 'Кофеман', 'Луна_17', 'Сова', 'Латте-Лис', 'Орион-фан', 'Мята', 'Эспрессо', 'Комета', 'Тихий Омут', 'Ночной бариста'];
  function me() {
    var seasonState = S.season === 'active' ? 'active' : S.season;
    return {
      nick: 'Звёздочка', avatar: 3, team: S.team || null, visits: S.visits, stars: S.stars, cardStamps: S.stamps, phase: S.phase,
      seasonState: seasonState, blocked: S.blocked, nickReset: S.nickReset, nickLocked: S.nickLocked, showInPosts: S.showInPosts,
      nextStampAt: S.cooldown ? Date.now() + 17 * MIN : null, rewardsWaiting: S.waiting, dayShiftHour: 4
    };
  }
  function ratingData(scope) {
    if (S.season === 'none') return { state: 'none', top: [], me: null, total: 0 };
    if (S.season === 'between') return { state: 'between', top: [], me: null, total: 0 };
    var top = [];
    if (S.rating !== 'nobody') for (var i = 0; i < (S.rating === 'empty' ? 0 : 20); i++) top.push({ place: i + 1, avatar: i % 12, nick: NICKS[i % NICKS.length] + (i >= NICKS.length ? ' ' + (i + 1) : ''), stars: 60 - i * 2, me: S.rating === 'full' && i === 4 });
    var mine = S.rating === 'outside' ? { place: 47, avatar: 3, nick: 'Звёздочка', stars: S.stars, me: true } : null;
    if (S.rating === 'outside') { top = top.slice(0, 20); }
    var data = { state: 'active', top: S.rating === 'nobody' || S.rating === 'empty' ? [] : top, me: mine, total: S.rating === 'nobody' || S.rating === 'empty' ? 0 : S.rating === 'outside' ? 63 : 20 };
    if (scope === 'week') data.week = { n: 2, of: 4, fromDay: 8, toDay: 14, dayOfWeek: 3, len: 7 };
    return data;
  }
  function teamsData() {
    var names = ['Орион', 'Лира', 'Лебедь', 'Дракон'];
    var st = S.season === 'active' ? 'active' : S.season;
    return {
      state: st, mine: S.team || null, change: S.teamChange, day: 9, lastDay: 14,
      teams: names.map(function (n, i) { return { id: i + 1, name: n, active: [6, 4, 1, 0][i], score: [3.5, 4.25, 1.1, 0][i], mine: S.team === i + 1, place: [2, 1, 3, 4][i] }; })
    };
  }
  function rewardsData() {
    var waiting = [], t = Date.now();
    var specs = [['card', 'RTP-4K2', 'Латте 0,3 в подарок', 23], ['place', 'QX9-M7A', 'Круассан в подарок', 4]];
    for (var i = 0; i < S.waiting; i++) waiting.push({ id: i + 1, kind: specs[i][0], code: specs[i][1], text: specs[i][2], expiresAt: t + specs[i][3] * DAY });
    var closed = S.closed ? [{ id: 11, text: 'Эспрессо в подарок', status: 'issued', issuedAt: t - 6 * DAY }, { id: 12, text: 'Печенье в подарок', status: 'expired' }, { id: 13, text: 'Капучино в подарок', status: 'cancelled' }] : [];
    return { waiting: waiting, closed: closed };
  }
  function seasonResultData() {
    var t = Date.now();
    if (!S.closedSeason) return { season: null, badges: [], hall: [], winners: [] };
    return {
      season: { id: 3 }, total: 63,
      me: { place: 5, stars: S.stars, visits: S.visits },
      team: { winner: { id: 2, name: 'Лира' }, mine: { id: S.team || 2, name: S.team === 1 ? 'Орион' : 'Лира', place: S.team === 1 ? 2 : 1 }, bonus: 3, needVisits: 0 },
      reward: S.waiting > 0 ? { text: 'Круассан в подарок', expiresAt: t + 12 * DAY } : null,
      winners: [1, 2, 3].map(function (p) { return { place: p, avatar: p, nick: NICKS[p], stars: 70 - p * 5 }; }),
      badges: S.badges ? [{ kind: 'winner', place: 2, seasonId: 3 }, { kind: 'team', place: 2, seasonId: 3 }, { kind: 'moon', seasonId: 2 }] : [],
      hall: S.badges ? [{ seasonId: 3, place: 5, total: 63, stars: 40 }, { seasonId: 2, place: 12, total: 41, stars: 22 }] : []
    };
  }
  var TAG_ERRORS = { replayed: [409, 'tag-replayed'], expired: [410, 'link-expired'], bad: [400, 'bad-tag'], limit: [429, 'rate-limit'] };

  // Без профиля (токена в памяти) сервер отвечает 401 на всё, кроме входа, восстановления, названий созвездий и проверки метки.
  var OPEN_WITHOUT_TOKEN = /^\/(join|recover|team-names|tag-peek)$/;
  function mockApi(method, path, body) {
    var wait = S.net === 'slow' ? 2500 : 120;
    return new Promise(function (resolve) {
      setTimeout(function () {
        var res = (function () {
          var bare = path.split('?')[0], q = path.indexOf('scope=week') > -1 ? 'week' : 'season';
          if (S.net === 'offline') return { status: 0, json: { error: 'offline' } };
          if (S.net === 'error') return { status: 500, json: { error: 'server' } };
          if (S.net === 'expired' && bare !== '/team-names') return { status: 401, json: { error: 'unauthorized' } };
          if (!memToken && !OPEN_WITHOUT_TOKEN.test(bare)) return { status: 401, json: { error: 'unauthorized' } };
          if (method === 'GET') {
            if (bare === '/me') return { status: 200, json: me() };
            if (bare === '/rating') return { status: 200, json: ratingData(q) };
            if (bare === '/teams') return { status: 200, json: teamsData() };
            if (bare === '/rewards') return { status: 200, json: rewardsData() };
            if (bare === '/season-result') return { status: 200, json: seasonResultData() };
            if (bare === '/team-names') return { status: 200, json: { teams: [1, 2, 3, 4].map(function (i) { return { id: i, name: ['Орион', 'Лира', 'Лебедь', 'Дракон'][i - 1], art: null }; }) } };
            if (bare === '/request') return { status: 200, json: { request: S.request === 'none' ? null : { status: S.request, expiresAt: Date.now() + 8 * MIN + 41000 } } };
          }
          if (method === 'POST' && bare === '/join') {
            var n = (body && body.nick || '').trim();
            if (n.length < 3) return { status: 400, json: { error: 'bad-nick' } };
            if (n.toLowerCase() === 'занят') return { status: 409, json: { error: 'nick-taken' } };
            return { status: 201, json: { token: 'demo-token', recoveryCode: 'K7Q2 M9XA T4WE' } };
          }
          if (method === 'POST' && bare === '/recover') {
            return String(body && body.code || '').replace(/\s/g, '').length === 12 ? { status: 200, json: { token: 'demo-token', recoveryCode: 'H3N8 R5CD V2PY' } } : { status: 400, json: { error: 'bad-code' } };
          }
          if (method === 'POST' && bare === '/recovery-code') return { status: 200, json: { recoveryCode: 'H3N8 R5CD V2PY' } };
          if (method === 'POST' && (bare === '/stamp-request' || bare === '/tag-peek') && TAG_ERRORS[S.tagResult]) return { status: TAG_ERRORS[S.tagResult][0], json: { error: TAG_ERRORS[S.tagResult][1] } };
          if (method === 'POST' && bare === '/stamp-request') return { status: 201, json: { requestId: 1 } };
          if (method === 'POST' && bare === '/tag-peek') return { status: 200, json: { expiresAt: Date.now() + 10 * MIN, used: false } };
          if (method === 'PATCH' && bare === '/profile') {
            if (body && body.team !== undefined) S.team = body.team;
            if (body && body.showInPosts !== undefined) S.showInPosts = body.showInPosts;
            return { status: 200, json: me() };
          }
          if (method === 'DELETE') return { status: 200, json: { ok: true } };
          return { status: 404, json: { error: 'demo-no-route' } };
        })();
        resolve(res);
      }, wait);
    });
  }

  // ── Живая игра ──
  // Ответы «сервера» даёт phone-live.js (window.__lunaLiveApi); ему нужно только состояние панели: режим, сеть, ответ на метку.
  window.__phoneDevState = function () { return S; };
  // Касание метки: как в жизни, приложение открывается по ссылке метки (ссылка у каждого касания своя)
  var tapTimer = null;
  function tapTag() {
    if (!ready()) return;
    var puck = document.getElementById('tag-tap');
    if (puck) { puck.classList.remove('is-tap'); void puck.offsetWidth; puck.classList.add('is-tap'); clearTimeout(tapTimer); tapTimer = setTimeout(function () { puck.classList.remove('is-tap'); }, 1400); }
    stopAll(); stopTour();
    var w = win();
    if (S.data === 'demo') { go(tagFlow(S.request === 'none' ? 'confirmed' : S.request, S.profile)); return; }
    S.tapSeq = (S.tapSeq || 0) + 1; persist();
    try { w.sessionStorage.setItem('luna.tag', JSON.stringify({ picc: 'tag-' + Date.now().toString(36) + '-' + S.tapSeq, cmac: 'live' })); } catch (e) { /* без хранилища метки нет */ }
    w.takeTagFromUrl();
    w.start();
  }
  document.getElementById('tag-tap').addEventListener('click', tapTag);

  // Консоль бариста (живая игра): заявка, награды, время и сезон
  var deskBox = document.getElementById('dev-desk'), deskSig = '', deskCount = null;
  function fmtLeft(ms) { var s = Math.max(0, Math.ceil(ms / 1000)); return Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); }
  function fmtAt(t) { return new Date(t).toLocaleString('ru-RU', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }); }
  function renderDesk() {
    var L = window.LunaLive;
    if (!deskBox) return;
    if (S.data !== 'live' || !L) { deskBox.replaceChildren(); deskSig = ''; return; }
    var d = L.desk(), sig = JSON.stringify([d.request && [d.request.id, d.request.waitMs > 0], d.rewards, d.mode, d.season, d.current, Math.floor(d.shifted / 60000)]);
    if (d.request) deskCount && (deskCount.textContent = fmtLeft(d.request.expiresAt - d.at));
    if (sig === deskSig) return; deskSig = sig;
    var box = el('div', 'dev-desk');
    box.append(el('h2', 'dev__t', 'Стойка бариста (имитация)'));
    box.append(el('p', 'dev-note', d.current ? 'Игрок: ' + d.current.nick + ' · визитов ' + d.current.visits + ' · звёзд ' + d.current.stars + ' · штампов ' + d.current.cardStamps + ' из 8' : 'Профиля нет: создайте его в приложении.'));
    var req = el('div', 'dev-desk__req');
    if (d.request) {
      deskCount = el('b', null, fmtLeft(d.request.expiresAt - d.at));
      var line = el('p', 'dev-desk__line'); line.append(document.createTextNode('Просит штамп: '), el('strong', null, d.request.nick), document.createTextNode(' · осталось '), deskCount);
      req.append(line);
      if (d.request.waitMs > 0) req.append(el('p', 'dev-note', 'Рано: с прошлого штампа меньше 30 минут (ещё ' + Math.ceil(d.request.waitMs / MIN) + ' мин). Перемотайте время ниже.'));
      var row = el('div', 'dev-list');
      row.append(button('Подтвердить', function () { L.confirm(); }, 'dev-btn--ok'), button('Отклонить', function () { L.reject(); }, ''));
      req.append(row);
    } else { deskCount = null; req.append(el('p', 'dev-note', 'Заявок нет. Приложите телефон к метке под рамкой.')); }
    box.append(req);
    var mode = el('div', 'dev-seg'); mode.setAttribute('role', 'group'); mode.setAttribute('aria-label', 'Бариста отвечает');
    [['confirm', 'Подтверждает'], ['reject', 'Отклоняет'], ['manual', 'Вручную']].forEach(function (o) {
      var b = el('button', null, o[1]); b.type = 'button'; b.setAttribute('aria-pressed', String(d.mode === o[0])); b.addEventListener('click', function () { L.setMode(o[0]); }); mode.append(b);
    });
    box.append(el('p', 'dev-row__l', 'Бариста отвечает (через 4,5 с)'), mode);
    box.append(el('p', 'dev-row__l', 'Награды, которые ждут выдачи'));
    if (!d.rewards.length) box.append(el('p', 'dev-note', 'Нет. 8 штампов или полнолуние создадут награду.'));
    d.rewards.forEach(function (r) {
      var it = el('div', 'dev-desk__rew'); it.append(el('span', null, r.nick + ' · ' + r.code + ' · ' + r.text));
      var acts = el('div', 'dev-list'); acts.append(button('Выдать', function () { L.issue(r.id); }, 'dev-btn--ok'), button('Отменить', function () { L.cancelReward(r.id); }, '')); it.append(acts); box.append(it);
    });
    box.append(el('p', 'dev-row__l', 'Время в игре: ' + fmtAt(d.at) + ' · день ' + d.season.day + ' сезона ' + d.season.id + (d.season.state === 'active' ? '' : ' (' + (d.season.state === 'between' ? 'между сезонами' : d.season.state) + ')')));
    var time = el('div', 'dev-list');
    time.append(button('+30 минут', function () { L.skip(30 * MIN); }), button('+10 минут', function () { L.skip(10 * MIN); }), button('Следующий день', function () { L.nextDay(); }),
      d.season.state === 'active' ? button('Закончить сезон', function () { L.endSeason(); }) : button('Начать сезон ' + (d.season.id + 1), function () { L.startSeason(); }));
    box.append(time);
    deskBox.replaceChildren(box);
  }
  if (window.LunaLive) window.LunaLive.onChange(renderDesk);
  setInterval(renderDesk, 1000);

  // ── Подключение к приложению в рамке ──
  var memToken = null;
  function attach() {
    var w = win();
    if (!ready()) return false;
    if (S.data === 'demo') {
      if (!w.__lunaReal) w.__lunaReal = w.api;
      w.api = mockApi;
      // токен демо-профиля держим в памяти, а не в хранилище браузера
      if (!w.__lunaStore) {
        var st = ev('store');
        w.__lunaStore = { get: st.get, set: st.set, del: st.del };
        st.get = function (k, a) { return k === 'luna.token' ? memToken : w.__lunaStore.get(k, a); };
        st.set = function (k, v, a) { if (k === 'luna.token') { memToken = v; S.profile = true; renderRight(); } else w.__lunaStore.set(k, v, a); };
        st.del = function (k, a) { if (k === 'luna.token') { memToken = null; S.profile = false; renderRight(); } else w.__lunaStore.del(k, a); };
      }
      memToken = S.profile ? (memToken || 'demo-token') : null;
    }
    applyDevice();
    return true;
  }
  function applyDevice() {
    document.documentElement.setAttribute('data-theme', S.theme);
    try { frame.contentDocument.documentElement.setAttribute('data-theme', S.theme); } catch (e) { /* чужое происхождение невозможно: рамка того же сайта */ }
    document.getElementById('device').classList.toggle('no-island', !S.island);
    try {
      var r = frame.contentDocument.documentElement.style;
      r.setProperty('--inset-top', S.island ? '59px' : '24px');
    } catch (e) { /* то же */ }
  }

  function reload(url) {
    memToken = S.data === 'demo' && S.profile ? 'demo-token' : null;
    frame.src = url || '/?frame=1';
  }
  frame.addEventListener('load', function () {
    if (!ready()) return;
    var w = win();
    if (S.data === 'demo') { attach(); if (pending) { var p = pending; pending = null; p(); } else w.start(); }
    else { applyDevice(); if (pending) { var q = pending; pending = null; q(); } }
    renderLeft();
  });

  var pending = null;
  function go(fn) {
    if (S.data === 'demo') { if (!ready()) { pending = function () { fn(win()); }; return; } attach(); }
    else if (!ready()) return;
    fn(win());
  }

  // ── Переходы по маршрутам приложения ──
  // Кнопка панели делает то же, что кнопка в приложении: nav(адрес). force — обойти проверки «нужен профиль» / «только без профиля».
  function goPath(path, silent) {
    var nav = ev('nav'), log = ev('navLog');
    var n = log.length;
    nav(path, { force: true, silent: !!silent });
    if (log.length > n) log[log.length - 1].by = 'панель';
  }
  function pathOf(r) { return r.path.replace(':id', '1'); }
  function openRoute(r) {
    var path = pathOf(r);
    if (S.data !== 'live' && /^\/reward\/\d+$/.test(path) && S.waiting < 1) { S.waiting = 1; persist(); renderRight(); }
    if (S.data !== 'live' && r.path === '/stamp/wait' && S.request === 'none') { S.request = 'pending'; persist(); renderRight(); }
    if (S.data === 'live') {
      if (r.auth && !win().__lunaDev.store.get('luna.token')) win().__lunaDev.store.set('luna.token', window.LunaLive.ensureVeteran());
      if (/^\/reward\/\d+$/.test(path)) { var wr = window.LunaLive.desk().rewards[0]; path = wr ? '/reward/' + wr.id : '/reward'; }
    } else if (r.guest) { S.profile = false; memToken = null; renderRight(); }
    else if (r.auth && !S.profile) { S.profile = true; memToken = 'demo-token'; renderRight(); }
    if (r.path === '/code' || r.path === '/profile/code/show') { try { win().sessionStorage.setItem('luna.code', 'K7Q2 M9XA T4WE'); } catch (e) { /* без хранилища кода нет */ } }
    goPath(path);
  }

  // ── Экраны без своего адреса: сообщения и временные состояния ──
  var MESSAGES = [
    ['Проверяю метку', function (w) { goPath('/home', true); w.show(ev('loader')(), w.h('p', { class: 't-body t-muted' }, 'Проверяю метку…')); }],
    ['Время вышло', function (w) { goPath('/stamp/wait', true); w.screenMessage('Время вышло', 'Приложи телефон к метке снова.', ev('btn')('Понятно', function () { ev('nav')('/home', { replace: true }); })); }],
    ['Бариста отклонил', function (w) { goPath('/stamp/wait', true); w.screenMessage('Бариста не подтвердил штамп', 'Если это ошибка, подойди к бариста.', ev('btn')('Понятно', function () { ev('nav')('/home', { replace: true }); })); }],
    ['Награда: выдана', function (w) { goPath('/reward', true); w.rewardOutcome('issued'); }],
    ['Награда: срок вышел', function (w) { goPath('/reward', true); w.rewardOutcome('expired'); }],
    ['Награда: отменена', function (w) { goPath('/reward', true); w.rewardOutcome('cancelled'); }],
    ['Ник: ошибка ввода', function (w) { S.profile = false; memToken = null; goPath('/nick', true); w.nick('Этот ник занят. Выбери другой.'); }],
    ['Вход по коду: ошибка', function (w) { S.profile = false; memToken = null; goPath('/recover', true); w.recover('Код не подошёл. Проверь, нет ли опечатки: в коде нет нулей и похожих букв.'); }],
    ['Профиль удалён', function (w) { goPath('/profile/delete', true); w.screenMessage('Профиль удалён', 'Если захочешь сыграть снова, начнёшь с нуля.', ev('btn')('Хорошо', function () { ev('nav')('/welcome', { replace: true, force: true }); })); }]
  ];

  // ── Сценарии: цепочка переходов, как у настоящего гостя ──
  var timers = [];
  function later(fn, ms) { timers.push(setTimeout(fn, ms)); }
  function stopAll() { timers.forEach(clearTimeout); timers.forEach(clearInterval); timers = []; }

  // Гость приложил телефон к метке: старт приложения по ссылке метки → проверка → «Жду бариста» → ответ бариста через 4,5 с.
  function tagFlow(answer, withProfile) {
    return function (w) {
      S.request = 'pending'; S.profile = withProfile; memToken = withProfile ? 'demo-token' : null; persist(); renderRight();
      try { w.sessionStorage.setItem('luna.tag', JSON.stringify({ picc: 'demo', cmac: 'demo' })); } catch (e) { /* без хранилища метки нет */ }
      w.takeTagFromUrl();
      w.start();
      if (withProfile && S.tagResult === 'ok') later(function () {
        S.request = answer;
        if (answer === 'confirmed') { S.stamps = Math.min(8, S.stamps + 1); S.visits += 1; }
        persist(); renderRight();
      }, 4500);
    };
  }
  function cardFull(w) {
    S.stamps = 7; S.waiting = 0; persist(); renderRight();
    goPath('/home');
    later(function () {
      S.stamps = 0; S.waiting = 1; persist(); renderRight();
      ev('open')('/home');
      later(function () { if (w.Luna && w.Luna.burst) w.Luna.burst(w.document.getElementById('app'), 22, {}); }, 400);
    }, 2500);
  }
  var LIVE_SCENARIOS = [
    ['Касание метки', function () { tapTag(); }],
    ['Новый игрок: с приветствия', function () { try { var w = win(); w.localStorage.removeItem('luna.token'); w.sessionStorage.clear(); } catch (e) { /* нет доступа */ } reload(); }],
    ['Ветеран «Звёздочка»: сразу в игру', function () { var w = win(); w.localStorage.setItem('luna.token', window.LunaLive.ensureVeteran()); w.sessionStorage.removeItem('luna.code'); w.start(); }],
    ['Вход по коду K7Q2 M9XA T4WE', function () { try { var w = win(); w.localStorage.removeItem('luna.token'); w.sessionStorage.clear(); } catch (e) { /* нет доступа */ } pending = function () { setTimeout(function () { ev('nav')('/recover'); }, 700); }; reload(); }]
  ];
  var SCENARIOS = [
    ['Касание метки: бариста подтвердил', tagFlow('confirmed', true)],
    ['Касание метки: бариста отклонил', tagFlow('rejected', true)],
    ['Касание метки: время вышло', tagFlow('expired', true)],
    ['Касание метки: новый игрок', tagFlow('confirmed', false)],
    ['8-й штамп: награда появилась', cardFull],
    ['Новый игрок: с приветствия', function () { S.profile = false; memToken = null; renderRight(); goPath('/welcome'); }]
  ];

  // ── Анимации ──
  var ANIM = [
    ['Всплеск звёзд', function (w) { if (w.Luna && w.Luna.burst) w.Luna.burst(w.document.getElementById('app'), 22, {}); }],
    ['Луна: все фазы подряд', function (w) { phaseTour(w); }],
    ['Карта: набрать 8 штампов', function (w) { stampTour(w); }]
  ];
  var STORAGE = [
    ['Сбросить игру (живую)', function () { if (window.LunaLive) window.LunaLive.reset(); try { frame.contentWindow.localStorage.removeItem('luna.token'); frame.contentWindow.sessionStorage.clear(); } catch (e) { /* нет доступа */ } reload(); }],
    ['Сбросить демо-профиль', function () { S.data = 'demo'; S.profile = true; reload(); }],
    ['Очистить хранилище рамки', function () { if (confirm('Очистить хранилище приложения в рамке (настоящий токен профиля и сохранённый рейтинг)? Профиль на сервере останется, вернуться можно по коду восстановления.')) { try { frame.contentWindow.localStorage.clear(); frame.contentWindow.sessionStorage.clear(); } catch (e) { /* нет доступа */ } reload(); } }],
    ['Перезагрузить рамку', function () { reload(); }]
  ];
  var tour = null;
  function stopTour() { if (tour) { clearInterval(tour); tour = null; } }
  function phaseTour(w) {
    stopTour(); S.phase = 0; persist();
    goPath('/home');
    tour = setInterval(function () {
      S.phase = (S.phase + 1) % 9; persist();
      if (S.phase === 0) { stopTour(); return; }
      ev('open')('/home'); renderRight();
    }, 1400);
  }
  function stampTour(w) {
    stopTour(); S.stamps = 0; persist();
    goPath('/home');
    tour = setInterval(function () {
      S.stamps += 1; persist();
      ev('open')('/home'); renderRight();
      if (S.stamps >= 8) stopTour();
    }, 1000);
  }

  // ── Правая панель: состояния ──
  function seg(label, key, options, after) { return { kind: 'seg', label: label, key: key, options: options, after: after }; }
  function step(label, key, min, max) { return { kind: 'step', label: label, key: key, min: min, max: max }; }
  function flag(label, key, after, only) { return { kind: 'flag', label: label, key: key, after: after, only: only }; }
  var DEMO_ONLY = ['Сезон', 'Игрок', 'Награды', 'Рейтинг и созвездия'];
  var STATES = [
    ['Данные', 'Действуют на все экраны.', [
      seg('Источник', 'data', [['live', 'Живая игра'], ['demo', 'Панель'], ['server', 'Сервер']], function () { reload(); renderDesk(); renderLeft(); }),
      seg('Сеть', 'net', [['ok', 'Есть'], ['slow', 'Медленно'], ['offline', 'Нет'], ['error', '500'], ['expired', '401']]),
      flag('Профиль создан', 'profile', function () { memToken = S.profile ? 'demo-token' : null; }, 'demo')
    ]],
    ['Сезон', '/home, /rating, /rating/week, /teams, /season, /profile/badges', [
      seg('Состояние', 'season', [['active', 'Идёт'], ['none', 'Нет'], ['paused', 'Пауза'], ['between', 'Между']]),
      flag('Есть закрытый сезон', 'closedSeason'),
      flag('Есть значки и зал славы', 'badges')
    ]],
    ['Игрок', '/home, /profile, /profile/edit, /reward (карта), /stamp/done', [
      step('Штампов на карте', 'stamps', 0, 8),
      step('Фаза Луны (0–8)', 'phase', 0, 8),
      step('Визитов', 'visits', 0, 30),
      step('Звёзд', 'stars', 0, 99),
      seg('Созвездие', 'team', [[0, 'Нет'], [1, 'Орион'], [2, 'Лира'], [3, 'Лебедь'], [4, 'Дракон']]),
      flag('Ждёт следующий штамп (17 мин)', 'cooldown'),
      flag('Профиль заблокирован', 'blocked'),
      flag('Ник нужно сменить', 'nickReset'),
      flag('Ник уже менялся', 'nickLocked'),
      flag('Показывать в постах ВК', 'showInPosts')
    ]],
    ['Награды', '/home (кнопка «Награда ждёт»), /reward, /reward/:id, /season', [
      seg('Ждут выдачи', 'waiting', [[0, '0'], [1, '1'], [2, '2']]),
      flag('Есть прошлые', 'closed')
    ]],
    ['Рейтинг и созвездия', '/rating, /rating/week, /teams, /profile/edit (смена созвездия)', [
      seg('Рейтинг', 'rating', [['full', 'Топ-20'], ['outside', 'Я за топом'], ['empty', 'Пусто']]),
      seg('Смена созвездия', 'teamChange', [['first', 'Первая'], ['open', 'Можно'], ['limit', 'Была'], ['locked', 'Поздно']])
    ]],
    ['Метка и заявка', 'Метка: старт по ссылке метки (кнопка под рамкой). Заявка: /stamp/wait → /stamp/done.', [
      seg('Метка', 'tagResult', [['ok', 'Верна'], ['replayed', 'Уже была'], ['expired', 'Устарела'], ['bad', 'Не та'], ['limit', 'Лимит']]),
      { kind: 'seg', label: 'Ответ бариста', key: 'request', only: 'demo', options: [['none', 'Нет заявки'], ['pending', 'Ждёт'], ['confirmed', 'Да'], ['rejected', 'Нет'], ['expired', 'Время'], ['cancelled', 'Отмена']] }
    ]],
    ['Устройство', 'Все экраны.', [
      seg('Тема', 'theme', [['dark', 'Тёмная'], ['light', 'Светлая']]),
      seg('Вырез', 'island', [[true, 'Остров'], [false, 'Нет']]),
      seg('Размер на экране', 'scale', [['auto', 'Авто'], [1, '100%'], [0.75, '75%'], [0.5, '50%']])
    ]]
  ];

  // ── Отрисовка ──
  function el(tag, cls, text) { var e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; }
  function group(title, content, open, hint) {
    var g = el('details', 'dev-group'); g.open = open !== false;
    g.append(el('summary', 'dev-group__t', title));
    if (hint) g.append(el('p', 'dev-note', hint));
    g.append(content); return g;
  }
  function button(label, fn, cls, sub) {
    var b = el('button', 'dev-btn' + (cls ? ' ' + cls : ''), label); b.type = 'button';
    if (sub) { var s = el('code', 'dev-btn__p', sub); b.append(s); }
    b.addEventListener('click', fn);
    return b;
  }

  // «Где сейчас»: адрес открытого экрана, откуда пришли, журнал переходов. Обновляется сама.
  var live = { path: el('code', 'dev-live__p'), title: el('span', 'dev-live__t'), prev: el('span', 'dev-note'), log: el('ol', 'dev-log') };
  function titleOf(path) {
    var rs; try { rs = ev('ROUTES'); } catch (e) { return ''; }
    var b = String(path).split('/');
    for (var i = 0; i < rs.length; i++) {
      var a = rs[i].path.split('/');
      if (a.length !== b.length) continue;
      var ok = a.every(function (s, j) { return s.charAt(0) === ':' ? b[j] !== '' : s === b[j]; });
      if (ok) return rs[i].title;
    }
    return '';
  }
  var lastLive = '';
  function tick() {
    if (!ready()) return;
    var st = ev('state')(), log = ev('navLog');
    var sig = JSON.stringify([st, log.length, log.length ? log[log.length - 1] : null]);
    if (sig === lastLive) return; lastLive = sig;
    live.path.textContent = st.path ? '#' + st.path : '—';
    live.title.textContent = st.path ? titleOf(st.path) + (st.routed ? '' : ' + сообщение') : '';
    live.prev.textContent = st.prev ? 'Назад ведёт на #' + st.prev : 'Назад выходит из приложения';
    live.log.replaceChildren();
    log.slice(-8).reverse().forEach(function (e) {
      var li = el('li', null);
      li.append(el('span', 'dev-log__by', e.by || 'авто'), document.createTextNode(' → '), el('code', null, e.to), el('span', 'dev-log__how', ' · ' + e.how));
      live.log.append(li);
    });
    if (!log.length) live.log.append(el('li', 'dev-note', 'Переходов ещё не было'));
  }
  setInterval(tick, 400);

  function renderLeft() {
    var box = document.getElementById('dev-left'); box.replaceChildren();
    // где сейчас
    var now = el('div', 'dev-live');
    var nav = el('div', 'dev-list');
    nav.append(
      button('← Назад', function () { if (ready()) win().history.back(); }),
      button('Вперёд →', function () { if (ready()) win().history.forward(); }),
      button('Обновить экран', function () { if (ready()) { var s = ev('state')(); if (s.path) ev('open')(s.path); } }, 'dev-btn--act'));
    now.append(live.path, live.title, live.prev, nav, el('p', 'dev-row__l', 'Журнал: что нажали → куда'), live.log);
    box.append(group('Где сейчас', now));
    lastLive = ''; tick();

    // маршруты приложения
    var rs = null; try { rs = ready() ? ev('ROUTES') : null; } catch (e) { rs = null; }
    if (rs) {
      var order = [], by = {};
      rs.forEach(function (r) { if (!by[r.group]) { by[r.group] = []; order.push(r.group); } by[r.group].push(r); });
      order.forEach(function (g) {
        var list = el('div', 'dev-list dev-list--1');
        by[g].forEach(function (r) { list.append(button(r.title, function () { stopAll(); stopTour(); go(function () { openRoute(r); }); }, '', '#' + r.path + (r.auth ? '' : r.guest ? ' · без профиля' : ''))); });
        box.append(group('Маршруты: ' + g, list, g === 'Вкладки'));
      });
    } else {
      box.append(group('Маршруты', el('p', 'dev-note', 'Появятся, когда загрузится приложение.')));
    }

    function plain(title, items, cls, open, hint, raw) {
      var list = el('div', 'dev-list');
      items.forEach(function (it) { list.append(button(it[0], function () { stopAll(); stopTour(); if (raw) it[1](win()); else go(it[1]); }, cls)); });
      box.append(group(title, list, open, hint));
    }
    if (S.data === 'live') plain('Сценарии', LIVE_SCENARIOS, 'dev-btn--act', true, 'Игра живая: всё, что вы делаете в приложении, сохраняется, а бариста отвечает справа.');
    else plain('Сценарии', SCENARIOS, 'dev-btn--act', true, 'Цепочка переходов, как у гостя: ответ бариста приходит через 4,5 с.');
    if (S.data !== 'live') {
      plain('Сообщения без адреса', MESSAGES, '', false, 'Показываются поверх экрана; адрес остаётся от того, откуда пришли.');
      plain('Анимации', ANIM, 'dev-btn--act', false);
    }
    plain('Профиль и хранилище', STORAGE, 'dev-btn--act', false, '', true);
  }

  function refreshScreen() {
    // после смены данных перерисовываем открытый экран по его адресу; сообщение поверх экрана не трогаем
    var w = win(); if (!ready() || S.data !== 'demo') return;
    var st = ev('state')();
    if (st.path && st.routed) ev('open')(st.path);
  }

  function renderRight() {
    var box = document.getElementById('dev-right'); box.replaceChildren();
    STATES.forEach(function (sec) {
      if (S.data !== 'demo' && DEMO_ONLY.indexOf(sec[0]) > -1) return; // эти переключатели подменяют данные только в режиме «Панель»
      var body = el('div', 'dev-fields');
      sec[2].forEach(function (f) {
        if (f.only && f.only !== S.data) return;
        var row = el('div', 'dev-row');
        row.append(el('span', 'dev-row__l', f.label));
        if (f.kind === 'seg') {
          var s = el('div', 'dev-seg'); s.setAttribute('role', 'group'); s.setAttribute('aria-label', f.label);
          f.options.forEach(function (o) {
            var b = el('button', null, o[1]); b.type = 'button'; b.setAttribute('aria-pressed', String(String(S[f.key]) === String(o[0])));
            b.addEventListener('click', function () {
              S[f.key] = o[0];
              persist(); renderRight();
              if (f.key === 'theme' || f.key === 'island') applyDevice();
              if (f.key === 'scale') window.dispatchEvent(new Event('resize'));
              if (f.after) f.after(); else if (!/^(theme|island|scale|tagResult|request)$/.test(f.key)) refreshScreen();
            });
            s.append(b);
          });
          row.append(s);
        } else if (f.kind === 'step') {
          var st = el('div', 'dev-step');
          var minus = el('button', null, '−'), val = el('output', null, String(S[f.key])), plus = el('button', null, '+');
          minus.type = plus.type = 'button'; minus.setAttribute('aria-label', 'Меньше: ' + f.label); plus.setAttribute('aria-label', 'Больше: ' + f.label);
          var set = function (v) { S[f.key] = Math.max(f.min, Math.min(f.max, v)); persist(); val.textContent = String(S[f.key]); refreshScreen(); };
          minus.addEventListener('click', function () { set(S[f.key] - 1); });
          plus.addEventListener('click', function () { set(S[f.key] + 1); });
          st.append(minus, val, plus); row.append(st);
        } else {
          var sw = el('button', 'dev-flag', S[f.key] ? 'Да' : 'Нет'); sw.type = 'button'; sw.setAttribute('aria-pressed', String(!!S[f.key]));
          sw.addEventListener('click', function () { S[f.key] = !S[f.key]; persist(); renderRight(); if (f.after) f.after(); refreshScreen(); });
          row.append(sw);
        }
        body.append(row);
      });
      var g = group(sec[0], body, true, sec[1] ? (/^[/]/.test(sec[1]) ? 'Меняет: ' + sec[1] : sec[1]) : '');
      box.append(g);
    });
    var note = el('p', 'dev-note');
    note.textContent = S.data === 'live' ? 'Живая игра: данные хранятся в этом браузере, сервер и база luna.db не нужны. «Сбросить игру» слева возвращает начало.'
      : S.data === 'demo' ? 'Сейчас приложение берёт данные из панели, а не с сервера: база luna.db не меняется.'
      : 'Сейчас рамка работает с настоящим сервером. Переключатели данных не действуют.';
    box.append(note);
  }

  // масштаб: «Авто» считает phone.js, остальные значения задают размер вручную
  window.__phoneDevScale = function () { return S.scale; };

  renderLeft(); renderRight(); applyDevice(); renderDesk();
  document.getElementById('dev-toggle').addEventListener('click', function () {
    var on = document.body.classList.toggle('dev-hidden');
    this.setAttribute('aria-pressed', String(!on));
  });
})();
