// HTTP API на node:http, без зависимостей. Время и проверка метки передаются снаружи — так сервер тестируется.
//
// Гость:    POST /api/guest/join, /recover, GET /api/guest/me, PATCH /profile, GET /rating[?scope=week], POST /stamp-request, DELETE /me
// Стойка:   GET /api/stand/baristas, POST /api/stand/pair, POST /api/stand/login,
//           GET /api/stand/requests, POST /api/stand/requests/:id/confirm|reject
// Владелец: POST /api/owner/pairing-code, /baristas, /seasons, GET /api/owner/top-week[?week=&limit=] (заголовок X-Owner-Key)

import { createServer } from 'node:http';
import { timingSafeEqual } from 'node:crypto';
import {
  addSeason, createPlayer, playerByToken, playerState, deletePlayer,
  createStampRequest, latestRequest, pendingRequests, confirmRequest, rejectRequest, REJECT_REASONS,
  cancelRequest, recoverPlayer, setRecoveryHash, updateProfile, ratingFor, weekPost, AVATARS,
} from '../db/store.js';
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

async function readJson(req) {
  let size = 0;
  const chunks = [];
  for await (const c of req) {
    size += c.length;
    if (size > MAX_BODY) throw new HttpError(413, 'too-large');
    chunks.push(c);
  }
  if (!size) return {};
  try {
    const v = JSON.parse(Buffer.concat(chunks).toString('utf8'));
    if (v === null || typeof v !== 'object' || Array.isArray(v)) throw 0;
    return v;
  } catch { throw new HttpError(400, 'bad-json'); }
}

function sameKey(a, b) {
  const x = Buffer.from(String(a ?? '')), y = Buffer.from(String(b ?? ''));
  return x.length === y.length && timingSafeEqual(x, y);
}

/**
 * opts: db, ownerKey (пусто — кабинет закрыт), now (функция, мс), verifyTag(params) → {ok, uid, counter},
 *       requestLimit (заявок в минуту, по умолчанию 6).
 */
export function createApi({ db, ownerKey = '', now = Date.now, verifyTag = null, requestLimit = 6, serveStatic = null, pepper = '' }) {
  const byPlayer = createLimiter({ limit: requestLimit });
  const byIp = createLimiter({ limit: requestLimit * 5 });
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
  const needOwner = (req) => {
    if (!ownerKey || !sameKey(req.headers['x-owner-key'], ownerKey)) throw new HttpError(401, 'unauthorized');
  };

  // ── Гость ──
  route('POST', '/api/guest/join', async (req) => {
    const chk = checkNick((await readJson(req)).nick);
    if (!chk.ok) throw new HttpError(400, chk.reason);
    const code = pepper ? newCode() : null;
    let created;
    try { created = createPlayer(db, { nick: chk.nick, now: now(), recoveryHash: code && hashCode(pepper, code) }); }
    catch (e) { if (e.message === 'nick-taken') throw new HttpError(409, 'nick-taken'); throw e; }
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
    return { body: playerState(db, Number(p.id), now()) };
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
    const r = updateProfile(db, edit);
    if (!r.ok) throw new HttpError(r.reason === 'nick-taken' ? 409 : r.reason === 'nick-limit' ? 409 : 401, r.reason);
    return { body: playerState(db, Number(p.id), now()) };
  });

  route('GET', '/api/guest/rating', async (req) => {
    const scope = new URL(req.url, 'http://x').searchParams.get('scope') ?? 'season';
    if (scope !== 'season' && scope !== 'week') throw new HttpError(400, 'bad-scope');
    return { body: ratingFor(db, Number(needPlayer(req).id), now(), 20, scope) };
  });

  route('DELETE', '/api/guest/me', async (req) => {
    deletePlayer(db, Number(needPlayer(req).id), now());
    return { body: { ok: true } };
  });

  route('POST', '/api/guest/stamp-request', async (req, ctx) => {
    const p = needPlayer(req);
    const t = now();
    if (!byPlayer.take('p' + p.id, t) || !byIp.take('i' + ctx.ip, t)) throw new HttpError(429, 'rate-limit');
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
    if (!verifyTag) throw new HttpError(501, 'tag-check-not-configured');
    const { picc, cmac } = await readJson(req);
    const tag = await verifyTag({ picc, cmac });
    if (!tag?.ok) throw new HttpError(403, 'bad-tag');
    const { seenAt, used } = linkSeen(db, { uid: tag.uid, counter: tag.counter, now: t });
    return { body: { expiresAt: seenAt + LINK_WINDOW_MS, used } };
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

  route('POST', '/api/stand/logout', async (req) => {
    needSession(req);
    logout(db, bearer(req));
    return { body: { ok: true } };
  });

  // ── Владелец (временный вход по ключу, пока кабинет не сделан) ──
  route('POST', '/api/owner/pairing-code', async (req) => {
    needOwner(req);
    return { status: 201, body: { code: createPairingCode(db, { now: now() }) } };
  });

  route('POST', '/api/owner/baristas', async (req) => {
    needOwner(req);
    const { name, pin } = await readJson(req);
    if (typeof name !== 'string' || !name.trim()) throw new HttpError(400, 'bad-name');
    try { return { status: 201, body: { id: addBarista(db, { name: name.trim(), pin: String(pin ?? '') }) } }; }
    catch { throw new HttpError(400, 'bad-pin-format'); }
  });

  // «Топ недели» для поста ВК: список и готовый текст (SPEC 5). Страница с кнопкой «Скопировать» придёт с кабинетом.
  route('GET', '/api/owner/top-week', async (req) => {
    needOwner(req);
    const q = new URL(req.url, 'http://x').searchParams;
    const weekN = q.has('week') ? Number(q.get('week')) : null;
    const limit = q.has('limit') ? Number(q.get('limit')) : 10;
    if ((weekN !== null && !Number.isInteger(weekN)) || !Number.isInteger(limit) || limit < 1 || limit > 50) throw new HttpError(400, 'bad-query');
    return { body: weekPost(db, now(), { weekN, limit }) };
  });

  route('POST', '/api/owner/seasons', async (req) => {
    needOwner(req);
    const { startsAt, endsAt } = await readJson(req);
    if (!Number.isFinite(startsAt) || !Number.isFinite(endsAt) || endsAt <= startsAt) throw new HttpError(400, 'bad-dates');
    try { return { status: 201, body: { id: addSeason(db, { startsAt, endsAt }) } }; }
    catch { throw new HttpError(409, 'season-overlap'); }
  });

  async function handle(req, res) {
    const send = (status, body) => {
      const text = JSON.stringify(body);
      res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', 'content-length': Buffer.byteLength(text) });
      res.end(text);
    };
    try {
      const path = new URL(req.url, 'http://x').pathname;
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
