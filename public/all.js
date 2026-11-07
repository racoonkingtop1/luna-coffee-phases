// Общий прототип (localhost:3020): масштаб трёх рамок и кнопки эмуляции того, что нельзя сделать в браузере.
// Три экрана — это настоящие страницы приложения (/?frame=1, /stand?frame=1, /cabinet?frame=1) с одним сервером и одной базой.
// Страница и экраны с одного адреса, поэтому можно положить в их хранилище то, что в жизни лежит на самом телефоне.
(function () {
  'use strict';
  var note = document.getElementById('note');
  var say = function (t) { note.textContent = t; };
  var frame = function (app) { return document.querySelector('[data-app="' + app + '"] iframe'); };
  var reload = function (app) { frame(app).contentWindow.location.reload(); };

  // масштаб: все три рамки помещаются в окно и по высоте, и по ширине (в ряд, если хватает места)
  function fit() {
    var h = (window.innerHeight - 190) / 880;
    var w = (window.innerWidth - 2 * 16 - 2 * 32) / (3 * 421);
    var s = Math.max(0.3, Math.min(1, h, w < 0.45 ? 1 : w));
    document.documentElement.style.setProperty('--scale', String(s));
  }
  window.addEventListener('resize', fit); fit();

  var getJson = function (url) { return fetch(url, { cache: 'no-store' }).then(function (r) { return r.json(); }); };
  var drop = function (store, keys) { try { keys.forEach(function (k) { store.removeItem(k); }); } catch (e) { /* без хранилища нечего чистить */ } };

  // внутриигровое время: сервер и три экрана сдвигаются вместе; назад перемотать нельзя
  var clockEl = document.getElementById('clock');
  var skew = 0;
  var fmtSkew = function (ms) { var m = Math.round(ms / 60000); return m < 60 ? m + ' мин' : Math.floor(m / 60) + ' ч ' + (m % 60 ? (m % 60) + ' мин' : ''); };
  var showClock = function (j) {
    skew = j.skew;
    clockEl.textContent = 'Игровое время: ' + new Date(j.now).toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' }) + (j.skew ? ' (вперёд на ' + fmtSkew(j.skew) + ')' : ' (как настоящее)');
  };
  // страница уже могла загрузиться без сдвига (кэш): ставим тот же сдвиг Date.now() из родителя
  var applySkew = function (win) {
    try {
      if (win.__lunaSkew !== undefined) { win.__lunaSkew = skew; return; }
      win.__lunaSkew = skew; var n = win.Date.now;
      win.Date.now = function () { return n.call(win.Date) + win.__lunaSkew; };
    } catch (e) { /* чужая страница: не трогаем */ }
  };
  document.querySelectorAll('iframe').forEach(function (f) { f.addEventListener('load', function () { applySkew(f.contentWindow); }); });
  getJson('/dev/clock').then(showClock).catch(function () { clockEl.textContent = ''; });

  var shift = function (min) {
    return getJson('/dev/shift?min=' + min).then(function (j) {
      showClock(j);
      document.querySelectorAll('iframe').forEach(function (f) { applySkew(f.contentWindow); });
      say((min === 1440 ? 'Время ушло вперёд на сутки: наступил новый игровой день, следующий штамп даст новый визит (если сезон идёт). ' : 'Время ушло вперёд на ' + min + ' минут. ') + 'Окно ссылки метки — 10 минут, между штампами — 30; чтобы экраны пересчитались, нажми «Обновить экран» (гостя не обновляй со ссылкой метки: она сгорит).');
    });
  };

  var acts = {
    time10: function () { return shift(10); },
    time30: function () { return shift(30); },
    time1440: function () { return shift(1440); },
    // метка лежит на стойке: касание = телефон гостя открывает подписанную ссылку метки
    tap: function () { return getJson('/dev/tag-link').then(function (j) { frame('guest').src = j.url; say('Касание метки №' + j.counter + ': гость открыл ссылку. Окно подтверждения 10 минут; ссылка сгорает после заявки.'); }); },
    replay: function () { return getJson('/dev/tag-link?replay=1').then(function (j) { frame('guest').src = j.url; say('Та же ссылка №' + j.counter + ' открыта ещё раз: после использованной сервер должен ответить, что она уже сгорела.'); }); },
    'guest-new': function () { drop(localStorage, ['luna.token', 'luna.tag', 'luna.code', 'luna.rating']); frame('guest').src = '/?frame=1'; say('Новый гость: на этом «телефоне» нет профиля, как у человека, впервые открывшего игру.'); },
    // «Стойка» без кабинета: код привязки выпускается сразу и тут же вводится, как если бы владелец продиктовал его бариста
    pair: function () {
      return getJson('/dev/pair-code').then(function (c) {
        return fetch('/api/stand/pair', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ code: c.code, name: 'Стойка (прототип)' }) });
      }).then(function (r) { return r.json().then(function (j) { return { s: r.status, j: j }; }); }).then(function (r) {
        if (r.s !== 201) { say('Не удалось привязать: ' + (r.j.error || r.s)); return; }
        try { localStorage.setItem('luna.stand.device', r.j.token); } catch (e) { say('Хранилище браузера закрыто, привязка не сохранилась.'); return; }
        drop(localStorage, ['luna.stand.session']); reload('stand'); say('«Стойка» привязана. Выбери бариста «Мария» и введи PIN 123400.');
      });
    },
    'stand-out': function () { drop(localStorage, ['luna.stand.device', 'luna.stand.session']); reload('stand'); say('«Стойка» отвязана: снова нужен код привязки (его выпускает кабинет, раздел «Стойка»).'); },
    'owner-in': function () {
      return getJson('/dev/info').then(function (i) {
        return fetch('/api/owner/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ login: i.owner.login, password: i.owner.password }) });
      }).then(function (r) { return r.json().then(function (j) { return { s: r.status, j: j }; }); }).then(function (r) {
        if (r.s !== 200) { say('Вход не удался: ' + (r.j.error || r.s)); return; }
        try { sessionStorage.setItem('luna.cabinet.session', r.j.token); } catch (e) { say('Хранилище браузера закрыто.'); return; }
        reload('cabinet'); say('Кабинет открыт под владельцем (демо-учётная запись).');
      });
    },
    'cabinet-out': function () { drop(sessionStorage, ['luna.cabinet.session']); reload('cabinet'); say('Сеанс кабинета закрыт.'); },
    reload: null,
  };

  document.querySelectorAll('.emu__b').forEach(function (b) {
    b.addEventListener('click', function () {
      var act = b.getAttribute('data-act');
      if (act === 'reload') { reload(b.closest('.col').getAttribute('data-app')); return; }
      b.disabled = true;
      Promise.resolve().then(acts[act]).catch(function () { say('Не получилось: сервер не ответил.'); }).then(function () { b.disabled = false; });
    });
  });
})();
