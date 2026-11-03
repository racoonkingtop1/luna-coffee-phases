// Часть 6в: списание со склада при выдаче награды (SPEC 14.8г-в) и вид позиции меню (SPEC 14.8г-б).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { openDb } from '../src/db/store.js';
import { createItem, openingBalance, reverseMove, listMoves } from '../src/db/stock.js';
import { setSetting } from '../src/db/params.js';
import { createMenuItem, updateMenuItem, setLines, archiveMenuItem, copyMenuItem, listMenu } from '../src/db/recipes.js';
import { createReward, issueReward, rewardLog, REWARD_OPTIONS } from '../src/db/rewards.js';
import { saveRewardAccounts, rewardAccounts, standMenu, standPlan, writeLater, ackSkip, attentionCount, partsOf } from '../src/db/reward-usage.js';

const NOW = Date.parse('2026-11-10T10:00:00+05:00');
const base = { category: 'liquid', unit: 'ml', pack: 1000, packPrice: 98, lossPct: 0, min: 0, supplierId: null, shelfDays: null, weekNorm: null };
const codeOf = (fn) => { try { fn(); } catch (e) { return e.message; } return null; };

/** Склад с остатками, латте (молоко с потерями 3 % и стакан), капучино без состава и чизкейк-десерт. Цены остатков: молоко 0,10 ₽/мл, стакан 5 ₽, чизкейк 100 ₽. */
function setup() {
  const db = openDb();
  db.prepare("INSERT INTO players (nick, token_hash, created_at) VALUES ('Орион', 'h', 0)").run();
  const mk = (b) => createItem(db, { ...base, ...b }, NOW);
  const s = {
    milk: mk({ name: 'Молоко', lossPct: 3 }),
    cup: mk({ name: 'Стакан', category: 'household', unit: 'pcs', pack: 50, packPrice: 250 }),
    cake: mk({ name: 'Чизкейк готовый', category: 'food', unit: 'pcs', pack: 6, packPrice: 600 }),
    fresh: mk({ name: 'Круассан без поставок', category: 'food', unit: 'pcs', pack: 10, packPrice: 650 }),
  };
  openingBalance(db, { item: s.milk, qty: 1000, price: 0.1 }, { now: NOW });
  openingBalance(db, { item: s.cup, qty: 100, price: 5 }, { now: NOW });
  openingBalance(db, { item: s.cake, qty: 6, price: 100 }, { now: NOW });
  const latte = createMenuItem(db, { name: 'Латте', section: 'coffee', volume: 300, price: 240 }, NOW);
  setLines(db, latte.sizeId, 1, [{ kind: 'item', ref: s.milk, qty: 200 }, { kind: 'item', ref: s.cup, qty: 1 }]);
  const cheese = createMenuItem(db, { name: 'Чизкейк', section: 'desserts', volume: null, price: 300 }, NOW);
  setLines(db, cheese.sizeId, 1, [{ kind: 'item', ref: s.cake, qty: 1 }]);
  const croissant = createMenuItem(db, { name: 'Круассан', section: 'desserts', volume: null, price: 150 }, NOW);
  setLines(db, croissant.sizeId, 1, [{ kind: 'item', ref: s.fresh, qty: 1 }]);
  const empty = createMenuItem(db, { name: 'Раф без состава', section: 'signature', volume: 300, price: 300 }, NOW);
  return { db, s, latte, cheese, croissant, empty };
}
const reward = (db, text, kind = 'card') => {
  setSetting(db, kind === 'card' ? 'reward_card' : 'reward_full_moon', REWARD_OPTIONS.indexOf(text));
  return createReward(db, { playerId: 1, kind, now: NOW });
};
const usage = (db, id) => db.prepare('SELECT * FROM reward_usage WHERE reward_id = ? ORDER BY id').all(id);
const moves = (db, item) => db.prepare("SELECT * FROM stock_moves WHERE item_id = ? AND kind = 'usage'").all(item);
const balance = (db, item) => Number(db.prepare('SELECT SUM(qty_milli) AS q FROM stock_moves WHERE item_id = ?').get(item).q);

