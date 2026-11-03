/* Рисунок созвездия (SPEC 14.8в, правка 5б): список фигур на поле 96×96, линии одного цвета без фона.
   Одно описание для холста, игры гостя и кабинета. Цвет берёт у родителя (currentColor), толщину задаёт .team-art в system.css.
   Фигуры: { t: 'p', p: [[x, y], …] } ломаная (2–120 точек), { t: 'l', p: [[x, y], [x, y]] } линия, { t: 'c', x, y, r } окружность.
   У любой фигуры может быть толщина w — число от WU.min до WU.max единиц поля (нет поля — обычная, 6).
   В окне толщина выбирается в пикселях поля (PX.min–PX.max) и переводится в единицы по настоящей ширине поля. */
(function () {
  const NS = 'http://www.w3.org/2000/svg';
  const SIZE = 96, MIN = 6, MAX = 90;                     // поле, рамка (запас на половину самой толстой линии)
  const W0 = 6;                                          // толщина фигуры без поля w (как у значков), единиц поля
  const PX = { min: 1, max: 32, def: 6 };                // ползунок окна, пикселей поля
  const WU = { min: .2, max: 12 };                       // допустимая толщина в единицах поля
  const W2 = (v) => Math.round(Number(v) * 100) / 100;
  const LIMITS = { shapes: 40, points: 600, line: 120, rmin: 1, rmax: 42, bytes: 6000 };
  const n = (v) => Math.round(Number(v));

  // Атрибуты фигуры: только числа, чужой код вставить нельзя
  function attrs(s) {
    const w = s.w && W2(s.w) !== W0 ? { 'stroke-width': W2(s.w) } : {};
    if (s.t === 'c') return ['circle', { cx: n(s.x), cy: n(s.y), r: n(s.r), ...w }];
    const pts = s.p.map(([x, y]) => n(x) + ',' + n(y)).join(' ');
    return s.t === 'l' ? ['line', { x1: n(s.p[0][0]), y1: n(s.p[0][1]), x2: n(s.p[1][0]), y2: n(s.p[1][1]), ...w }] : ['polyline', { points: pts, ...w }];
  }
  const open = (cls) => `<svg class="team-art ${cls || ''}" viewBox="0 0 ${SIZE} ${SIZE}" aria-hidden="true" focusable="false">`;
  /** Рисунок как строка SVG (для холста). */
  function svg(shapes, cls) {
    return open(cls) + (shapes || []).map(s => { const [tag, a] = attrs(s); return `<${tag} ${Object.entries(a).map(([k, v]) => `${k}="${v}"`).join(' ')}/>`; }).join('') + '</svg>';
  }
  /** Рисунок как элемент SVG (для приложения). */
  function node(shapes, cls) {
    const el = document.createElementNS(NS, 'svg');
    el.setAttribute('class', 'team-art ' + (cls || '')); el.setAttribute('viewBox', `0 0 ${SIZE} ${SIZE}`);
    el.setAttribute('aria-hidden', 'true'); el.setAttribute('focusable', 'false');
    for (const s of shapes || []) { const [tag, a] = attrs(s); const e = document.createElementNS(NS, tag); for (const [k, v] of Object.entries(a)) e.setAttribute(k, String(v)); el.append(e); }
    return el;
  }

  // Примеры для холста: у двух созвездий рисунок есть, у двух остаётся общий значок
  const SAMPLES = {
    1: [{ t: 'p', p: [[28, 16], [38, 44], [30, 80]] }, { t: 'p', p: [[68, 16], [58, 44], [66, 80]] }, { t: 'l', p: [[38, 44], [58, 44]] }, { t: 'c', x: 28, y: 16, r: 5 }, { t: 'c', x: 68, y: 16, r: 5 }, { t: 'c', x: 48, y: 44, r: 4 }],
    wobble: (() => { let k = 7; const r = () => ((k = (k * 16807) % 2147483647) / 2147483647 - .5) * 3, q = (a, b) => [Math.round(a + r()), Math.round(b + r())];
      return [{ t: 'p', w: 3, p: Array.from({ length: 24 }, (_, i) => q(12 + i * 3, 20)) }, { t: 'p', w: 9, p: Array.from({ length: 36 }, (_, i) => { const a = i / 35 * 6.283; return q(66 + Math.cos(a) * 14, 34 + Math.sin(a) * 14); }) }, { t: 'p', p: [[14, 84], [30, 56], [44, 78], [58, 52]].flatMap((a, i, all) => i ? Array.from({ length: 8 }, (_, j) => q(all[i - 1][0] + (a[0] - all[i - 1][0]) * j / 8, all[i - 1][1] + (a[1] - all[i - 1][1]) * j / 8)) : []).concat([[58, 52]]) }, { t: 'p', p: Array.from({ length: 30 }, (_, i) => q(56 + i * 1, 58 + Math.sin(i / 3) * 12 + i * .6)) }]; })(),
    3: [{ t: 'l', p: [[48, 12], [48, 84]] }, { t: 'p', p: [[20, 40], [48, 34], [76, 40]] }, { t: 'c', x: 48, y: 12, r: 4 }, { t: 'c', x: 48, y: 84, r: 4 }],
  };

  // ── Окно рисования: карандаш, линия, кружок, ластик; пунктиром показаны границы ──
  const TOOLS = [['p', 'Карандаш', 'pencil'], ['l', 'Линия', 'line'], ['c', 'Кружок', 'circle'], ['e', 'Ластик', 'eraser']];
  const segDist = (ax, ay, bx, by, px, py) => {
    const dx = bx - ax, dy = by - ay, l = dx * dx + dy * dy;
    const t = l ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l)) : 0;
    return Math.hypot(px - (ax + t * dx), py - (ay + t * dy));
  };
  const hit = (s, x, y, tol) => s.t === 'c' ? Math.abs(Math.hypot(x - s.x, y - s.y) - s.r) <= tol
    : s.p.some((q, i) => { const a = i ? s.p[i - 1] : q; return segDist(a[0], a[1], q[0], q[1], x, y) <= tol; });
  const copy = (v) => JSON.parse(JSON.stringify(v));

  // ── Сглаживание: дрожащая линия становится прямой, кругом, ровной ломаной или плавной кривой ──
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  const pathLen = (p) => p.reduce((a, q, i) => a + (i ? dist(p[i - 1], q) : 0), 0);
  const clampPt = (q) => [Math.max(MIN, Math.min(MAX, q[0])), Math.max(MIN, Math.min(MAX, q[1]))];
  /** Упрощение Рамера — Дугласа — Пекера: оставляет только точки, без которых линия сдвинется больше чем на eps. */
  function rdp(p, eps) {
    if (p.length < 3) return p.slice();
    const a = p[0], b = p[p.length - 1]; let m = -1, k = 0;
    for (let i = 1; i < p.length - 1; i++) { const d = segDist(a[0], a[1], b[0], b[1], p[i][0], p[i][1]); if (d > m) { m = d; k = i; } }
    return m <= eps ? [a, b] : rdp(p.slice(0, k + 1), eps).slice(0, -1).concat(rdp(p.slice(k), eps));
  }
  /** Срезание углов Чайкина: каждый угол заменяется двумя точками на 1/4 и 3/4 сторон. */
  function chaikin(p, closed, times) {
    for (let it = 0; it < times; it++) {
      const out = closed ? [] : [p[0]], last = closed ? p.length : p.length - 1;
      for (let i = 0; i < last; i++) { const a = p[i], b = p[(i + 1) % p.length]; out.push([.75 * a[0] + .25 * b[0], .75 * a[1] + .25 * b[1]], [.25 * a[0] + .75 * b[0], .25 * a[1] + .75 * b[1]]); }
      if (!closed) out.push(p[p.length - 1]);
      p = out;
    }
    return p;
  }
  /** Замкнутая линия, похожая на круг: центр и радиус по средним расстояниям; нужно, чтобы линия обошла центр почти целиком. */
  function fitCircle(p) {
    const q = p.slice(0, -1).length >= 6 ? p : null; if (!q) return null;
    const cx = q.reduce((a, t) => a + t[0], 0) / q.length, cy = q.reduce((a, t) => a + t[1], 0) / q.length;
    const d = q.map(t => Math.hypot(t[0] - cx, t[1] - cy)), r = d.reduce((a, v) => a + v, 0) / d.length;
    if (r < LIMITS.rmin || Math.sqrt(d.reduce((a, v) => a + (v - r) * (v - r), 0) / d.length) / r > .16) return null;
    const ang = q.map(t => Math.atan2(t[1] - cy, t[0] - cx)).sort((a, b) => a - b);
    let gap = ang[0] + 2 * Math.PI - ang[ang.length - 1]; for (let i = 1; i < ang.length; i++) gap = Math.max(gap, ang[i] - ang[i - 1]);
    if (gap > Math.PI / 2) return null;
    const rr = Math.max(LIMITS.rmin, Math.min(Math.round(r), LIMITS.rmax));
    return { x: Math.max(MIN + rr, Math.min(MAX - rr, Math.round(cx))), y: Math.max(MIN + rr, Math.min(MAX - rr, Math.round(cy))), r: rr };
  }
  /** Сглаживает одну линию карандаша: { kind, shape } или null, если трогать нечего. */
  function smoothOne(s) {
    if (s.t !== 'p' || s.p.length < 3) return null;
    const p = s.p, len = pathLen(p), a = p[0], b = p[p.length - 1], w = s.w ? { w: s.w } : {};
    if (len < 8) return null;
    const closed = len >= 24 && dist(a, b) <= Math.max(8, len * .15);
    if (closed) { const c = fitCircle(p); if (c) return { kind: 'circle', shape: { t: 'c', ...c, ...w } }; }
    const chord = dist(a, b), dev = Math.max(...p.map(q => segDist(a[0], a[1], b[0], b[1], q[0], q[1])));
    if (!closed && chord >= 6 && dev <= Math.max(2.5, chord * .06)) {
      let e = [a.slice(), b.slice()];
      const dx = Math.abs(b[0] - a[0]), dy = Math.abs(b[1] - a[1]);
      if (dy <= dx * Math.tan(6 * Math.PI / 180)) e = [[a[0], Math.round((a[1] + b[1]) / 2)], [b[0], Math.round((a[1] + b[1]) / 2)]];   // ровно горизонтально
      else if (dx <= dy * Math.tan(6 * Math.PI / 180)) e = [[Math.round((a[0] + b[0]) / 2), a[1]], [Math.round((a[0] + b[0]) / 2), b[1]]]; // ровно вертикально
      return { kind: 'line', shape: { t: 'l', p: e.map(clampPt), ...w } };
    }
    const poly = rdp(p, 3);
    const bend = (i) => { const u = [poly[i][0] - poly[i - 1][0], poly[i][1] - poly[i - 1][1]], v = [poly[i + 1][0] - poly[i][0], poly[i + 1][1] - poly[i][1]]; return Math.abs(Math.atan2(u[0] * v[1] - u[1] * v[0], u[0] * v[0] + u[1] * v[1])); };
    // ровная ломаная — только если углы резкие (от 40°); пологие изгибы лучше плавной кривой
    if (poly.length <= 12 && poly.every((q, i) => !i || dist(poly[i - 1], q) >= 10) && poly.every((q, i) => i === 0 || i === poly.length - 1 || bend(i) >= 40 * Math.PI / 180)) {
      if (closed) poly[poly.length - 1] = poly[0].slice();
      return { kind: 'polyline', shape: { t: 'p', p: poly.map(clampPt), ...w } };      // углы остаются, стороны прямые
    }
    let q = chaikin(rdp(p, 1.5), closed, 2);
    if (closed) q.push(q[0].slice());
    for (let eps = 1.5; q.length > LIMITS.line; eps += .5) q = rdp(q, eps);
    return { kind: 'curve', shape: { t: 'p', p: q.map(t => clampPt(t.map(Math.round))), ...w } };
  }
  /** Сглаживает все линии карандаша. Возвращает { shapes, counts: { line, circle, polyline, curve }, changed }. */
  function smooth(shapes) {
    const counts = { line: 0, circle: 0, polyline: 0, curve: 0 }; let changed = 0;
    const out = shapes.map(s => { const r = smoothOne(s); if (!r || JSON.stringify(r.shape) === JSON.stringify(s)) return s; counts[r.kind]++; changed++; return r.shape; });
    return { shapes: out, counts, changed };
  }

  /**
   * Поле рисования. opts: { shapes, sprite (адрес спрайта значков, '' = в этой же странице), onChange(shapes) }.
   * Возвращает { node, get(), dirty(), count() }. Рисовать можно мышью, пальцем и пером; остальное доступно с клавиатуры.
   */
  function pad(opts = {}) {
    const h = (tag, a = {}, ...kids) => { const e = document.createElement(tag); for (const [k, v] of Object.entries(a)) e.setAttribute(k, v); e.append(...kids.flat().filter(Boolean)); return e; };
    const icon = (id, cls = 'ic--sm') => { const s = document.createElementNS(NS, 'svg'); s.setAttribute('class', 'ic ' + cls); s.setAttribute('aria-hidden', 'true'); const u = document.createElementNS(NS, 'use'); u.setAttribute('href', (opts.sprite || '') + '#i-' + id); s.append(u); return s; };
    const L = LIMITS;
    let shapes = copy(opts.shapes || []), history = [], future = [], tool = 'p', cur = null, down = false, erased = false;
    const start = JSON.stringify(shapes);

    const guide = document.createElementNS(NS, 'svg');
    guide.setAttribute('class', 'artpad__guide'); guide.setAttribute('viewBox', `0 0 ${SIZE} ${SIZE}`); guide.setAttribute('aria-hidden', 'true');
    guide.innerHTML = `<rect class="artpad__frame" x="${MIN}" y="${MIN}" width="${MAX - MIN}" height="${MAX - MIN}"/><path class="artpad__cross" d="M${SIZE / 2} ${MIN}V${MAX}M${MIN} ${SIZE / 2}H${MAX}"/>`;
    const field = h('div', { class: 'artpad__field', role: 'img', 'aria-label': 'Поле рисования' }, guide);
    const msg = h('p', { class: 't-small artpad__msg', role: 'status' });
    // почти прозрачный «призрак» у курсора: размер будущей линии (у ластика — зона стирания)
    const ghost = document.createElementNS(NS, 'svg'); ghost.setAttribute('class', 'artpad__ghost'); ghost.setAttribute('viewBox', `0 0 ${SIZE} ${SIZE}`); ghost.setAttribute('aria-hidden', 'true');
    const ghostC = document.createElementNS(NS, 'circle'); ghost.append(ghostC);
    let gp = null;
    const prev = h('div', { class: 'artpad__prev' });
    const prevMd = h('span', { class: 'artpad__pv' }), prevSm = h('span', { class: 'artpad__pv' });
    const undo = h('button', { type: 'button', class: 'btn btn--ghost btn--md btn--icon', 'aria-label': 'Отменить шаг', title: 'Отменить шаг (Ctrl+Z)' }, icon('undo'));
    const redo = h('button', { type: 'button', class: 'btn btn--ghost btn--md btn--icon', 'aria-label': 'Вернуть шаг', title: 'Вернуть шаг (Ctrl+Shift+Z)' }, icon('redo'));
    const clear = h('button', { type: 'button', class: 'btn btn--ghost btn--md btn--icon', 'aria-label': 'Очистить всё', title: 'Очистить всё' }, icon('trash'));
    const smoothBtn = h('button', { type: 'button', class: 'btn btn--secondary btn--md artpad__smooth' });
    const smDone = h('span', { class: 'artpad__sm artpad__sm--done', 'aria-live': 'polite' });
    smoothBtn.append(h('span', { class: 'artpad__sm artpad__sm--idle' }, icon('smooth'), 'Сгладить'), smDone);
    let smTimer = 0;
    // галочка рисуется, подпись появляется внутри кнопки, через пару секунд кнопка возвращается
    const flashDone = (text) => {
      clearTimeout(smTimer);
      const ok = document.createElementNS(NS, 'svg'); ok.setAttribute('class', 'ic ic--sm artpad__ok'); ok.setAttribute('aria-hidden', 'true'); ok.innerHTML = '<path d="M5 12.500 9.500 17 19 7"/>';
      smDone.replaceChildren(ok, h('span', { class: 'artpad__smt' }, text));
      smoothBtn.classList.remove('is-done'); void smoothBtn.offsetWidth; smoothBtn.classList.add('is-done');
      smTimer = setTimeout(() => { smoothBtn.classList.remove('is-done'); smDone.replaceChildren(); }, 1800);
    };
    let width = PX.def;                                  // пикселей поля
    const fieldPx = () => field.getBoundingClientRect().width || 320;
    const units = () => Math.max(WU.min, Math.min(WU.max, W2(width * SIZE / fieldPx())));
    const wDot = document.createElementNS(NS, 'svg'); wDot.setAttribute('viewBox', '0 0 36 36'); wDot.setAttribute('class', 'artpad__wdot'); wDot.setAttribute('aria-hidden', 'true');
    const wVal = h('span', { class: 't-small artpad__wv' });
    wDot.innerHTML = '<circle cx="18" cy="18" r="1"/>';
    const wIn = h('input', { type: 'range', class: 'artpad__range', min: String(PX.min), max: String(PX.max), step: '1', value: String(PX.def), 'aria-label': 'Толщина линии' });
    const showW = () => { const w = Number(wIn.value); width = w; wIn.setAttribute('aria-valuetext', w + ' px'); wIn.title = 'Толщина ' + w + ' px'; wVal.textContent = w + ' px'; wDot.firstChild.setAttribute('r', String(w / 2)); ghostUpdate(); };
    const setW = (w) => { wIn.value = String(Math.max(PX.min, Math.min(PX.max, w))); showW(); };
    wIn.addEventListener('input', () => { showW(); say(''); });
    showW();
    const K = { p: 'P', l: 'L', c: 'C', e: 'E' };
    const toolBtns = TOOLS.map(([k, t, i]) => { const b = h('button', { type: 'button', class: 'artpad__tool', 'aria-pressed': String(k === tool), 'aria-label': t, title: t + ' (' + K[k] + ')' }, icon(i, '')); b.addEventListener('click', () => { tool = k; toolBtns.forEach((x, j) => x.setAttribute('aria-pressed', String(TOOLS[j][0] === k))); say(''); ghostUpdate(); }); return b; });

    const say = (t) => { msg.textContent = t; };
    function ghostUpdate() {
      if (!gp) return ghost.classList.remove('is-on');
      ghostC.setAttribute('cx', gp[0]); ghostC.setAttribute('cy', gp[1]);
      if (tool === 'e') { ghostC.setAttribute('r', '4'); ghost.classList.add('is-ring'); } else { ghostC.setAttribute('r', String(units() / 2)); ghost.classList.remove('is-ring'); }
      ghost.classList.add('is-on');
    }
    const total = () => shapes.reduce((a, s) => a + (s.p ? s.p.length : 0), 0);
    const pt = (e) => { const r = field.getBoundingClientRect(); const c = (v, s) => Math.max(MIN, Math.min(MAX, Math.round(v / s * SIZE))); return [c(e.clientX - r.left, r.width), c(e.clientY - r.top, r.height)]; };
    let art = node([]);
    function render() {
      const next = node(cur ? shapes.concat([cur]) : shapes); art.replaceWith(next); art = next;
      // без рисунка гость видит общий значок
      prev.hidden = !shapes.length;                 // пока рисунка нет, просмотр не показываем
      prevMd.replaceChildren(node(shapes)); prevSm.replaceChildren(node(shapes, 'team-art--sm'));
      undo.disabled = !history.length; redo.disabled = !future.length; clear.disabled = !shapes.length;
    }
    function push() { history.push(JSON.stringify(shapes)); future = []; if (history.length > 50) history.shift(); }
    const back = () => { if (!history.length) return; future.push(JSON.stringify(shapes)); shapes = JSON.parse(history.pop()); say(''); changed(); };
    const forth = () => { if (!future.length) return; history.push(JSON.stringify(shapes)); shapes = JSON.parse(future.pop()); say(''); changed(); };
    function changed() { render(); if (opts.onChange) opts.onChange(copy(shapes)); }
    function erase(x, y) {
      const keep = shapes.filter(s => !hit(s, x, y, 2 + (s.w || W0) / 2 + 2));
      if (keep.length === shapes.length) return;
      if (!erased) { push(); erased = true; }
      shapes = keep; changed();
    }
    field.append(art, ghost);
    field.addEventListener('pointerleave', () => { gp = null; ghostUpdate(); });
    field.addEventListener('pointerdown', (e) => {
      if (e.button > 0) return;
      e.preventDefault(); say(''); field.setPointerCapture(e.pointerId); down = true; erased = false;
      const [x, y] = pt(e);
      if (tool === 'e') return erase(x, y);
      if (shapes.length >= L.shapes) { down = false; return say(`Больше ${L.shapes} фигур нельзя. Сотрите лишнее ластиком`); }
      cur = tool === 'c' ? { t: 'c', x, y, r: 0 } : tool === 'l' ? { t: 'l', p: [[x, y], [x, y]] } : { t: 'p', p: [[x, y]] };
      cur.w = units();
      render();
    });
    field.addEventListener('pointermove', (e) => {
      const [x, y] = pt(e); gp = [x, y]; ghostUpdate();
      if (!down) return;
      if (tool === 'e') return erase(x, y);
      if (!cur) return;
      if (cur.t === 'c') cur.r = Math.min(Math.round(Math.hypot(x - cur.x, y - cur.y)), L.rmax, cur.x - MIN, MAX - cur.x, cur.y - MIN, MAX - cur.y);
      else if (cur.t === 'l') cur.p[1] = [x, y];
      else {
        const last = cur.p[cur.p.length - 1];
        if (Math.hypot(x - last[0], y - last[1]) < 2) return;
        if (cur.p.length >= L.line || total() + cur.p.length >= L.points) return say('Эта линия уже слишком длинная: начните новую');
        cur.p.push([x, y]);
      }
      render();
    });
    const finish = (commit) => {
      if (!down) return; down = false;
      const s = cur; cur = null;
      if (s && commit) {
        if (s.t === 'p' && s.p.length === 1) s.p.push(s.p[0].slice());
        const ok = s.t === 'c' ? s.r >= L.rmin : s.t === 'l' ? Math.hypot(s.p[1][0] - s.p[0][0], s.p[1][1] - s.p[0][1]) >= 1 : true;
        if (ok && total() + (s.p ? s.p.length : 0) <= L.points) { push(); shapes.push(s); return changed(); }
        if (!ok) say(s.t === 'c' ? 'Потяните от центра, чтобы задать размер кружка' : 'Потяните, чтобы провести линию');
        else say('Рисунок слишком сложный: сотрите часть линий');
      }
      render();
    };
    field.addEventListener('pointerup', () => finish(true));
    field.addEventListener('pointercancel', () => finish(false));
    undo.addEventListener('click', back);
    redo.addEventListener('click', forth);
    clear.addEventListener('click', () => { if (!shapes.length) return; push(); shapes = []; say(''); changed(); });
    smoothBtn.addEventListener('click', () => {
      const r = smooth(shapes);
      if (!r.changed) return flashDone(shapes.length ? 'Уже ровно' : 'Нет линий');
      push(); shapes = r.shapes; changed(); flashDone('Сглажено');
    });

    const pick = (k) => { const j = TOOLS.findIndex(x => x[0] === k); if (j >= 0) toolBtns[j].click(); };
    prev.append(h('span', { class: 'artpad__pvbox' }, prevMd, h('span', { class: 't-small t-muted' }, 'На карточке')), h('span', { class: 'artpad__pvbox' }, prevSm, h('span', { class: 't-small t-muted' }, 'Мелко')));
    const root = h('div', { class: 'artpad' },
      h('div', { class: 'artpad__tools', role: 'group', 'aria-label': 'Инструмент' }, toolBtns),
      h('div', { class: 'artpad__wrow' }, h('span', { class: 't-small t-muted artpad__wl' }, 'Толщина'), wIn, h('span', { class: 'artpad__wend' }, wDot, wVal)),
      field,
      h('p', { class: 't-small t-muted artpad__hint' }, 'Пунктир — границы рисунка'),
      msg,
      prev,
      h('div', { class: 'artpad__edit' }, smoothBtn, undo, redo, clear));
    // горячие клавиши по физическим клавишам: работают и в русской раскладке
    field.setAttribute('tabindex', '-1');
    field.addEventListener('pointerdown', () => field.focus({ preventScroll: true }));
    root.addEventListener('keydown', (e) => {
      if (e.altKey) return;
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.code === 'KeyZ') { e.preventDefault(); return e.shiftKey ? forth() : back(); }
      if (mod && e.code === 'KeyY') { e.preventDefault(); return forth(); }
      if (mod) return;
      const k = { KeyP: 'p', KeyL: 'l', KeyC: 'c', KeyE: 'e' }[e.code];
      if (k) { e.preventDefault(); return pick(k); }
      if (e.code === 'BracketLeft' || e.code === 'BracketRight') { e.preventDefault(); setW(Number(wIn.value) + (e.code === 'BracketLeft' ? -1 : 1) * (e.shiftKey ? 4 : 1)); }
    });
    render();
    return { node: root, focus: () => field.focus({ preventScroll: true }), get: () => copy(shapes), dirty: () => JSON.stringify(shapes) !== start, count: () => shapes.length };
  }

  window.TeamArt = { SIZE, MIN, MAX, PX, WU, LIMITS, svg, node, pad, smooth, SAMPLES };
})();
