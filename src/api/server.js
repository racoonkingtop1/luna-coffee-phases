// HTTP API на node:http, без зависимостей. Время и проверка метки передаются снаружи — так сервер тестируется.
//
// Гость:    POST /api/guest/join, /recover, GET /api/guest/me, PATCH /profile, GET /rating[?scope=week], POST /stamp-request, DELETE /me
// Стойка:   GET /api/stand/baristas, POST /api/stand/pair, POST /api/stand/login,
//           GET /api/stand/requests, POST /api/stand/requests/:id/confirm|reject,
//           POST /api/stand/rewards/find {code}, POST /api/stand/rewards/:id/issue
// Награды:  GET /api/guest/rewards (ждущие с кодом и последние закрытые)
// Владелец: POST /api/owner/login (дальше Bearer-сессия), /reauth, /logout, /logout-all, /password, /tag, GET /me, /overview, /audit,
//           игроки /players[/:id/hide|reset-nick|block], «Стойка» /stand, /pairing-code, /baristas[/:id/disable|unlock|pin], /devices/:id/disable,
//           GET /top-week[?week=&limit=], сезон GET/POST /seasons, POST /seasons/:id (правка не начатого), POST /seasons/:id/pause,
//           POST /seasons/:id/close {word} (досрочно, свежий пароль), GET /seasons/:id/summary, гость GET /api/guest/season-result,
//           GET/POST /params, GET /stamp-log[?period=today|yesterday|week&kinds=&q=&limit=&offset=],
//           GET /rewards[?period=today|yesterday|week|all&statuses=&q=&limit=&offset=], POST /rewards/:id/cancel, GET/POST /reward-options, POST /team-art {team, art}
// Напитки:  GET /menu[?archived=1] (позиции меню с размерами и расчётом, полуфабрикаты), POST /menu/items, /menu/items/:id, /menu/items/:id/archive, /menu/items/:id/copy, /menu/items/:id/sizes,
//           POST /menu/sizes/:id/lines, /menu/sizes/:id/price, POST /menu/items/:id/modifiers, /menu/modifiers/:id, /menu/modifiers/:id/archive, POST /semis, /semis/:id, /semis/:id/archive
// Склад:    GET /stock (позиции, поставщики), GET /stock/items/:id, POST /stock/items, /stock/items/:id, /stock/items/:id/archive,
//           POST /stock/suppliers, /stock/suppliers/:id, /stock/suppliers/:id/archive, GET /stock/deliveries, POST /stock/delivery, /stock/deliveries/:id/reverse,
//           POST /stock/writeoff, /stock/opening, /stock/moves/:id/reverse, GET /stock/moves[?item=&kind=writeoff&limit=&offset=]

import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import {
  addSeason, updateSeason, createPlayer, playerByToken, playerState, deletePlayer,
  createStampRequest, latestRequest, pendingRequests, confirmRequest, rejectRequest, REJECT_REASONS,
  cancelRequest, recoverPlayer, setRecoveryHash, updateProfile, ratingFor, weekPost, AVATARS, setSeasonPaused,
} from '../db/store.js';
import {
  ownerLogin, ownerSession, reauth, ownerLogout, logoutAll, changePassword, overview, auditList, audit, setSetting, tagEnabled,
  saveParams, stampLog, listPlayers, setPlayerHidden, resetPlayerNick, blockPlayer, standInfo, setBaristaDisabled, unlockBarista, setBaristaPin, setDeviceDisabled, seasonsInfo,
} from '../db/owner.js';
import { getParams, clockAt } from '../db/params.js';
import {
  playerRewards, playerWaiting, findReward, issueReward, cancelReward, rewardLog, rewardChoices, saveRewardChoices, saveWinnersCount, winnersCount, issuedToday, waitingCount, expireDue,
  REWARD_OPTIONS, KINDS, KIND_NAMES, LOG_PERIODS, LOG_STATUSES,
} from '../db/rewards.js';
import { kLimit } from '../db/params.js';
import { closeSeason, closeDueSeasons, seasonSummary, guestSeasonResult } from '../db/season-end.js';
import { teamArts, saveTeamArt } from '../db/team-art.js';
import { rewardAccounts, accountInfo, saveRewardAccounts, standMenu, standPlan, writeLater, ackSkip, attentionCount, presetOf } from '../db/reward-usage.js';
import {
  CATEGORIES, UNITS, REASONS, createSupplier, renameSupplier, archiveSupplier, listSuppliers, createItem, updateItem, archiveItem, listItems, itemDetail,
  listMoves, listDeliveries, stockSummary, receiveDelivery, openingBalance, writeOff, reverseMove, reverseDelivery,
} from '../db/stock.js';
import { previewInventory, applyInventory, reverseInventory, listInventories } from '../db/inventory.js';
import { produce, reverseProduction, writeOffSemi, listSemiStock, listProductions } from '../db/production.js';
import { recordShift, reverseShift, listShifts, shiftDay } from '../db/shifts.js';
import { plan as purchasePlan, setOrdered, markOrdered } from '../db/purchase.js';
import { previewJson, recalcApply, recalcUndo, lastRecalc } from '../db/recalc.js';
import { xlsxToText } from '../db/xlsx.js';
import { previewSales, importSales, listCashNames, saveCashName, deleteCashName } from '../db/sales-import.js';
import { listUsers, inviteUser, reinviteUser, revokeUser, setUserDisabled, setUserRole, managerMay, mustChangeMay } from '../db/users.js';
import { calcSettings, setCalcSettings, categoryNames, categoryList, renameCategories } from '../db/calc-settings.js';
import { resolvePeriod, seasonFrom, report as buildReport, csv as buildCsv } from '../db/reports.js';
import {
  SECTIONS, ITEM_KINDS, VOLUMES, shareSettings, listMenu, listSemis, createMenuItem, updateMenuItem, archiveMenuItem, copyMenuItem, addSize, setLines, setPrice,
  createModifier, updateModifier, archiveModifier, createSemi, updateSemi, archiveSemi, shiftMenu,
} from '../db/recipes.js';
import { setTeam, teamsView, applyTeamBonuses, teamBonus, saveTeamBonus, teamNames, saveTeamNames, TEAMS, isTeam } from '../db/teams.js';
import { checkNick } from '../game/nick.js';
import { newCode, hashCode, groupCode, isCodeShape } from '../game/recovery.js';
import {
  addBarista, createPairingCode, pairDevice, deviceByToken, listBaristas, baristaLogin, sessionAuth, logout, linkSeen, useLink,
} from '../db/auth.js';
import { LINK_WINDOW_MS } from '../db/auth.js';
import { createLimiter } from './ratelimit.js';

const MAX_BODY = 4096;
const bearer = (req) => (req.headers.authorization ?? '').replace(/^Bearer /, '') || null;

class HttpError extends Error {
  constructor(status, reason, extra = {}) { super(reason); this.status = status; this.reason = reason; this.extra = extra; }
}

async function readJson(req, max = MAX_BODY) {
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > max) throw new HttpError(413, 'too-large');
    chunks.push(c);
  }
  if (!size) return {};
  try {
    const v = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (v === null || typeof v !== 'object' || Array.isArray(v)) throw 0;
    return v;
  } catch { throw new HttpError(400, 'bad-json'); }
}

/**
 * opts: db, now (функция, мс), verifyTag(params) → {ok, uid, counter},
 *       requestLimit (заявок в минуту, по умолчанию 6).
 */
