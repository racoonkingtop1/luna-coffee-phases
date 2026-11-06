/* Луна и мелкая «живость» для холста. В приложении эта же логика переезжает в код как есть.
   Фаза p: 0 новолуние, .25 первая четверть, .5 полнолуние, .75 последняя четверть. */
(function () {
  let uid = 0;

  // Кратеры и моря: [cx, cy, r, прозрачность]
  const CRATERS = [[34, 36, 9, .20], [60, 30, 6, .16], [66, 58, 12, .18], [38, 64, 7, .15], [52, 80, 8, .14], [26, 52, 4, .16], [76, 36, 4, .14], [48, 52, 5, .12]];

  function phasePath(p) {
    const waxing = p <= .5;
    const q = waxing ? p : 1 - p;               // 0..0.5
    const k = Math.cos(2 * Math.PI * q);        // 1 новолуние … -1 полнолуние
    const rx = Math.abs(k) * 50;
    const sweep = k < 0 ? 1 : 0;                // выпуклая сторона терминатора
    return { d: `M50 0A50 50 0 0 1 50 100A${rx.toFixed(2)} 50 0 0 ${sweep} 50 0Z`, flip: !waxing };
  }

  function moonSVG(p, opts) {
    const id = 'm' + (++uid);
    const { d, flip } = phasePath(p);
    const dots = CRATERS.map(c => `<circle cx="${c[0]}" cy="${c[1]}" r="${c[2]}" style="fill:var(--moon-crater)" opacity="${c[3]}"/><circle cx="${c[0] - c[2] * .25}" cy="${c[1] - c[2] * .25}" r="${c[2] * .55}" style="fill:var(--moon-hi)" opacity="${c[3] * .6}"/>`).join('');
    const label = (opts && opts.label) || 'Луна';
    return `<svg class="moon ${opts && opts.live ? 'moon--live' : ''}" viewBox="0 0 100 100" role="img" aria-label="${label}">
      <defs>
        <radialGradient id="${id}g" cx="38%" cy="34%" r="75%"><stop offset="0" style="stop-color:var(--moon-hi)"/><stop offset=".45" style="stop-color:var(--moon-500)"/><stop offset="1" style="stop-color:var(--moon-rim)"/></radialGradient>
        <clipPath id="${id}c"><path d="${d}" ${flip ? 'transform="translate(100 0) scale(-1 1)"' : ''}/></clipPath>
      </defs>
      <circle cx="50" cy="50" r="50" fill="var(--moon-dark)"/>
      <g opacity=".35"><g class="moon__surface">${dots}</g></g>
      <g clip-path="url(#${id}c)"><circle cx="50" cy="50" r="50" fill="url(#${id}g)"/><g class="moon__surface">${dots}</g></g>
      <circle cx="50" cy="50" r="49.5" fill="none" style="stroke:var(--glow-accent-25)"/>
      <g class="moon__wink">
        <circle cx="50" cy="50" r="49.5" fill="url(#${id}g)"/>
        <circle cx="32" cy="56" r="4.5" style="fill:var(--moon-blush)" opacity=".35"/><circle cx="68" cy="56" r="4.5" style="fill:var(--moon-blush)" opacity=".35"/>
        <circle cx="37" cy="44" r="4" style="fill:var(--moon-face)"/><circle cx="38.2" cy="42.6" r="1.2" style="fill:var(--moon-hi)"/>
        <g class="moon__eye-r--open"><circle cx="63" cy="44" r="4" style="fill:var(--moon-face)"/><circle cx="64.2" cy="42.6" r="1.2" style="fill:var(--moon-hi)"/></g>
        <path class="moon__eye-r--wink" d="M57 46Q63 38.500 69 46" fill="none" style="stroke:var(--moon-face)" stroke-width="3" stroke-linecap="round"/>
        <path d="M40 60Q51 71 62 58" fill="none" style="stroke:var(--moon-face)" stroke-width="3" stroke-linecap="round"/>
        <path class="moon__sparkle" d="M79 20 81.200 27.500 88.500 30 81.200 32.500 79 40 76.800 32.500 69.500 30 76.800 27.500Z" style="fill:var(--moon-spark);stroke:var(--moon-rim)" stroke-width=".8" stroke-linejoin="round"/>
      </g>
    </svg>`;
  }

  // Лунный лоадер: тёмный диск проезжает по золотому («затмение» туда и обратно)
  function loaderSVG(size) {
    const id = 'l' + (++uid);
    return `<svg width="${size || 72}" height="${size || 72}" viewBox="0 0 100 100" role="img" aria-label="Загрузка" style="filter:drop-shadow(0 0 10px var(--glow-accent-50))">
      <defs><clipPath id="${id}"><circle cx="50" cy="50" r="48"/></clipPath><radialGradient id="${id}g" cx="38%" cy="34%" r="75%"><stop offset="0" style="stop-color:var(--moon-hi)"/><stop offset=".45" style="stop-color:var(--moon-500)"/><stop offset="1" style="stop-color:var(--moon-rim)"/></radialGradient></defs>
      <circle cx="50" cy="50" r="48" fill="url(#${id}g)"/>
      <g clip-path="url(#${id})"><circle cx="50" cy="50" r="48" fill="var(--moon-dark)" style="animation:eclipse 1.8s var(--ease-inout) infinite alternate"/></g>
    </svg>`;
  }

  const AV = [
    ...[0, .125, .25, .375, .5, .625, .75, .875].map(p => ({ moon: p })),
    { sym: '<path d="m12 3 2.6 5.6 6.1.7-4.5 4.2 1.2 6L12 16.5 6.6 19.5l1.2-6L3.3 9.3l6.1-.7L12 3Z"/>' },
    { sym: '<circle cx="17" cy="7" r="3"/><path d="M14.5 9.5 4 20M13 5 5 13M19 11l-8 8"/>' },
    { sym: '<path d="M5 8h11v6a5 5 0 0 1-5 5h-1a5 5 0 0 1-5-5V8Z"/><path d="M16 9h1.5a2.5 2.5 0 0 1 0 5H16M8 3v2M12 3v2"/>' },
    { sym: '<circle cx="6" cy="7" r="1.6"/><circle cx="17" cy="5" r="1.6"/><circle cx="13" cy="13" r="1.6"/><circle cx="6" cy="19" r="1.6"/><path d="M7.4 7.7 11.8 12M14.2 12 16 6.4M7 17.8l5-4"/>' }
  ];
  function avatarHTML(i, size) {
    const a = AV[i % AV.length];
    const inner = a.moon !== undefined
      ? moonSVG(a.moon)
      : `<svg viewBox="0 0 24 24" fill="none" stroke="var(--moon-500)" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round">${a.sym}</svg>`;
    return `<span class="avatar ${size ? 'avatar--' + size : ''}" aria-hidden="true">${inner}</span>`;
  }

  // origin — точка нажатия {x, y} в координатах окна (clientX/clientY); без неё искры идут из центра host
  function burst(host, n, origin) {
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches || document.documentElement.dataset.motion === 'off';
    if (reduce) return;
    const r = host.getBoundingClientRect();
    const ox = origin && origin.x ? origin.x - r.left + host.scrollLeft : r.width / 2;
    const oy = origin && origin.y ? origin.y - r.top + host.scrollTop : r.height / 2;
    for (let i = 0; i < (n || 18); i++) {
      const s = document.createElement('span');
      s.className = 'spark';
      s.style.setProperty('--ox', ox + 'px');
      s.style.setProperty('--oy', oy + 'px');
      const ang = Math.random() * Math.PI * 2, dist = 50 + Math.random() * 90;
      s.style.setProperty('--dx', Math.cos(ang) * dist + 'px');
      s.style.setProperty('--dy', Math.sin(ang) * dist + 'px');
      s.style.setProperty('--rot', (Math.random() * 360 - 180) + 'deg');
      s.style.width = s.style.height = 6 + Math.random() * 9 + 'px';
      s.innerHTML = '<svg viewBox="0 0 24 24"><use href="#i-star-f"/></svg>';
      host.appendChild(s);
      setTimeout(() => s.remove(), 1100);
    }
  }

  function toast(host, kind, title, text) {
    const icon = { success: 'i-check', error: 'i-alert', info: 'i-info' }[kind] || 'i-info';
    const el = document.createElement('div');
    el.className = `toast toast--${kind}`;
    el.setAttribute('role', kind === 'error' ? 'alert' : 'status');
    el.innerHTML = `<svg class="ic"><use href="#${icon}"/></svg><div class="toast__body"><strong>${title}</strong><span class="t-small">${text || ''}</span></div>`;
    host.appendChild(el);
    setTimeout(() => { el.classList.add('is-leaving'); setTimeout(() => el.remove(), 260); }, 3200);
  }

  function init() {
    document.querySelectorAll('[data-moon]').forEach(el => { el.innerHTML = moonSVG(parseFloat(el.dataset.moon), { live: el.hasAttribute('data-live') }); if (el.dataset.size) el.style.setProperty('--moon-size', el.dataset.size + 'px'); });
    document.querySelectorAll('[data-loader]').forEach(el => { el.innerHTML = loaderSVG(parseInt(el.dataset.loader, 10) || 72); });
    document.querySelectorAll('[data-avatar]').forEach(el => { el.outerHTML = avatarHTML(parseInt(el.dataset.avatar, 10), el.dataset.size); });
    document.querySelectorAll('[data-avatar-pick]').forEach(el => {
      el.innerHTML = AV.map((_, i) => `<button type="button" aria-pressed="${i === 4}" aria-label="Аватар ${i + 1}">${avatarHTML(i)}</button>`).join('');
      el.addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; el.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === b)); });
    });
    // переключатели-группы
    document.querySelectorAll('.seg, [data-single]').forEach(g => g.addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; g.querySelectorAll('button').forEach(x => x.setAttribute('aria-pressed', x === b)); }));
    // нижняя панель: вкладка ведёт на свой экран через data-go (см. go ниже), подсветка в самой рамке не меняется
    // сжатие/раскрытие демо-кнопок
    document.querySelectorAll('[data-busy-demo]').forEach(b => b.addEventListener('click', () => { b.setAttribute('aria-busy', 'true'); setTimeout(() => { b.removeAttribute('aria-busy'); b.classList.add('is-done'); setTimeout(() => b.classList.remove('is-done'), 1400); }, 1500); }));
    document.querySelectorAll('[data-burst]').forEach(b => b.addEventListener('click', e => { const host = document.querySelector(b.dataset.burst) || b; burst(host, 22, { x: e.clientX, y: e.clientY }); }));
    document.querySelectorAll('[data-toast]').forEach(b => b.addEventListener('click', () => { const [k, t, x] = b.dataset.toast.split('|'); toast(document.getElementById('toast-host'), k, t, x); }));
    // пасхалка: пять касаний подряд (паузы до 1,5 с) — луна подмигивает
    document.querySelectorAll('[data-egg]').forEach(b => {
      const pips = b.closest('[data-egg-host]') ? b.closest('[data-egg-host]').querySelectorAll('.egg-pips i') : [];
      let taps = 0, idle = 0;
      b.addEventListener('click', e => {
        const moon = b.querySelector('svg.moon');
        b.classList.remove('is-tap'); void b.offsetWidth; b.classList.add('is-tap');
        clearTimeout(idle); taps++;
        pips.forEach((p, i) => p.classList.toggle('is-on', i < taps));
        if (taps >= 5) {
          taps = 0;
          moon.classList.remove('is-winking'); void moon.getBoundingClientRect(); moon.classList.add('is-winking');
          setTimeout(() => { moon.classList.remove('is-winking'); pips.forEach(p => p.classList.remove('is-on')); }, 3400);
          burst(b, 14, { x: e.clientX, y: e.clientY });
          const th = document.getElementById('toast-host'); if (th) toast(th, 'info', 'Луна подмигнула', 'Тайный знак для своих.');
        } else idle = setTimeout(() => { taps = 0; pips.forEach(p => p.classList.remove('is-on')); }, 1500);
      });
    });
    // ползунок фаз
    const sc = document.getElementById('phase-scrub');
    if (sc) { const t = document.getElementById('phase-scrub-moon'), v = document.getElementById('phase-scrub-val'); const draw = () => { t.innerHTML = moonSVG(parseFloat(sc.value), { live: true }); v.textContent = Math.round(sc.value * 100) + '%'; }; sc.addEventListener('input', draw); draw(); }
    // тема и движение холста
    const root = document.documentElement;
    document.querySelectorAll('[data-set-theme]').forEach(b => b.addEventListener('click', () => { root.dataset.theme = b.dataset.setTheme; document.querySelectorAll('[data-set-theme]').forEach(x => x.setAttribute('aria-pressed', x === b)); }));
    document.querySelectorAll('[data-set-motion]').forEach(b => b.addEventListener('click', () => { root.dataset.motion = b.dataset.setMotion; document.querySelectorAll('[data-set-motion]').forEach(x => x.setAttribute('aria-pressed', x === b)); }));
    // обратный отсчёт заявки на награду
    document.querySelectorAll('[data-countdown]').forEach(el => { let s = parseInt(el.dataset.countdown, 10); const f = () => { el.textContent = Math.floor(s / 60) + ':' + String(s % 60).padStart(2, '0'); }; f(); setInterval(() => { s = s > 0 ? s - 1 : parseInt(el.dataset.countdown, 10); f(); }, 1000); });
  }

  // ── Слой переходов холста ──
  // [data-go="id"] на кнопке, ссылке или карточке: найти элемент с этим id, плавно прокрутить к нему и подсветить.
  // Если id нет, ничего не происходит. Если цель в другой области («Клиент»/«Админ»), область переключается.
  let goTimer = 0;
  function go(id) {
    const dest = id && document.getElementById(id);
    if (!dest) return false;
    const root = document.documentElement;
    const board = dest.closest('section.board');
    const area = board && board.dataset.area;
    if ((area === 'client' || area === 'admin') && root.dataset.area !== area) {
      root.dataset.area = area;
      document.querySelectorAll('[data-set-area]').forEach(b => b.setAttribute('aria-pressed', b.dataset.setArea === area));
    }
    const reduce = matchMedia('(prefers-reduced-motion: reduce)').matches || root.dataset.motion === 'off';
    document.querySelectorAll('.is-go-target').forEach(x => x.classList.remove('is-go-target'));
    dest.scrollIntoView({ behavior: reduce ? 'auto' : 'smooth', block: 'center', inline: 'nearest' });
    void dest.offsetWidth;
    dest.classList.add('is-go-target');
    clearTimeout(goTimer);
    goTimer = setTimeout(() => dest.classList.remove('is-go-target'), reduce ? 1800 : 2000);
    return true;
  }
  if (!window.__lunaGoBound) {
    window.__lunaGoBound = true;
    document.addEventListener('click', e => {
      const t = e.target.closest('[data-go]');
      if (!t || t.disabled || t.getAttribute('aria-disabled') === 'true') return;
      if (go(t.dataset.go) && t.tagName === 'A') e.preventDefault();
    });
  }

  window.Luna = { moonSVG, loaderSVG, avatarHTML, burst, toast, go, phasePath };
  document.addEventListener('DOMContentLoaded', init);
})();
