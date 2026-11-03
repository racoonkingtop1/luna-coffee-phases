// Правка 5б: рисунок созвездия. Проверка формы и лимитов, хранение, API владельца и гостя, согласованность клиентского скрипта (SPEC 14.8в).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import { openDb, addSeason } from '../src/db/store.js';
import { validArt, teamArts, saveTeamArt, ART } from '../src/db/team-art.js';
import { createOwner } from '../src/db/owner.js';
import { createApi } from '../src/api/server.js';

const at = (iso) => Date.parse(iso + '+05:00');
const ok = [{ t: 'p', p: [[10, 10], [50, 60], [80, 20]] }, { t: 'l', p: [[10, 80], [80, 80]], w: 2.4 }, { t: 'c', x: 48, y: 48, r: 12, w: 0.3 }];
const line = { t: 'l', p: [[10, 10], [20, 20]] };
const wave = (n, k = 0) => Array.from({ length: n }, (_, i) => [10 + (i % 80), 10 + ((i + k) % 70)]);

test('проверка рисунка: допустимые фигуры проходят, лишнее и выход за рамку — нет', () => {
  assert.equal(validArt(ok), true);
  assert.equal(validArt([{ t: 'c', x: 7, y: 48, r: 1 }]), true, 'самый маленький кружок');
  const bads = [
    [], null, 'x', {},
    [{ t: 'p', p: [[10, 10]] }],                                                   // одна точка
    [{ t: 'p', p: [[5, 10], [20, 20]] }], [{ t: 'p', p: [[10, 10], [20, 91]] }],   // за рамкой 6–90
    [{ t: 'p', p: [[10.5, 10], [20, 20]] }],                                       // не целые координаты
    [{ t: 'l', p: [[10, 10], [20, 20], [30, 30]] }],                               // у линии две точки
    [{ t: 'c', x: 10, y: 48, r: 6 }],                                              // кружок вылезает за рамку
    [{ t: 'c', x: 48, y: 48, r: 0 }], [{ t: 'c', x: 48, y: 48, r: 43 }],
    [{ t: 'q', p: [[10, 10], [20, 20]] }],                                         // неизвестная фигура
    [{ ...line, w: 0.1 }], [{ ...line, w: 13 }], [{ ...line, w: 'x' }], [{ ...line, w: 1.234 }],
    [{ ...line, onload: 'x' }],                                                    // лишнее поле
    Array.from({ length: ART.shapes + 1 }, () => line),                            // больше 40 фигур
    [{ t: 'p', p: wave(121) }],                                                    // больше 120 точек в линии
    Array.from({ length: 6 }, () => ({ t: 'p', p: wave(110) })),                   // больше 600 точек всего
  ];
  for (const bad of bads) assert.equal(validArt(bad), false, JSON.stringify(bad).slice(0, 80));
});

test('хранение: четыре места, сохранить, заменить, убрать; повтор ничего не меняет', () => {
  const db = openDb();
  assert.deepEqual(teamArts(db), [null, null, null, null]);
  assert.throws(() => saveTeamArt(db, 9, ok), /bad-team/);
  assert.throws(() => saveTeamArt(db, 1, [{ t: 'p', p: [[1, 1], [2, 2]] }]), /bad-art/);
  assert.deepEqual(saveTeamArt(db, 3, ok), { before: 'none', after: 'art' });
  assert.equal(saveTeamArt(db, 3, ok), null, 'тот же рисунок — без изменений');
  assert.deepEqual(teamArts(db).map(a => !!a), [false, false, true, false]);
  assert.deepEqual(saveTeamArt(db, 3, [ok[0]]), { before: 'art', after: 'art' });
  assert.deepEqual(saveTeamArt(db, 3, null), { before: 'art', after: 'none' });
  assert.equal(saveTeamArt(db, 3, []), null, 'убирать нечего');
  assert.deepEqual(teamArts(db), [null, null, null, null]);
});

