// Созвездия (SPEC 14.8в): выбор и смена, командный счёт «на активного участника», победитель сезона и бонус звёзд.

import { transaction } from './tx.js';
import { seasonAt } from './store.js';
import { getSetting, setSetting } from './params.js';

const DAY_MS = 86_400_000;
export const TEAMS = [
  { id: 1, key: 'orion', name: 'Орион' },
  { id: 2, key: 'lyra', name: 'Лира' },
  { id: 3, key: 'cygnus', name: 'Лебедь' },
  { id: 4, key: 'draco', name: 'Дракон' },
];
export const isTeam = (id) => Number.isInteger(id) && TEAMS.some(t => t.id === id);

/** Названия созвездий: по умолчанию из TEAMS, владелец переименовывает (настройка 'team_names', JSON-массив из четырёх строк, '' = по умолчанию). */
function storedNames(db) {
  try {
    const v = JSON.parse(getSetting(db, 'team_names', '[]'));
    return Array.isArray(v) ? v : [];
  } catch { return []; }
}
export function teamNames(db) {
  const st = storedNames(db);
  return TEAMS.map((t, i) => (typeof st[i] === 'string' && st[i] !== '' ? st[i] : t.name));
}
export const teamName = (db, id) => teamNames(db)[TEAMS.findIndex(t => t.id === Number(id))] ?? null;
const NAME_RE = /^[\p{L}\p{N}][\p{L}\p{N} -]*$/u;
/**
 * Переименование (SPEC 14.8в): names — массив из четырёх строк, пустая строка = название по умолчанию.
 * Бросает 'bad-team-name' | 'team-name-taken'. Возвращает [{ id, from, to }] по изменившимся.
 */
export function saveTeamNames(db, names) {
  if (!Array.isArray(names) || names.length !== TEAMS.length || names.some(n => typeof n !== 'string')) throw new Error('bad-team-name');
  const clean = names.map(n => n.trim());
  for (const n of clean) if (n !== '' && (n.length < 2 || n.length > 16 || !NAME_RE.test(n))) throw new Error('bad-team-name');
  const eff = clean.map((n, i) => (n === '' ? TEAMS[i].name : n));
  if (new Set(eff.map(n => n.toLocaleLowerCase('ru'))).size !== eff.length) throw new Error('team-name-taken');
  const before = teamNames(db);
  const changes = eff.map((to, i) => ({ id: TEAMS[i].id, from: before[i], to })).filter(c => c.from !== c.to);
  if (changes.length) setSetting(db, 'team_names', JSON.stringify(clean.map((n, i) => (n === TEAMS[i].name ? '' : n))));
  return changes;
}

export const MIN_TEAM_VISITS = 3;
export const DEFAULT_TEAM_BONUS = 5;
export const MAX_TEAM_BONUS = 50;
export function teamBonus(db) {
  const v = Number(getSetting(db, 'team_bonus', String(DEFAULT_TEAM_BONUS)));
  return Number.isInteger(v) && v >= 0 && v <= MAX_TEAM_BONUS ? v : DEFAULT_TEAM_BONUS;
}
/** Возвращает { from, to } при изменении, иначе null. Бросает 'bad-bonus'. */
export function saveTeamBonus(db, n) {
  if (!Number.isInteger(n) || n < 0 || n > MAX_TEAM_BONUS) throw new Error('bad-bonus');
  const from = teamBonus(db);
  if (n === from) return null;
  setSetting(db, 'team_bonus', n);
  return { from, to: n };
}

/**
 * Окно смены созвездия: номер игрового дня сезона и последний день, когда смена ещё разрешена
 * (половина фактической длины, округлённой вниз; дни паузы не считаются).
 */
export function teamWindow(db, season, now) {
  const pauses = db.prepare('SELECT from_at, to_at, shift_days FROM season_pauses WHERE season_id = ?').all(season.id);
  const paused = pauses.reduce((a, p) => a + Math.max(0, Math.min(Number(p.to_at ?? now), now) - Math.min(Number(p.from_at), now)), 0);
  const shifted = pauses.reduce((a, p) => a + Number(p.shift_days) * DAY_MS, 0);
  const length = Math.max(1, Math.round((Number(season.ends_at) - Number(season.starts_at) - shifted) / DAY_MS));
  const day = Math.max(1, Math.floor((now - Number(season.starts_at) - paused) / DAY_MS) + 1);
  const lastDay = Math.floor(length / 2);
  return { day, length, lastDay, open: day <= lastDay };
}

/**
 * Выбор или смена созвездия. Первый выбор свободный; смена — раз в сезон и до середины сезона.
 * { ok:true, changed } или { ok:false, reason:'bad-team'|'team-locked'|'team-limit'|'unauthorized' }.
 */
