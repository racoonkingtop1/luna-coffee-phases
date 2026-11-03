// Связка с игрой (SPEC 14.8г-в, часть 6в): за выданную награду со склада списывается то, что получил гость.
// Выдача никогда не блокируется складом, меню или ценами: часть, которую списать нечем, остаётся «без списания»
// с причиной и попадает в «Требует внимания» у владельца. Расход пишется в той же транзакции, что и смена состояния награды.

import { transaction } from './tx.js';
import { getSetting, setSetting, clockAt } from './params.js';
import { gameDay } from '../game/day.js';
import { sizeUsage } from './recipes.js';
import { usageMove } from './stock.js';
import { spendSemi } from './production.js';

/** Виды наград, у которых владелец задаёт позицию учёта (совпадают с KINDS в rewards.js). */
export const ACC_KINDS = ['card', 'full-moon', 'place'];
const err = (code) => new Error(code);
const settingKey = (kind) => 'reward_acc_' + kind;

/** Из чего состоит награда по её тексту: pick — напиток выбирает бариста, иначе позиция учёта вида награды. */
export function partsOf(text) {
  switch (text) {
    case 'Любой напиток': return [{ role: 'drink', pick: true, portions: 1 }];
    case 'Любой напиток и десерт': return [{ role: 'drink', pick: true, portions: 1 }, { role: 'dessert', pick: false, portions: 1 }];
    case 'Два напитка': return [{ role: 'drink', pick: false, portions: 2 }];
    case 'Десерт': return [{ role: 'dessert', pick: false, portions: 1 }];
    default: return [];
  }
}
/** Позиция учёта нужна, если у награды есть часть с заранее заданной позицией: { role, portions } или null. */
export const presetOf = (text) => partsOf(text).find(p => !p.pick) ?? null;

const labelOf = (u) => (u.volume ? `${u.name} ${u.volume} мл` : u.name);

/** Позиции учёта видов: { card, 'full-moon', place } — номер размера или null. */
export function rewardAccounts(db) {
  return Object.fromEntries(ACC_KINDS.map(k => { const v = Number(getSetting(db, settingKey(k), '')); return [k, Number.isInteger(v) && v > 0 ? v : null]; }));
}

/** Для кабинета: что выбрано у вида — { sizeId, label, kind, archived } или null. */
export function accountInfo(db, sizeId) {
  if (!sizeId) return null;
  const u = sizeUsage(db, sizeId);
  return u ? { sizeId, label: labelOf(u), kind: u.kind, archived: u.archived } : null;
}

/**
 * Сохраняет позиции учёта: input { card, 'full-moon', place } (номер размера или null; undefined — не трогать),
 * textOf(kind) — текст награды вида. Бросает 'bad-account'. Возвращает изменения [{ kind, from, to }] (подписи).
 */
export function saveRewardAccounts(db, input, textOf) {
  const before = rewardAccounts(db), changed = [];
  for (const k of ACC_KINDS) {
    const v = input[k];
    if (v === undefined) continue;
    if (v !== null) {
      const need = presetOf(textOf(k)), u = Number.isInteger(v) ? sizeUsage(db, v) : null;
      if (!need || !u || u.archived || u.kind !== need.role) throw err('bad-account');
    }
    if ((v ?? null) !== before[k]) changed.push({ kind: k, value: v, from: accountInfo(db, before[k])?.label ?? null, to: v === null ? null : accountInfo(db, v).label });
  }
  for (const c of changed) setSetting(db, settingKey(c.kind), c.value ?? '');
  return changed.map(({ value, ...c }) => c);
}

// ── «Стойка» ────────────────────────────────────────────────────────────

/** Живые напитки для выбора бариста: плоский список без цен и остатков. */
export function standMenu(db) {
  const out = new Map();
  for (const r of db.prepare("SELECT m.id AS mid, m.name, s.id AS sid, s.volume FROM menu_items m JOIN menu_sizes s ON s.menu_id = m.id WHERE m.archived = 0 AND m.kind = 'drink' ORDER BY m.name_key, s.volume IS NULL, s.volume").all()) {
    if (!out.has(r.mid)) out.set(r.mid, { id: Number(r.mid), name: r.name, sizes: [] });
    out.get(r.mid).sizes.push({ id: Number(r.sid), volume: r.volume == null ? null : Number(r.volume) });
  }
  return [...out.values()];
}

/** Что бариста увидит на карточке награды: нужен ли выбор напитка и что спишется по заданной позиции (label = null, если не задана). */
export function standPlan(db, reward) {
  const acc = rewardAccounts(db)[reward.kind] ?? null;
  const parts = partsOf(reward.text);
  return {
    pick: parts.some(p => p.pick),
    preset: parts.filter(p => !p.pick).map(p => {
      const u = acc ? sizeUsage(db, acc) : null;
      return { role: p.role, portions: p.portions, label: u && u.kind === p.role && !u.archived ? labelOf(u) : null };
    }),
  };
}

/** Проверка выбора бариста до выдачи: 'bad-pick' | 'pick-required' | null. */
export function checkPick(db, text, { pick = null, skip = false } = {}) {
  if (!partsOf(text).some(p => p.pick) || skip) return null;
  if (pick !== null && pick !== undefined) {
    if (!Number.isInteger(pick)) return 'bad-pick';
    const u = sizeUsage(db, pick);
    return u && u.kind === 'drink' ? null : 'bad-pick';
  }
  return standMenu(db).length ? 'pick-required' : null;
}

// ── Запись ──────────────────────────────────────────────────────────────

