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

  var acts = {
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
        drop(localStorage, ['luna.stand.session']); reload('stand'); say('«Стойка» привязана. Выбери бариста «Мария» и введи PIN 1234.');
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
