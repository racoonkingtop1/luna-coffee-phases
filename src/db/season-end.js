// Завершение сезона (SPEC 14.8б): победители рейтинга, значок и награда за место, итоги владельцу и гостю.
// Сезон закрывается один раз: сам по дате конца (первое обращение после неё) или досрочно владельцем.

import { transaction } from './tx.js';
import { standings } from './store.js';
import { createReward } from './rewards.js';
import { audit } from './owner.js';
import { awardWinningTeam, teamStandings, teamName, MIN_TEAM_VISITS } from './teams.js';

const shownNick = (p) => (p.hidden ? `Игрок №${String(p.id).padStart(4, '0')}` : p.nick);

/**
 * Закрывает сезон. `by`: 'date' (сам) или 'owner' (досрочно).
 * { ok:true, winners:[{ playerId, place }] } или { ok:false, reason:'not-found'|'already-closed'|'not-running' }.
 * Всё, включая значки и награды, одной сделкой; повторный вызов ничего не создаёт.
 */
export function closeSeason(db, id, { now, by }) {
  return transaction(db, () => {
    const s = db.prepare('SELECT * FROM seasons WHERE id = ?').get(id);
    if (!s) return { ok: false, reason: 'not-found' };
    if (s.closed_at != null) return { ok: false, reason: 'already-closed' };
    if (Number(s.starts_at) > now) return { ok: false, reason: 'not-running' };
    if (by === 'owner') {
      // Пауза (если была) снимается без сдвига других сезонов; конец становится текущим моментом.
      if (s.paused) {
        db.prepare('UPDATE season_pauses SET to_at = ? WHERE season_id = ? AND to_at IS NULL').run(now, id);
        db.prepare('UPDATE seasons SET paused = 0 WHERE id = ?').run(id);
      }
      db.prepare('UPDATE seasons SET ends_at = ? WHERE id = ?').run(Math.max(Number(s.starts_at) + 1, Math.min(Number(s.ends_at), now)), id);
    } else if (s.paused || Number(s.ends_at) > now) {
      return { ok: false, reason: 'not-running' };
    }
    const winners = standings(db, id).slice(0, Number(s.winners)).map((r, i) => ({ playerId: Number(r.id), place: i + 1 }));
    for (const w of winners) {
      db.prepare("INSERT INTO badges (player_id, kind, season_id, place, at) VALUES (?, 'winner', ?, ?, ?)").run(w.playerId, id, w.place, now);
      createReward(db, { playerId: w.playerId, kind: 'place', seasonId: id, now });
    }
    const winnerTeam = awardWinningTeam(db, id, now);
    db.prepare('UPDATE seasons SET closed_at = ?, closed_by = ? WHERE id = ?').run(now, by, id);
    return { ok: true, winners, winnerTeam };
  });
}

/** Закрывает сезоны, у которых вышла дата конца (не на паузе). Возвращает номера закрытых. */
export function closeDueSeasons(db, now) {
  const due = db.prepare('SELECT id FROM seasons WHERE closed_at IS NULL AND paused = 0 AND starts_at <= ? AND ends_at <= ?').all(now, now);
  const closed = [];
  for (const { id } of due) {
    if (closeSeason(db, Number(id), { now, by: 'date' }).ok) {
      audit(db, { now, ownerId: null, action: 'season-close', target: String(id), detail: 'по дате' });
      closed.push(Number(id));
    }
  }
  return closed;
}

/** Созвездие-победитель сезона и число получивших значок и бонус; null, если победителя нет. */
function teamResult(db, seasonId) {
  const s = db.prepare('SELECT winner_team FROM seasons WHERE id = ?').get(seasonId);
  if (s?.winner_team == null) return null;
  const t = teamStandings(db, seasonId).find(x => x.id === Number(s.winner_team));
  const members = Number(db.prepare("SELECT COUNT(*) AS n FROM badges WHERE kind = 'team' AND season_id = ?").get(seasonId).n);
  return { id: t.id, name: t.name, score: Math.round(t.score * 10) / 10, active: t.active, members };
}

