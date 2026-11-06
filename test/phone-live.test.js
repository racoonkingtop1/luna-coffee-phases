// «Живая игра» рамки iPhone 16 (public/phone-live.js): правила SPEC, которые видит гость, работают без сервера.
import test from 'node:test';
import assert from 'node:assert/strict';

const store = new Map();
globalThis.window = globalThis;
globalThis.localStorage = { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: (k) => store.delete(k) };
await import('../public/phone-live.js');
const L = globalThis.LunaLive;
const MIN = 60000;

const call = (method, path, body, token) => L.call(method, path, body, token);
const join = (nick = 'Тестер', team = 1) => call('POST', '/join', { nick, team });
let seq = 0;
/** Касание метки и подтверждение бариста; перед ним время перематывается на 30 минут, чтобы не упереться в перерыв. */
function stamp(token, { wait = true } = {}) {
  if (wait) L.skip(31 * MIN);
  const r = call('POST', '/stamp-request', { picc: 'p' + (++seq), cmac: 'c' }, token);
  assert.ok([200, 201].includes(r.status), 'заявка принята: ' + JSON.stringify(r));
  return L.confirm();
}

test('профиль: ник проверяется, созвездие обязательно, код восстановления выдаётся один раз и меняется при входе', () => {
  L.reset();
  assert.equal(join('ab').json.error, 'bad-nick');
  assert.equal(join('Сова').json.error, 'nick-taken', 'ник занят игроком из рейтинга');
  assert.equal(join('Луна').json.error, 'nick-reserved');
  assert.equal(call('POST', '/join', { nick: 'Хороший ник' }).json.error, 'team-required');
  const r = join('Новичок', 3);
  assert.equal(r.status, 201);
  assert.match(r.json.recoveryCode, /^[A-Z2-9]{4} [A-Z2-9]{4} [A-Z2-9]{4}$/, 'код без нулей и похожих букв');
  const me = call('GET', '/me', undefined, r.json.token).json;
  assert.deepEqual([me.nick, me.team, me.visits, me.stars, me.cardStamps, me.phase], ['Новичок', 3, 0, 0, 0, 0]);
  assert.equal(call('GET', '/me', undefined, 'live-0').status, 401, 'чужой токен не подходит');
  const back = call('POST', '/recover', { code: r.json.recoveryCode });
  assert.equal(back.status, 200);
  assert.notEqual(back.json.recoveryCode, r.json.recoveryCode, 'после входа старый код не работает');
  assert.equal(call('POST', '/recover', { code: r.json.recoveryCode }).json.error, 'bad-code');
  assert.equal(call('POST', '/recover', { code: 'K7Q2 M9XA T4WE' }).status, 200, 'готовый игрок из подсказки «например K7Q2 M9XA T4WE» входит');
});

test('штамп: перерыв 30 минут, визит раз в игровой день, фазы по визитам, на 8-м штампе появляется награда', () => {
  L.reset();
  const { token } = join('Копилка', 2).json;
  assert.equal(stamp(token, { wait: false }).ok, true);
  let me = call('GET', '/me', undefined, token).json;
  assert.deepEqual([me.cardStamps, me.visits, me.stars, me.phase], [1, 1, 1, 1], 'первый визит открывает 1-ю фазу и даёт звезду');
  assert.ok(me.nextStampAt > L.now(), 'следующий штамп через 30 минут');
  // слишком рано: бариста не может подтвердить, заявка остаётся
  call('POST', '/stamp-request', { picc: 'early', cmac: 'c' }, token);
  assert.equal(L.confirm().reason, 'too-soon');
  assert.equal(stamp(token).ok, true, 'через 30 минут и новое касание штамп ставится (старая заявка истекла за 10 минут)');
  me = call('GET', '/me', undefined, token).json;
  assert.deepEqual([me.cardStamps, me.visits], [2, 1], 'второй штамп в тот же день визита не даёт');
  for (let i = 0; i < 5; i++) stamp(token);
  me = call('GET', '/me', undefined, token).json;
  assert.equal(me.cardStamps, 7);
  assert.equal(call('GET', '/rewards', undefined, token).json.waiting.length, 0);
  stamp(token);
  me = call('GET', '/me', undefined, token).json;
  assert.equal(me.cardStamps, 0, 'карта обнулилась');
  const rewards = call('GET', '/rewards', undefined, token).json;
  assert.equal(rewards.waiting.length, 1);
  assert.match(rewards.waiting[0].code, /^[A-Z2-9]{3}-[A-Z2-9]{3}$/);
  assert.ok(rewards.waiting[0].expiresAt - L.now() > 29 * 86400000, 'награда действует 30 дней');
  const id = rewards.waiting[0].id;
  L.issue(id);
  const closed = call('GET', '/rewards', undefined, token).json;
  assert.equal(closed.waiting.length, 0);
  assert.equal(closed.closed[0].status, 'issued', 'гость видит итог сам');
});

test('визиты по дням: новый день даёт визит, 4-й визит открывает 2-ю фазу (+2 звезды), рейтинг и созвездия считают игрока', () => {
  L.reset();
  const { token } = join('Ходок', 4).json;
  for (let day = 0; day < 4; day++) { stamp(token); L.nextDay(); }
  const me = call('GET', '/me', undefined, token).json;
  assert.deepEqual([me.visits, me.phase, me.stars], [4, 2, 3], 'фаза 1 (+1) и фаза 2 (+2) на 4-м визите');
  const rating = call('GET', '/rating', undefined, token).json;
  assert.equal(rating.state, 'active');
  assert.ok(rating.top.some(r => r.me && r.nick === 'Ходок') || (rating.me && rating.me.nick === 'Ходок'), 'игрок в рейтинге');
  const teams = call('GET', '/teams', undefined, token).json;
  assert.equal(teams.mine, 4);
  assert.equal(teams.change, 'open');
  assert.equal(teams.teams.find(t => t.id === 4).mine, true);
});

