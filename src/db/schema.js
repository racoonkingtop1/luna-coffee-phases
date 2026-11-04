// Схема базы (SQLite, node:sqlite). Время — мс UTC, игровой день — строка «ГГГГ-ММ-ДД».
// Штампы живут вне сезона: журнал штампов не привязан к сезону, а визиты, звёзды — привязаны.

export const SCHEMA = `
CREATE TABLE IF NOT EXISTS seasons (
  id        INTEGER PRIMARY KEY,
  starts_at INTEGER NOT NULL,
  ends_at   INTEGER NOT NULL,
  paused    INTEGER NOT NULL DEFAULT 0,
  CHECK (ends_at > starts_at)
);

-- Промежутки ручных пауз сезона; to_at пуст, пока пауза идёт. shift_days — на сколько суток пауза сдвинула конец сезона.
CREATE TABLE IF NOT EXISTS season_pauses (
  id         INTEGER PRIMARY KEY,
  season_id  INTEGER NOT NULL REFERENCES seasons(id),
  from_at    INTEGER NOT NULL,
  to_at      INTEGER,
  shift_days INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS players (
  id            INTEGER PRIMARY KEY,
  nick          TEXT NOT NULL,
  token_hash    TEXT NOT NULL UNIQUE,
  blocked       INTEGER NOT NULL DEFAULT 0,
  last_stamp_at INTEGER,
  card_stamps   INTEGER NOT NULL DEFAULT 0,
  created_at    INTEGER NOT NULL,
  nick_key      TEXT,                                 -- ник для сравнения (без регистра, похожие символы унифицированы)
  recovery_hash TEXT,                                 -- HMAC кода восстановления; самого кода в базе нет
  avatar        INTEGER NOT NULL DEFAULT 0,           -- номер значка 0–11
  nick_season   INTEGER,                              -- в каком сезоне ник уже менялся (0 — вне сезона)
  show_in_posts INTEGER NOT NULL DEFAULT 0,           -- показывать в постах ВК; по умолчанию выключено
  hidden        INTEGER NOT NULL DEFAULT 0            -- ник скрыт по жалобе: другие видят «Игрок №…»
);

-- Освободившийся ник заморожен до конца сезона; хранится только отпечаток, не сам ник.
CREATE TABLE IF NOT EXISTS frozen_nicks (
  key_hash TEXT PRIMARY KEY,
  until    INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS stamp_requests (
  id           INTEGER PRIMARY KEY,
  player_id    INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  created_at   INTEGER NOT NULL,
  expires_at   INTEGER NOT NULL,
  status       TEXT NOT NULL DEFAULT 'pending',   -- pending | confirmed | rejected | expired | cancelled
  decided_at   INTEGER,
  decided_by   INTEGER,
  reject_reason TEXT                                  -- unpaid | wrong-guest | multi-profile | other; гость её не видит
);
CREATE INDEX IF NOT EXISTS stamp_requests_status ON stamp_requests(status, expires_at);

CREATE TABLE IF NOT EXISTS stamps (
  id         INTEGER PRIMARY KEY,
  player_id  INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  request_id INTEGER NOT NULL UNIQUE REFERENCES stamp_requests(id),
  at         INTEGER NOT NULL,
  barista_id INTEGER
);

CREATE TABLE IF NOT EXISTS visits (
  player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  season_id INTEGER NOT NULL REFERENCES seasons(id),
  day       TEXT NOT NULL,
  PRIMARY KEY (player_id, season_id, day)
);

CREATE TABLE IF NOT EXISTS stars_log (
  id        INTEGER PRIMARY KEY,
  player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  season_id INTEGER NOT NULL REFERENCES seasons(id),
  amount    INTEGER NOT NULL,
  source    TEXT NOT NULL,
  phase     INTEGER,
  at        INTEGER NOT NULL
);

-- Значки (SPEC 14.8б): winner — победитель рейтинга сезона (place — место), full-moon — полнолуние, один раз на игрока.
-- Созвездия (SPEC 14.8в): набор фиксирован в коде (teams.js). История смен и отложенный бонус победившего созвездия.
CREATE TABLE IF NOT EXISTS team_history (
  id        INTEGER PRIMARY KEY,
  player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  season_id INTEGER,
  team      INTEGER NOT NULL,
  at        INTEGER NOT NULL
);

-- Бонус ждёт, пока не начнётся следующий сезон; applied_at пуст, пока не зачислен.
CREATE TABLE IF NOT EXISTS team_bonus (
  id         INTEGER PRIMARY KEY,
  player_id  INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  won_season INTEGER NOT NULL REFERENCES seasons(id),
  amount     INTEGER NOT NULL,
  applied_at INTEGER,
  UNIQUE (player_id, won_season)
);

CREATE TABLE IF NOT EXISTS badges (
  id        INTEGER PRIMARY KEY,
  player_id INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  kind      TEXT NOT NULL,
  season_id INTEGER,
  place     INTEGER,
  at        INTEGER NOT NULL
);
CREATE UNIQUE INDEX IF NOT EXISTS badges_full_moon ON badges(player_id) WHERE kind = 'full-moon';
CREATE UNIQUE INDEX IF NOT EXISTS badges_winner ON badges(player_id, season_id) WHERE kind = 'winner';

CREATE TABLE IF NOT EXISTS rewards (
  id         INTEGER PRIMARY KEY,
  player_id  INTEGER NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  kind       TEXT NOT NULL,                       -- card | full-moon
  season_id  INTEGER,
  created_at INTEGER NOT NULL,
  issued_at  INTEGER,
  issued_by  INTEGER
);
CREATE TABLE IF NOT EXISTS baristas (
  id           INTEGER PRIMARY KEY,
  name         TEXT NOT NULL,
  pin_hash     TEXT NOT NULL,
  blocked      INTEGER NOT NULL DEFAULT 0,
  failed_pins  INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER
);

CREATE TABLE IF NOT EXISTS pairing_codes (
  code_hash  TEXT PRIMARY KEY,
  expires_at INTEGER NOT NULL,
  used       INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS devices (
  id         INTEGER PRIMARY KEY,
  name       TEXT NOT NULL,
  token_hash TEXT NOT NULL UNIQUE,
  blocked    INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  token_hash  TEXT PRIMARY KEY,
  barista_id  INTEGER NOT NULL REFERENCES baristas(id),
  device_id   INTEGER NOT NULL REFERENCES devices(id),
  expires_at  INTEGER NOT NULL
);

-- Кабинет владельца: пароль только хешем; счётчики входа лежат здесь, чтобы пауза переживала перезапуск.
CREATE TABLE IF NOT EXISTS owners (
  id           INTEGER PRIMARY KEY,
  login        TEXT NOT NULL UNIQUE,
  pass_hash    TEXT NOT NULL,
  failed       INTEGER NOT NULL DEFAULT 0,
  delay_until  INTEGER,
  created_at   INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS owner_sessions (
  token_hash TEXT PRIMARY KEY,
  owner_id   INTEGER NOT NULL REFERENCES owners(id) ON DELETE CASCADE,
  created_at INTEGER NOT NULL,                        -- абсолютный предел 12 часов считается отсюда
  last_seen  INTEGER NOT NULL,                        -- простой 30 минут считается отсюда
  pass_at    INTEGER NOT NULL                         -- когда последний раз вводили пароль (повторный пароль через 5 минут)
);

-- Неверные входы по устройству (хеш адреса): 5 подряд — пауза 15 минут.
CREATE TABLE IF NOT EXISTS login_fails (
  key          TEXT PRIMARY KEY,
  fails        INTEGER NOT NULL DEFAULT 0,
  locked_until INTEGER
);

CREATE TABLE IF NOT EXISTS audit_log (
  id       INTEGER PRIMARY KEY,
  at       INTEGER NOT NULL,
  owner_id INTEGER,
  action   TEXT NOT NULL,
  target   TEXT,
  detail   TEXT
);

CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT NOT NULL
);

-- Ссылки метки: когда сервер впервые увидел счётчик (окно 10 минут идёт отсюда) и сгорела ли ссылка.
CREATE TABLE IF NOT EXISTS tag_links (
  uid     TEXT NOT NULL,
  counter INTEGER NOT NULL,
  seen_at INTEGER NOT NULL,
  used    INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (uid, counter)
);

-- Склад (SPEC 14.8г-а). Количества — целые тысячные доли базовой единицы, деньги — копейки,
-- цена за единицу — целые миллионные доли копейки (не округляется). Движения не меняются и не удаляются.
CREATE TABLE IF NOT EXISTS suppliers (
  id         INTEGER PRIMARY KEY,
  name       TEXT NOT NULL,
  name_key   TEXT NOT NULL,
  archived   INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS stock_items (
  id          INTEGER PRIMARY KEY,
  name        TEXT NOT NULL,
  name_key    TEXT NOT NULL,
  category    TEXT NOT NULL,                          -- liquid | food | household | other
  unit        TEXT NOT NULL,                          -- g | ml | pcs
  pack_milli  INTEGER NOT NULL,                       -- объём упаковки в тысячных базовой единицы
  pack_price  INTEGER NOT NULL DEFAULT 0,             -- цена упаковки, копейки (справочная; меняется вручную)
  loss_pct    INTEGER NOT NULL DEFAULT 0,
  min_milli   INTEGER NOT NULL DEFAULT 0,
  supplier_id INTEGER REFERENCES suppliers(id),
  shelf_days  INTEGER,
  week_milli  INTEGER,                                -- норма расхода в неделю (позиции вне техкарт)
  avg_micro   INTEGER NOT NULL DEFAULT 0,             -- средняя закупочная цена за 1 единицу, миллионные доли копейки
  archived    INTEGER NOT NULL DEFAULT 0,
  version     INTEGER NOT NULL DEFAULT 1,
  created_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS stock_deliveries (
  id          INTEGER PRIMARY KEY,
  day         TEXT NOT NULL,
  supplier_id INTEGER REFERENCES suppliers(id),
  invoice     TEXT,
  total_kop   INTEGER NOT NULL,
  owner_id    INTEGER,
  at          INTEGER NOT NULL,
  reversed    INTEGER NOT NULL DEFAULT 0,
  key         TEXT UNIQUE
);

CREATE TABLE IF NOT EXISTS stock_batches (
  id         INTEGER PRIMARY KEY,
  item_id    INTEGER NOT NULL REFERENCES stock_items(id),
  day        TEXT NOT NULL,
  qty_in     INTEGER NOT NULL,
  qty_left   INTEGER NOT NULL,
  expires    TEXT
);

CREATE TABLE IF NOT EXISTS stock_moves (
  id          INTEGER PRIMARY KEY,
  item_id     INTEGER NOT NULL REFERENCES stock_items(id),
  kind        TEXT NOT NULL,                          -- receipt | writeoff | opening | reversal | usage
  day         TEXT NOT NULL,
  qty_milli   INTEGER NOT NULL,                       -- со знаком
  unit_micro  INTEGER NOT NULL DEFAULT 0,             -- цена за единицу на момент записи
  cost_kop    INTEGER NOT NULL DEFAULT 0,             -- сумма записи, копейки
  batch_id    INTEGER REFERENCES stock_batches(id),   -- партия, созданная приходом
  delivery_id INTEGER REFERENCES stock_deliveries(id),
  reason      TEXT,
  comment     TEXT,
  flag        TEXT,                                   -- price-jump
  reward_usage_id INTEGER,                            -- расход по награде (kind = usage)
  production_id INTEGER,                              -- расход сырья партией (kind = prod)
  shift_id    INTEGER,                                -- расход по смене (kind = sale)
  reverses_id INTEGER,
  reversed_by INTEGER,
  owner_id    INTEGER,
  at          INTEGER NOT NULL,
  key         TEXT UNIQUE
);
CREATE INDEX IF NOT EXISTS stock_moves_item ON stock_moves(item_id, day, id);

-- Из каких партий списан расход (и куда вернуть при сторно).
CREATE TABLE IF NOT EXISTS stock_alloc (
  move_id   INTEGER NOT NULL REFERENCES stock_moves(id),
  batch_id  INTEGER NOT NULL REFERENCES stock_batches(id),
  qty_milli INTEGER NOT NULL
);

-- Напитки (SPEC 14.8г-б, часть 6б): позиции меню, размеры с ценой, состав, полуфабрикаты, добавки, история цен.
CREATE TABLE IF NOT EXISTS menu_items (
  id         INTEGER PRIMARY KEY,
  name       TEXT NOT NULL,
  name_key   TEXT NOT NULL,
  section    TEXT NOT NULL,                           -- coffee | noncoffee | signature | desserts | other
  kind       TEXT NOT NULL DEFAULT 'drink',            -- вид для наград: drink | dessert | other (гость не видит)
  archived   INTEGER NOT NULL DEFAULT 0,
  version    INTEGER NOT NULL DEFAULT 1,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS menu_sizes (
  id        INTEGER PRIMARY KEY,
  menu_id   INTEGER NOT NULL REFERENCES menu_items(id),
  volume    INTEGER,                                  -- 300 | 400 | NULL («без объёма»)
  price_kop INTEGER NOT NULL DEFAULT 0,
  version   INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS semis (
  id          INTEGER PRIMARY KEY,
  name        TEXT NOT NULL,
  name_key    TEXT NOT NULL,
  unit        TEXT NOT NULL,                          -- g | ml | pcs
  yield_milli INTEGER NOT NULL,                       -- выход партии в тысячных единицы
  archived    INTEGER NOT NULL DEFAULT 0,
  version     INTEGER NOT NULL DEFAULT 1,
  created_at  INTEGER NOT NULL
);

-- Состав размера (owner_kind = 'size') или полуфабриката (owner_kind = 'semi'); компонент — позиция склада или полуфабрикат.
CREATE TABLE IF NOT EXISTS recipe_lines (
  id         INTEGER PRIMARY KEY,
  owner_kind TEXT NOT NULL,
  owner_id   INTEGER NOT NULL,
  comp_kind  TEXT NOT NULL,                           -- item | semi
  comp_id    INTEGER NOT NULL,
  qty_milli  INTEGER NOT NULL,
  pos        INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS recipe_lines_owner ON recipe_lines(owner_kind, owner_id, pos);
CREATE INDEX IF NOT EXISTS recipe_lines_comp ON recipe_lines(comp_kind, comp_id);

CREATE TABLE IF NOT EXISTS modifiers (
  id         INTEGER PRIMARY KEY,
  menu_id    INTEGER NOT NULL REFERENCES menu_items(id),
  name       TEXT NOT NULL,
  kind       TEXT NOT NULL,                           -- swap | add
  from_kind  TEXT,
  from_id    INTEGER,
  to_kind    TEXT NOT NULL,
  to_id      INTEGER NOT NULL,
  qty_milli  INTEGER,                                 -- для «добавить»
  plus_kop   INTEGER NOT NULL DEFAULT 0,
  archived   INTEGER NOT NULL DEFAULT 0,
  created_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS price_history (
  id       INTEGER PRIMARY KEY,
  size_id  INTEGER NOT NULL REFERENCES menu_sizes(id),
  old_kop  INTEGER NOT NULL,
  new_kop  INTEGER NOT NULL,
  owner_id INTEGER,
  at       INTEGER NOT NULL
);

-- Связка с игрой (SPEC 14.8г-в, часть 6в): что списано за выданную награду. Одна запись на роль (drink | dessert) награды.
CREATE TABLE IF NOT EXISTS reward_usage (
  id            INTEGER PRIMARY KEY,
  reward_id     INTEGER NOT NULL REFERENCES rewards(id),
  role          TEXT NOT NULL,                        -- drink | dessert
  state         TEXT NOT NULL,                        -- written | skipped
  skip_reason   TEXT,                                 -- not-set | archived | no-pick | no-menu | empty
  size_id       INTEGER,
  item_name     TEXT,
  volume        INTEGER,
  portions      INTEGER NOT NULL DEFAULT 1,
  unit_cost_kop INTEGER,                              -- себестоимость порции; пусто — нет цены
  total_cost_kop INTEGER,
  day           TEXT,                                 -- игровой день выдачи
  created_at    INTEGER NOT NULL,
  checked_at    INTEGER,                              -- «Не списывать»
  checked_by    INTEGER,
  late_at       INTEGER,                              -- «Списать сейчас»
  late_by       INTEGER
);
CREATE UNIQUE INDEX IF NOT EXISTS reward_usage_one ON reward_usage(reward_id, role);

-- Инвентаризация (SPEC 14.8г-г, 6г1): документ и его строки; движения вида count лежат в stock_moves.
CREATE TABLE IF NOT EXISTS inventories (
  id        INTEGER PRIMARY KEY,
  day       TEXT NOT NULL,
  lines_n   INTEGER NOT NULL,
  short_kop INTEGER NOT NULL DEFAULT 0,                 -- недостача, копейки
  over_kop  INTEGER NOT NULL DEFAULT 0,                 -- излишек, копейки
  owner_id  INTEGER,
  at        INTEGER NOT NULL,
  reversed  INTEGER NOT NULL DEFAULT 0,
  key       TEXT UNIQUE
);
CREATE TABLE IF NOT EXISTS inventory_lines (
  inventory_id INTEGER NOT NULL REFERENCES inventories(id),
  item_id      INTEGER NOT NULL REFERENCES stock_items(id),
  fact_milli   INTEGER NOT NULL,
  book_milli   INTEGER NOT NULL,
  diff_milli   INTEGER NOT NULL,
  unit_micro   INTEGER NOT NULL DEFAULT 0,
  value_kop    INTEGER NOT NULL DEFAULT 0,               -- со знаком: минус — недостача
  move_id      INTEGER
);

-- «Производство» (SPEC 14.8г-г, 6г1): партия полуфабриката и его движения (остаток ведётся после первой партии).
CREATE TABLE IF NOT EXISTS productions (
  id        INTEGER PRIMARY KEY,
  semi_id   INTEGER NOT NULL REFERENCES semis(id),
  day       TEXT NOT NULL,
  qty_milli INTEGER NOT NULL,
  cost_kop  INTEGER,                                    -- пусто — не хватало цен
  missing   TEXT,                                       -- названия позиций без цены, через « | »
  comment   TEXT,
  owner_id  INTEGER,
  at        INTEGER NOT NULL,
  reversed  INTEGER NOT NULL DEFAULT 0,
  key       TEXT UNIQUE
);
CREATE TABLE IF NOT EXISTS semi_moves (
  id            INTEGER PRIMARY KEY,
  semi_id       INTEGER NOT NULL REFERENCES semis(id),
  kind          TEXT NOT NULL,                          -- produce | usage | writeoff | reversal
  day           TEXT NOT NULL,
  qty_milli     INTEGER NOT NULL,                       -- со знаком
  unit_micro    INTEGER NOT NULL DEFAULT 0,
  cost_kop      INTEGER NOT NULL DEFAULT 0,
  production_id INTEGER,
  shift_id      INTEGER,
  reward_usage_id INTEGER,
  reason        TEXT,
  comment       TEXT,
  reverses_id   INTEGER,
  reversed_by   INTEGER,
  owner_id      INTEGER,
  at            INTEGER NOT NULL,
  key           TEXT UNIQUE
);
CREATE INDEX IF NOT EXISTS semi_moves_semi ON semi_moves(semi_id, day, id);

-- Закупка (SPEC 14.8г-г, 6г3): ключи повтора для «Отметить заказанным».
CREATE TABLE IF NOT EXISTS purchase_marks (
  key TEXT PRIMARY KEY,
  at  INTEGER NOT NULL
);

-- Смена (SPEC 14.8г-г, 6г2): документ продаж за игровой день, строки со снимком цен и себестоимости, добавки счётчиком.
CREATE TABLE IF NOT EXISTS shifts (
  id          INTEGER PRIMARY KEY,
  day         TEXT NOT NULL,
  number      INTEGER NOT NULL,                         -- номер смены в дне: 1, 2, …
  comment     TEXT,
  list_kop    INTEGER NOT NULL DEFAULT 0,               -- выручка по прейскуранту
  fact_kop    INTEGER,                                  -- фактическая выручка, если введена
  owner_id    INTEGER,
  at          INTEGER NOT NULL,
  reversed    INTEGER NOT NULL DEFAULT 0,
  key         TEXT UNIQUE
);
CREATE INDEX IF NOT EXISTS shifts_day ON shifts(day, id);
-- «Названия в кассе» (SPEC 14.8г-ж, 6ж): как называется позиция меню в выгрузке кассы (название без регистра и лишних пробелов → размер меню).
CREATE TABLE IF NOT EXISTS pos_names (
  id        INTEGER PRIMARY KEY,
  name_key  TEXT NOT NULL UNIQUE,
  name      TEXT NOT NULL,
  size_id   INTEGER NOT NULL REFERENCES menu_sizes(id),
  at        INTEGER NOT NULL
);
CREATE TABLE IF NOT EXISTS shift_lines (
  id          INTEGER PRIMARY KEY,
  shift_id    INTEGER NOT NULL REFERENCES shifts(id),
  size_id     INTEGER NOT NULL,
  name        TEXT NOT NULL,                            -- снимок названия
  volume      INTEGER,
  portions    INTEGER NOT NULL,
  price_kop   INTEGER NOT NULL,                         -- цена порции на момент записи
  cost_kop    INTEGER,                                  -- стоимость списанного; пусто — не хватало цен
  missing     TEXT                                      -- названия без цены, через « | »
);
CREATE INDEX IF NOT EXISTS shift_lines_shift ON shift_lines(shift_id);
CREATE TABLE IF NOT EXISTS shift_line_mods (
  line_id     INTEGER NOT NULL REFERENCES shift_lines(id),
  modifier_id INTEGER NOT NULL,
  name        TEXT NOT NULL,
  count       INTEGER NOT NULL,
  plus_kop    INTEGER NOT NULL DEFAULT 0
);

-- «Пересчитать период» (SPEC 14.8г-е): строки смен без себестоимости получили её по нынешним ценам; прежнее хранится для отмены.
CREATE TABLE IF NOT EXISTS cost_recalcs (
  id          INTEGER PRIMARY KEY,
  at          INTEGER NOT NULL,
  owner_id    INTEGER,
  from_day    TEXT NOT NULL,
  to_day      TEXT NOT NULL,
  lines       INTEGER NOT NULL,
  shifts      INTEGER NOT NULL,
  before_kop  INTEGER NOT NULL,                         -- маржа периода до пересчёта
  after_kop   INTEGER NOT NULL,                         -- и после
  undone      INTEGER NOT NULL DEFAULT 0,
  key         TEXT UNIQUE
);
CREATE TABLE IF NOT EXISTS cost_recalc_lines (
  recalc_id   INTEGER NOT NULL REFERENCES cost_recalcs(id),
  line_id     INTEGER NOT NULL,
  old_missing TEXT,                                     -- список «не хватало цен» до пересчёта
  new_cost    INTEGER NOT NULL,
  PRIMARY KEY (recalc_id, line_id)
);
`;
