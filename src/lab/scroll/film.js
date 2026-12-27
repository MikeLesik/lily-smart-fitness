/* Пример «страница оживает от прокрутки» (27.12.2026), страница /lab/scroll/.
   Прокрутка = время: 79 кадров одного повтора Лили рисуются на холсте по положению страницы,
   тексты сменяются, тёмная панель поднимается и уходит. Без чужих библиотек. */
(function () {
  'use strict';

  var film = document.querySelector('[data-film]');
  if (!film || !window.requestAnimationFrame) return;

  var stage = film.querySelector('.film-stage');
  var figure = film.querySelector('.film-figure');
  var canvas = film.querySelector('canvas');
  var ctx = canvas.getContext && canvas.getContext('2d');
  if (!ctx) return;

  var night = film.querySelector('.film-night');
  var bar = film.querySelector('[data-bar]');
  var hint = film.querySelector('[data-hint]');
  var head = document.querySelector('[data-film-head]');
  var scenes = Array.prototype.slice.call(film.querySelectorAll('[data-scene]'));
  var steps = Array.prototype.slice.call(film.querySelectorAll('[data-step]'));

  var FRAMES = 75;
  var MOVE = [0.05, 0.93];                 // на каком отрезке прокрутки идёт движение
  /* Окна сцен в долях прокрутки: появление от..до, уход от..до */
  var WINDOWS = [
    [-1, -1, 0.11, 0.17],
    [0.18, 0.24, 0.40, 0.46],
    [0.52, 0.58, 0.68, 0.73],
    [0.80, 0.86, 2, 2]
  ];
  var STEP_AT = [0.22, 0.265, 0.31, 0.355]; // когда загорается каждая строка списка
  var NIGHT_IN = [0.44, 0.54];              // тёмная панель поднимается снизу
  var NIGHT_OUT = [0.74, 0.81];             // и уходит вверх
  var SHIFT = 22;                           // на сколько пикселей текст сдвигается при смене

  var reduce = !!(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);

  function clamp01(v) { return v < 0 ? 0 : v > 1 ? 1 : v; }
  function ramp(p, a, b) { return clamp01((p - a) / (b - a)); }
  function ease(t) { return t * t * (3 - 2 * t); }

  /* ---------- Кадры ---------- */
  var images = new Array(FRAMES);
  var loaded = new Array(FRAMES);
  var drawn = -1;

  function url(i) { return 'f2/' + ('00' + (i + 1)).slice(-3) + '.webp'; }

  function nearest(i) {
    if (loaded[i]) return i;
    for (var d = 1; d < FRAMES; d++) {
      if (i - d >= 0 && loaded[i - d]) return i - d;
      if (i + d < FRAMES && loaded[i + d]) return i + d;
    }
    return -1;
  }

  function draw(i) {
    var k = nearest(i);
    if (k < 0 || k === drawn) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(images[k], 0, 0, canvas.width, canvas.height);
    drawn = k;
    film.classList.add('is-live');
  }

  var queue = [];
  var active = 0;
  function pump() {
    while (active < 4 && queue.length) {
      (function (i) {
        var img = new Image();
        active++;
        img.onload = function () {
          images[i] = img; loaded[i] = true; active--;
          if (i === wanted || drawn < 0 || !loaded[wanted]) { drawn = -1; draw(wanted); }
          pump();
        };
        img.onerror = function () { active--; pump(); };
        img.src = url(i);
      })(queue.shift());
    }
  }

  /* ---------- Кадр страницы ---------- */
  var wanted = 0;

  function render(p) {
    wanted = Math.round(ramp(p, MOVE[0], MOVE[1]) * (FRAMES - 1));
    draw(wanted);

    for (var s = 0; s < scenes.length; s++) {
      var w = WINDOWS[s];
      var a = w[0] < 0 ? 1 : ease(ramp(p, w[0], w[1]));
      var b = ease(ramp(p, w[2], w[3]));
      var o = Math.min(a, 1 - b);
      var y = (1 - a) * SHIFT - b * SHIFT;
      scenes[s].style.opacity = o.toFixed(3);
      scenes[s].style.transform = 'translate3d(0,' + y.toFixed(1) + 'px,0)';
      scenes[s].classList.toggle('is-on', o > 0.5);
    }

    for (var k = 0; k < steps.length; k++) steps[k].classList.toggle('is-lit', p >= STEP_AT[k]);

    var ny = 100 - ease(ramp(p, NIGHT_IN[0], NIGHT_IN[1])) * 100 - ease(ramp(p, NIGHT_OUT[0], NIGHT_OUT[1])) * 100;
    night.style.transform = 'translate3d(0,' + ny.toFixed(2) + '%,0)';
    if (head) head.classList.toggle('is-night', ny <= 7 && ny >= -93);

    /* Лёгкий наезд, пока она в нижней точке */
    figure.style.setProperty('--zoom', (1 + 0.1 * Math.sin(Math.PI * ramp(p, 0.2, 0.92))).toFixed(4));

    if (bar) bar.style.transform = 'scaleX(' + p.toFixed(4) + ')';
    if (hint) hint.style.opacity = (1 - ramp(p, 0.01, 0.05)).toFixed(3);
  }

  /* ---------- Прокрутка ---------- */
  var target = 0;
  var current = 0;
  var running = false;

  function measure() {
    var span = film.offsetHeight - stage.offsetHeight;
    target = span > 0 ? clamp01(-film.getBoundingClientRect().top / span) : 0;
  }

  function tick() {
    measure();
    current += (target - current) * (reduce ? 1 : 0.16);
    if (Math.abs(target - current) < 0.0004) current = target;
    render(current);
    if (current !== target) window.requestAnimationFrame(tick);
    else running = false;
  }

  function kick() {
    if (running) return;
    running = true;
    window.requestAnimationFrame(tick);
  }

  document.documentElement.classList.add('film-on');

  for (var i = 0; i < FRAMES; i++) queue.push(i);
  pump();

  measure();
  current = target;
  render(current);

  window.addEventListener('scroll', kick, { passive: true });
  window.addEventListener('resize', kick);
  window.addEventListener('orientationchange', kick);

  /* Для проверки без прокрутки: lilyFilm.show(0.5) рисует середину */
  window.lilyFilm = { show: function (p) { render(clamp01(p)); }, frames: function () { return loaded.filter(Boolean).length; } };
})();
