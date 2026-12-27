/* Проба /lab/avatar/: нарисованная копия поворачивается вокруг своей оси.
   Восемь видов по кругу (0, 45, … 315 градусов) рисуются на canvas.

   Порядок: страница открывается видом спереди. Когда виды загрузились, фигура
   делает один оборот и останавливается в три четверти со спины, появляется
   подпись мышцы. Дальше её поворачивают пальцем, мышью или прокруткой. */
(function () {
  'use strict';

  var root = document.querySelector('[data-av]');
  if (!root) return;

  var canvas = root.querySelector('canvas');
  var ctx = canvas.getContext('2d');
  var figure = root.querySelector('[data-figure]');
  var title = root.querySelector('[data-title]');
  var scene = root.querySelector('[data-scene]');

  var TOTAL = 8;         // видов по кругу
  var HOLD = 4;          // три четверти со спины: здесь подпись мышцы
  var STEP_MS = 230;     // один шаг оборота
  var FADE_MS = 130;     // переход между соседними видами
  var DRAG_PX = 26;      // сдвиг пальца на один вид

  var frames = [];
  var ready = false;
  var state = 'poster';  // poster → spin → hold ⇄ drag / scroll
  var cur = 1;           // вид на экране
  var from = 0;          // вид, из которого идёт переход
  var t0 = 0;
  var raf = 0;
  var timer = 0;

  var calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
    !!(navigator.connection && navigator.connection.saveData);

  function wrap(n) {
    return ((n - 1) % TOTAL + TOTAL) % TOTAL + 1;
  }

  function usable(n) {
    var im = frames[n];
    return !!(im && im.complete && im.naturalWidth);
  }

  function paint(ts) {
    raf = 0;
    if (!usable(cur)) return;
    var k = from && usable(from) ? Math.min(1, (ts - t0) / FADE_MS) : 1;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    if (k < 1) {
      // первая половина: новый вид проступает поверх старого, вторая: старый уходит
      ctx.globalAlpha = k < 0.5 ? 1 : 2 - 2 * k;
      ctx.drawImage(frames[from], 0, 0, canvas.width, canvas.height);
      ctx.globalAlpha = k < 0.5 ? 2 * k : 1;
    }
    ctx.drawImage(frames[cur], 0, 0, canvas.width, canvas.height);
    ctx.globalAlpha = 1;
    root.classList.add('is-live');
    if (k < 1) raf = window.requestAnimationFrame(paint);
    else from = 0;
  }

  function show(n, instant) {
    n = wrap(n);
    if (n === cur && root.classList.contains('is-live')) return;
    from = instant ? 0 : cur;
    cur = n;
    t0 = window.performance.now();
    if (!raf) raf = window.requestAnimationFrame(paint);
  }

  function note(on) {
    root.classList.toggle('is-note', on && cur === HOLD);
  }

  function load(done) {
    var left = TOTAL;
    function one() {
      left -= 1;
      if (left === 0) done();
    }
    function fetchFrame(n, again) {
      var im = new Image();
      im.decoding = 'async';
      im.onload = function () { frames[n] = im; one(); };
      im.onerror = function () {
        if (again) one();
        else window.setTimeout(function () { fetchFrame(n, true); }, 700);
      };
      im.src = 'f/' + ('0' + n).slice(-2) + '.webp?v=11' + (again ? '&r=1' : '');
    }
    for (var n = 1; n <= TOTAL; n++) fetchFrame(n, false);
  }

  // Один оборот и ещё три шага до вида, где видна мышца
  function spin() {
    if (!ready || state === 'spin') return;
    if (window.scrollY > 4 || document.hidden) return;
    state = 'spin';
    note(false);
    var left = ((HOLD - cur) % TOTAL + TOTAL) % TOTAL + TOTAL;
    (function next() {
      if (state !== 'spin') return;
      if (left === 0) {
        state = 'hold';
        note(true);
        return;
      }
      left -= 1;
      show(cur + 1);
      timer = window.setTimeout(next, STEP_MS);
    })();
  }

  function stopSpin() {
    window.clearTimeout(timer);
    if (state === 'spin') state = 'hold';
  }

  // Прокрутка: слои едут с разной скоростью, фигура делает оборот за экран
  var queued = false;
  var scrollBase = HOLD;
  function onScroll() {
    queued = false;
    var y = Math.max(0, window.scrollY);
    var h = root.offsetHeight || 1;
    if (y > h * 1.2) return;

    title.style.transform = 'translate3d(0,' + (y * 0.3).toFixed(1) + 'px,0)';
    scene.style.transform = 'translate3d(0,' + (y * 0.14).toFixed(1) + 'px,0)';

    if (!ready || state === 'drag') return;
    if (y <= 2) {
      if (state === 'scroll') {
        state = 'hold';
        show(scrollBase);
        note(true);
      }
      return;
    }
    if (state !== 'scroll') {
      stopSpin();
      scrollBase = cur;
      state = 'scroll';
      note(false);
    }
    var p = Math.min(1, y / (h * 0.62));
    show(scrollBase + Math.round(p * TOTAL));
  }

  function queue() {
    if (queued) return;
    queued = true;
    window.requestAnimationFrame(onScroll);
  }

  // Палец или мышь: сдвиг в сторону поворачивает фигуру
  var dragX = null;
  var dragBase = 1;
  var moved = false;

  function down(e) {
    if (!ready || (e.button !== undefined && e.button > 0)) return;
    stopSpin();
    dragX = e.clientX;
    dragBase = cur;
    moved = false;
  }

  function move(e) {
    if (dragX === null) return;
    var steps = Math.round((e.clientX - dragX) / DRAG_PX);
    if (!moved && steps === 0) return;
    if (!moved) {
      moved = true;
      state = 'drag';
      note(false);
      root.classList.add('is-touched');
      figure.classList.add('is-drag');
      if (figure.setPointerCapture && e.pointerId !== undefined) {
        try { figure.setPointerCapture(e.pointerId); } catch (err) { /* не страшно */ }
      }
    }
    show(dragBase - steps);
  }

  function up() {
    if (dragX === null) return;
    dragX = null;
    figure.classList.remove('is-drag');
    if (moved) {
      state = 'hold';
      note(true);
    } else if (state === 'hold' || state === 'poster') {
      spin();
    }
  }

  if (calm) {
    // Спокойный режим: один вид спереди, без движения и без загрузки остальных
    return;
  }

  window.addEventListener('scroll', queue, { passive: true });
  figure.addEventListener('pointerdown', down);
  figure.addEventListener('pointermove', move);
  figure.addEventListener('pointerup', up);
  figure.addEventListener('pointercancel', up);

  var start = function () {
    load(function () {
      ready = true;
      show(1, true);
      if (window.scrollY > 4) onScroll();
      else if (!document.hidden) window.setTimeout(spin, 500);
    });
  };
  if (document.readyState === 'complete') start();
  else window.addEventListener('load', start);

  document.addEventListener('visibilitychange', function () {
    if (!document.hidden && ready && state === 'poster') spin();
  });
})();
