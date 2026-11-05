// Уменьшает рамку, если окно ниже самого телефона (около 900 px с полями), чтобы он помещался целиком.
// Ручной размер из правой панели (window.__phoneDevScale) главнее.
(function () {
  var dev = document.getElementById('device');
  function fit() {
    if (window.innerWidth <= 460) { dev.style.removeProperty('--scale'); return; }
    var manual = window.__phoneDevScale && window.__phoneDevScale();
    var s = typeof manual === 'number' ? manual : Math.min(1, (window.innerHeight - 76) / 880);
    dev.style.setProperty('--scale', String(Math.max(0.4, s)));
  }
  window.addEventListener('resize', fit);
  window.addEventListener('load', fit);
  fit();
})();
