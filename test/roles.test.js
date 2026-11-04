// Часть 6д2: роль «управляющий» — приглашение, временный пароль, права по белому списку, отключение, смена роли (SPEC 14.8г-д).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { openDb } from '../src/db/store.js';
import { createOwner, auditList } from '../src/db/owner.js';
import { createApi } from '../src/api/server.js';
import { inviteUser, setUserDisabled, setUserRole, listUsers, managerMay, mustChangeMay } from '../src/db/users.js';

const T0 = Date.parse('2026-11-10T10:00:00+05:00');
const BOSS = 'test-password-12345', MGR = 'manager-password-123';
const codeOf = (fn) => { try { fn(); } catch (e) { return e.message; } return null; };

async function boot() {
  const db = openDb();
  let t = T0;
  createOwner(db, { login: 'boss', password: BOSS, now: t });
  const server = createApi({ db, now: () => t, verifyTag: () => ({ ok: true, uid: 'U', counter: 1 }), pepper: 'test-pepper' });
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (method, path, token, body) => {
    const r = await fetch(base + path, { method, headers: { 'content-type': 'application/json', ...(token ? { authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
    return { status: r.status, json: await r.json().catch(() => ({})) };
  };
  const login = (l, p) => call('POST', '/api/owner/login', null, { login: l, password: p });
  return { db, server, call, login, tick: (ms) => { t += ms; }, close: () => server.close() };
}

test('приглашение: временный пароль виден один раз, в журнал и в список не попадает', async () => {
  const x = await boot();
  try {
    const o = (await x.login('boss', BOSS)).json.token;
    const bad = [{ name: '', login: 'irina-luna' }, { name: 'Ирина', login: 'ир' }, { name: 'Ирина', login: 'irina luna' }, { name: 'Ирина', login: 'a'.repeat(33) }, { name: 'я'.repeat(41), login: 'irina-luna' }];
    for (const b of bad) assert.equal((await x.call('POST', '/api/owner/users', o, b)).status, 400, JSON.stringify(b));
    const inv = await x.call('POST', '/api/owner/users', o, { name: 'Ирина', login: 'Irina-Luna' });
    assert.equal(inv.status, 200);
    assert.match(inv.json.tempPassword, /^[A-HJKMNP-Z2-9]{3}-[A-HJKMNP-Z2-9]{3}-[A-HJKMNP-Z2-9]{3}$/);
    assert.equal(inv.json.inviteUntil, T0 + 24 * 3_600_000);
    assert.equal((await x.call('POST', '/api/owner/users', o, { name: 'Другая', login: 'irina-luna' })).json.error, 'login-taken', 'логин без учёта регистра');
    const list = await x.call('GET', '/api/owner/users', o);
    assert.deepEqual(list.json.users.map(u => [u.login, u.role, u.status]), [['boss', 'owner', 'active'], ['Irina-Luna', 'manager', 'invited']]);
    assert.ok(!JSON.stringify(list.json).includes(inv.json.tempPassword), 'в списке пароля нет');
    const dump = JSON.stringify(x.db.prepare('SELECT * FROM audit_log').all()) + JSON.stringify(x.db.prepare('SELECT pass_hash FROM owners').all());
    assert.ok(!dump.includes(inv.json.tempPassword), 'ни в журнале, ни в базе открытого пароля нет');
    assert.deepEqual(x.db.prepare("SELECT action, target FROM audit_log WHERE action = 'user-invite'").all().map(r => [r.action, r.target]), [['user-invite', 'Irina-Luna']]);
  } finally { x.close(); }
});

test('приглашение просит свежий пароль владельца', async () => {
  const x = await boot();
  try {
    const o = (await x.login('boss', BOSS)).json.token;
    x.tick(6 * 60_000);
    const r = await x.call('POST', '/api/owner/users', o, { name: 'Ирина', login: 'irina-luna' });
    assert.deepEqual([r.status, r.json.error], [403, 'reauth']);
  } finally { x.close(); }
});

test('первый вход: с временным паролем открыты только «кто я» и смена пароля', async () => {
  const x = await boot();
  try {
    const o = (await x.login('boss', BOSS)).json.token;
    const { tempPassword } = (await x.call('POST', '/api/owner/users', o, { name: 'Ирина', login: 'irina-luna' })).json;
    const lg = await x.login('irina-luna', tempPassword);
    assert.deepEqual([lg.status, lg.json.role, lg.json.mustChange], [200, 'manager', true]);
    const m = lg.json.token;
    const me = await x.call('GET', '/api/owner/me', m);
    assert.deepEqual([me.status, me.json.mustChange, me.json.role], [200, true, 'manager']);
    for (const [method, path] of [['GET', '/api/owner/stock'], ['GET', '/api/owner/overview'], ['POST', '/api/owner/stock/writeoff'], ['GET', '/api/owner/users']]) {
      const r = await x.call(method, path, m, method === 'POST' ? {} : undefined);
      assert.deepEqual([r.status, r.json.error], [403, 'must-change'], `${method} ${path}`);
    }
    assert.equal((await x.call('POST', '/api/owner/password', m, { password: 'short' })).json.error, 'bad-password');
    assert.equal((await x.call('POST', '/api/owner/password', m, { password: MGR })).status, 200);
    assert.equal((await x.call('GET', '/api/owner/stock', m)).status, 200, 'после смены кабинет открыт');
    assert.equal((await x.login('irina-luna', tempPassword)).status, 401, 'временный пароль больше не подходит');
    x.tick(40_000);                                              // после ошибки у записи короткая задержка
    const again = await x.login('irina-luna', MGR);
    assert.deepEqual([again.status, again.json.mustChange], [200, false]);
    assert.equal(listUsers(x.db, T0).find(u => u.login === 'irina-luna').status, 'active');
  } finally { x.close(); }
});

test('приглашение истекает через 24 часа: вход закрыт, «Пригласить снова» выдаёт новый пароль', async () => {
  const x = await boot();
  try {
    const o = (await x.login('boss', BOSS)).json.token;
    const inv = (await x.call('POST', '/api/owner/users', o, { name: 'Ирина', login: 'irina-luna' })).json;
    x.tick(24 * 3_600_000 + 1000);
    const o2 = (await x.login('boss', BOSS)).json.token;
    const late = await x.login('irina-luna', inv.tempPassword);
    assert.deepEqual([late.status, late.json.error], [403, 'invite-expired']);
    assert.equal((await x.login('irina-luna', 'wrong-password-123')).status, 401, 'чужому причину не раскрываем');
    x.tick(40_000);
    assert.equal((await x.call('GET', '/api/owner/users', o2)).json.users[1].status, 'expired');
    const re = (await x.call('POST', `/api/owner/users/${inv.id}/reinvite`, o2)).json;
    assert.notEqual(re.tempPassword, inv.tempPassword);
    assert.equal((await x.login('irina-luna', inv.tempPassword)).status, 401, 'старый пароль не действует');
    x.tick(40_000);
    assert.equal((await x.login('irina-luna', re.tempPassword)).status, 200);
  } finally { x.close(); }
});

test('отозвать можно только не вошедшего; вошедшего отзывать нельзя', async () => {
  const x = await boot();
  try {
    const o = (await x.login('boss', BOSS)).json.token;
    const a = (await x.call('POST', '/api/owner/users', o, { name: 'Сергей', login: 'sergey' })).json;
    assert.equal((await x.call('POST', `/api/owner/users/${a.id}/revoke`, o)).status, 200);
    assert.equal((await x.login('sergey', a.tempPassword)).status, 401, 'отозванный не входит');
    const b = (await x.call('POST', '/api/owner/users', o, { name: 'Ирина', login: 'irina-luna' })).json;
    const m = (await x.login('irina-luna', b.tempPassword)).json.token;
    await x.call('POST', '/api/owner/password', m, { password: MGR });
    assert.equal((await x.call('POST', `/api/owner/users/${b.id}/revoke`, o)).json.error, 'bad-state');
    assert.equal((await x.call('POST', `/api/owner/users/${b.id}/reinvite`, o)).json.error, 'bad-state');
    assert.equal((await x.call('POST', '/api/owner/users/9999/revoke', o)).status, 404);
  } finally { x.close(); }
});

async function manager(x) {
  const o = (await x.login('boss', BOSS)).json.token;
  const inv = (await x.call('POST', '/api/owner/users', o, { name: 'Ирина', login: 'irina-luna' })).json;
  const m = (await x.login('irina-luna', inv.tempPassword)).json.token;
  await x.call('POST', '/api/owner/password', m, { password: MGR });
  return { o, m, id: inv.id };
}

test('права управляющего: калькулятор и просмотр игры — да; запись в игре, система, журнал — отказ owner-only', async () => {
  const x = await boot();
  try {
    const { m } = await manager(x);
    for (const path of ['/overview', '/stock', '/stock/items/1', '/shifts', '/purchase', '/reports', '/menu', '/rewards', '/reward-options', '/params', '/seasons', '/players', '/top-week', '/stamp-log', '/me']) {
      const r = await x.call('GET', '/api/owner' + path, m);
      assert.notEqual(r.status, 403, `GET ${path} доступен`);
      assert.ok(r.status !== 401, path);
    }
    for (const path of ['/audit', '/stand', '/users', '/settings']) {
      const r = await x.call('GET', '/api/owner' + path, m);
      assert.deepEqual([r.status, r.json.error], [403, 'owner-only'], `GET ${path}`);
    }
    const denied = ['/tag', '/params', '/settings/calc', '/settings/categories', '/seasons', '/seasons/1', '/seasons/1/pause', '/seasons/1/close', '/players/1/hide', '/players/1/reset-nick', '/players/1/block',
      '/pairing-code', '/baristas', '/baristas/1/disable', '/baristas/1/unlock', '/baristas/1/pin', '/devices/1/disable', '/rewards/1/cancel', '/reward-usage/1/write', '/reward-usage/1/ack',
      '/reward-options', '/team-art', '/users', '/users/1/role', '/users/1/disabled', '/users/1/revoke', '/users/1/reinvite'];
    for (const path of denied) {
      const r = await x.call('POST', '/api/owner' + path, m, {});
      assert.deepEqual([r.status, r.json.error], [403, 'owner-only'], `POST ${path}`);
    }
    // калькулятор: запрос доходит до обработчика (400 за плохие данные, а не 403)
    assert.equal((await x.call('POST', '/api/owner/stock/writeoff', m, {})).status === 403, false);
    assert.equal((await x.call('POST', '/api/owner/shifts', m, {})).status === 403, false);
    assert.equal((await x.call('POST', '/api/owner/purchase/ordered', m, {})).status === 403, false);
  } finally { x.close(); }
});

test('«Сезон» у управляющего: список и итог открыты на чтение, любая запись сезона закрыта; экран без кнопок записи', async () => {
  const x = await boot();
  try {
    const { m } = await manager(x);
    assert.equal((await x.call('GET', '/api/owner/seasons', m)).status, 200);
    const sum = await x.call('GET', '/api/owner/seasons/9999/summary', m);
    assert.deepEqual([sum.status === 403, sum.status === 401], [false, false], 'итог доходит до обработчика (нет такого сезона, а не «только владелец»)');
    for (const path of ['/seasons', '/seasons/1', '/seasons/1/pause', '/seasons/1/close']) {
      const r = await x.call('POST', '/api/owner' + path, m, {});
      assert.deepEqual([r.status, r.json.error], [403, 'owner-only'], `POST ${path}`);
    }
  } finally { x.close(); }
  assert.equal(managerMay('GET', '/api/owner/seasons/3/summary'), true);
  assert.equal(managerMay('POST', '/api/owner/seasons/3/close'), false);
  const src = readFileSync(new URL('../public/cabinet.js', import.meta.url), 'utf8');
  assert.match(src, /MGR_GAME = \['params', 'rewards', 'players', 'season', 'stamps'\]/, 'вкладка «Сезон» у управляющего');
  const tab = src.slice(src.indexOf('async function tabSeason'), src.indexOf('async function tabPost'));
  assert.match(tab, /isMgr\(\) \? \(s\.closedAt && btn\('Итоги'/, 'у управляющего в строке сезона только «Итоги»');
  assert.match(tab, /!isMgr\(\) && \(state === 'running'/, '«Завершить сезон» только у владельца');
  assert.match(tab, /!isMgr\(\) && card\('Новый сезон'/, '«Новый сезон» только у владельца');
});

test('белый список: правила по методу и пути', () => {
  assert.equal(managerMay('GET', '/api/owner/stock/moves'), true);
  assert.equal(managerMay('POST', '/api/owner/menu/items/3/price'), true);
  assert.equal(managerMay('POST', '/api/owner/reports/csv'), true);
  assert.equal(managerMay('GET', '/api/owner/audit'), false);
  assert.equal(managerMay('POST', '/api/owner/params'), false);
  assert.equal(managerMay('GET', '/api/owner/unknown'), false, 'неизвестное закрыто по умолчанию');
  assert.equal(managerMay('DELETE', '/api/owner/stock'), false);
  assert.equal(mustChangeMay('GET', '/api/owner/me'), true);
  assert.equal(mustChangeMay('POST', '/api/owner/password'), true);
  assert.equal(mustChangeMay('GET', '/api/owner/stock'), false);
});

test('отключение закрывает сессии и вход; «Включить» возвращает доступ', async () => {
  const x = await boot();
  try {
    const { o, m, id } = await manager(x);
    assert.equal((await x.call('GET', '/api/owner/stock', m)).status, 200);
    assert.equal((await x.call('POST', `/api/owner/users/${id}/disabled`, o, { disabled: true })).status, 200);
    assert.equal((await x.call('GET', '/api/owner/stock', m)).status, 401, 'сессия закрыта');
    const lg = await x.login('irina-luna', MGR);
    assert.deepEqual([lg.status, lg.json.error], [401, 'bad-credentials'], 'причина не раскрыта');
    x.tick(40_000);
    assert.equal((await x.call('POST', `/api/owner/users/${id}/disabled`, o, { disabled: true })).json.error, 'bad-state');
    assert.equal((await x.call('POST', `/api/owner/users/${id}/disabled`, o, { disabled: false })).status, 200);
    assert.equal((await x.login('irina-luna', MGR)).status, 200, 'пароль прежний');
    assert.equal((await x.call('POST', `/api/owner/users/${id}/disabled`, o, { disabled: 'yes' })).json.error, 'bad-flag');
    assert.deepEqual(x.db.prepare("SELECT action, target FROM audit_log WHERE action IN ('user-off','user-on') ORDER BY id").all().map(r => r.action), ['user-off', 'user-on']);
  } finally { x.close(); }
});

test('смена роли: сессии человека закрываются, владелец получает доступ к пользователям; себя менять нельзя', async () => {
  const x = await boot();
  try {
    const { o, m, id } = await manager(x);
    assert.equal((await x.call('POST', `/api/owner/users/${id}/role`, o, { role: 'owner' })).status, 200);
    assert.equal((await x.call('GET', '/api/owner/stock', m)).status, 401, 'сессии закрыты');
    const m2 = (await x.login('irina-luna', MGR)).json.token;
    assert.equal((await x.call('GET', '/api/owner/users', m2)).status, 200, 'теперь владелец');
    const me = (await x.call('GET', '/api/owner/users', m2)).json.me;
    assert.equal((await x.call('POST', `/api/owner/users/${me}/role`, m2, { role: 'manager' })).json.error, 'self');
    assert.equal((await x.call('POST', `/api/owner/users/${me}/disabled`, m2, { disabled: true })).json.error, 'self');
    assert.equal((await x.call('POST', `/api/owner/users/${id}/role`, o, { role: 'owner' })).json.error, 'bad-state', 'уже владелец');
    assert.equal((await x.call('POST', `/api/owner/users/${id}/role`, o, { role: 'boss' })).json.error, 'bad-role');
    // один владелец понижает другого, пока у него есть замена
    assert.equal((await x.call('POST', `/api/owner/users/${id}/role`, o, { role: 'manager' })).status, 200);
  } finally { x.close(); }
});

test('последний владелец: отключить или понизить нельзя', () => {
  const db = openDb();
  const id = createOwner(db, { login: 'boss', password: BOSS, now: T0 });
  assert.equal(codeOf(() => setUserDisabled(db, { id, disabled: true, ownerId: 999, now: T0 })), 'last-owner');
  assert.equal(codeOf(() => setUserRole(db, { id, role: 'manager', ownerId: 999, now: T0 })), 'last-owner');
  assert.equal(codeOf(() => setUserDisabled(db, { id, disabled: true, ownerId: id, now: T0 })), 'self');
  assert.equal(listUsers(db, T0)[0].status, 'active');
  inviteUser(db, { name: 'Ирина', login: 'irina-luna', ownerId: id, now: T0 });
  assert.equal(codeOf(() => setUserDisabled(db, { id, disabled: true, ownerId: 999, now: T0 })), 'last-owner', 'приглашённый управляющий не считается владельцем');
});

test('журнал знает роль автора', async () => {
  const x = await boot();
  try {
    const { m } = await manager(x);
    await x.call('POST', '/api/owner/stock/writeoff', m, {});
    const mine = auditList(x.db, 20).filter(r => r.login === 'irina-luna');
    assert.ok(mine.length > 0 && mine.every(r => r.role === 'manager' && r.name === 'Ирина'));
    assert.equal(auditList(x.db, 20).find(r => r.login === 'boss').role, 'owner');
  } finally { x.close(); }
});