test('вид позиции: выводится из раздела, правится, копируется, неверный отклоняется', () => {
  const { db, latte, cheese } = setup();
  const kinds = () => Object.fromEntries(listMenu(db).map(m => [m.name, m.kind]));
  assert.deepEqual([kinds().Латте, kinds().Чизкейк], ['drink', 'dessert']);
  assert.equal(createMenuItem(db, { name: 'Пакет', section: 'other', volume: null, price: 5 }, NOW) !== null, true);
  assert.equal(kinds().Пакет, 'other');
  assert.equal(codeOf(() => createMenuItem(db, { name: 'Что-то', section: 'coffee', kind: 'food', volume: 300, price: 1 }, NOW)), 'bad-kind');
  assert.equal(createMenuItem(db, { name: 'Сироп к кофе', section: 'other', kind: 'drink', volume: 300, price: 1 }, NOW) !== null, true, 'вид можно задать явно');
  const upd = updateMenuItem(db, cheese.id, 1, { name: 'Чизкейк', section: 'desserts', kind: 'other' });
  assert.deepEqual([upd.before.kind, upd.after.kind], ['dessert', 'other']);
  assert.equal(updateMenuItem(db, cheese.id, 2, { name: 'Чизкейк', section: 'desserts', kind: 'other' }), null, 'ничего не изменилось');
  copyMenuItem(db, latte.id, NOW);
  assert.equal(kinds()['Латте (копия)'], 'drink');
});

test('напиток по выбору бариста: расход по составу с потерями, снимок себестоимости, выручка не пишется', () => {
  const { db, s, latte } = setup();
  const id = reward(db, 'Любой напиток');
  assert.deepEqual(standPlan(db, { kind: 'card', text: 'Любой напиток' }), { pick: true, preset: [] });
  assert.equal(codeOf(() => { const r = issueReward(db, { rewardId: id, now: NOW }); if (!r.ok) throw new Error(r.reason); }), 'pick-required', 'в меню есть напитки: нужен выбор');
  assert.equal(db.prepare('SELECT status FROM rewards WHERE id = ?').get(id).status, 'waiting', 'отказ ничего не менял');
  const bad = issueReward(db, { rewardId: id, now: NOW, pick: 9999 });
  assert.equal(bad.reason, 'bad-pick');
  const r = issueReward(db, { rewardId: id, now: NOW, pick: latte.sizeId });
  assert.equal(r.ok, true);
  assert.deepEqual(r.usage, [{ role: 'drink', state: 'written', reason: null }]);
  const [u] = usage(db, id);
  assert.deepEqual([u.state, u.item_name, Number(u.volume), Number(u.portions), Number(u.unit_cost_kop), Number(u.total_cost_kop)], ['written', 'Латте', 300, 1, 2562, 2562]);
  // молоко 200 мл ÷ 0,97 = 206,186 мл, стакан 1 шт; остатки уменьшились
  assert.equal(Number(moves(db, s.milk)[0].qty_milli), -206186);
  assert.equal(Number(moves(db, s.cup)[0].qty_milli), -1000);
  assert.equal(balance(db, s.milk), 1_000_000 - 206186);
  assert.equal(moves(db, s.milk)[0].reason, 'reward');
  assert.equal(attentionCount(db), 0);
  // повтор: награда уже выдана, второй расход не пишется
  assert.equal(issueReward(db, { rewardId: id, now: NOW, pick: latte.sizeId }).reason, 'already-issued');
  assert.equal(moves(db, s.milk).length, 1);
  // в журнале видно, что списано
  const log = rewardLog(db, { now: NOW });
  assert.deepEqual(log.items[0].usage.map(x => [x.name, x.cost, x.state]), [['Латте', 25.62, 'written']]);
  // движение склада с кодом награды; отмена такой записи недоступна
  const mv = listMoves(db, { item: s.milk })[0];
  assert.equal(mv.kind, 'usage');
  assert.equal(mv.rewardCode, log.items[0].code);
  assert.equal(codeOf(() => reverseMove(db, { id: mv.id, why: '' }, { now: NOW })), 'not-reversible');
});

test('остаток уходит в минус без блокировки выдачи; позиция без поставок считается по справочной цене', () => {
  const { db, s, croissant } = setup();
  setSetting(db, 'reward_acc_card', String(croissant.sizeId));
  const id = reward(db, 'Десерт');
  assert.equal(issueReward(db, { rewardId: id, now: NOW }).ok, true);
  assert.equal(balance(db, s.fresh), -1000, 'поставок не было, остаток ушёл в минус');
  const [u] = usage(db, id);
  assert.equal(Number(u.unit_cost_kop), 6500, 'цена упаковки 650 ₽ на 10 шт');
  assert.equal(Number(moves(db, s.fresh)[0].unit_micro), 6_500_000_000, 'движение по справочной цене упаковки');
});