export function setTeam(db, { playerId, team, now }) {
  if (!isTeam(team)) return { ok: false, reason: 'bad-team' };
  return transaction(db, () => {
    const p = db.prepare('SELECT * FROM players WHERE id = ?').get(playerId);
    if (!p) return { ok: false, reason: 'unauthorized' };
    if (p.team != null && Number(p.team) === team) return { ok: true, changed: false };
    const { season } = seasonAt(db, now);
    const slot = season ? Number(season.id) : 0;
    const first = p.team == null;
    if (!first) {
      if (p.team_season != null && Number(p.team_season) === slot) return { ok: false, reason: 'team-limit' };
      if (season && !teamWindow(db, season, now).open) return { ok: false, reason: 'team-locked' };
    }
    db.prepare('UPDATE players SET team = ?, team_season = ? WHERE id = ?').run(team, first ? p.team_season : slot, playerId);
    db.prepare('INSERT INTO team_history (player_id, season_id, team, at) VALUES (?, ?, ?, ?)').run(playerId, season ? slot : null, team, now);
    return { ok: true, changed: true };
  });
}

/** Командный счёт сезона: [{ id, key, name, active, stars, score, place }] по порядку мест. */
export function teamStandings(db, seasonId) {
  const stars = db.prepare("SELECT COALESCE(SUM(amount), 0) AS n FROM stars_log WHERE season_id = ? AND team = ? AND source != 'team-bonus'");
  const active = db.prepare('SELECT COUNT(DISTINCT player_id) AS n FROM visits WHERE season_id = ? AND team = ?');
  const names = teamNames(db);
  return TEAMS.map((t, i) => {
    const s = Number(stars.get(seasonId, t.id).n), a = Number(active.get(seasonId, t.id).n);
    return { ...t, name: names[i], active: a, stars: s, score: a ? s / a : 0 };
  }).sort((x, y) => y.score - x.score || y.stars - x.stars || x.id - y.id).map((t, i) => ({ ...t, place: i + 1 }));
}

/**
 * Победитель сезона: созвездие с наибольшим положительным счётом. Участникам с ≥3 визитами в нём: значок
 * и бонус звёзд (ждёт следующего сезона). Вызывается внутри сделки закрытия. Возвращает номер созвездия или null.
 */
export function awardWinningTeam(db, seasonId, now) {
  const top = teamStandings(db, seasonId)[0];
  if (!top || top.score <= 0) return null;
  db.prepare('UPDATE seasons SET winner_team = ? WHERE id = ?').run(top.id, seasonId);
  const amount = teamBonus(db);
  const members = db.prepare(`SELECT p.id FROM visits v JOIN players p ON p.id = v.player_id
    WHERE v.season_id = ? AND v.team = ? AND p.blocked = 0 GROUP BY p.id HAVING COUNT(*) >= ?`).all(seasonId, top.id, MIN_TEAM_VISITS);
  for (const m of members) {
    db.prepare("INSERT OR IGNORE INTO badges (player_id, kind, season_id, place, at) VALUES (?, 'team', ?, ?, ?)").run(m.id, seasonId, top.id, now);
    if (amount > 0) db.prepare('INSERT OR IGNORE INTO team_bonus (player_id, won_season, amount) VALUES (?, ?, ?)').run(m.id, seasonId, amount);
  }
  return top.id;
}

/** Зачисляет ждущие бонусы в идущий сезон (запись «бонус созвездия»). Возвращает число зачисленных. */
export function applyTeamBonuses(db, now) {
  const { state, season } = seasonAt(db, now);
  if (state !== 'running' || season.closed_at != null) return 0;
  return transaction(db, () => {
    const rows = db.prepare('SELECT id, player_id, amount FROM team_bonus WHERE applied_at IS NULL AND won_season < ?').all(season.id);
    for (const r of rows) {
      db.prepare("INSERT INTO stars_log (player_id, season_id, amount, source, at) VALUES (?, ?, ?, 'team-bonus', ?)").run(r.player_id, season.id, r.amount, now);
      db.prepare('UPDATE team_bonus SET applied_at = ? WHERE id = ?').run(now, r.id);
    }
    return rows.length;
  });
}

/** Экран «Созвездия» гостя. */
export function teamsView(db, playerId, now) {
  const { state, season } = seasonAt(db, now);
  const p = db.prepare('SELECT team, team_season FROM players WHERE id = ?').get(playerId);
  const mine = p?.team == null ? null : Number(p.team);
  const win = season ? teamWindow(db, season, now) : null;
  const slot = season ? Number(season.id) : 0;
  const used = mine != null && p.team_season != null && Number(p.team_season) === slot;
  const list = season ? teamStandings(db, Number(season.id)) : TEAMS.map((t, i) => ({ ...t, name: teamNames(db)[i], active: 0, stars: 0, score: 0, place: null }));
  return {
    state, mine,
    teams: list.map(t => ({ id: t.id, key: t.key, name: t.name, active: t.active, score: Math.round(t.score * 10) / 10, place: t.place, mine: t.id === mine })),
    change: mine == null ? 'first' : used ? 'limit' : win && !win.open ? 'locked' : 'open',
    day: win?.day ?? null, lastDay: win?.lastDay ?? null,
  };
}
