// «Живой» режим рамки iPhone 16 (только localhost, только для просмотра): вместо сервера приложению отвечает этот скрипт.
// Состояние игры хранится в localStorage этого браузера (ключ luna.phonelive.v1), база luna.db и сервер не нужны.
// Правила взяты из docs/SPEC-etap1.md: штамп раз в 30 минут, визит раз в игровой день, 8 фаз по визитам, награда за 8 штампов,
// окно метки 10 минут, ник и созвездие раз в сезон. Бариста, время и сезон управляются с панели справа (phone-dev.js).
(function () {
  'use strict';
  var KEY = 'luna.phonelive.v1';
  var MIN = 60000, HOUR = 3600000, DAY = 86400000;
  var DAY_SHIFT = 4;                       // игровой день начинается в 04:00
  var THRESHOLDS = [1, 4, 7, 10, 13, 16, 19, 22]; // визиты, с которых открывается фаза 1…8
  var STARS_BY_PHASE = [1, 2, 3, 4, 5, 6, 7, 8];
  var TEAM_NAMES = ['Орион', 'Лира', 'Лебедь', 'Дракон'];
  var TEAM_LAST_DAY = 14;                  // созвездие можно сменить до 14-го дня сезона
  var REWARD_TEXT = { card: 'Латте 0,3 в подарок', 'full-moon': 'Десерт на выбор в подарок', place: 'Круассан в подарок' };
  var BOT_NICKS = ['Полнолуние', 'Кофеман', 'Луна_17', 'Сова', 'Латте-Лис', 'Орион-фан', 'Мята', 'Эспрессо', 'Комета', 'Тихий Омут', 'Ночной бариста',
    'Рафик', 'Капучино-Кот', 'Дымка', 'Веснушка', 'Марс', 'Зелёный чай', 'Пончик', 'Сириус', 'Тень', 'Карамель', 'Бублик', 'Туман', 'Вега'];
  var ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // без нулей и похожих букв
  var RESERVED = ['admin', 'админ', 'луна', 'luna', 'бариста', 'владелец'];
  var RUDE = ['дурак', 'идиот', 'тупой'];
  var listeners = [];
  var timers = [];
  var forceTag = 'ok';                     // ответ на метку, заданный панелью: ok | replayed | expired | bad | limit

  // ── Время: настоящее плюс сдвиг, который задают кнопки «+30 минут» и «Следующий день» ──
  var S = load();
  function now() { return Date.now() + S.shift; }
  function gameDay(t) { return Math.floor((t - new Date(t).getTimezoneOffset() * MIN - DAY_SHIFT * HOUR) / DAY); }
  function seasonDay(t) { return gameDay(t) - S.season.startDay + 1; }
  function phaseOf(visits) { var n = 0; for (var i = 0; i < THRESHOLDS.length; i++) if (visits >= THRESHOLDS[i]) n = i + 1; return n; }
  function pick(list, n) { return list[Math.floor(Math.random() * list.length) % list.length] + (n || ''); }
  function randCode(len) { var s = ''; for (var i = 0; i < len; i++) s += ALPHABET.charAt(Math.floor(Math.random() * ALPHABET.length)); return s; }
  var norm = function (code) { return String(code || '').replace(/[\s-]/g, '').toUpperCase(); };
  var pretty = function (code) { return code.replace(/(.{4})(?=.)/g, '$1 '); };

  function fresh() {
    var t = Date.now(), bots = [];
    for (var i = 0; i < BOT_NICKS.length; i++) bots.push({ nick: BOT_NICKS[i], avatar: (i * 5 + 2) % 12, team: (i % 4) + 1, stars: 6 + ((i * 37) % 43), week: (i * 7) % 11 });
    var today = gameDay(t);
    var veteran = {
      id: 1000, code: 'K7Q2M9XAT4WE', nick: 'Звёздочка', avatar: 3, team: 2, visits: 11, stars: 10, cardStamps: 5, lastStampAt: t - 2 * DAY, lastVisitDay: today - 2,
      showInPosts: false, nickChanged: false, teamChanged: false, blocked: false, log: [{ day: today - 6, n: 1 }, { day: today - 4, n: 2 }, { day: today - 3, n: 3 }, { day: today - 2, n: 4 }],
      badges: [{ kind: 'winner', place: 2, seasonId: 3 }, { kind: 'moon', seasonId: 2 }], hall: [{ seasonId: 3, place: 5, total: 63, stars: 40 }, { seasonId: 2, place: 12, total: 41, stars: 22 }]
    };
    return {
      v: 1, shift: 0, nextId: 2000, barista: 'confirm',
      season: { id: 4, state: 'active', startDay: today - 8 },
      lastSeason: { id: 3, total: 63, winners: [{ place: 1, avatar: 4, nick: 'Кофеман', stars: 52 }, { place: 2, avatar: 3, nick: 'Звёздочка', stars: 47 }, { place: 3, avatar: 7, nick: 'Мята', stars: 44 }], teamWinner: 2, bonus: 3 },
      bots: bots, profiles: { 1000: veteran }, current: null, requests: [], links: {},
      rewards: [{ id: 1001, owner: 1000, kind: 'card', code: 'EP4-7TK', text: 'Эспрессо в подарок', status: 'issued', createdAt: t - 12 * DAY, expiresAt: t + 18 * DAY, issuedAt: t - 6 * DAY }]
    };
  }
  function load() { try { var s = JSON.parse(localStorage.getItem(KEY) || 'null'); if (s && s.v === 1) return s; } catch (e) { /* без хранилища игра живёт до перезагрузки панели */ } return fresh(); }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(S)); } catch (e) { /* то же */ } }
  function emit() { save(); listeners.forEach(function (fn) { try { fn(); } catch (e) { /* подписчик не должен ломать игру */ } }); }

  // ── Игроки, награды, рейтинг ──
  function player(token) { var id = String(token || '').replace(/^live-/, ''); return S.profiles[id] || null; }
  var tokenOf = function (p) { return 'live-' + p.id; };
  function waitingRewards(p) { sweep(); return S.rewards.filter(function (r) { return r.owner === p.id && r.status === 'waiting'; }); }
  function sweep() { var t = now(); S.rewards.forEach(function (r) { if (r.status === 'waiting' && r.expiresAt <= t) r.status = 'expired'; }); }
  function createReward(p, kind) {
    var r = { id: S.nextId++, owner: p.id, kind: kind, code: randCode(3) + '-' + randCode(3), text: REWARD_TEXT[kind], status: 'waiting', createdAt: now(), expiresAt: now() + 30 * DAY };
    S.rewards.push(r); return r;
  }
  function humans() { return Object.keys(S.profiles).map(function (k) { return S.profiles[k]; }); }
  /** Все участники рейтинга: боты и игроки; stars — за сезон или за неделю. */
  function board(scope) {
    var week = Math.ceil(seasonDay(now()) / 7), from = S.season.startDay + (week - 1) * 7;
    var list = S.bots.map(function (b) { return { nick: b.nick, avatar: b.avatar, team: b.team, stars: scope === 'week' ? b.week : b.stars, me: false }; });
    humans().forEach(function (p) {
      var stars = scope === 'week' ? p.log.filter(function (e) { return e.day >= from; }).reduce(function (a, e) { return a + e.n; }, 0) : p.stars;
      list.push({ nick: p.nick, avatar: p.avatar, team: p.team, stars: stars, me: p.id === (S.current && S.current.id), id: p.id });
    });
    list.sort(function (a, b) { return b.stars - a.stars || (a.nick < b.nick ? -1 : 1); });
    list.forEach(function (r, i) { r.place = i + 1; });
    return list;
  }

  // ── Заявка на штамп и бариста ──
  function lastRequest(p) { for (var i = S.requests.length - 1; i >= 0; i--) if (S.requests[i].player === p.id) return S.requests[i]; return null; }
  function statusOf(r) { return r.status === 'pending' && r.expiresAt <= now() ? 'expired' : r.status; }
  function pending() { for (var i = S.requests.length - 1; i >= 0; i--) { var r = S.requests[i]; if (statusOf(r) === 'pending') return r; } return null; }
  function waitMs(p) { return p.lastStampAt ? Math.max(0, p.lastStampAt + 30 * MIN - now()) : 0; }
  function schedule() {
    timers.forEach(clearTimeout); timers = [];
    var r = pending();
    if (!r || S.barista === 'manual') return;
    var id = r.id, delay = Math.max(1200, r.createdAt + 4500 - now());
    timers.push(setTimeout(function () { var cur = pending(); if (cur && cur.id === id) { if (S.barista === 'reject') reject(); else confirm(true); } }, delay));
  }
  /** Бариста подтверждает: штамп, при первом за день — визит, фаза и звёзды, на 8-м штампе — награда. */
  function confirm(auto) {
    var r = pending(); if (!r) return { ok: false, reason: 'no-request' };
    var p = S.profiles[r.player]; if (!p) return { ok: false, reason: 'no-player' };
    if (waitMs(p) > 0) { if (auto) { reject(); return { ok: false, reason: 'too-soon' }; } return { ok: false, reason: 'too-soon', waitMs: waitMs(p) }; }
    var t = now(); r.status = 'confirmed'; r.decidedAt = t;
    p.cardStamps += 1; p.lastStampAt = t;
    if (S.season.state === 'active' && p.lastVisitDay !== gameDay(t)) {
      p.lastVisitDay = gameDay(t); p.visits += 1;
      var before = phaseOf(p.visits - 1), after = phaseOf(p.visits), gain = 0;
      for (var f = before + 1; f <= after; f++) gain += STARS_BY_PHASE[f - 1];
      if (before === 8) gain += 1;                       // визит после полнолуния даёт ещё звезду
      if (gain) { p.stars += gain; p.log.push({ day: gameDay(t), n: gain }); }
      if (after === 8 && before < 8) { createReward(p, 'full-moon'); p.badges.push({ kind: 'moon', seasonId: S.season.id }); }
    }
    if (p.cardStamps >= 8) { p.cardStamps = 0; createReward(p, 'card'); }
    emit(); return { ok: true };
  }
  function reject() { var r = pending(); if (!r) return; r.status = 'rejected'; r.decidedAt = now(); emit(); }
  function issue(id) { var r = S.rewards.filter(function (x) { return x.id === id; })[0]; if (r && r.status === 'waiting') { r.status = 'issued'; r.issuedAt = now(); emit(); } }
  function cancelReward(id) { var r = S.rewards.filter(function (x) { return x.id === id; })[0]; if (r && r.status === 'waiting') { r.status = 'cancelled'; emit(); } }

  // ── Время, сезон ──
  function skip(ms) { S.shift += ms; sweep(); emit(); schedule(); }
  /** Перейти на 04:10 следующего игрового дня: боты набирают звёзды, награды и заявки стареют. */
  function nextDay() {
    var t = now(), boundary = (gameDay(t) + 1) * DAY + DAY_SHIFT * HOUR + new Date(t).getTimezoneOffset() * MIN;
    S.shift += boundary - t + 10 * MIN;
    var week0 = Math.ceil((seasonDay(now()) - 1) / 7), week1 = Math.ceil(seasonDay(now()) / 7);
    S.bots.forEach(function (b, i) { var g = Math.random() < .45 ? 1 + (i % 3) : 0; b.stars += g; b.week = week1 !== week0 ? g : b.week + g; });
    sweep(); emit(); schedule();
  }
  function endSeason() {
    if (S.season.state !== 'active') return;
    var all = board('season'), total = all.length, winners = all.slice(0, 3).map(function (r) { return { place: r.place, avatar: r.avatar, nick: r.nick, stars: r.stars }; });
    var score = [0, 0, 0, 0, 0], active = [0, 0, 0, 0, 0];
    all.forEach(function (r) { if (r.team && r.stars > 0) { score[r.team] += r.stars; active[r.team] += 1; } });
    var win = 1; for (var k = 2; k <= 4; k++) if (active[k] && score[k] / active[k] > (active[win] ? score[win] / active[win] : -1)) win = k;
    S.lastSeason = { id: S.season.id, total: total, winners: winners, teamWinner: win, bonus: 3 };
    humans().forEach(function (p) {
      var row = all.filter(function (r) { return r.id === p.id; })[0];
      p.history = p.history || {};
      if (p.stars > 0 && row) {
        p.history[S.season.id] = { place: row.place, stars: p.stars, visits: p.visits, total: total };
        p.hall.unshift({ seasonId: S.season.id, place: row.place, total: total, stars: p.stars });
        if (row.place === 1) p.badges.push({ kind: 'winner', place: 1, seasonId: S.season.id });
        if (row.place <= 3) createReward(p, 'place');
      }
      if (p.team === win && p.visits >= 3) p.badges.push({ kind: 'team', place: win, seasonId: S.season.id });
      p.teamBonus = p.team === win && p.visits >= 3 ? 3 : 0;
    });
    S.season.state = 'between'; emit();
  }
  function startSeason() {
    if (S.season.state === 'active') return;
    S.season = { id: S.season.id + 1, state: 'active', startDay: gameDay(now()) };
    humans().forEach(function (p) { p.visits = 0; p.stars = p.teamBonus || 0; p.log = []; p.lastVisitDay = null; p.nickChanged = false; p.teamChanged = false; p.teamBonus = 0; });
    S.bots.forEach(function (b, i) { b.stars = 1 + (i % 5); b.week = i % 3; });
    emit();
  }
  function reset() { timers.forEach(clearTimeout); S = fresh(); emit(); }
  /** Вернуть игрока «Звёздочка» (код K7Q2 M9XA T4WE) и дать токен: для кнопок панели «войти как ветеран». */
  function ensureVeteran() { if (!S.profiles[1000]) { S.profiles[1000] = fresh().profiles[1000]; } S.current = S.profiles[1000]; emit(); return tokenOf(S.profiles[1000]); }

  // ── Ответы «сервера» ──
  var ok = function (json, status) { return { status: status || 200, json: json }; };
  var fail = function (status, error) { return { status: status, json: { error: error } }; };
  function nickError(nick, except) {
    var n = nick.trim();
    if (n.length < 3 || n.length > 16 || !/^[\p{L}\p{N} \-]+$/u.test(n)) return 'bad-nick';
    var low = n.toLowerCase();
    if (RESERVED.indexOf(low) > -1) return 'nick-reserved';
    if (RUDE.some(function (w) { return low.indexOf(w) > -1; })) return 'nick-rude';
    if (S.bots.some(function (b) { return b.nick.toLowerCase() === low; }) || humans().some(function (p) { return p !== except && p.nick.toLowerCase() === low; })) return 'nick-taken';
    return '';
  }
  function me(p) {
    var t = now(), wait = waitMs(p);
    return {
      nick: p.nick, avatar: p.avatar, team: p.team, visits: p.visits, stars: p.stars, cardStamps: p.cardStamps, phase: phaseOf(p.visits), seasonState: S.season.state,
      blocked: p.blocked, nickReset: false, nickLocked: p.nickChanged, showInPosts: p.showInPosts, nextStampAt: wait > 0 ? t + wait : null, rewardsWaiting: waitingRewards(p).length, dayShiftHour: DAY_SHIFT
    };
  }
  function ratingFor(p, scope) {
    if (S.season.state !== 'active') return { state: S.season.state, top: [], me: null, total: 0 };
    var all = board(scope), listed = all.filter(function (r) { return r.stars > 0 || r.me; });
    var top = listed.slice(0, 20).map(function (r) { return { place: r.place, avatar: r.avatar, nick: r.nick, stars: r.stars, me: r.me && r.id === p.id }; });
    var mine = listed.filter(function (r) { return r.id === p.id; })[0];
    var outside = mine && mine.place > 20 ? { place: mine.place, avatar: mine.avatar, nick: mine.nick, stars: mine.stars, me: true } : null;
    var data = { state: 'active', top: top, me: outside, total: listed.length };
    if (scope === 'week') { var d = seasonDay(now()); data.week = { n: Math.ceil(d / 7), of: 5, fromDay: (Math.ceil(d / 7) - 1) * 7 + 1, toDay: Math.min(29, Math.ceil(d / 7) * 7), dayOfWeek: ((d - 1) % 7) + 1, len: 7 }; }
    return data;
  }
  function teamsFor(p) {
    var score = [0, 0, 0, 0, 0], active = [0, 0, 0, 0, 0];
    board('season').forEach(function (r) { if (r.team && r.stars > 0) { score[r.team] += r.stars; active[r.team] += 1; } });
    var list = [1, 2, 3, 4].map(function (i) { return { id: i, name: TEAM_NAMES[i - 1], active: active[i], score: active[i] ? Math.round(score[i] / active[i] * 100) / 100 : 0, mine: p.team === i }; });
    var order = list.slice().sort(function (a, b) { return b.score - a.score; });
    list.forEach(function (t) { t.place = t.score > 0 ? order.indexOf(t) + 1 : null; });
    var day = seasonDay(now());
    return { state: S.season.state, mine: p.team, change: p.team == null ? 'first' : p.teamChanged ? 'limit' : day > TEAM_LAST_DAY ? 'locked' : 'open', day: day, lastDay: TEAM_LAST_DAY, teams: list };
  }
  function seasonResult(p) {
    var ls = S.lastSeason, h = p.history && p.history[ls.id];
    if (!ls) return { season: null, badges: [], hall: [], winners: [] };
    var mine = p.team ? { id: p.team, name: TEAM_NAMES[p.team - 1], place: p.team === ls.teamWinner ? 1 : 2 } : null;
    var place = S.rewards.filter(function (r) { return r.owner === p.id && r.kind === 'place' && r.status === 'waiting'; })[0];
    return {
      season: { id: ls.id }, total: ls.total, me: h ? { place: h.place, stars: h.stars, visits: h.visits } : (p.id === 1000 && ls.id === 3 ? { place: 5, stars: 40, visits: 19 } : null),
      team: { winner: { id: ls.teamWinner, name: TEAM_NAMES[ls.teamWinner - 1] }, mine: mine, bonus: ls.bonus, needVisits: mine && mine.place === 1 && !(p.history && p.history[ls.id] && p.history[ls.id].visits >= 3) && p.id !== 1000 ? 3 : 0 },
      reward: place ? { text: place.text, expiresAt: place.expiresAt } : null, winners: ls.winners, badges: p.badges, hall: p.hall
    };
  }
  /** Главный вход: то же, что отвечает сервер на /api/guest/*. */
  function call(method, path, body, token) {
    var bare = String(path).split('?')[0], scope = String(path).indexOf('scope=week') > -1 ? 'week' : 'season', p = player(token);
    if (method === 'GET' && bare === '/team-names') return ok({ teams: [1, 2, 3, 4].map(function (i) { return { id: i, name: TEAM_NAMES[i - 1], art: null }; }) });
    if (method === 'POST' && bare === '/join') {
      var nick = String(body && body.nick || ''), team = body && body.team, err = nickError(nick, null);
      if (err) return fail(err === 'nick-taken' ? 409 : 400, err);
      if (team == null) return fail(400, 'team-required');
      if ([1, 2, 3, 4].indexOf(team) < 0) return fail(400, 'bad-team');
      var id = S.nextId++, code = randCode(12);
      S.profiles[id] = { id: id, code: code, nick: nick.trim(), avatar: id % 12, team: team, visits: 0, stars: 0, cardStamps: 0, lastStampAt: null, lastVisitDay: null, showInPosts: false, nickChanged: false, teamChanged: false, blocked: false, log: [], badges: [], hall: [] };
      S.current = S.profiles[id]; emit();
      return ok({ token: tokenOf(S.current), recoveryCode: pretty(code) }, 201);
    }
    if (method === 'POST' && bare === '/recover') {
      var c = norm(body && body.code), found = humans().filter(function (x) { return x.code === c; })[0];
      if (c.length !== 12 || !found) return fail(400, 'bad-code');
      found.code = randCode(12); S.current = found; emit();
      return ok({ token: tokenOf(found), recoveryCode: pretty(found.code) });
    }
    if (method === 'POST' && bare === '/tag-peek') {
      if (forceTag !== 'ok') return fail({ replayed: 409, expired: 410, bad: 403, limit: 429 }[forceTag], { replayed: 'tag-replayed', expired: 'link-expired', bad: 'bad-tag', limit: 'rate-limit' }[forceTag]);
      var e = String(body && body.picc || ''); if (!e || !body.cmac) return fail(403, 'bad-tag');
      var l = S.links[e] || (S.links[e] = { seenAt: now(), used: false }); emit();
      return ok({ expiresAt: l.seenAt + 10 * MIN, used: l.used });
    }
    if (!p) return fail(401, 'unauthorized');
    if (method === 'GET' && bare === '/me') return ok(me(p));
    if (method === 'GET' && bare === '/rating') return ok(ratingFor(p, scope));
    if (method === 'GET' && bare === '/teams') return ok(teamsFor(p));
    if (method === 'GET' && bare === '/season-result') return ok(seasonResult(p));
    if (method === 'GET' && bare === '/rewards') {
      sweep();
      var mine = S.rewards.filter(function (r) { return r.owner === p.id; });
      var map = function (r) { return { id: r.id, kind: r.kind, code: r.code, text: r.text, status: r.status, expiresAt: r.expiresAt, issuedAt: r.issuedAt }; };
      return ok({ waiting: mine.filter(function (r) { return r.status === 'waiting'; }).map(map), closed: mine.filter(function (r) { return r.status !== 'waiting'; }).sort(function (a, b) { return b.id - a.id; }).slice(0, 8).map(map) });
    }
    if (method === 'GET' && bare === '/request') { var lr = lastRequest(p); return ok({ request: lr ? { id: lr.id, status: statusOf(lr), expiresAt: lr.expiresAt } : null }); }
    if (method === 'POST' && bare === '/stamp-request') {
      if (forceTag !== 'ok') return fail({ replayed: 409, expired: 410, bad: 403, limit: 429 }[forceTag], { replayed: 'tag-replayed', expired: 'link-expired', bad: 'bad-tag', limit: 'rate-limit' }[forceTag]);
      var pe = String(body && body.picc || ''); if (!pe || !body.cmac) return fail(403, 'bad-tag');
      var link = S.links[pe]; if (link && link.used) return fail(409, 'tag-replayed');
      if (link && now() - link.seenAt > 10 * MIN) return fail(410, 'link-expired');
      S.links[pe] = { seenAt: link ? link.seenAt : now(), used: true };
      var cur = lastRequest(p);
      if (cur && statusOf(cur) === 'pending') { emit(); return ok({ requestId: cur.id }); }
      var req = { id: S.nextId++, player: p.id, status: 'pending', createdAt: now(), expiresAt: now() + 10 * MIN };
      S.requests.push(req); emit(); schedule();
      return ok({ requestId: req.id }, 201);
    }
    if (method === 'DELETE' && bare === '/request') {
      var pr = lastRequest(p); if (!pr || statusOf(pr) !== 'pending') return fail(409, 'not-pending');
      pr.status = 'cancelled'; emit(); return ok({ ok: true });
    }
    if (method === 'POST' && bare === '/recovery-code') { p.code = randCode(12); emit(); return ok({ recoveryCode: pretty(p.code) }); }
    if (method === 'PATCH' && bare === '/profile') {
      var b = body || {};
      if (b.avatar !== undefined && !(Number.isInteger(b.avatar) && b.avatar >= 0 && b.avatar < 12)) return fail(400, 'bad-avatar');
      if (b.team !== undefined) {
        if ([1, 2, 3, 4].indexOf(b.team) < 0) return fail(400, 'bad-team');
        if (b.team !== p.team) {
          if (p.team != null && p.teamChanged) return fail(409, 'team-limit');
          if (p.team != null && seasonDay(now()) > TEAM_LAST_DAY) return fail(409, 'team-locked');
        }
      }
      if (b.nick !== undefined && b.nick.trim() !== p.nick) {
        if (p.nickChanged) return fail(409, 'nick-limit');
        var ne = nickError(b.nick, p); if (ne) return fail(ne === 'nick-taken' ? 409 : 400, ne);
      }
      if (b.avatar !== undefined) p.avatar = b.avatar;
      if (b.nick !== undefined && b.nick.trim() !== p.nick) { p.nick = b.nick.trim(); p.nickChanged = true; }
      if (b.team !== undefined && b.team !== p.team) { if (p.team != null) p.teamChanged = true; p.team = b.team; }
      if (b.showInPosts !== undefined) p.showInPosts = !!b.showInPosts;
      emit(); return ok(me(p));
    }
    if (method === 'DELETE' && bare === '/me') {
      delete S.profiles[p.id]; S.requests = S.requests.filter(function (r) { return r.player !== p.id; }); S.rewards = S.rewards.filter(function (r) { return r.owner !== p.id; });
      if (S.current && S.current.id === p.id) S.current = null;
      emit(); schedule(); return ok({ ok: true });
    }
    return fail(404, 'live-no-route');
  }

  /** Что показывает консоль бариста: заявка, награды, время. */
  function desk() {
    sweep();
    var r = pending(), p = r && S.profiles[r.player];
    var rewards = S.rewards.filter(function (x) { return x.status === 'waiting'; }).map(function (x) { var o = S.profiles[x.owner]; return { id: x.id, code: x.code, text: x.text, nick: o ? o.nick : '—', expiresAt: x.expiresAt }; });
    var t = now();
    return {
      request: r ? { id: r.id, nick: p ? p.nick : '—', cardStamps: p ? p.cardStamps : 0, expiresAt: r.expiresAt, waitMs: p ? waitMs(p) : 0 } : null,
      rewards: rewards, mode: S.barista, season: { id: S.season.id, state: S.season.state, day: seasonDay(t) }, at: t, shifted: S.shift,
      players: humans().length, current: S.current ? { nick: S.current.nick, visits: S.current.visits, stars: S.current.stars, cardStamps: S.current.cardStamps } : null
    };
  }
  function setMode(m) { S.barista = m; emit(); schedule(); }
  function setTag(v) { forceTag = v; }


  // Приложение в рамке (app.js, ?frame=1) перед каждым запросом спрашивает window.parent.__lunaLiveApi; null — «режим другой», тогда идёт обычный запрос.
  // Скрипт подключается без defer, до рамки, чтобы самый первый запрос приложения уже шёл сюда, а не на сервер. Режим и сеть берутся из панели (phone-dev.js).
  function panel() { try { return window.__phoneDevState ? window.__phoneDevState() : JSON.parse(localStorage.getItem('luna.phonedev.2') || '{}'); } catch (e) { return {}; } }
  window.__lunaLiveApi = function (method, path, body, token) {
    var s = panel();
    if ((s.data || 'live') !== 'live') return null;
    forceTag = s.tagResult || 'ok';
    var net = s.net || 'ok';
    return new Promise(function (resolve) {
      setTimeout(function () {
        var bare = String(path).split('?')[0];
        if (net === 'offline') return resolve({ status: 0, json: { error: 'offline' } });
        if (net === 'error') return resolve({ status: 500, json: { error: 'server' } });
        if (net === 'expired' && bare !== '/team-names') return resolve({ status: 401, json: { error: 'unauthorized' } });
        resolve(call(method, path, body, token));
      }, net === 'slow' ? 2500 : 70);
    });
  };

  schedule();
  window.LunaLive = { call: call, desk: desk, confirm: function () { return confirm(false); }, reject: reject, issue: issue, cancelReward: cancelReward, setMode: setMode, setTag: setTag,
    skip: skip, nextDay: nextDay, endSeason: endSeason, startSeason: startSeason, reset: reset, ensureVeteran: ensureVeteran, now: now, onChange: function (fn) { listeners.push(fn); }, tokenOf: tokenOf, current: function () { return S.current; } };
})();
