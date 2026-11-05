// Уменьшает рамку, если окно ниже самого телефона (около 900 px с полями), чтобы он помещался целиком.
(function () {
  var dev = document.getElementById('device');
  function fit() {
    if (window.innerWidth <= 460) { dev.style.removeProperty('--scale'); return; }
    var s = Math.min(1, (window.innerHeight - 76) / 880);
    dev.style.setProperty('--scale', String(Math.max(0.4, s)));
  }
  window.addEventListener('resize', fit);
  fit();
})();