export function createApi({ db, now = Date.now, verifyTag = null, requestLimit = 6, serveStatic = null, pepper = '' }) {
  const byPlayer = createLimiter({ limit: requestLimit });
  const byIp = createLimiter({ limit: requestLimit * 5 });
  const byLogin = createLimiter({ limit: 20, windowMs: 60_000 }); // общий потолок запросов входа с одного адреса
  const byRecoverIp = createLimiter({ limit: 30, windowMs: 3_600_000 }); // мягкий высокий лимит: зал на одном Wi-Fi не блокируется
  const recoveryOn = () => { if (!pepper) throw new HttpError(501, 'recovery-not-configured'); };
  // Новый код: хеш уходит в базу, сам код возвращается один раз.
  const issueCode = (playerId) => { const code = newCode(); setRecoveryHash(db, playerId, hashCode(pepper, code)); return groupCode(code); };

  const routes = [];
  const route = (method, pattern, handler) => routes.push({ method, re: new RegExp('^' + pattern.replace(/:id/, '(\\d+)') + '$'), handler });

  const needPlayer = (req) => {
    const p = playerByToken(db, bearer(req) ?? '');
    if (!p) throw new HttpError(401, 'unauthorized');
    return p;
  };
  const needSession = (req) => {
    const s = sessionAuth(db, bearer(req), now());
    if (!s) throw new HttpError(401, 'unauthorized');
    return s;
  };

  // ── Гость ──
  route('POST', '/api/guest/join', async (req) => {
    const body = await readJson(req);
    const chk = checkNick(body.nick);
    if (!chk.ok) throw new HttpError(400, chk.reason);
    if (body.team === undefined || body.team === null) throw new HttpError(400, 'team-required');
    if (!isTeam(body.team)) throw new HttpError(400, 'bad-team');
    const code = pepper ? newCode() : null;
    let created;
    try { created = createPlayer(db, { nick: chk.nick, now: now(), recoveryHash: code && hashCode(pepper, code) }); }
    catch (e) { if (e.message === 'nick-taken') throw new HttpError(409, 'nick-taken'); throw e; }
    setTeam(db, { playerId: created.id, team: body.team, now: now() });
    return { status: 201, body: { token: created.token, id: created.id, ...(code ? { recoveryCode: groupCode(code) } : {}) } };
  });

  // «Уже играл?»: код → новый секрет для этого браузера и новый код (старый недействителен).
  route('POST', '/api/guest/recover', async (req, ctx) => {
    recoveryOn();
    if (!byRecoverIp.take('rec' + ctx.ip, now())) throw new HttpError(429, 'rate-limit');
    const { code } = await readJson(req);
    if (!isCodeShape(code)) throw new HttpError(403, 'bad-code');
    const fresh = newCode();
    const r = recoverPlayer(db, { oldHash: hashCode(pepper, code), newHash: hashCode(pepper, fresh) });
    if (!r) throw new HttpError(403, 'bad-code');
    return { body: { token: r.token, recoveryCode: groupCode(fresh) } };
  });

  // «Выпустить новый код»: выданный код показать нельзя, можно выпустить новый.
  route('POST', '/api/guest/recovery-code', async (req) => {
    recoveryOn();
    return { body: { recoveryCode: issueCode(Number(needPlayer(req).id)) } };
  });

  route('GET', '/api/guest/me', async (req) => {
    const p = needPlayer(req);
    return { body: { ...playerState(db, Number(p.id), now()), rewardsWaiting: playerWaiting(db, Number(p.id), now()), dayShiftHour: clockAt(db, now()).shiftHour } };
  });

  // Профиль: аватар и флажок свободно, ник — раз в сезон.
  route('PATCH', '/api/guest/profile', async (req) => {
    const p = needPlayer(req);
    const b = await readJson(req);
    const edit = { playerId: Number(p.id), now: now() };
    if (b.avatar !== undefined) {
      if (!Number.isInteger(b.avatar) || b.avatar < 0 || b.avatar >= AVATARS) throw new HttpError(400, 'bad-avatar');
      edit.avatar = b.avatar;
    }
    if (b.showInPosts !== undefined) {
      if (typeof b.showInPosts !== 'boolean') throw new HttpError(400, 'bad-flag');
      edit.showInPosts = b.showInPosts;
    }
    if (b.nick !== undefined) {
      const chk = checkNick(b.nick);
      if (!chk.ok) throw new HttpError(400, chk.reason);
      edit.nick = chk;
    }
    if (b.team !== undefined) {
      if (!isTeam(b.team)) throw new HttpError(400, 'bad-team');
      const t = setTeam(db, { playerId: Number(p.id), team: b.team, now: now() });
      if (!t.ok) throw new HttpError(t.reason === 'unauthorized' ? 401 : 409, t.reason);
    }
    const r = updateProfile(db, edit);
    if (!r.ok) throw new HttpError(r.reason === 'nick-taken' ? 409 : r.reason === 'nick-limit' ? 409 : 401, r.reason);
    return { body: playerState(db, Number(p.id), now()) };
  });

  route('GET', '/api/guest/team-names', async () => ({ body: { teams: teamNames(db).map((name, i) => ({ id: TEAMS[i].id, name, art: teamArts(db)[i] })) } }));
  route('GET', '/api/guest/teams', async (req) => ({ body: teamsView(db, Number(needPlayer(req).id), now()) }));

  route('GET', '/api/guest/rating', async (req) => {
    const scope = new URL(req.url, 'http://x').searchParams.get('scope') ?? 'season';
    if (scope !== 'season' && scope !== 'week') throw new HttpError(400, 'bad-scope');
    return { body: ratingFor(db, Number(needPlayer(req).id), now(), 20, scope) };
  });

  // Итоги последнего закрытого сезона, значки и зал славы (SPEC 14.8б)
  route('GET', '/api/guest/season-result', async (req) => ({ body: guestSeasonResult(db, Number(needPlayer(req).id), now()) }));

  route('DELETE', '/api/guest/me', async (req) => {
    deletePlayer(db, Number(needPlayer(req).id), now());
    return { body: { ok: true } };
  });

  route('POST', '/api/guest/stamp-request', async (req, ctx) => {
    const p = needPlayer(req);
    const t = now();
    if (!byPlayer.take('p' + p.id, t) || !byIp.take('i' + ctx.ip, t)) throw new HttpError(429, 'rate-limit');
    if (!tagEnabled(db)) throw new HttpError(503, 'tag-off');
    if (!verifyTag) throw new HttpError(501, 'tag-check-not-configured');
    const { picc, cmac } = await readJson(req);
    const tag = await verifyTag({ picc, cmac });
    if (!tag?.ok) throw new HttpError(403, 'bad-tag');
    const link = useLink(db, { uid: tag.uid, counter: tag.counter, now: t });
    if (!link.ok) throw new HttpError(link.reason === 'link-expired' ? 410 : 409, link.reason);
    const r = createStampRequest(db, { playerId: Number(p.id), now: t });
    return { status: r.reused ? 200 : 201, body: { requestId: r.id } };
  });

  // Первое открытие ссылки метки (даже без профиля): запоминает время, ничего не сжигает.
  route('POST', '/api/guest/tag-peek', async (req, ctx) => {
    const t = now();
    if (!byIp.take('peek' + ctx.ip, t)) throw new HttpError(429, 'rate-limit');
    if (!tagEnabled(db)) throw new HttpError(503, 'tag-off');
    if (!verifyTag) throw new HttpError(501, 'tag-check-not-configured');
    const { picc, cmac } = await readJson(req);
    const tag = await verifyTag({ picc, cmac });
    if (!tag?.ok) throw new HttpError(403, 'bad-tag');
    const { seenAt, used } = linkSeen(db, { uid: tag.uid, counter: tag.counter, now: t });
    return { body: { expiresAt: seenAt + LINK_WINDOW_MS, used } };
  });

  route('GET', '/api/guest/rewards', async (req) => {
    return { body: playerRewards(db, Number(needPlayer(req).id), now()) };
  });

  route('GET', '/api/guest/request', async (req) => {
    return { body: { request: latestRequest(db, Number(needPlayer(req).id), now()) } };
  });

  route('DELETE', '/api/guest/request', async (req) => {
    const r = cancelRequest(db, { playerId: Number(needPlayer(req).id), now: now() });
    if (!r.ok) throw new HttpError(409, 'not-pending');
    return { body: { ok: true } };
  });

  // ── Стойка ──
  route('GET', '/api/stand/baristas', async (req) => {
    if (!deviceByToken(db, bearer(req))) throw new HttpError(401, 'unauthorized');
    return { body: { baristas: listBaristas(db) } };
  });

  route('POST', '/api/stand/pair', async (req, ctx) => {
    if (!byIp.take('pair' + ctx.ip, now())) throw new HttpError(429, 'rate-limit');
    const { code, name } = await readJson(req);
    const r = pairDevice(db, { code, name: String(name ?? 'Стойка').slice(0, 40), now: now() });
    if (!r.ok) throw new HttpError(403, r.reason);
    return { status: 201, body: { token: r.token } };
  });

  route('POST', '/api/stand/login', async (req) => {
    const { baristaId, pin } = await readJson(req);
    const r = baristaLogin(db, { deviceToken: bearer(req), baristaId: Number(baristaId), pin, now: now() });
    if (!r.ok) throw new HttpError(r.reason === 'locked' ? 429 : 401, r.reason, { ...(r.waitMs ? { waitMs: r.waitMs } : {}), ...(r.left != null ? { left: r.left } : {}) });
    return { body: { token: r.token, name: r.name } };
  });

  route('GET', '/api/stand/requests', async (req) => {
    needSession(req);
    return { body: { requests: pendingRequests(db, now()) } };
  });

  route('POST', '/api/stand/requests/:id/confirm', async (req, ctx) => {
    const s = needSession(req);
    const r = confirmRequest(db, { requestId: Number(ctx.params[0]), baristaId: s.baristaId, now: now() });
    if (!r.ok) throw new HttpError(r.reason === 'not-found' ? 404 : 409, r.reason, r.waitMs ? { waitMs: r.waitMs } : {});
    return { body: r };
  });

  route('POST', '/api/stand/requests/:id/reject', async (req, ctx) => {
    const s = needSession(req);
    const { reason } = await readJson(req);
    if (!REJECT_REASONS.includes(reason)) throw new HttpError(400, 'bad-reason');
    const r = rejectRequest(db, { requestId: Number(ctx.params[0]), baristaId: s.baristaId, now: now(), reason });
    if (!r.ok) throw new HttpError(409, 'not-pending');
    return { body: { ok: true } };
  });

  // Неверные коды наград: 10 за 10 минут с одного устройства → пауза 5 минут (SPEC 4). Счёт в памяти, перезапуск его сбрасывает.
  const CODE_FAILS = 10, CODE_WINDOW_MS = 10 * 60_000, CODE_PAUSE_MS = 5 * 60_000;
  const codeFails = new Map();
  const codeGuard = (deviceId, t) => {
    const g = codeFails.get(deviceId);
    if (g?.until > t) throw new HttpError(429, 'code-pause', { waitMs: g.until - t });
  };
  const codeFail = (deviceId, t) => {
    const g = codeFails.get(deviceId) ?? { list: [], until: 0 };
    g.list = [...g.list.filter(x => x > t - CODE_WINDOW_MS), t];
    if (g.list.length >= CODE_FAILS) { g.until = t + CODE_PAUSE_MS; g.list = []; }
    codeFails.set(deviceId, g);
  };

  route('POST', '/api/stand/rewards/find', async (req) => {
    const s = needSession(req), t = now();
    codeGuard(s.deviceId, t);
    const { code } = await readJson(req);
    const r = findReward(db, code, t);
    if (!r.ok) {
      codeFail(s.deviceId, t);
      throw new HttpError(404, 'code-not-found');
    }
    return { body: { ...r.reward, k: kLimit(db), issuedToday: issuedToday(db, t), plan: standPlan(db, r.reward) } };
  });
  // Напитки для выбора бариста: плоский список без цен и остатков (SPEC 14.8г-в)
  route('GET', '/api/stand/menu', async (req) => {
    needSession(req);
    return { body: { items: standMenu(db) } };
  });

  route('POST', '/api/stand/rewards/:id/issue', async (req, ctx) => {
    const s = needSession(req);
    const b = await readJson(req);
    const r = issueReward(db, { rewardId: idOf(ctx), baristaId: s.baristaId, now: now(), pick: Number.isInteger(b.sizeId) ? b.sizeId : (b.sizeId == null ? null : NaN), skip: b.skip === true });
    if (!r.ok) throw new HttpError(r.reason === 'not-found' ? 404 : r.reason === 'bad-pick' || r.reason === 'pick-required' ? 400 : 409, r.reason, { ...(r.issuedAt ? { issuedAt: r.issuedAt } : {}), ...(r.k != null ? { k: r.k } : {}) });
    return { body: { ok: true, issuedAt: r.issuedAt, text: r.text, written: r.usage.filter(u => u.state === 'written').length, skipped: r.usage.filter(u => u.state === 'skipped').length } };
  });

  route('POST', '/api/stand/logout', async (req) => {
    needSession(req);
    logout(db, bearer(req));
    return { body: { ok: true } };
  });

  // ── Владелец (кабинет): сессия по логину и паролю, SPEC 13.1 ──
  const deviceOf = (ctx) => createHash('sha256').update(ctx.ip).digest('hex').slice(0, 24);
  const needOwner = (req, { fresh = false } = {}) => {
    const s = ownerSession(db, bearer(req), now());
    if (!s) throw new HttpError(401, 'unauthorized');
    // Права по роли (SPEC 14.8г-д): временный пароль открывает только смену пароля, управляющему открыт белый список, остальное — отказ
    const path = (req.url ?? '').split('?')[0];
    if (s.mustChange && !mustChangeMay(req.method, path)) throw new HttpError(403, 'must-change');
    if (s.role === 'manager' && !managerMay(req.method, path)) throw new HttpError(403, 'owner-only');
    if (fresh && !s.fresh) throw new HttpError(403, 'reauth');
    return s;
  };
  const failBody = (r) => ({ ...(r.waitMs ? { waitMs: r.waitMs } : {}), ...(r.left != null ? { left: r.left } : {}) });
  const flag = (v) => { if (typeof v !== 'boolean') throw new HttpError(400, 'bad-flag'); return v; };
  const done = (r) => { if (!r.ok) throw new HttpError(r.reason === 'not-found' ? 404 : 400, r.reason); return { body: { ok: true } }; };
  const idOf = (ctx) => Number(ctx.params[0]);

  route('POST', '/api/owner/login', async (req, ctx) => {
    if (!byLogin.take('login' + deviceOf(ctx), now())) throw new HttpError(429, 'rate-limit');
    const { login, password } = await readJson(req);
    const r = ownerLogin(db, { login, password, device: deviceOf(ctx), now: now() });
    if (!r.ok) throw new HttpError(r.reason === 'bad-credentials' ? 401 : r.reason === 'invite-expired' ? 403 : 429, r.reason, failBody(r));
    return { body: { token: r.token, login: r.login, role: r.role, mustChange: r.mustChange } };
  });

  route('GET', '/api/owner/me', async (req) => {
    const s = needOwner(req);
    return { body: { login: s.login, name: s.name, role: s.role, mustChange: s.mustChange, fresh: s.fresh, expiresAt: s.expiresAt, categories: categoryNames(db) } };
  });

  route('POST', '/api/owner/reauth', async (req, ctx) => {
    needOwner(req);
    const { password } = await readJson(req);
    const r = reauth(db, { token: bearer(req), password, device: deviceOf(ctx), now: now() });
    if (!r.ok) throw new HttpError(r.reason === 'bad-credentials' ? 401 : 429, r.reason, failBody(r));
    return { body: { ok: true } };
  });

  route('POST', '/api/owner/logout', async (req) => {
    ownerLogout(db, bearer(req), now());
    return { body: { ok: true } };
  });
  route('POST', '/api/owner/logout-all', async (req) => {
    logoutAll(db, needOwner(req, { fresh: true }).ownerId, now());
    return { body: { ok: true } };
  });
  route('POST', '/api/owner/password', async (req) => {
    const s = needOwner(req, { fresh: true });
    const { password } = await readJson(req);
    return done(changePassword(db, { ownerId: s.ownerId, token: bearer(req), newPassword: password, now: now() }));
  });

  route('GET', '/api/owner/overview', async (req) => {
    needOwner(req);
    const t = now();
    expireDue(db, t);
    // «Требует внимания» (SPEC 14.8г-г, 6г3): позиции склада с уровнем «критично» и размеры меню с долей себестоимости выше критичной
    const attention = {
      // уже заказанное в нужном количестве строку не даёт: берутся позиции, которые есть в списке «Закупки»
      buy: ((need) => listItems(db, t).filter(i => i.level === 'crit' && need.has(i.id)).map(i => ({ id: i.id, name: i.name })))(new Set(purchasePlan(db, t).lines.map(l => l.item))),
      price: listMenu(db).flatMap(m => m.sizes.filter(s => s.level === 'crit').map(s => ({ name: m.name, volume: s.volume, share: s.share }))),
    };
    return { body: { ...overview(db, t), stock: stockSummary(db, t), attention, rewards: { issuedToday: issuedToday(db, t), k: kLimit(db), waiting: waitingCount(db, t), noUsage: attentionCount(db) } } };
  });
  route('GET', '/api/owner/audit', async (req) => {
    needOwner(req);
    return { body: { items: auditList(db, 100) } };
  });

  // Метка: выключение гости видят как «Метка сейчас недоступна» (SPEC 14.4)
  route('POST', '/api/owner/tag', async (req) => {
    const s = needOwner(req);
    const enabled = flag((await readJson(req)).enabled);
    setSetting(db, 'tag_enabled', enabled ? '1' : '0');
    audit(db, { now: now(), ownerId: s.ownerId, action: enabled ? 'tag-on' : 'tag-off' });
    return { body: { ok: true, enabled } };
  });

  route('GET', '/api/owner/players', async (req) => {
    needOwner(req);
    const q = new URL(req.url, 'http://x').searchParams;
    const limit = q.has('limit') ? Number(q.get('limit')) : 30, offset = q.has('offset') ? Number(q.get('offset')) : 0;
    const text = (q.get('q') ?? '').slice(0, 40);
    if (!Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isInteger(offset) || offset < 0) throw new HttpError(400, 'bad-query');
    return { body: listPlayers(db, { q: text, limit, offset, now: now() }) };
  });
  route('POST', '/api/owner/players/:id/hide', async (req, ctx) => {
    const s = needOwner(req);
    return done(setPlayerHidden(db, { playerId: idOf(ctx), hidden: flag((await readJson(req)).hidden), ownerId: s.ownerId, now: now() }));
  });
  route('POST', '/api/owner/players/:id/reset-nick', async (req, ctx) => {
    const s = needOwner(req);
    return done(resetPlayerNick(db, { playerId: idOf(ctx), ownerId: s.ownerId, now: now() }));
  });
  route('POST', '/api/owner/players/:id/block', async (req, ctx) => {
    const s = needOwner(req);
    const b = await readJson(req);
    return done(blockPlayer(db, { playerId: idOf(ctx), blocked: flag(b.blocked), reason: b.reason, ownerId: s.ownerId, now: now() }));
  });

  route('GET', '/api/owner/stand', async (req) => {
    needOwner(req);
    return { body: standInfo(db, now()) };
  });
  route('POST', '/api/owner/pairing-code', async (req) => {
    const s = needOwner(req);
    audit(db, { now: now(), ownerId: s.ownerId, action: 'pairing-code' });
    return { status: 201, body: { code: createPairingCode(db, { now: now() }) } };
  });
  route('POST', '/api/owner/baristas', async (req) => {
    const s = needOwner(req);
    const { name, pin } = await readJson(req);
    if (typeof name !== 'string' || !name.trim() || name.trim().length > 40) throw new HttpError(400, 'bad-name');
    let id;
    try { id = addBarista(db, { name: name.trim(), pin: String(pin ?? '') }); } catch { throw new HttpError(400, 'bad-pin-format'); }
    audit(db, { now: now(), ownerId: s.ownerId, action: 'barista-add', target: name.trim() });
    return { status: 201, body: { id } };
  });
  route('POST', '/api/owner/baristas/:id/disable', async (req, ctx) => {
    const s = needOwner(req);
    return done(setBaristaDisabled(db, { id: idOf(ctx), disabled: flag((await readJson(req)).disabled), ownerId: s.ownerId, now: now() }));
  });
  route('POST', '/api/owner/baristas/:id/unlock', async (req, ctx) => {
    const s = needOwner(req, { fresh: true });
    return done(unlockBarista(db, { id: idOf(ctx), ownerId: s.ownerId, now: now() }));
  });
  route('POST', '/api/owner/baristas/:id/pin', async (req, ctx) => {
    const s = needOwner(req, { fresh: true });
    return done(setBaristaPin(db, { id: idOf(ctx), pin: (await readJson(req)).pin, ownerId: s.ownerId, now: now() }));
  });
  route('POST', '/api/owner/devices/:id/disable', async (req, ctx) => {
    const s = needOwner(req);
    return done(setDeviceDisabled(db, { id: idOf(ctx), disabled: flag((await readJson(req)).disabled), ownerId: s.ownerId, now: now() }));
  });

  // «Топ недели» для поста ВК: список и готовый текст (SPEC 5)
  route('GET', '/api/owner/top-week', async (req) => {
    needOwner(req);
    const q = new URL(req.url, 'http://x').searchParams;
    const weekN = q.has('week') ? Number(q.get('week')) : null;
    const limit = q.has('limit') ? Number(q.get('limit')) : 10;
    if ((weekN !== null && !Number.isInteger(weekN)) || !Number.isInteger(limit) || limit < 1 || limit > 50) throw new HttpError(400, 'bad-query');
    return { body: weekPost(db, now(), { weekN, limit }) };
  });

  route('GET', '/api/owner/seasons', async (req) => {
    needOwner(req);
    return { body: seasonsInfo(db, now()) };
  });
  const seasonBody = (b) => {
    const gapAfterDays = b.gapAfterDays ?? 0;
    if (!Number.isFinite(b.startsAt) || !Number.isFinite(b.endsAt) || b.endsAt <= b.startsAt) throw new HttpError(400, 'bad-dates');
    if (!Number.isInteger(gapAfterDays) || gapAfterDays < 0 || gapAfterDays > 60) throw new HttpError(400, 'bad-gap');
    return { startsAt: b.startsAt, endsAt: b.endsAt, gapAfterDays };
  };
  const seasonError = (e) => {
    if (e.message === 'season-overlap' || e.message === 'season-gap' || e.message === 'season-started') return new HttpError(409, e.message);
    if (e.message === 'not-found') return new HttpError(404, 'not-found');
    return e;
  };
  route('POST', '/api/owner/seasons', async (req) => {
    const s = needOwner(req);
    const v = seasonBody(await readJson(req));
    let id;
    try { id = addSeason(db, v); } catch (e) { throw seasonError(e); }
    audit(db, { now: now(), ownerId: s.ownerId, action: 'season-add', target: String(id) });
    return { status: 201, body: { id } };
  });
  // Сезон, который ещё не начался, можно изменить
  route('POST', '/api/owner/seasons/:id', async (req, ctx) => {
    const s = needOwner(req);
    const v = seasonBody(await readJson(req));
    try { updateSeason(db, idOf(ctx), { ...v, now: now() }); } catch (e) { throw seasonError(e); }
    audit(db, { now: now(), ownerId: s.ownerId, action: 'season-edit', target: String(idOf(ctx)) });
    return { body: { ok: true } };
  });
  route('POST', '/api/owner/seasons/:id/pause', async (req, ctx) => {
    const s = needOwner(req);
    const paused = flag((await readJson(req)).paused);
    let r;
    try { r = setSeasonPaused(db, idOf(ctx), paused, now()); } catch (e) { throw seasonError(e); }
    audit(db, { now: now(), ownerId: s.ownerId, action: paused ? 'season-pause' : 'season-resume', target: String(idOf(ctx)), detail: r.shiftDays ? `сдвиг на ${r.shiftDays} дн.` : null });
    return { body: { ok: true, shiftDays: r.shiftDays } };
  });

  // Завершение сезона: слово и повторный пароль (SPEC 14.8б)
  route('POST', '/api/owner/seasons/:id/close', async (req, ctx) => {
    const s = needOwner(req, { fresh: true });
    if ((await readJson(req)).word !== 'ЗАВЕРШИТЬ') throw new HttpError(400, 'bad-word');
    const r = closeSeason(db, idOf(ctx), { now: now(), by: 'owner' });
    if (!r.ok) throw new HttpError(r.reason === 'not-found' ? 404 : 409, r.reason);
    audit(db, { now: now(), ownerId: s.ownerId, action: 'season-close', target: String(idOf(ctx)), detail: 'досрочно' });
    return { body: { ok: true, summary: seasonSummary(db, idOf(ctx)) } };
  });
  route('GET', '/api/owner/seasons/:id/summary', async (req, ctx) => {
    needOwner(req);
    const sum = seasonSummary(db, idOf(ctx));
    if (!sum) throw new HttpError(404, 'not-found');
    if (sum.open) throw new HttpError(409, 'not-closed');
    return { body: sum };
  });

  // Параметры игры и журнал штампов (SPEC 14.8)
  route('GET', '/api/owner/params', async (req) => {
    needOwner(req);
    return { body: { ...getParams(db, now()), issuedToday: issuedToday(db, now()) } };
  });
  route('POST', '/api/owner/params', async (req) => {
    const s = needOwner(req);
    const b = await readJson(req);
    const r = saveParams(db, { k: b.k, shiftHour: b.shiftHour, offsetMin: b.offsetMin, ownerId: s.ownerId, now: now() });
    if (!r.ok) throw new HttpError(400, r.reason);
    return { body: { ok: true, ...getParams(db, now()) } };
  });
  // Награды-талоны (SPEC 4, 14.8а)
  route('GET', '/api/owner/rewards', async (req) => {
    needOwner(req);
    const q = new URL(req.url, 'http://x').searchParams;
    const period = q.get('period') ?? 'all';
    const statuses = (q.get('statuses') ?? '').split(',').filter(Boolean);
    const limit = q.has('limit') ? Number(q.get('limit')) : 30, offset = q.has('offset') ? Number(q.get('offset')) : 0;
    if (!LOG_PERIODS.includes(period) || statuses.some(x => !LOG_STATUSES.includes(x))
      || !Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isInteger(offset) || offset < 0) throw new HttpError(400, 'bad-query');
    return { body: rewardLog(db, { period, statuses, q: (q.get('q') ?? '').slice(0, 40), noUsage: q.get('nowo') === '1', limit, offset, now: now() }) };
  });
  const USAGE_STATUS = { 'not-found': 404, 'not-skipped': 409, 'bad-pick': 400, empty: 400 };
  const usageAct = (fn) => { try { return fn(); } catch (e) { if (e.message in USAGE_STATUS) throw new HttpError(USAGE_STATUS[e.message], e.message); throw e; } };
  route('POST', '/api/owner/reward-usage/:id/write', async (req, ctx) => {
    const s = needOwner(req);
    const b = await readJson(req);
    const r = usageAct(() => writeLater(db, idOf(ctx), { sizeId: b.sizeId, ownerId: s.ownerId, now: now() }));
    audit(db, { now: now(), ownerId: s.ownerId, action: 'reward-write-later', target: String(idOf(ctx)), detail: `код ${r.code}: ${r.label}` });
    return { body: { ok: true } };
  });
  route('POST', '/api/owner/reward-usage/:id/ack', async (req, ctx) => {
    const s = needOwner(req);
    const r = usageAct(() => ackSkip(db, idOf(ctx), { ownerId: s.ownerId, now: now() }));
    audit(db, { now: now(), ownerId: s.ownerId, action: 'reward-skip-ack', target: String(idOf(ctx)), detail: `код ${r.code}` });
    return { body: { ok: true } };
  });
  route('POST', '/api/owner/rewards/:id/cancel', async (req, ctx) => {
    const s = needOwner(req);
    const { reason } = await readJson(req);
    const row = db.prepare('SELECT code FROM rewards WHERE id = ?').get(idOf(ctx));
    const r = cancelReward(db, { rewardId: idOf(ctx), reason, now: now() });
    if (!r.ok) throw new HttpError(r.reason === 'not-found' ? 404 : r.reason === 'not-waiting' ? 409 : 400, r.reason, r.status ? { status: r.status } : {});
    audit(db, { now: now(), ownerId: s.ownerId, action: 'reward-cancel', target: String(idOf(ctx)), detail: `код ${row.code}${String(reason ?? '').trim() ? ': ' + String(reason).trim() : ''}` });
    return { body: { ok: true } };
  });
  const textOf = (kind) => REWARD_OPTIONS[rewardChoices(db)[kind]];
  const accountsView = () => { const a = rewardAccounts(db); return Object.fromEntries(KINDS.map(k => [k, { need: presetOf(textOf(k))?.role ?? null, ...(accountInfo(db, a[k]) ?? { sizeId: null, label: null, kind: null, archived: false }) }])); };
  route('GET', '/api/owner/reward-options', async (req) => {
    needOwner(req);
    return { body: { options: REWARD_OPTIONS, kinds: KINDS.map(k => ({ kind: k, name: KIND_NAMES[k] })), choices: rewardChoices(db), accounts: accountsView(), winners: winnersCount(db), teamBonus: teamBonus(db), teamNames: teamNames(db), defaultTeamNames: TEAMS.map(t => t.name), teamArt: teamArts(db) } };
  });
  route('POST', '/api/owner/team-art', async (req) => {
    const s = needOwner(req);
    const b = await readJson(req, 16384);
    if (!('art' in b)) throw new HttpError(400, 'bad-art');
    let r;
    try { r = saveTeamArt(db, b.team, b.art); } catch (e) { throw new HttpError(400, e.message === 'bad-team' ? 'bad-team' : 'bad-art'); }
    if (r) audit(db, { now: now(), ownerId: s.ownerId, action: 'team-art', target: String(b.team), detail: r.after === 'none' ? 'рисунок убран' : r.before === 'none' ? 'рисунок нарисован' : 'рисунок изменён' });
    return { body: { ok: true, teamArt: teamArts(db) } };
  });
  route('POST', '/api/owner/reward-options', async (req) => {
    const s = needOwner(req);
    const b = await readJson(req);
    let changed;
    let w = null, tb = null, tn = [], ac = [];
    try {
      changed = saveRewardChoices(db, { card: b.card, 'full-moon': b.fullMoon, place: b.place });
      if (b.accounts !== undefined) ac = saveRewardAccounts(db, { card: b.accounts?.card, 'full-moon': b.accounts?.fullMoon, place: b.accounts?.place }, textOf);
      if (b.winners !== undefined) w = saveWinnersCount(db, b.winners);
      if (b.teamBonus !== undefined) tb = saveTeamBonus(db, b.teamBonus);
      if (b.teamNames !== undefined) tn = saveTeamNames(db, b.teamNames);
    } catch (e) {
      if (e.message === 'team-name-taken') throw new HttpError(409, e.message);
      throw new HttpError(400, ['bad-winners', 'bad-bonus', 'bad-team-name', 'bad-account'].includes(e.message) ? e.message : 'bad-option');
    }
    for (const c of changed) audit(db, { now: now(), ownerId: s.ownerId, action: 'reward-choice', target: c.kind, detail: `${REWARD_OPTIONS[c.from]} → ${REWARD_OPTIONS[c.to]}` });
    for (const c of ac) audit(db, { now: now(), ownerId: s.ownerId, action: 'reward-account', target: c.kind, detail: `${KIND_NAMES[c.kind]}: ${c.from ?? 'не задана'} → ${c.to ?? 'не задана'}` });
    if (w) audit(db, { now: now(), ownerId: s.ownerId, action: 'winners-count', detail: `${w.from} → ${w.to}` });
    if (tb) audit(db, { now: now(), ownerId: s.ownerId, action: 'team-bonus', detail: `${tb.from} → ${tb.to}` });
    for (const c of tn) audit(db, { now: now(), ownerId: s.ownerId, action: 'team-rename', target: String(c.id), detail: `${c.from} → ${c.to}` });
    return { body: { ok: true, choices: rewardChoices(db), accounts: accountsView(), winners: winnersCount(db), teamBonus: teamBonus(db), teamNames: teamNames(db) } };
  });

  // Склад (SPEC 14.8г-а)
  const STOCK_STATUS = { 'not-found': 404, 'name-taken': 409, 'version-conflict': 409, 'not-empty': 409, 'has-moves': 409, 'unit-locked': 409, 'not-reversible': 409, 'use-delivery': 409, 'use-inventory': 409, 'use-production': 409, 'use-shift': 409, changed: 409, nothing: 409, 'not-latest': 409, 'already-undone': 409, 'in-recipes': 409, 'already-reversed': 409, 'mod-bad': 400, 'dup-file': 409, 'too-big': 413, 'too-many-rows': 413, 'too-many-days': 400 };
  const extras = (e) => ({ ...(e.current ? { current: e.current } : {}), ...(e.used ? { used: e.used } : {}), ...(e.preview ? { preview: e.preview } : {}), ...(e.items ? { items: e.items } : {}), ...(e.dups ? { dups: e.dups } : {}), ...(e.headers ? { headers: e.headers, columns: e.columns } : {}) });
  const stock = (fn) => {
    try { return fn(); } catch (e) {
      if (e instanceof HttpError) throw e;
      if (/^(bad-|no-|dup-|future-|comment-)/.test(e.message) || e.message in STOCK_STATUS) throw new HttpError(STOCK_STATUS[e.message] ?? 400, e.message, extras(e));
      throw e;
    }
  };
  const idArg = (v) => { if (!Number.isInteger(v)) throw new HttpError(400, 'bad-item'); return v; };
  const diffFields = (a, b) => ['name', 'category', 'unit', 'pack', 'packPrice', 'lossPct', 'min', 'supplierId', 'shelfDays', 'weekNorm', 'minOrder'].filter(k => a[k] !== b[k]).join(', ');
  route('GET', '/api/owner/stock', async (req) => {
    needOwner(req);
    const archived = new URL(req.url, 'http://x').searchParams.get('archived') === '1';
    return { body: { items: listItems(db, now(), { archived }), suppliers: listSuppliers(db), summary: stockSummary(db, now()), categories: CATEGORIES, units: UNITS, reasons: REASONS } };
  });
  route('GET', '/api/owner/stock/items/:id', async (req, ctx) => {
    needOwner(req);
    const item = itemDetail(db, idOf(ctx), now());
    if (!item) throw new HttpError(404, 'not-found');
    return { body: { item, moves: listMoves(db, { item: item.id, limit: 50 }) } };
  });
  route('POST', '/api/owner/stock/items', async (req) => {
    const s = needOwner(req);
    const b = await readJson(req);
    const id = stock(() => createItem(db, b, now()));
    audit(db, { now: now(), ownerId: s.ownerId, action: 'stock-item-create', target: String(id), detail: String(b.name).trim() });
    return { status: 201, body: { id } };
  });
  route('POST', '/api/owner/stock/items/:id', async (req, ctx) => {
    const s = needOwner(req);
    const b = await readJson(req);
    const r = stock(() => updateItem(db, idOf(ctx), idArg(b.version), b));
    if (r) audit(db, { now: now(), ownerId: s.ownerId, action: 'stock-item-update', target: String(idOf(ctx)), detail: `${r.after.name}: ${diffFields(r.before, r.after)}` });
    return { body: { ok: true, changed: !!r } };
  });
  route('POST', '/api/owner/stock/items/:id/archive', async (req, ctx) => {
    const s = needOwner(req);
    const { archived } = await readJson(req);
    const r = stock(() => archiveItem(db, idOf(ctx), flag(archived)));
    if (r) audit(db, { now: now(), ownerId: s.ownerId, action: archived ? 'stock-item-archive' : 'stock-item-restore', target: String(idOf(ctx)), detail: r.name });
    return { body: { ok: true } };
  });
  route('POST', '/api/owner/stock/suppliers', async (req) => {
    const s = needOwner(req);
    const { name } = await readJson(req);
    const id = stock(() => createSupplier(db, { name, now: now() }));
    audit(db, { now: now(), ownerId: s.ownerId, action: 'supplier-create', target: String(id), detail: String(name).trim() });
    return { status: 201, body: { id } };
  });
  route('POST', '/api/owner/stock/suppliers/:id', async (req, ctx) => {
    const s = needOwner(req);
    const { name } = await readJson(req);
    const r = stock(() => renameSupplier(db, { id: idOf(ctx), name }));
    if (r) audit(db, { now: now(), ownerId: s.ownerId, action: 'supplier-update', target: String(idOf(ctx)), detail: `${r.from} → ${r.to}` });
    return { body: { ok: true } };
  });
  route('POST', '/api/owner/stock/suppliers/:id/archive', async (req, ctx) => {
    const s = needOwner(req);
    const { archived } = await readJson(req);
    const r = stock(() => archiveSupplier(db, { id: idOf(ctx), archived: flag(archived) }));
    audit(db, { now: now(), ownerId: s.ownerId, action: 'supplier-update', target: String(idOf(ctx)), detail: `${r.name}: ${archived ? 'в архив' : 'из архива'}` });
    return { body: { ok: true } };
  });
  route('GET', '/api/owner/stock/deliveries', async (req) => {
    needOwner(req);
    return { body: { items: listDeliveries(db, { limit: 30 }) } };
  });
  route('POST', '/api/owner/stock/delivery', async (req) => {
    const s = needOwner(req);
    const b = await readJson(req, 32768);
    const r = stock(() => receiveDelivery(db, b, { ownerId: s.ownerId, now: now() }));
    if (!r.repeat) audit(db, { now: now(), ownerId: s.ownerId, action: 'stock-delivery', target: String(r.id), detail: `строк ${b.lines.length}, ${r.total.toFixed(2)} ₽` });
    return { status: r.repeat ? 200 : 201, body: r };
  });
  route('POST', '/api/owner/stock/deliveries/:id/reverse', async (req, ctx) => {
    const s = needOwner(req);
    const { why } = await readJson(req);
    const r = stock(() => reverseDelivery(db, { id: idOf(ctx), why }, { ownerId: s.ownerId, now: now() }));
    audit(db, { now: now(), ownerId: s.ownerId, action: 'stock-reverse', target: 'поставка ' + idOf(ctx), detail: String(why ?? '').trim() || null });
    return { body: { ok: true, negative: r.negative } };
  });
  route('POST', '/api/owner/stock/writeoff', async (req) => {
    const s = needOwner(req);
    const b = await readJson(req);
    const r = stock(() => writeOff(db, b, { ownerId: s.ownerId, now: now() }));
    if (!r.repeat) audit(db, { now: now(), ownerId: s.ownerId, action: 'stock-writeoff', target: String(b.item), detail: `${b.qty}, ${b.reason}${r.negative ? ', остаток в минусе' : ''}` });
    return { status: r.repeat ? 200 : 201, body: r };
  });
  route('POST', '/api/owner/stock/opening', async (req) => {
    const s = needOwner(req);
    const b = await readJson(req);
    const r = stock(() => openingBalance(db, b, { ownerId: s.ownerId, now: now() }));
    if (!r.repeat) audit(db, { now: now(), ownerId: s.ownerId, action: 'stock-opening', target: String(b.item), detail: String(b.qty) });
    return { status: r.repeat ? 200 : 201, body: r };
  });
  route('POST', '/api/owner/stock/moves/:id/reverse', async (req, ctx) => {
    const s = needOwner(req);
    const { why } = await readJson(req);
    const r = stock(() => reverseMove(db, { id: idOf(ctx), why }, { ownerId: s.ownerId, now: now() }));
    audit(db, { now: now(), ownerId: s.ownerId, action: 'stock-reverse', target: 'запись ' + idOf(ctx), detail: String(why ?? '').trim() || null });
    return { body: { ok: true, negative: r.negative } };
  });
  route('GET', '/api/owner/stock/moves', async (req) => {
    needOwner(req);
    const q = new URL(req.url, 'http://x').searchParams;
    const item = q.has('item') ? Number(q.get('item')) : null, kind = q.get('kind'), limit = q.has('limit') ? Number(q.get('limit')) : 50, offset = q.has('offset') ? Number(q.get('offset')) : 0;
    if ((item !== null && !Number.isInteger(item)) || (kind !== null && kind !== 'writeoff') || !Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isInteger(offset) || offset < 0) throw new HttpError(400, 'bad-query');
    return { body: { items: listMoves(db, { item, kind, limit, offset }) } };
  });
  // Инвентаризация и «Производство» (SPEC 14.8г-г, часть 6г1)
  route('GET', '/api/owner/stock/inventory', async (req) => {
    needOwner(req);
    return { body: { items: listInventories(db, { limit: 30 }) } };
  });
  route('POST', '/api/owner/stock/inventory/preview', async (req) => {
    needOwner(req);
    const b = await readJson(req);
    return { body: stock(() => previewInventory(db, b, { now: now() })) };
  });
  route('POST', '/api/owner/stock/inventory', async (req) => {
    const s = needOwner(req);
    const b = await readJson(req);
    const r = stock(() => applyInventory(db, b, { ownerId: s.ownerId, now: now() }));
    if (!r.repeat) audit(db, { now: now(), ownerId: s.ownerId, action: 'inventory-apply', target: String(r.id), detail: `позиций ${r.n}, с расхождением ${r.changed}, недостача ${r.short.toFixed(2)} ₽, излишек ${r.over.toFixed(2)} ₽` });
    return { status: r.repeat ? 200 : 201, body: r };
  });
  route('POST', '/api/owner/stock/inventory/:id/reverse', async (req, ctx) => {
    const s = needOwner(req);
    const { why } = await readJson(req);
    const r = stock(() => reverseInventory(db, { id: idOf(ctx), why }, { ownerId: s.ownerId, now: now() }));
    audit(db, { now: now(), ownerId: s.ownerId, action: 'inventory-reverse', target: String(idOf(ctx)), detail: String(why ?? '').trim() || null });
    return { body: { ok: true, negative: r.negative.length > 0 } };
  });
  route('GET', '/api/owner/stock/production', async (req) => {
    needOwner(req);
    return { body: { semis: listSemiStock(db), items: listProductions(db, { limit: 30 }), reasons: REASONS } };
  });
  route('POST', '/api/owner/stock/production', async (req) => {
    const s = needOwner(req);
    const b = await readJson(req);
    const r = stock(() => produce(db, b, { ownerId: s.ownerId, now: now() }));
    if (!r.repeat) audit(db, { now: now(), ownerId: s.ownerId, action: 'production-add', target: String(r.id), detail: `полуфабрикат ${b.semi}, получено ${b.qty ?? 'по выходу'}${r.missing.length ? ', не хватает цен: ' + r.missing.join(', ') : ''}` });
    return { status: r.repeat ? 200 : 201, body: r };
  });
  route('POST', '/api/owner/stock/production/:id/reverse', async (req, ctx) => {
    const s = needOwner(req);
    const { why } = await readJson(req);
    const r = stock(() => reverseProduction(db, { id: idOf(ctx), why }, { ownerId: s.ownerId, now: now() }));
    audit(db, { now: now(), ownerId: s.ownerId, action: 'production-reverse', target: String(idOf(ctx)), detail: String(why ?? '').trim() || null });
    return { body: { ok: true, negative: r.negative } };
  });
  route('POST', '/api/owner/stock/semi-writeoff', async (req) => {
    const s = needOwner(req);
    const b = await readJson(req);
    const r = stock(() => writeOffSemi(db, b, { ownerId: s.ownerId, now: now() }));
    if (!r.repeat) audit(db, { now: now(), ownerId: s.ownerId, action: 'semi-writeoff', target: String(b.semi), detail: `${b.qty}, ${b.reason}${r.negative ? ', остаток в минусе' : ''}` });
    return { status: r.repeat ? 200 : 201, body: r };
  });
  // Смена (SPEC 14.8г-г, часть 6г2)
  route('GET', '/api/owner/shifts/menu', async (req) => {
    needOwner(req);
    return { body: { items: shiftMenu(db) } };
  });
  route('GET', '/api/owner/shifts/day', async (req) => {
    needOwner(req);
    const day = new URL(req.url, 'http://x').searchParams.get('day');
    return { body: stock(() => shiftDay(db, day, now())) };
  });
  route('GET', '/api/owner/shifts', async (req) => {
    needOwner(req);
    const q = new URL(req.url, 'http://x').searchParams;
    return { body: { items: stock(() => listShifts(db, { from: q.get('from'), to: q.get('to') }, now())) } };
  });
  route('POST', '/api/owner/shifts', async (req) => {
    const s = needOwner(req);
    const b = await readJson(req);
    const r = stock(() => recordShift(db, b, { ownerId: s.ownerId, now: now() }));
    if (!r.repeat) audit(db, { now: now(), ownerId: s.ownerId, action: 'shift-add', target: String(r.id), detail: `${r.day}, смена ${r.number}, порций ${r.portions}, выручка ${(r.fact ?? r.list).toFixed(2)} ₽${r.missing.length ? ', не хватает цен: ' + r.missing.join(', ') : ''}` });
    return { status: r.repeat ? 200 : 201, body: r };
  });
  route('POST', '/api/owner/shifts/:id/reverse', async (req, ctx) => {
    const s = needOwner(req);
    const { why } = await readJson(req);
    const r = stock(() => reverseShift(db, { id: idOf(ctx), why }, { ownerId: s.ownerId, now: now() }));
    audit(db, { now: now(), ownerId: s.ownerId, action: 'shift-reverse', target: String(idOf(ctx)), detail: `${r.day}, смена ${r.number}${String(why ?? '').trim() ? ', ' + String(why).trim() : ''}` });
    return { body: { ok: true } };
  });
  // Импорт продаж из кассы (SPEC 14.8г-ж, часть 6ж): файл приходит текстом, тело до 12 МБ только у этих двух маршрутов
  // Файл Excel приходит как base64 и возвращается текстом CSV; сам файл не сохраняется
  route('POST', '/api/owner/shifts/import/xlsx', async (req) => {
    needOwner(req);
    const b = await readJson(req, 12_000_000);
    if (typeof b.data !== 'string' || !b.data) throw new HttpError(400, 'bad-file');
    if (b.data.length > 7_000_000) throw new HttpError(413, 'too-big');
    return { body: { text: stock(() => xlsxToText(Buffer.from(b.data, 'base64'))) } };
  });
  route('POST', '/api/owner/shifts/import/preview', async (req) => {
    needOwner(req);
    const b = await readJson(req, 12_000_000);
    return { body: stock(() => previewSales(db, b, now())) };
  });
  route('POST', '/api/owner/shifts/import', async (req) => {
    const s = needOwner(req);
    const b = await readJson(req, 12_000_000);
    const r = stock(() => importSales(db, b, { ownerId: s.ownerId, now: now() }));
    if (!r.repeat) audit(db, { now: now(), ownerId: s.ownerId, action: 'shift-import', target: r.shifts.map(x => x.id).join(','), detail: `${String(b.file ?? '').slice(0, 80)}: смен ${r.shifts.length} (${r.shifts.map(x => x.day).join(', ')}), порций ${r.portions}${r.skipped.length ? ', пропущено названий ' + r.skipped.length : ''}${b.force ? ', повторно' : ''}` });
    return { status: r.repeat ? 200 : 201, body: r };
  });
  route('GET', '/api/owner/cash-names', async (req) => {
    needOwner(req);
    return { body: { items: listCashNames(db) } };
  });
  route('POST', '/api/owner/cash-names', async (req) => {
    const s = needOwner(req);
    const b = await readJson(req);
    const r = stock(() => saveCashName(db, { name: b.name, size: b.size }, now()));
    audit(db, { now: now(), ownerId: s.ownerId, action: 'cash-name-save', target: String(r.id), detail: `${r.name}: ${r.before ?? 'новое'} → ${r.after}` });
    return { body: { ok: true, id: r.id } };
  });
  route('POST', '/api/owner/cash-names/:id/delete', async (req, ctx) => {
    const s = needOwner(req);
    const r = stock(() => deleteCashName(db, idOf(ctx)));
    audit(db, { now: now(), ownerId: s.ownerId, action: 'cash-name-delete', target: String(idOf(ctx)), detail: r.name });
    return { body: { ok: true } };
  });
  // Закупка (SPEC 14.8г-г, часть 6г3)
  route('GET', '/api/owner/purchase', async (req) => {
    needOwner(req);
    return { body: purchasePlan(db, now()) };
  });
  route('POST', '/api/owner/purchase/ordered', async (req) => {
    const s = needOwner(req);
    const b = await readJson(req);
    const r = stock(() => setOrdered(db, { item: idArg(b.item), qty: b.qty }));
    if (r.before !== r.after) audit(db, { now: now(), ownerId: s.ownerId, action: 'purchase-ordered', target: String(b.item), detail: `${r.name}: ${r.before} → ${r.after}` });
    return { body: { ok: true, ordered: r.after } };
  });
  route('POST', '/api/owner/purchase/mark', async (req) => {
    const s = needOwner(req);
    const b = await readJson(req);
    const r = stock(() => markOrdered(db, b, { now: now() }));
    if (!r.repeat) audit(db, { now: now(), ownerId: s.ownerId, action: 'purchase-mark', detail: `позиций ${r.count}, ${r.total.toFixed(2)} ₽` });
    return { body: r };
  });
  // «Настройки» (SPEC 14.8г-д, часть 6д1): параметры расчёта и подписи категорий склада; пишет только владелец
  route('GET', '/api/owner/settings', async (req) => {
    needOwner(req);
    return { body: { calc: calcSettings(db), categories: categoryList(db) } };
  });
  route('POST', '/api/owner/settings/calc', async (req) => {
    const s = needOwner(req);
    const b = await readJson(req);
    const r = stock(() => setCalcSettings(db, b));
    const L = { target: 'целевая доля', crit: 'красная граница', cover: 'покрытие', delivery: 'доставка' };
    const diff = Object.keys(L).filter(k => r.before[k] !== r.after[k]).map(k => `${L[k]} ${r.before[k]} → ${r.after[k]}`).join(', ');
    if (diff) audit(db, { now: now(), ownerId: s.ownerId, action: 'settings-save', detail: diff });
    return { body: { ok: true, ...r.after } };
  });
  // Пользователи и роли (SPEC 14.8г-д, часть 6д2): только владелец, всё со свежим паролем и записью в журнал
  const users = (fn) => {
    try { return fn(); } catch (e) {
      const CODES = { 'bad-name': 400, 'bad-login': 400, 'bad-role': 400, 'bad-flag': 400, 'login-taken': 409, 'not-found': 404, 'bad-state': 409, 'last-owner': 409, self: 409 };
      if (e.message in CODES) throw new HttpError(CODES[e.message], e.message);
      throw e;
    }
  };
  route('GET', '/api/owner/users', async (req) => {
    const s = needOwner(req);
    return { body: { users: listUsers(db, now()), me: s.ownerId } };
  });
  route('POST', '/api/owner/users', async (req) => {
    const s = needOwner(req, { fresh: true });
    const b = await readJson(req);
    return { body: users(() => inviteUser(db, { name: b.name, login: b.login, ownerId: s.ownerId, now: now() })) };
  });
  route('POST', '/api/owner/users/:id/reinvite', async (req, ctx) => {
    const s = needOwner(req, { fresh: true });
    return { body: users(() => reinviteUser(db, { id: idOf(ctx), ownerId: s.ownerId, now: now() })) };
  });
  route('POST', '/api/owner/users/:id/revoke', async (req, ctx) => {
    const s = needOwner(req, { fresh: true });
    return { body: users(() => revokeUser(db, { id: idOf(ctx), ownerId: s.ownerId, now: now() })) };
  });
  route('POST', '/api/owner/users/:id/disabled', async (req, ctx) => {
    const s = needOwner(req, { fresh: true });
    const b = await readJson(req);
    return { body: users(() => setUserDisabled(db, { id: idOf(ctx), disabled: b.disabled, ownerId: s.ownerId, now: now() })) };
  });
  route('POST', '/api/owner/users/:id/role', async (req, ctx) => {
    const s = needOwner(req, { fresh: true });
    const b = await readJson(req);
    return { body: users(() => setUserRole(db, { id: idOf(ctx), role: b.role, ownerId: s.ownerId, now: now() })) };
  });
  route('POST', '/api/owner/settings/categories', async (req) => {
    const s = needOwner(req);
    const b = await readJson(req);
    const r = stock(() => renameCategories(db, b?.names));
    for (const c of r.changed) audit(db, { now: now(), ownerId: s.ownerId, action: 'category-rename', target: c.key, detail: `${c.from} → ${c.to}` });
    return { body: { ok: true, categories: categoryList(db) } };
  });
  // Отчёты (SPEC 14.8г-г, часть 6г4): только чтение; выгрузка CSV — со свежим паролем и записью в журнал
  const reportQuery = (src) => ({ tab: src.tab ?? 'margin', period: { period: src.period ?? 'week', from: src.from, to: src.to } });
  route('GET', '/api/owner/reports', async (req) => {
    needOwner(req);
    const q = new URL(req.url, 'http://x').searchParams, r = reportQuery(Object.fromEntries(q));
    return { body: stock(() => { const p = resolvePeriod(db, now(), r.period); return { tab: r.tab, period: p, seasonFrom: seasonFrom(db, now()), ...buildReport(db, r.tab, p), ...(r.tab === 'margin' ? { lastRecalc: lastRecalc(db) } : {}) }; }) };
  });
  // Пересчёт периода (SPEC 14.8г-е): расчёт до записи, запись со свежим паролем, отмена; только владелец (в белом списке управляющего маршрутов нет)
  route('POST', '/api/owner/reports/recalc/preview', async (req) => {
    needOwner(req);
    const b = await readJson(req);
    return { body: stock(() => previewJson(db, now(), reportQuery(b).period)) };
  });
  route('POST', '/api/owner/reports/recalc', async (req) => {
    const s = needOwner(req, { fresh: true });
    const b = await readJson(req);
    const r = stock(() => recalcApply(db, now(), { ...reportQuery(b).period, key: b.key, expect: b.expect }, { ownerId: s.ownerId }));
    if (!r.repeat) audit(db, { now: now(), ownerId: s.ownerId, action: 'cost-recalc', target: `${r.period.from} — ${r.period.to}`, detail: `${r.lines} строк, маржа ${(r.beforeKop / 100).toFixed(2)} → ${(r.afterKop / 100).toFixed(2)} ₽` });
    return { body: r };
  });
  route('POST', '/api/owner/reports/recalc/:id/undo', async (req, ctx) => {
    const s = needOwner(req, { fresh: true });
    const r = stock(() => recalcUndo(db, now(), { id: idOf(ctx) }));
    audit(db, { now: now(), ownerId: s.ownerId, action: 'cost-recalc-undo', target: `${r.from} — ${r.to}`, detail: `${r.lines} строк вернулись без себестоимости` });
    return { body: { ok: true, ...r } };
  });
  route('POST', '/api/owner/reports/csv', async (req) => {
    const s = needOwner(req, { fresh: true });
    const r = reportQuery(await readJson(req));
    const out = stock(() => { const p = resolvePeriod(db, now(), r.period); return { p, ...buildCsv(db, r.tab, p) }; });
    audit(db, { now: now(), ownerId: s.ownerId, action: 'report-csv', target: r.tab, detail: `${out.p.from} — ${out.p.to}, строк ${out.rows}` });
    return { body: { name: out.name, text: out.text, rows: out.rows } };
  });
  // Напитки (SPEC 14.8г-б)
  const RECIPE_STATUS = { 'not-found': 404, 'name-taken': 409, 'version-conflict': 409, 'in-recipes': 409, 'size-exists': 409, 'has-archived': 409, cycle: 400, 'too-deep': 400, 'component-archived': 400 };
  const recipes = (fn) => {
    try { return fn(); } catch (e) {
      if (e instanceof HttpError) throw e;
      if (/^(bad-|dup-)/.test(e.message) || e.message in RECIPE_STATUS) throw new HttpError(RECIPE_STATUS[e.message] ?? 400, e.message, extras(e));
      throw e;
    }
  };
  const sizeName = (name, volume) => volume ? `${name} ${volume} мл` : name;
  route('GET', '/api/owner/menu', async (req) => {
    needOwner(req);
    const archived = new URL(req.url, 'http://x').searchParams.get('archived') === '1';
    return { body: { items: listMenu(db, { archived }), semis: listSemis(db, { archived }), sections: SECTIONS, kinds: ITEM_KINDS, volumes: VOLUMES, settings: shareSettings(db) } };
  });
  route('POST', '/api/owner/menu/items', async (req) => {
    const s = needOwner(req);
    const b = await readJson(req);
    const r = recipes(() => createMenuItem(db, b, now()));
    audit(db, { now: now(), ownerId: s.ownerId, action: 'recipe-create', target: String(r.id), detail: r.name });
    return { status: 201, body: { id: r.id, sizeId: r.sizeId } };
  });
  route('POST', '/api/owner/menu/items/:id', async (req, ctx) => {
    const s = needOwner(req);
    const b = await readJson(req);
    const r = recipes(() => updateMenuItem(db, idOf(ctx), idArg(b.version), b));
    if (r) audit(db, { now: now(), ownerId: s.ownerId, action: 'recipe-update', target: String(idOf(ctx)), detail: `${r.before.name} → ${r.after.name}, раздел: ${r.before.section} → ${r.after.section}, вид: ${r.before.kind} → ${r.after.kind}` });
    return { body: { ok: true, changed: !!r } };
  });
  route('POST', '/api/owner/menu/items/:id/archive', async (req, ctx) => {
    const s = needOwner(req);
    const { archived } = await readJson(req);
    const r = recipes(() => archiveMenuItem(db, idOf(ctx), flag(archived)));
    if (r) audit(db, { now: now(), ownerId: s.ownerId, action: archived ? 'recipe-archive' : 'recipe-restore', target: String(idOf(ctx)), detail: r.name });
    return { body: { ok: true } };
  });
  route('POST', '/api/owner/menu/items/:id/copy', async (req, ctx) => {
    const s = needOwner(req);
    const r = recipes(() => copyMenuItem(db, idOf(ctx), now()));
    audit(db, { now: now(), ownerId: s.ownerId, action: 'recipe-copy', target: String(r.id), detail: r.name });
    return { status: 201, body: { id: r.id, name: r.name } };
  });
  route('POST', '/api/owner/menu/items/:id/sizes', async (req, ctx) => {
    const s = needOwner(req);
    const b = await readJson(req);
    const r = recipes(() => addSize(db, idOf(ctx), b));
    audit(db, { now: now(), ownerId: s.ownerId, action: 'recipe-size-add', target: String(idOf(ctx)), detail: sizeName(r.name, r.volume) || r.name });
    return { status: 201, body: { sizeId: r.sizeId } };
  });
  route('POST', '/api/owner/menu/sizes/:id/lines', async (req, ctx) => {
    const s = needOwner(req);
    const b = await readJson(req);
    const r = recipes(() => setLines(db, idOf(ctx), idArg(b.version), b.lines));
    if (r) audit(db, { now: now(), ownerId: s.ownerId, action: 'recipe-lines', target: String(idOf(ctx)), detail: `${sizeName(r.name, r.volume)}: строк ${r.before} → ${r.after}` });
    return { body: { ok: true, changed: !!r } };
  });
  route('POST', '/api/owner/menu/sizes/:id/price', async (req, ctx) => {
    const s = needOwner(req);
    const b = await readJson(req);
    const r = recipes(() => setPrice(db, idOf(ctx), idArg(b.version), b.price, { ownerId: s.ownerId, now: now() }));
    if (r) audit(db, { now: now(), ownerId: s.ownerId, action: 'menu-price', target: String(idOf(ctx)), detail: `${sizeName(r.name, r.volume)}: ${r.from} → ${r.to} ₽` });
    return { body: { ok: true, changed: !!r } };
  });
  route('POST', '/api/owner/menu/items/:id/modifiers', async (req, ctx) => {
    const s = needOwner(req);
    const b = await readJson(req);
    const r = recipes(() => createModifier(db, idOf(ctx), b, now()));
    audit(db, { now: now(), ownerId: s.ownerId, action: 'modifier-create', target: String(r.id), detail: `${r.menu}: ${r.name}` });
    return { status: 201, body: { id: r.id } };
  });
  route('POST', '/api/owner/menu/modifiers/:id', async (req, ctx) => {
    const s = needOwner(req);
    const b = await readJson(req);
    const r = recipes(() => updateModifier(db, idOf(ctx), b));
    audit(db, { now: now(), ownerId: s.ownerId, action: 'modifier-update', target: String(idOf(ctx)), detail: `${r.menu}: ${r.name}` });
    return { body: { ok: true } };
  });
  route('POST', '/api/owner/menu/modifiers/:id/archive', async (req, ctx) => {
    const s = needOwner(req);
    const { archived } = await readJson(req);
    const r = recipes(() => archiveModifier(db, idOf(ctx), flag(archived)));
    if (r) audit(db, { now: now(), ownerId: s.ownerId, action: 'modifier-archive', target: String(idOf(ctx)), detail: `${r.menu}: ${r.name}${archived ? '' : ' (возвращена)'}` });
    return { body: { ok: true } };
  });
  route('POST', '/api/owner/semis', async (req) => {
    const s = needOwner(req);
    const b = await readJson(req);
    const r = recipes(() => createSemi(db, b, now()));
    audit(db, { now: now(), ownerId: s.ownerId, action: 'semi-create', target: String(r.id), detail: r.name });
    return { status: 201, body: { id: r.id } };
  });
  route('POST', '/api/owner/semis/:id', async (req, ctx) => {
    const s = needOwner(req);
    const b = await readJson(req);
    const r = recipes(() => updateSemi(db, idOf(ctx), idArg(b.version), b));
    if (r) audit(db, { now: now(), ownerId: s.ownerId, action: 'semi-update', target: String(idOf(ctx)), detail: r.before === r.after ? r.after : `${r.before} → ${r.after}` });
    return { body: { ok: true, changed: !!r } };
  });
  route('POST', '/api/owner/semis/:id/archive', async (req, ctx) => {
    const s = needOwner(req);
    const { archived } = await readJson(req);
    const r = recipes(() => archiveSemi(db, idOf(ctx), flag(archived)));
    if (r) audit(db, { now: now(), ownerId: s.ownerId, action: archived ? 'semi-archive' : 'semi-restore', target: String(idOf(ctx)), detail: r.name });
    return { body: { ok: true } };
  });
  route('GET', '/api/owner/stamp-log', async (req) => {
    needOwner(req);
    const q = new URL(req.url, 'http://x').searchParams;
    const period = q.get('period') ?? 'today';
    const kinds = (q.get('kinds') ?? '').split(',').filter(Boolean);
    const limit = q.has('limit') ? Number(q.get('limit')) : 30, offset = q.has('offset') ? Number(q.get('offset')) : 0;
    if (!['today', 'yesterday', 'week'].includes(period) || kinds.some(k => !['confirmed', 'rejected'].includes(k))
      || !Number.isInteger(limit) || limit < 1 || limit > 100 || !Number.isInteger(offset) || offset < 0) throw new HttpError(400, 'bad-query');
    return { body: stampLog(db, { period, kinds, q: (q.get('q') ?? '').slice(0, 40), limit, offset, now: now() }) };
  });

  async function handle(req, res) {
    const send = (status, body) => {
      const text = JSON.stringify(body);
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'content-length': Buffer.byteLength(text) });
      res.end(text);
    };
    try {
      const path = new URL(req.url, 'http://x').pathname;
      if (path.startsWith('/api/')) { closeDueSeasons(db, now()); applyTeamBonuses(db, now()); } // сезон с вышедшей датой конца закрывается при первом обращении
      if (serveStatic && !path.startsWith('/api/') && serveStatic(req, res, path)) return;
      for (const r of routes) {
        const m = path.match(r.re);
        if (m && r.method === req.method) {
          const out = await r.handler(req, { ip: req.socket.remoteAddress ?? '', params: m.slice(1) });
          return send(out.status ?? 200, out.body);
        }
      }
      const known = routes.some(r => r.re.test(path));
      throw new HttpError(known ? 405 : 404, known ? 'method-not-allowed' : 'not-found');
    } catch (e) {
      if (e instanceof HttpError) return send(e.status, { error: e.reason, ...e.extra });
      console.error(e);
      send(500, { error: 'internal' });
    }
  }

  return createServer(handle);
}
