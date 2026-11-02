// Скользящее окно в памяти: не больше `limit` событий на ключ за `windowMs`.
export function createLimiter({ limit = 6, windowMs = 60_000 } = {}) {
  const hits = new Map();
  return {
    /** true — событие допущено и учтено, false — лимит исчерпан. */
    take(key, now) {
      const list = (hits.get(key) ?? []).filter(t => t > now - windowMs);
      if (list.length >= limit) { hits.set(key, list); return false; }
      list.push(now);
      hits.set(key, list);
      return true;
    },
  };
}