test('«Два напитка»: позиция учёта, две порции; «Любой напиток и десерт»: напиток по выбору и десерт по позиции', () => {
  const { db, s, latte, cheese } = setup();
  const two = standPlan(db, { kind: 'card', text: 'Два напитка' });
  assert.deepEqual(two, { pick: false, preset: [{ role: 'drink', portions: 2, label: null }] });
  assert.deepEqual(saveRewardAccounts(db, { card: latte.sizeId }, () => 'Два напитка').map(c => [c.kind, c.from, c.to]), [['card', null, 'Латте 300 мл']]);
  const a = reward(db, 'Два напитка');
  issueReward(db, { rewardId: a, now: NOW });
  const [u] = usage(db, a);
  assert.deepEqual([Number(u.portions), Number(u.unit_cost_kop), Number(u.total_cost_kop)], [2, 2562, 5124]);
  assert.equal(Number(moves(db, s.cup)[0].qty_milli), -2000);

  saveRewardAccounts(db, { card: cheese.sizeId }, () => 'Любой напиток и десерт');
  const b = reward(db, 'Любой напиток и десерт');
  const r = issueReward(db, { rewardId: b, now: NOW, pick: latte.sizeId });
  assert.deepEqual(r.usage.map(x => [x.role, x.state]), [['drink', 'written'], ['dessert', 'written']]);
  assert.equal(usage(db, b).length, 2);
  assert.equal(Number(moves(db, s.cake)[0].qty_milli), -1000);
});

test('позиция учёта: только живая позиция нужного вида; награде «Любой напиток» позиция не нужна', () => {
  const { db, latte, cheese } = setup();
  assert.equal(codeOf(() => saveRewardAccounts(db, { card: latte.sizeId }, () => 'Десерт')), 'bad-account', 'напиток вместо десерта');
  assert.equal(codeOf(() => saveRewardAccounts(db, { card: cheese.sizeId }, () => 'Два напитка')), 'bad-account', 'десерт вместо напитка');
  assert.equal(codeOf(() => saveRewardAccounts(db, { card: cheese.sizeId }, () => 'Любой напиток')), 'bad-account', 'виду без позиции учёта её не задают');
  assert.equal(codeOf(() => saveRewardAccounts(db, { card: 9999 }, () => 'Десерт')), 'bad-account');
  archiveMenuItem(db, cheese.id, true);
  assert.equal(codeOf(() => saveRewardAccounts(db, { card: cheese.sizeId }, () => 'Десерт')), 'bad-account', 'в архиве');
  assert.deepEqual(saveRewardAccounts(db, { card: null }, () => 'Десерт'), [], 'очистка пустого ничего не меняет');
  assert.deepEqual(rewardAccounts(db), { card: null, 'full-moon': null, place: null });
});

test('когда списания нет: позиция не задана, в архиве, без выбора, нет напитков, пустой состав — выдача проходит, часть в «Требует внимания»', () => {
  const { db, s, latte, cheese, empty } = setup();
  const reason = (id) => usage(db, id).map(u => [u.role, u.state, u.skip_reason]);
  // не задана
  const a = reward(db, 'Десерт');
  assert.equal(issueReward(db, { rewardId: a, now: NOW }).ok, true);
  assert.deepEqual(reason(a), [['dessert', 'skipped', 'not-set']]);
  // в архиве к моменту выдачи
  setSetting(db, 'reward_acc_card', String(cheese.sizeId));
  archiveMenuItem(db, cheese.id, true);
  const b = reward(db, 'Десерт');
  issueReward(db, { rewardId: b, now: NOW });
  assert.deepEqual(reason(b), [['dessert', 'skipped', 'archived']]);
  assert.equal(usage(db, b)[0].item_name, 'Чизкейк', 'название остаётся для журнала');
  // «выдать без списания»
  const c = reward(db, 'Любой напиток');
  assert.equal(issueReward(db, { rewardId: c, now: NOW, skip: true }).ok, true);
  assert.deepEqual(reason(c), [['drink', 'skipped', 'no-pick']]);
  // выбран размер в архиве
  const d = reward(db, 'Любой напиток');
  archiveMenuItem(db, latte.id, true);
  assert.equal(issueReward(db, { rewardId: d, now: NOW, pick: latte.sizeId }).ok, true);
  assert.deepEqual(reason(d), [['drink', 'skipped', 'archived']]);
  // пустой состав
  const e = reward(db, 'Любой напиток');
  assert.equal(issueReward(db, { rewardId: e, now: NOW, pick: empty.sizeId }).ok, true);
  assert.deepEqual(reason(e), [['drink', 'skipped', 'empty']]);
  // живых напитков нет (латте в архиве, пустой «Раф» остаётся): убираем и его — выбирать нечего
  archiveMenuItem(db, empty.id, true);
  assert.deepEqual(standMenu(db), []);
  const f = reward(db, 'Любой напиток');
  assert.equal(issueReward(db, { rewardId: f, now: NOW }).ok, true);
  assert.deepEqual(reason(f), [['drink', 'skipped', 'no-menu']]);
  assert.equal(attentionCount(db), 6);
  assert.equal(balance(db, s.cake), 6000, 'склад не тронут');
  const log = rewardLog(db, { now: NOW, noUsage: true });
  assert.equal(log.total, 6);
  assert.equal(log.noUsage, 6);
});