function postMoves(db, { usageId, rewardId, role, u, portions, day, at }) {
  for (const r of u.rows) usageMove(db, { item: r.item, qty: r.qty * portions, day, usageId, key: `reward:${rewardId}:${role}:${r.item}`, at });
  for (const r of u.semis) spendSemi(db, { semi: r.semi, qty: r.qty * portions, day, usageId, key: `reward:${rewardId}:${role}:semi${r.semi}`, at });
}
const totalOf = (u, portions) => (u.costKop === null ? null : u.costKop * portions);

/**
 * Списывает за только что выданную награду. Зовётся внутри транзакции выдачи.
 * reward: { id, kind, text }. pick — номер размера напитка; skip — «Выдать без списания» (касается только выбираемого напитка).
 */
export function applyUsage(db, reward, { pick = null, skip = false, now }) {
  const day = gameDay(now, clockAt(db, now)), acc = rewardAccounts(db)[reward.kind] ?? null, out = [];
  for (const p of partsOf(reward.text)) {
    let u = null, reason = null;
    if (p.pick) {
      if (skip) reason = 'no-pick';
      else if (pick === null || pick === undefined) reason = 'no-menu';
      else u = sizeUsage(db, pick);
    } else if (!acc) reason = 'not-set';
    else { u = sizeUsage(db, acc); if (!u || u.kind !== p.role) { u = null; reason = 'not-set'; } }
    if (u && u.archived) reason = 'archived';
    else if (u && !u.rows.length && !u.semis.length) reason = 'empty';
    const written = u && !reason;
    const id = Number(db.prepare(`INSERT INTO reward_usage (reward_id, role, state, skip_reason, size_id, item_name, volume, portions, unit_cost_kop, total_cost_kop, day, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(reward.id, p.role, written ? 'written' : 'skipped', reason, u?.sizeId ?? null, u?.name ?? null, u?.volume ?? null, p.portions,
      written ? u.costKop : null, written ? totalOf(u, p.portions) : null, day, now).lastInsertRowid);
    if (written) postMoves(db, { usageId: id, rewardId: reward.id, role: p.role, u, portions: p.portions, day, at: now });
    out.push({ role: p.role, state: written ? 'written' : 'skipped', reason });
  }
  return out;
}

/** «Списать сейчас»: позиция из живых нужного вида; расход пишется на день выдачи. Бросает 'not-found' | 'not-skipped' | 'bad-pick' | 'empty'. */
export function writeLater(db, usageId, { sizeId, ownerId = null, now }) {
  return transaction(db, () => {
    const row = db.prepare('SELECT u.*, r.code FROM reward_usage u JOIN rewards r ON r.id = u.reward_id WHERE u.id = ?').get(usageId);
    if (!row) throw err('not-found');
    if (row.state !== 'skipped') throw err('not-skipped');
    const u = Number.isInteger(sizeId) ? sizeUsage(db, sizeId) : null;
    if (!u || u.archived || u.kind !== row.role) throw err('bad-pick');
    if (!u.rows.length && !u.semis.length) throw err('empty');
    db.prepare('UPDATE reward_usage SET state = ?, skip_reason = NULL, size_id = ?, item_name = ?, volume = ?, unit_cost_kop = ?, total_cost_kop = ?, late_at = ?, late_by = ? WHERE id = ?')
      .run('written', u.sizeId, u.name, u.volume, u.costKop, totalOf(u, Number(row.portions)), now, ownerId, usageId);
    postMoves(db, { usageId, rewardId: Number(row.reward_id), role: row.role, u, portions: Number(row.portions), day: row.day, at: now });
    return { code: row.code, label: labelOf(u) };
  });
}

/** «Не списывать»: запись остаётся с пометкой «проверено», из «Требует внимания» уходит. */
export function ackSkip(db, usageId, { ownerId = null, now }) {
  return transaction(db, () => {
    const row = db.prepare('SELECT u.*, r.code FROM reward_usage u JOIN rewards r ON r.id = u.reward_id WHERE u.id = ?').get(usageId);
    if (!row) throw err('not-found');
    if (row.state !== 'skipped' || row.checked_at != null) throw err('not-skipped');
    db.prepare('UPDATE reward_usage SET checked_at = ?, checked_by = ? WHERE id = ?').run(now, ownerId, usageId);
    return { code: row.code };
  });
}

/** Сколько частей наград без списания ещё не проверено (карточка «Требует внимания»). */
export const attentionCount = (db) => Number(db.prepare("SELECT COUNT(*) AS n FROM reward_usage WHERE state = 'skipped' AND checked_at IS NULL").get().n);

const usageDto = (u) => ({
  id: Number(u.id), role: u.role, state: u.state, reason: u.skip_reason, name: u.item_name, volume: u.volume == null ? null : Number(u.volume), portions: Number(u.portions),
  cost: u.total_cost_kop == null ? null : Number(u.total_cost_kop) / 100, noPrice: u.state === 'written' && u.total_cost_kop == null,
  checked: u.checked_at != null, late: u.late_at != null,
});
/** Что списано за награды: { rewardId: [dto] }. */
export function usageFor(db, rewardIds) {
  const out = {};
  if (!rewardIds.length) return out;
  for (const u of db.prepare(`SELECT * FROM reward_usage WHERE reward_id IN (${rewardIds.map(() => '?').join(',')}) ORDER BY role DESC, id`).all(...rewardIds)) (out[u.reward_id] ??= []).push(usageDto(u));
  return out;
}