test('API: владелец рисует и убирает, гость видит рисунок, ошибки и журнал', async () => {
  const db = openDb();
  addSeason(db, { startsAt: at('2026-11-01T00:00:00'), endsAt: at('2026-11-30T00:00:00') });
  const t = { now: at('2026-11-10T10:00:00') };
  createOwner(db, { login: 'boss', password: 'test-password-12345', now: t.now });
  const server = createApi({ db, now: () => t.now, verifyTag: () => ({ ok: true, uid: 'U', counter: 1 }), pepper: 'test-pepper' });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  try {
    const base = `http://127.0.0.1:${server.address().port}`;
    const call = async (method, path, token, body) => {
      const res = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body === undefined ? undefined : JSON.stringify(body) });
      return { status: res.status, json: await res.json() };
    };
    const o = (await call('POST', '/api/owner/login', null, { login: 'boss', password: 'test-password-12345' })).json.token;
    assert.equal((await call('POST', '/api/owner/team-art', null, { team: 1, art: ok })).status, 401);
    assert.deepEqual((await call('GET', '/api/guest/team-names', null)).json.teams.map(x => x.art), [null, null, null, null]);
    const bad = await call('POST', '/api/owner/team-art', o, { team: 1, art: [{ t: 'p', p: [[1, 1], [2, 2]] }] });
    assert.deepEqual([bad.status, bad.json.error], [400, 'bad-art']);
    assert.equal((await call('POST', '/api/owner/team-art', o, { team: 1 })).json.error, 'bad-art', 'без поля art');
    assert.equal((await call('POST', '/api/owner/team-art', o, { team: 7, art: ok })).json.error, 'bad-team');
    const saved = await call('POST', '/api/owner/team-art', o, { team: 2, art: ok });
    assert.equal(saved.status, 200);
    assert.deepEqual(saved.json.teamArt[1], ok);
    assert.deepEqual((await call('GET', '/api/owner/reward-options', o)).json.teamArt[1], ok);
    assert.deepEqual((await call('GET', '/api/guest/team-names', null)).json.teams.map(x => !!x.art), [false, true, false, false]);
    // рисунок больше 4096 знаков, но в пределах 6000, принимается: для него поднят предел тела запроса
    const big = Array.from({ length: 14 }, (_, k) => ({ t: 'p', p: Array.from({ length: 40 }, (_, i) => [10 + i * 2, 10 + k * 6 + (i % 2)]) }));
    const size = JSON.stringify(big).length;
    assert.ok(size > 4096 && size <= 6000, String(size));
    assert.equal((await call('POST', '/api/owner/team-art', o, { team: 4, art: big })).status, 200);
    assert.equal((await call('POST', '/api/owner/team-art', o, { team: 2, art: null })).status, 200);
    assert.deepEqual((await call('GET', '/api/guest/team-names', null)).json.teams.map(x => !!x.art), [false, false, false, true]);
    await call('POST', '/api/owner/team-art', o, { team: 2, art: null });   // повтор: записи в журнале нет
    const log = (await call('GET', '/api/owner/audit', o)).json.items.filter(e => e.action === 'team-art').map(e => `${e.target}: ${e.detail}`);
    assert.deepEqual(log.sort(), ['2: рисунок нарисован', '2: рисунок убран', '4: рисунок нарисован']);
  } finally { server.close(); }
});

test('клиентский скрипт: пределы те же, сглаженные линии проходят проверку сервера', () => {
  const ctx = { window: {}, document: {} };
  vm.runInNewContext(fs.readFileSync('design/teamart.js', 'utf8'), ctx);
  const T = ctx.window.TeamArt;
  assert.deepEqual([T.LIMITS.rmin, T.LIMITS.rmax, T.LIMITS.shapes, T.LIMITS.points, T.LIMITS.line, T.LIMITS.bytes], [ART.rmin, ART.rmax, ART.shapes, ART.points, ART.line, ART.bytes]);
  assert.deepEqual([T.MIN, T.MAX, T.WU.min, T.WU.max], [ART.min, ART.max, ART.wmin, ART.wmax]);
  for (const [k, sample] of Object.entries(T.SAMPLES)) {
    assert.equal(validArt(sample), true, 'образец ' + k);
    const r = T.smooth(sample);
    assert.equal(validArt(r.shapes), true, 'после сглаживания ' + k);
    assert.equal(validArt(T.smooth(r.shapes).shapes), true, 'после повторного ' + k);
  }
  let seed = 7; const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647 - .5;
  const cases = {
    line: Array.from({ length: 30 }, (_, i) => [10 + i * 2.5, 40 + rnd() * 3].map(Math.round)),
    circle: Array.from({ length: 40 }, (_, i) => { const a = i / 39 * Math.PI * 2; return [48 + Math.cos(a) * 20 + rnd() * 3, 48 + Math.sin(a) * 20 + rnd() * 3].map(Math.round); }),
    curve: Array.from({ length: 50 }, (_, i) => [10 + i * 1.6, 48 + Math.sin(i / 5) * 18 + rnd() * 2].map(Math.round)),
    edge: Array.from({ length: 30 }, (_, i) => [6 + i * 2.8, 6 + Math.abs(rnd()) * 2].map(Math.round)),
  };
  for (const [name, p] of Object.entries(cases)) {
    const r = T.smooth([{ t: 'p', p, w: 1.8 }]);
    assert.ok(r.changed, name);
    assert.equal(validArt(r.shapes), true, name + ': ' + JSON.stringify(r.shapes).slice(0, 100));
    assert.equal(r.shapes[0].w, 1.8, name + ': толщина сохраняется');
    if (name !== 'edge') assert.equal(r.counts[name], 1, name + ' распознана как ' + JSON.stringify(r.counts));
  }
  assert.ok(!T.smooth([{ t: 'c', x: 48, y: 48, r: 10 }, { t: 'l', p: [[10, 10], [60, 10]] }]).changed, 'круги и прямые уже ровные');
  assert.match(T.svg(ok), /^<svg.*<\/svg>$/s);
  assert.doesNotMatch(T.svg([{ t: 'l', p: [['"><script>', 1], [2, 2]] }]), /script/);
});
