/* Пример /lab/astra/: Лиля из кадров поверх нарисованной сцены.
   Видео здесь нет: 75 картинок рисуются на canvas, поэтому движение идёт
   и там, где телефон сам видео не запускает (режим энергосбережения).

   Порядок: страница открывается сразу готовой картинкой (нижняя точка наклона,
   кадр 38). Когда кадры загрузились, Лиля делает одно повторение и возвращается
   в ту же позу, появляется подпись мышцы. Прокрутка поднимает её из наклона. */
(function () {
  'use strict';

  var root = document.querySelector('[data-lv]');
  if (!root) return;

  var canvas = root.querySelector('canvas');
  var ctx = canvas.getContext('2d');
  var figure = root.querySelector('[data-figure]');
  var title = root.querySelector('[data-title]');
  var scene = root.querySelector('[data-scene]');

  var TOTAL = 75;        // кадров в одном повторении
  var HOLD = 38;         // нижняя точка наклона
  var REP_MS = 3200;     // длительность повторения
  var frames = [];
  var ready = false;
  var state = 'poster';  // poster → rep → hold ⇄ scroll
  var shown = 0;

  var calm = window.matchMedia('(prefers-reduced-motion: reduce)').matches ||
    !!(navigator.connection && navigator.connection.saveData);

  // Повторение: из нижней точки вверх и снова вниз, в ту же позу
  var order = [];
  var i;
  for (i = HOLD; i <= TOTAL; i++) order.push(i);
  for (i = 1; i <= HOLD; i++) order.push(i);

  function src(n) {
    return '../scroll/f3/' + ('00' + n).slice(-3) + '.webp';
  }

  function usable(n) {
    var im = frames[n];
    return !!(im && im.complete && im.naturalWidth);
  }

  // Кадр не загрузился: берём ближайший соседний, а не прыгаем в другую позу
  function nearest(n) {
    for (var d = 0; d <= 8; d++) {
      if (n - d >= 1 && usable(n - d)) return n - d;
      if (n + d <= TOTAL && usable(n + d)) return n + d;
    }
    return 0;
  }

  function draw(n) {
    n = nearest(n);
    if (!n) return false;
    if (n === shown) return true;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(frames[n], 0, 0, canvas.width, canvas.height);
    shown = n;
    return true;
  }

  function note(on) {
    root.classList.toggle('is-note', on);
  }

  function live() {
    if (!shown) draw(HOLD);
    if (shown) root.classList.add('is-live');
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
      im.onload = function () {
        frames[n] = im;
        one();
      };
      im.onerror = function () {
        // одна повторная попытка, дальше обходимся соседним кадром
        if (again) one();
        else window.setTimeout(function () { fetchFrame(n, true); }, 700);
      };
      im.src = src(n) + (again ? '?r=1' : '');
      if (!frames[n]) frames[n] = im;
    }
    for (var n = 1; n <= TOTAL; n++) fetchFrame(n, false);
  }

  function playRep() {
    if (!ready || state === 'rep') return;
    if (window.scrollY > 4 || document.hidden) return;
    state = 'rep';
    note(false);
    live();
    var t0 = null;
    function tick(ts) {
      if (state !== 'rep') return;
      if (t0 === null) t0 = ts;
      var t = Math.min(1, (ts - t0) / REP_MS);
      draw(order[Math.round(t * (order.length - 1))]);
      if (t < 1) {
        window.requestAnimationFrame(tick);
      } else {
        state = 'hold';
        note(true);
      }
    }
    window.requestAnimationFrame(tick);
  }

  // Прокрутка: слои едут с разной скоростью, Лиля поднимается из наклона
  var queued = false;
  function onScroll() {
    queued = false;
    var y = Math.max(0, window.scrollY);
    var h = root.offsetHeight || 1;
    if (y > h * 1.2) return;

    title.style.transform = 'translate3d(0,' + (y * 0.3).toFixed(1) + 'px,0)';
    scene.style.transform = 'translate3d(0,' + (y * 0.14).toFixed(1) + 'px,0)';

    if (!ready) return;
    if (y <= 2) {
      if (state === 'scroll') {
        state = 'hold';
        draw(HOLD);
        note(true);
      }
      return;
    }
    state = 'scroll';
    live();
    var p = Math.min(1, y / (h * 0.62));
    draw(HOLD + Math.round(p * (TOTAL - HOLD)));
    note(p < 0.06);
  }

  function queue() {
    if (queued) return;
    queued = true;
    window.requestAnimationFrame(onScroll);
  }

  if (calm) {
    // Спокойный режим: готовая картинка с подписью, без движения и без загрузки кадров
    note(true);
  } else {
    window.addEventListener('scroll', queue, { passive: true });
    var start = function () {
      load(function () {
        ready = true;
        if (window.scrollY > 4) {
          onScroll();
        } else if (document.hidden) {
          note(true);
        } else {
          playRep();
        }
      });
    };
    if (document.readyState === 'complete') start();
    else window.addEventListener('load', start);

    // Подпись не ждёт кадров дольше четырёх секунд
    window.setTimeout(function () {
      if (state === 'poster' && window.scrollY <= 4) note(true);
    }, 4000);

    figure.addEventListener('click', function () {
      if (state === 'hold' || state === 'poster') playRep();
    });

    document.addEventListener('visibilitychange', function () {
      if (!document.hidden && ready && state === 'poster') playRep();
    });
  }

  // Минута с голосом: обычное видео, включается только по нажатию
  var minute = document.querySelector('[data-minute]');
  var video = minute && minute.querySelector('video');
  var tryBtn = root.querySelector('[data-try]');
  var closeBtn = minute && minute.querySelector('[data-close]');

  function openMinute() {
    if (state === 'rep') state = 'hold';
    minute.hidden = false;
    document.documentElement.classList.add('lv-lock');
    if (!video.getAttribute('src')) video.setAttribute('src', video.getAttribute('data-src'));
    var p = video.play();
    if (p && p.catch) p.catch(function () {});
  }

  function closeMinute() {
    video.pause();
    minute.hidden = true;
    document.documentElement.classList.remove('lv-lock');
    draw(HOLD);
    note(window.scrollY <= 2);
  }

  if (minute && video && tryBtn && closeBtn) {
    tryBtn.addEventListener('click', openMinute);
    closeBtn.addEventListener('click', closeMinute);
    video.addEventListener('ended', closeMinute);
    document.addEventListener('keydown', function (e) {
      if (e.key === 'Escape' && !minute.hidden) closeMinute();
    });
  }
})();
