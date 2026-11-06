// Демо-данные для показа кабинета: сидер строит согласованную базу, вход владельца и управляющего работает.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { seedDemo, DEMO_OWNER, DEMO_MANAGER } from '../src/cli/seed-demo.js';
import { openDb } from '../src/db/store.js';
import { ownerLogin } from '../src/db/owner.js';

test('демо-база: данные есть, склад не уходит в минус, входят владелец и управляющий', () => {
  const dir = mkdtempSync(join(tmpdir(), 'luna-demo-'));
  try {
    const path = join(dir, 'demo.db');
    const s = seedDemo(path);
    assert.ok(s['игроки'] >= 10 && s['штампы'] > 300 && s['смены'] >= 30 && s['позиции_меню'] >= 12 && s['сезоны'] === 2, JSON.stringify(s));
    const db = openDb(path);
    const neg = db.prepare('SELECT item_id, SUM(qty_milli) q FROM stock_moves GROUP BY item_id HAVING q < 0').all();
    assert.equal(neg.length, 0, 'остатки не отрицательные');
    assert.equal(Number(db.prepare('SELECT COUNT(*) n FROM seasons WHERE closed_at IS NOT NULL').get().n), 1, 'прошлый сезон закрыт');
    const login = (u) => ownerLogin(db, { login: u.login, password: u.password, device: 'test', now: Date.now() });
    assert.equal(login(DEMO_OWNER).ok, true);
    assert.equal(login(DEMO_MANAGER).ok, true);
    db.close();
  } finally { rmSync(dir, { recursive: true, force: true }); }
});