test('«Списать сейчас» пишет расход на день выдачи и один раз; «Не списывать» убирает из внимания, запись остаётся', () => {
  const { db, s, latte, cheese } = setup();
  const a = reward(db, 'Любой напиток');
  issueReward(db, { rewardId: a, now: NOW, skip: true });
  const b = reward(db, 'Десерт');
  issueReward(db, { rewardId: b, now: NOW });
  const [ua] = usage(db, a), [ub] = usage(db, b);
  assert.equal(codeOf(() => writeLater(db, ua.id, { sizeId: cheese.sizeId, now: NOW + 86_400_000 })), 'bad-pick', 'десерт вместо напитка');
  const done = writeLater(db, ua.id, { sizeId: latte.sizeId, ownerId: null, now: NOW + 86_400_000 });
  assert.equal(done.label, 'Латте 300 мл');
  const row = usage(db, a)[0];
  assert.deepEqual([row.state, row.skip_reason, Number(row.total_cost_kop), row.late_at != null], ['written', null, 2562, true]);
  assert.equal(moves(db, s.milk)[0].day, row.day, 'расход записан на день выдачи, а не на сегодня');
  assert.equal(codeOf(() => writeLater(db, ua.id, { sizeId: latte.sizeId, now: NOW })), 'not-skipped', 'повтор не пишет расход второй раз');
  assert.equal(moves(db, s.milk).length, 1);
  assert.equal(ackSkip(db, ub.id, { now: NOW }).code, db.prepare('SELECT code FROM rewards WHERE id = ?').get(b).code);
  assert.equal(attentionCount(db), 0);
  assert.equal(usage(db, b)[0].state, 'skipped', 'запись остаётся «без списания, проверено»');
  assert.equal(codeOf(() => ackSkip(db, ub.id, { now: NOW })), 'not-skipped');
  assert.equal(codeOf(() => ackSkip(db, 9999, { now: NOW })), 'not-found');
  assert.equal(rewardLog(db, { now: NOW, noUsage: true }).total, 1, 'фильтр «Без списания» показывает и проверенные');
  assert.deepEqual(rewardLog(db, { now: NOW }).items.find(x => x.id === b).usage.map(x => x.checked), [true]);
});

test('части награды и выбор напитка для «Стойки»', () => {
  assert.deepEqual(partsOf('Десерт').map(p => [p.role, p.pick, p.portions]), [['dessert', false, 1]]);
  assert.deepEqual(partsOf('Что-то старое'), [], 'неизвестный текст ничего не списывает');
  const { db, cheese } = setup();
  assert.deepEqual(standMenu(db).map(m => m.name), ['Латте', 'Раф без состава'], 'только напитки, без десертов и без цен');
  assert.deepEqual(Object.keys(standMenu(db)[0]), ['id', 'name', 'sizes']);
  saveRewardAccounts(db, { card: cheese.sizeId }, () => 'Десерт');
  assert.equal(standPlan(db, { kind: 'card', text: 'Десерт' }).preset[0].label, 'Чизкейк');
  const r = reward(db, 'Неизвестный текст');
  assert.equal(r > 0, true);
});