test('профиль: ник раз в сезон, созвездие раз в сезон, аватар свободно; удаление стирает всё', () => {
  L.reset();
  const { token } = join('Менялка', 1).json;
  assert.equal(call('PATCH', '/profile', { nick: 'Занято Сова' }, token).status, 200, 'другой ник принят');
  assert.equal(call('PATCH', '/profile', { nick: 'Ещё раз' }, token).json.error, 'nick-limit');
  assert.equal(call('PATCH', '/profile', { avatar: 7 }, token).json.avatar, 7);
  assert.equal(call('PATCH', '/profile', { avatar: 99 }, token).json.error, 'bad-avatar');
  assert.equal(call('PATCH', '/profile', { team: 2 }, token).status, 200);
  assert.equal(call('PATCH', '/profile', { team: 3 }, token).json.error, 'team-limit');
  assert.equal(call('PATCH', '/profile', { showInPosts: true }, token).json.showInPosts, true);
  assert.equal(call('DELETE', '/me', undefined, token).status, 200);
  assert.equal(call('GET', '/me', undefined, token).status, 401);
});

test('заявка: отмена гостем, окно метки, повторная ссылка, отклонение бариста', () => {
  L.reset();
  const { token } = join('Метчик', 1).json;
  assert.equal(call('POST', '/stamp-request', { picc: 'one', cmac: 'c' }, token).status, 201);
  assert.equal(call('POST', '/stamp-request', { picc: 'two', cmac: 'c' }, token).status, 200, 'пока заявка ждёт, новая не создаётся');
  assert.equal(call('GET', '/request', undefined, token).json.request.status, 'pending');
  assert.equal(call('DELETE', '/request', undefined, token).status, 200);
  assert.equal(call('DELETE', '/request', undefined, token).json.error, 'not-pending');
  assert.equal(call('GET', '/request', undefined, token).json.request.status, 'cancelled');
  assert.equal(call('POST', '/stamp-request', { picc: 'one', cmac: 'c' }, token).json.error, 'tag-replayed', 'ссылка сжигается');
  call('POST', '/tag-peek', { picc: 'old', cmac: 'c' }, token);
  L.skip(11 * MIN);
  assert.equal(call('POST', '/stamp-request', { picc: 'old', cmac: 'c' }, token).json.error, 'link-expired', 'окно 10 минут');
  call('POST', '/stamp-request', { picc: 'fresh', cmac: 'c' }, token);
  L.reject();
  assert.equal(call('GET', '/request', undefined, token).json.request.status, 'rejected');
  assert.equal(call('GET', '/me', undefined, token).json.cardStamps, 0, 'штампа нет');
});

test('сезон: итоги, награда за место, значки; в промежутке штамп ставится без визита; новый сезон обнуляет визиты и звёзды', () => {
  L.reset();
  const { token } = join('Чемпион', 2).json;
  for (let day = 0; day < 22; day++) { stamp(token); L.nextDay(); }
  let me = call('GET', '/me', undefined, token).json;
  assert.equal(me.phase, 8, 'полнолуние на 22-м визите');
  assert.equal(me.stars, 36, '1+2+…+8 звёзд за фазы');
  assert.ok(call('GET', '/rewards', undefined, token).json.waiting.some(r => /Десерт/.test(r.text)), 'приз полнолуния');
  L.endSeason();
  assert.equal(L.desk().season.state, 'between');
  const res = call('GET', '/season-result', undefined, token).json;
  assert.equal(res.me.stars, 36);
  assert.ok(res.badges.some(b => b.kind === 'moon'), 'значок полнолуния');
  assert.ok(res.hall.length >= 1, 'зал славы');
  assert.deepEqual(call('GET', '/rating', undefined, token).json.top, [], 'между сезонами рейтинга нет');
  const before = call('GET', '/me', undefined, token).json;
  stamp(token);
  me = call('GET', '/me', undefined, token).json;
  assert.deepEqual([me.visits, me.stars, me.cardStamps], [before.visits, before.stars, before.cardStamps + 1], 'штамп есть, визита и звёзд нет');
  L.startSeason();
  me = call('GET', '/me', undefined, token).json;
  assert.deepEqual([me.visits, me.phase, me.seasonState], [0, 0, 'active']);
  assert.equal(call('PATCH', '/profile', { nick: 'Чемпион Два' }, token).status, 200, 'в новом сезоне ник снова можно менять');
});

test('вход для приложения в рамке: режим и сеть берутся из панели, «не мой режим» даёт null', async () => {
  const hook = globalThis.__lunaLiveApi;
  assert.equal(typeof hook, 'function', 'хук доступен сразу после загрузки скрипта, до панелей');
  const names = await hook('GET', '/team-names');
  assert.equal(names.status, 200);
  assert.equal(names.json.teams.length, 4);
  globalThis.__phoneDevState = () => ({ data: 'server' });
  assert.equal(hook('GET', '/team-names'), null, 'в режиме «Сервер» запрос идёт обычным путём');
  globalThis.__phoneDevState = () => ({ data: 'live', net: 'offline' });
  assert.deepEqual((await hook('GET', '/me', undefined, 'live-1000')).json, { error: 'offline' });
  globalThis.__phoneDevState = () => ({ data: 'live', net: 'expired' });
  assert.equal((await hook('GET', '/me', undefined, 'live-1000')).status, 401);
  delete globalThis.__phoneDevState;
});