/** Итог закрытого сезона для владельца: null, если сезона нет; { open:true }, если он ещё не закрыт. */
export function seasonSummary(db, id) {
  const s = db.prepare('SELECT * FROM seasons WHERE id = ?').get(id);
  if (!s) return null;
  if (s.closed_at == null) return { open: true };
  const stars = db.prepare('SELECT COALESCE(SUM(amount), 0) AS n FROM stars_log WHERE player_id = ? AND season_id = ?');
  const visits = db.prepare('SELECT COUNT(*) AS n FROM visits WHERE player_id = ? AND season_id = ?');
  const winners = db.prepare("SELECT b.place, p.id, p.nick, p.hidden FROM badges b JOIN players p ON p.id = b.player_id WHERE b.kind = 'winner' AND b.season_id = ? ORDER BY b.place").all(id).map(w => {
    const r = db.prepare("SELECT code, status FROM rewards WHERE player_id = ? AND season_id = ? AND kind = 'place' ORDER BY id DESC LIMIT 1").get(w.id, id);
    return { place: Number(w.place), nick: w.nick, hidden: !!w.hidden, stars: Number(stars.get(w.id, id).n), visits: Number(visits.get(w.id, id).n), code: r?.code ?? null, rewardStatus: r?.status ?? null };
  });
  const count = (sql, ...a) => Number(db.prepare(sql).get(...a).n);
  return {
    id: Number(s.id), startsAt: Number(s.starts_at), endsAt: Number(s.ends_at), closedAt: Number(s.closed_at), closedBy: s.closed_by,
    winners,
    team: teamResult(db, id),
    players: standings(db, id).length,
    visits: count('SELECT COUNT(*) AS n FROM visits WHERE season_id = ?', id),
    badges: count('SELECT COUNT(*) AS n FROM badges WHERE season_id = ?', id),
    placeRewards: count("SELECT COUNT(*) AS n FROM rewards WHERE kind = 'place' AND season_id = ?", id),
    issuedRewards: count("SELECT COUNT(*) AS n FROM rewards WHERE status = 'issued' AND issued_at >= ? AND issued_at < ?", Number(s.starts_at), Number(s.ends_at)),
  };
}

/**
 * Итоги последнего закрытого сезона для гостя, его значки и «зал славы» (место и звёзды по каждому закрытому сезону).
 * { season, me:{place,stars,visits}|null, total, winners:[{place,nick,avatar,stars}], reward, badges, hall }; season=null, если закрытых нет.
 */
export function guestSeasonResult(db, playerId, now) {
  const badges = db.prepare('SELECT kind, season_id, place, at FROM badges WHERE player_id = ? ORDER BY at DESC, id DESC').all(playerId)
    .map(b => ({ kind: b.kind, seasonId: b.season_id == null ? null : Number(b.season_id), place: b.place == null ? null : Number(b.place), at: Number(b.at) }));
  const closed = db.prepare('SELECT * FROM seasons WHERE closed_at IS NOT NULL ORDER BY closed_at DESC, id DESC').all();
  const hall = [];
  for (const s of closed) {
    const rows = standings(db, Number(s.id));
    const i = rows.findIndex(r => Number(r.id) === playerId);
    if (i >= 0) hall.push({ seasonId: Number(s.id), place: i + 1, stars: Number(rows[i].stars), total: rows.length });
  }
  if (!closed.length) return { season: null, me: null, total: 0, winners: [], reward: null, team: null, badges, hall };
  const s = closed[0], rows = standings(db, Number(s.id));
  const mine = rows.findIndex(r => Number(r.id) === playerId);
  const visits = Number(db.prepare('SELECT COUNT(*) AS n FROM visits WHERE player_id = ? AND season_id = ?').get(playerId, s.id).n);
  const winners = db.prepare("SELECT b.place, p.id, p.nick, p.avatar, p.hidden FROM badges b JOIN players p ON p.id = b.player_id WHERE b.kind = 'winner' AND b.season_id = ? AND p.blocked = 0 ORDER BY b.place").all(s.id)
    .map(w => ({ place: Number(w.place), nick: shownNick(w), avatar: Number(w.avatar), stars: Number(rows.find(r => Number(r.id) === Number(w.id))?.stars ?? 0) }));
  const r = db.prepare("SELECT id, text, expires_at FROM rewards WHERE player_id = ? AND season_id = ? AND kind = 'place' AND status = 'waiting' AND expires_at > ? ORDER BY id DESC LIMIT 1").get(playerId, s.id, now);
  return {
    season: { id: Number(s.id), startsAt: Number(s.starts_at), endsAt: Number(s.ends_at), closedAt: Number(s.closed_at) },
    me: mine >= 0 ? { place: mine + 1, stars: Number(rows[mine].stars), visits } : null,
    total: rows.length, winners,
    reward: r ? { id: Number(r.id), text: r.text, expiresAt: Number(r.expires_at) } : null,
    team: guestTeamResult(db, playerId, Number(s.id)),
    badges, hall,
  };
}

/** Итог созвездий для гостя: победитель, место его созвездия в сезоне, положен ли бонус. null, если победителя не было. */
function guestTeamResult(db, playerId, seasonId) {
  const win = teamResult(db, seasonId);
  if (!win) return null;
  const mineVisit = db.prepare('SELECT team, COUNT(*) AS n FROM visits WHERE player_id = ? AND season_id = ? GROUP BY team ORDER BY n DESC LIMIT 1').get(playerId, seasonId);
  const mine = mineVisit?.team == null ? null : Number(mineVisit.team);
  const place = mine == null ? null : teamStandings(db, seasonId).find(x => x.id === mine)?.place ?? null;
  const bonus = db.prepare('SELECT amount FROM team_bonus WHERE player_id = ? AND won_season = ?').get(playerId, seasonId);
  return {
    winner: { id: win.id, name: win.name }, mine: mine == null ? null : { id: mine, name: teamName(db, mine), place },
    bonus: bonus ? Number(bonus.amount) : 0,
    needVisits: mine === win.id && !bonus ? MIN_TEAM_VISITS : 0,
  };
}
