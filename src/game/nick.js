// Правила ника (SPEC 1): форма, зарезервированные слова, грубые слова, приведение похожих символов к одному виду.
// Список грубых слов — стартовый, владелец дополняет его (решение за ним); проверка идёт по корню на нормализованном нике.

const SHAPE = /^[\p{L}\p{N} -]{3,16}$/u;

// Латиница и цифры, похожие на кириллицу, приводятся к кириллице. Это только для сравнения, ник гостю не меняется.
const LOOKALIKE = {
  a: 'а', b: 'в', c: 'с', e: 'е', h: 'н', k: 'к', m: 'м', o: 'о', p: 'р', t: 'т', x: 'х', y: 'у',
  '0': 'о', ё: 'е',
};

/** Ключ для сравнения: без регистра, без пробелов и дефисов, похожие символы унифицированы. */
export function nickKey(nick) {
  return [...String(nick).toLowerCase()].filter(c => c !== ' ' && c !== '-').map(c => LOOKALIKE[c] ?? c).join('');
}

const RESERVED = ['луна', 'luna', 'бариста', 'barista', 'админ', 'admin', 'администратор', 'владелец', 'модератор', 'луна кофе', 'lunacoffee'];
const RESERVED_KEYS = new Set(RESERVED.map(nickKey));

// Корни, по которым ник отклоняется (после нормализации ключа).
const RUDE_ROOTS = ['хуй', 'хуе', 'хуя', 'пизд', 'ебан', 'ебат', 'ебал', 'блят', 'бляд', 'сука', 'сучк', 'мудак', 'мудил', 'пидор', 'пидар', 'гондон', 'залуп', 'шлюх', 'fuck', 'shit', 'bitch'].map(nickKey);

/** { ok:true, key } или { ok:false, reason: 'bad-nick' | 'nick-reserved' | 'nick-rude' }. */
export function checkNick(raw) {
  const nick = typeof raw === 'string' ? raw.trim() : '';
  if (!SHAPE.test(nick)) return { ok: false, reason: 'bad-nick' };
  const key = nickKey(nick);
  if (RESERVED_KEYS.has(key)) return { ok: false, reason: 'nick-reserved' };
  if (RUDE_ROOTS.some(r => key.includes(r))) return { ok: false, reason: 'nick-rude' };
  return { ok: true, nick, key };
}
