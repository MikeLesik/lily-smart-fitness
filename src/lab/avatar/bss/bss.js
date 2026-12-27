/* Проба /lab/avatar/bss/: нарисованная копия делает болгарский выпад (задняя стопа на стуле).
   Кадры 0…20 идут от стойки до нижней точки: шесть нарисованных фаз
   (0, 4, 8, 12, 16, 20) и достроенные между ними. Вверх те же кадры в обратном порядке.

   Круг: стоит, опускается, пауза внизу с подписью мышцы, поднимается.
   Нажатие на фигуру останавливает и продолжает движение. */
(function () {
  'use strict';

  var root = document.querySelector('[data-sq]');
  if (!root) return;

  var canvas = root.querySelector('canvas');
  var ctx = canvas.getContext('2d');
  var figure = root.querySelector('[data-figure]');
  var title = root.querySelector('[data-title]');
  var scene = root.querySelector('[data-scene]');

  var LAST = 20;         // номер кадра нижней точки
  var REST_MS = 800;     // стоит наверху
  var DOWN_MS = 1400;    // опускается
  var HOLD_MS = 1500;    // пауза внизу, видна подпись
  var UP_MS = 1150;      // поднимается
  var CYCLE = REST_MS + DOWN_MS + HOLD_MS + UP_MS;

  var frames = [];
  var ready = false;
  var paused = false;    // остановили нажатием
  var away = false;      // вкладка скрыта или первый экран прокручен
  var elapsed = 0;       // сколько круга уже прошло
  var last = 0;
  var raf = 0;
  var shown = -1;

  var calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
    !!(navigator.connection && navigator.connection.saveData);

  function ease(k) {
    return 0.5 - 0.5 * Math.cos(Math.PI * k);
  }

  // Где фигура в этот момент круга: 0 наверху, 1 внизу
  function depth(t) {
    if (t < REST_MS) return 0;
    t -= REST_MS;
    if (t < DOWN_MS) return ease(t / DOWN_MS);
    t -= DOWN_MS;
    if (t < HOLD_MS) return 1;
    t -= HOLD_MS;
    return 1 - ease(t / UP_MS);
  }

  function draw(n) {
    var im = frames[n];
    if (!im) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(im, 0, 0, canvas.width, canvas.height);
    shown = n;
    root.classList.add('is-live');
  }

  function tick(ts) {
    raf = 0;
    if (paused || away) return;
    elapsed = (elapsed + Math.min(100, ts - last)) % CYCLE;
    last = ts;
    var d = depth(elapsed);
    var n = Math.round(d * LAST);
    if (n !== shown) draw(n);
    root.style.setProperty('--sq', d.toFixed(3));
    root.classList.toggle('is-note', d === 1);
    raf = window.requestAnimationFrame(tick);
  }

  function run() {
    if (!ready || paused || away || raf) return;
    last = window.performance.now();
    raf = window.requestAnimationFrame(tick);
  }

  function load(done) {
    var left = LAST + 1;
    var failed = false;
    function one(ok) {
      if (!ok) failed = true;
      left -= 1;
      if (left === 0 && !failed) done();
    }
    function fetchFrame(n, again) {
      var im = new Image();
      im.decoding = 'async';
      im.onload = function () { frames[n] = im; one(true); };
      im.onerror = function () {
        if (again) one(false);
        else window.setTimeout(function () { fetchFrame(n, true); }, 700);
      };
      im.src = 'f/' + ('0' + n).slice(-2) + '.webp?v=1' + (again ? '&r=1' : '');
    }
    for (var n = 0; n <= LAST; n++) fetchFrame(n, false);
  }

  // Прокрутка: слои едут с разной скоростью; за первым экраном движение стоит
  var queued = false;
  function onScroll() {
    queued = false;
    var y = Math.max(0, window.scrollY);
    var h = root.offsetHeight || 1;
    if (y <= h * 1.2) {
      title.style.transform = 'translate3d(0,' + (y * 0.3).toFixed(1) + 'px,0)';
      scene.style.transform = 'translate3d(0,' + (y * 0.14).toFixed(1) + 'px,0)';
    }
    setAway(document.hidden || y > h * 0.8);
  }

  function setAway(on) {
    if (on === away) return;
    away = on;
    if (!away) run();
  }

  function toggle() {
    if (!ready) return;
    paused = !paused;
    root.classList.toggle('is-paused', paused);
    if (!paused) run();
  }

  if (calm) {
    // Спокойный режим: фигура стоит, кадры движения не загружаются
    return;
  }

  window.addEventListener('scroll', function () {
    if (queued) return;
    queued = true;
    window.requestAnimationFrame(onScroll);
  }, { passive: true });

  document.addEventListener('visibilitychange', function () {
    setAway(document.hidden || window.scrollY > (root.offsetHeight || 1) * 0.8);
  });

  figure.addEventListener('click', toggle);
  figure.addEventListener('keydown', function (e) {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      toggle();
    }
  });

  var start = function () {
    load(function () {
      ready = true;
      draw(0);
      away = document.hidden || window.scrollY > (root.offsetHeight || 1) * 0.8;
      run();
    });
  };
  if (document.readyState === 'complete') start();
  else window.addEventListener('load', start);
})();
