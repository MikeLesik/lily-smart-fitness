/* ============================================
   PROGRAM — страница /programs/<slug>/: превью-плеер, живой первый экран и липкая полоса покупки.
   Превью-плеер (у программы с превью каждой тренировки карточки переключают, какое превью в нём).
   Плеер Cloudflare Stream ставится по подписанной ссылке GET /api/videos/<id>/playback.
   Браузеры Apple включают звук, только если нажали внутри самого плеера. Поэтому там плеер ставится сразу
   при загрузке страницы, под обложку, и выходит наверх, когда готов: первое же нажатие попадает в его кнопку.
   В остальных браузерах плеер ставится по нажатию на обложку и стартует сам (см. autoplayWorks).
   Тексты сообщений приходят в data-атрибутах (язык страницы).
   ============================================ */

(function () {
  'use strict';

  var box = document.querySelector('[data-preview]');
  if (!box) return;
  var msg = document.querySelector('[data-preview-msg]');
  var SDK_URL = 'https://embed.cloudflarestream.com/embed/sdk.latest.js';
  // Плеер не сообщил о загрузке за это время: открываем его всё равно, иначе наша кнопка закрывала бы рабочий плеер
  var READY_TIMEOUT_MS = 8000;
  // Подписанная ссылка плеера живёт два часа (PLAYBACK_TTL_SEC на сервере). Плеер, который простоял без запуска
  // полтора часа, ставим заново. Считаем по часам браузера от установки плеера: часы сервера тут не нужны
  var LINK_FRESH_MS = 90 * 60 * 1000;
  // Кнопка запуска на постере: копия нужна, чтобы вернуть её, когда включают превью другой тренировки
  var buttonHtml = '';
  var button = null;
  var label = null;
  var labelText = '';
  var state = 'idle'; // idle | loading (ждём ссылку или страницу плеера) | ready (плеер на месте)
  var asked = false; // зрительница нажала сама: показываем «Загружаем видео…» и сообщение, если не вышло
  var request = 0; // номер запроса: ответ для прежнего превью не должен поставить его плеер
  var early = !autoplayWorks(); // браузеры Apple: плеер ставим заранее, при загрузке страницы
  var mountedAt = 0; // когда поставлен плеер, который ещё не запускали (0: такого нет)
  var staleTimer = 0;
  var sdk = null;

  function bindButton() {
    button = box.querySelector('.prg-play');
    label = box.querySelector('.prg-play-label');
    labelText = label ? label.textContent : '';
    if (button) button.addEventListener('click', play);
  }

  function say(text) {
    if (!msg) return;
    msg.textContent = text || '';
    msg.hidden = !text;
  }

  function busy() {
    asked = true;
    box.classList.add('is-loading');
    if (button) button.setAttribute('aria-busy', 'true');
    if (label) label.textContent = box.getAttribute('data-msg-loading') || labelText;
    say('');
  }

  function reset(text) {
    state = 'idle';
    asked = false;
    box.classList.remove('is-loading');
    box.classList.remove('is-ready');
    if (button) button.removeAttribute('aria-busy');
    if (label) label.textContent = labelText;
    say(text);
  }

  /** Подготовка при загрузке страницы молчит: обложка с кнопкой на месте, нажатие попробует ещё раз. */
  function fail(attr) {
    reset(asked ? box.getAttribute(attr) : '');
  }

  /**
   * Запускает ли браузер видео сам после нажатия на обложку страницы (autoplay=true в адресе плеера).
   * Плеер Stream с autoplay показывает кружок загрузки, пока браузер не сообщит canplay, и только после отказа
   * в автозапуске рисует свою кнопку. Браузеры Apple (все на iPhone и iPad, Safari на Mac) видео со звуком
   * во фрейме с другого адреса сами не запускают, а iPhone до нажатия внутри плеера может его и не буферизовать:
   * кружок тогда висит вечно, кнопки нет (так было у Михаила на iPhone, 10.12.2026). Там автозапуск не просим,
   * а плеер ставим заранее: звук такой браузер включает только по нажатию внутри самого плеера. В остальных
   * браузерах нажатие на обложку страницы считается и для плеера, видео стартует само.
   */
  function autoplayWorks() {
    var ua = navigator.userAgent || '';
    if (/iP(hone|ad|od)/.test(ua)) return false;
    // iPad представляется компьютером Mac, выдаёт его только экран с касаниями
    if (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1) return false;
    // Safari на Mac: в строке есть Safari, но нет Chrome, Edge, Opera и Android
    if (/Safari\//.test(ua) && !/Chrom(e|ium)\/|Edg\/|OPR\/|Android/.test(ua)) return false;
    return true;
  }

  function withParams(url) {
    var poster = box.getAttribute('data-poster');
    var params = [];
    if (early) {
      // Кнопка плеера золотая, как кнопки сайта. Фон прозрачный: пока плеер рисует свою обложку, под ним видна наша
      params.push('primaryColor=' + encodeURIComponent('#C4A265'));
      params.push('letterboxColor=transparent');
    } else {
      params.push('autoplay=true');
    }
    if (poster) params.push('poster=' + encodeURIComponent(location.origin + poster));
    // Английская страница: английские субтитры включены сразу у превью, где они есть (data-captioned: id через пробел)
    var captioned = (box.getAttribute('data-captioned') || '').split(' ');
    if (document.documentElement.lang === 'en' && captioned.indexOf(box.getAttribute('data-preview')) !== -1) params.push('defaultTextTrack=en');
    return url + (url.indexOf('?') === -1 ? '?' : '&') + params.join('&');
  }

  function loadSdk() {
    if (window.Stream) return Promise.resolve(window.Stream);
    if (sdk) return sdk;
    sdk = new Promise(function (resolve) {
      var s = document.createElement('script');
      s.src = SDK_URL;
      s.onload = function () { resolve(window.Stream || null); };
      s.onerror = function () { resolve(null); };
      document.head.appendChild(s);
    });
    return sdk;
  }

  /**
   * Плеер, поставленный заранее, запускает сама зрительница его кнопкой: страница этого нажатия не видит.
   * Запуск превью считаем по событию плеера «видео пошло», один раз на плеер (пауза и снова пуск не в счёт).
   */
  function countPlay(iframe, id) {
    loadSdk().then(function (Stream) {
      if (!Stream || !iframe.isConnected) return;
      var counted = false;
      Stream(iframe).addEventListener('play', function () {
        if (counted || !iframe.isConnected) return;
        counted = true;
        // Видео идёт: этот плеер заново уже не ставим
        mountedAt = 0;
        clearTimeout(staleTimer);
        if (window.track) window.track('preview_play', { video_id: id });
      });
    });
  }

  /** Плеер под обложкой загрузился: убираем нашу кнопку, плеер выходит наверх, обложка остаётся под ним. */
  function ready(iframe) {
    state = 'ready';
    asked = false;
    box.classList.remove('is-loading');
    box.classList.add('is-ready');
    // Поднимаем плеер над обложкой здесь, а не правилом в файле стилей: скрипт и стили браузер получает порознь,
    // и со старыми стилями плеер остался бы под обложкой, его нельзя было бы нажать
    iframe.style.zIndex = '1';
    if (button) {
      var focused = document.activeElement === button;
      button.removeAttribute('aria-busy');
      if (label) label.textContent = labelText;
      if (button.parentNode) button.parentNode.removeChild(button);
      if (focused) {
        try { iframe.focus({ preventScroll: true }); } catch (err) { /* ignore */ }
      }
    }
    say('');
  }

  function mount(url, id, mine) {
    var iframe = document.createElement('iframe');
    iframe.src = withParams(url);
    iframe.title = box.getAttribute('data-frame-title') || '';
    iframe.allow = 'accelerometer; gyroscope; autoplay; encrypted-media; picture-in-picture; fullscreen';
    iframe.allowFullscreen = true;
    if (!early) {
      // Плеер встаёт на место обложки и стартует сам: запуск превью считаем сразу
      box.innerHTML = '';
      box.appendChild(iframe);
      if (window.track) window.track('preview_play', { video_id: id });
      box.classList.remove('is-loading');
      state = 'ready';
      try { iframe.focus({ preventScroll: true }); } catch (err) { /* ignore */ }
      return;
    }
    var timer = 0;
    function open() {
      clearTimeout(timer);
      if (mine !== request || state === 'ready') return;
      ready(iframe);
    }
    iframe.addEventListener('load', open);
    timer = setTimeout(open, READY_TIMEOUT_MS);
    // Первым в блоке: обложка и кнопка стоят в разметке позже и рисуются поверх, пока плеер не готов
    box.insertBefore(iframe, box.firstChild);
    mountedAt = Date.now();
    clearTimeout(staleTimer);
    staleTimer = setTimeout(function () {
      // Скрытую вкладку не трогаем: плеер обновится, когда она вернётся на экран
      if (document.visibilityState !== 'hidden') refresh();
    }, LINK_FRESH_MS);
    countPlay(iframe, id);
  }

  /** Берёт подписанную ссылку и ставит плеер. byUser: нажала зрительница, иначе это подготовка при загрузке страницы. */
  function load(byUser) {
    if (state === 'ready') return;
    if (byUser) busy();
    if (state === 'loading') return;
    state = 'loading';
    var mine = ++request;
    var id = box.getAttribute('data-preview');

    fetch('/api/videos/' + encodeURIComponent(id) + '/playback', { credentials: 'same-origin' })
      .then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (data) {
          if (mine !== request) return;
          if (!res.ok || !data || !data.url) {
            fail('data-msg-unavailable');
            return;
          }
          mount(data.url, id, mine);
        });
      }, function () {
        if (mine !== request) return;
        fail('data-msg-network');
      });
  }

  function play() {
    load(true);
  }

  /** Плеер стоит давно, и его не запускали: ссылка могла кончиться. Возвращаем обложку с кнопкой и ставим плеер заново. */
  function refresh() {
    if (!mountedAt || Date.now() - mountedAt < LINK_FRESH_MS) return;
    request++;
    mountedAt = 0;
    clearTimeout(staleTimer);
    var old = box.querySelector('iframe');
    if (old) box.removeChild(old);
    if (button && !button.isConnected) box.appendChild(button);
    reset('');
    load(false);
  }

  /** Кнопка «Превью» у карточки тренировки: ставит в плеер её превью и постер (обложку тренировки). */
  function choose(pick) {
    var id = pick.getAttribute('data-preview-pick');
    if (!id || id === box.getAttribute('data-preview')) return;
    request++;
    mountedAt = 0;
    clearTimeout(staleTimer);
    box.setAttribute('data-preview', id);
    box.setAttribute('data-poster', pick.getAttribute('data-poster') || '');
    box.setAttribute('data-frame-title', pick.getAttribute('data-frame-title') || '');
    var poster = pick.getAttribute('data-poster') || '';
    var small = pick.getAttribute('data-poster-small') || '';
    var img = document.createElement('img');
    img.className = 'prg-player-poster';
    img.alt = '';
    img.width = 540;
    img.height = 960;
    img.decoding = 'async';
    if (small) {
      img.src = small;
      img.srcset = small + ' 480w, ' + poster + ' 1080w';
      img.sizes = '(min-width: 768px) 20rem, 17.5rem';
    } else {
      img.src = poster;
    }
    box.innerHTML = '';
    box.appendChild(img);
    box.insertAdjacentHTML('beforeend', buttonHtml);
    bindButton();
    var chip = pick.getAttribute('data-play-chip');
    if (label && chip) label.textContent = labelText = chip;
    if (button && pick.getAttribute('data-play-aria')) button.setAttribute('aria-label', pick.getAttribute('data-play-aria'));
    reset('');
  }

  function scrollToPlayer() {
    var smooth = !(window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    try {
      box.scrollIntoView({ behavior: smooth ? 'smooth' : 'auto', block: 'center' });
    } catch (err) {
      box.scrollIntoView();
    }
  }

  var initial = box.querySelector('.prg-play');
  buttonHtml = initial ? initial.outerHTML : '';
  bindButton();

  if (early) {
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') refresh();
    });
    window.addEventListener('pageshow', function () { refresh(); });
    prepare();
  }

  /**
   * Плеер заранее (браузеры Apple). На странице с живым первым экраном плеер превью стоит ниже, у ленты тренировок:
   * ставим его, когда блок подходит к экрану, чтобы он не отнимал сеть у петли первого экрана в первые секунды.
   */
  function prepare() {
    if (!document.querySelector('[data-live]') || !('IntersectionObserver' in window)) {
      load(false);
      return;
    }
    var io = new IntersectionObserver(function (entries) {
      var near = false;
      entries.forEach(function (e) { if (e.isIntersecting) near = true; });
      if (!near) return;
      io.disconnect();
      load(false);
    }, { rootMargin: '800px 0px' });
    io.observe(box);
  }

  // «Смотреть превью» на первом экране и строка превью в «Что внутри»:
  // якорь прокручивает к плееру, видео начинает грузиться сразу.
  // Кнопка превью у карточки тренировки сначала ставит в плеер своё превью.
  document.addEventListener('click', function (e) {
    var link = e.target.closest && e.target.closest('[data-preview-play]');
    if (!link) return;
    if (link.hasAttribute('data-preview-pick')) {
      e.preventDefault();
      choose(link);
      scrollToPlayer();
    }
    play();
  });
})();

/* Живой первый экран (heroLive у программы, server/pages/program.ts: heroLiveSection), с 27.12.2026.
   Фоном идёт беззвучная петля настоящего упражнения: обычный video с autoplay muted loop playsinline, как на главной.
   Нажатие на золотую кнопку или по самому видео ставит в тот же video минуту с голосом Лили: звук, управление,
   без повтора. Плеер во фрейме тут не годится: браузеры Apple включают звук только по нажатию в том же документе,
   а video стоит прямо на странице, поэтому минута идёт с первого нажатия. Минута кончилась: поверх последнего кадра
   экран с «Купить». Кнопка закрытия возвращает петлю.
   Браузер петлю не запустил (режим энергосбережения iPhone, запрет автозапуска): остаётся кадр, кнопки работают.
   «Меньше движения» в системе и экономия трафика: петлю не запускаем сами.
   Статистика: hero_loop { state: playing | blocked | off } один раз на страницу; запуск минуты считается как
   preview_play с video_id «<slug>-minute», один раз. */
(function () {
  'use strict';

  var root = document.querySelector('[data-live]');
  if (!root) return;
  var video = root.querySelector('[data-live-video]');
  if (!video) return;
  var tap = root.querySelector('.prg-live-tap');
  var close = root.querySelector('[data-live-close]');
  var end = root.querySelector('[data-live-end]');
  var loopSrc = video.getAttribute('data-loop');
  var minuteSrc = video.getAttribute('data-minute');
  var id = root.getAttribute('data-live');
  // Сколько ждём, что браузер сам запустит петлю, прежде чем записать «не пошла»
  var LOOP_WAIT_MS = 4000;
  var mode = 'loop'; // loop | minute
  var reported = false;
  var counted = false;
  // Первый экран ушёл за край: петлю на паузу поставили мы сами, это не отказ браузера
  var away = false;

  var calm = Boolean(
    (window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches) ||
    (navigator.connection && navigator.connection.saveData)
  );

  function report(state) {
    if (reported) return;
    reported = true;
    if (window.track) window.track('hero_loop', { state: state });
  }

  function start() {
    var p;
    try { p = video.play(); } catch (err) { return null; }
    return p && p.catch ? p : null;
  }

  function show(el, on) {
    if (el) el.hidden = !on;
  }

  video.addEventListener('playing', function () {
    if (mode === 'loop') report('playing');
  });

  video.addEventListener('ended', function () {
    if (mode !== 'minute') return;
    root.classList.add('is-ended');
    video.controls = false;
    show(end, true);
  });

  if (calm) {
    video.removeAttribute('autoplay');
    try { video.pause(); } catch (err) { /* ignore */ }
    report('off');
  } else {
    // Атрибут autoplay браузер мог и не исполнить: просим ещё раз. Отказ значит, что остаётся кадр
    var first = start();
    if (first) first.catch(function () { report('blocked'); });
    setTimeout(function () {
      if (mode === 'loop' && video.paused && !away) report('blocked');
    }, LOOP_WAIT_MS);
    // Петля за краем экрана никому не видна: ставим на паузу, вернулась на экран: идёт дальше.
    // Минуту со звуком не трогаем: её слушают и листая страницу
    if ('IntersectionObserver' in window) {
      new IntersectionObserver(function (entries) {
        away = !entries[entries.length - 1].isIntersecting;
        if (mode !== 'loop') return;
        if (away) {
          try { video.pause(); } catch (err) { /* ignore */ }
        } else if (video.paused) {
          var p = start();
          if (p) p.catch(function () { /* ignore */ });
        }
      }).observe(video);
    }
  }

  /** Английская страница: английские субтитры минуты (видео на русском). */
  function addCaptions() {
    var url = video.getAttribute('data-captions');
    if (!url || video.querySelector('track')) return;
    var t = document.createElement('track');
    t.setAttribute('kind', 'subtitles');
    t.setAttribute('srclang', 'en');
    t.setAttribute('label', 'English');
    t.setAttribute('src', url);
    t.setAttribute('default', '');
    video.appendChild(t);
    // Дорожку, добавленную скриптом, браузер сам включает не всегда
    try { if (t.track) t.track.mode = 'showing'; } catch (err) { /* ignore */ }
  }

  function removeCaptions() {
    var t = video.querySelector('track');
    if (t) video.removeChild(t);
  }

  function playMinute() {
    if (!minuteSrc) return;
    mode = 'minute';
    root.classList.add('is-playing');
    root.classList.remove('is-ended');
    show(end, false);
    show(tap, false);
    show(close, true);
    video.loop = false;
    video.removeAttribute('loop');
    video.muted = false;
    video.removeAttribute('muted');
    video.controls = true;
    // Адрес у самого video главнее вложенного source с петлёй
    video.setAttribute('src', minuteSrc);
    addCaptions();
    try { video.load(); } catch (err) { /* ignore */ }
    var p = start();
    // Отказ: у видео остаётся своя кнопка запуска
    if (p) p.catch(function () { /* ignore */ });
    if (!counted) {
      counted = true;
      if (window.track) window.track('preview_play', { video_id: id });
    }
  }

  function backToLoop() {
    mode = 'loop';
    root.classList.remove('is-playing');
    root.classList.remove('is-ended');
    show(end, false);
    show(close, false);
    show(tap, true);
    removeCaptions();
    video.controls = false;
    video.muted = true;
    video.setAttribute('muted', '');
    video.loop = true;
    video.setAttribute('loop', '');
    video.setAttribute('src', loopSrc);
    try { video.load(); } catch (err) { /* ignore */ }
    if (calm || away) return;
    var p = start();
    if (p) p.catch(function () { /* ignore */ });
  }

  root.addEventListener('click', function (e) {
    if (!e.target.closest) return;
    if (e.target.closest('[data-live-close]')) backToLoop();
    else if (e.target.closest('[data-live-try], [data-live-again]')) playMinute();
  });

  // Вернулись кнопкой «Назад» со страницы оплаты: страница из кеша, петля в нём стоит на паузе
  window.addEventListener('pageshow', function (e) {
    if (!e.persisted || mode !== 'loop' || calm) return;
    var p = start();
    if (p) p.catch(function () { /* ignore */ });
  });
})();

/* Липкая полоса «Купить» на телефоне: видна, только когда на экране нет
   ни главной кнопки вверху, ни блока покупки внизу. Ширину ≥ 768 px прячет CSS. */
(function () {
  'use strict';

  var bar = document.querySelector('[data-sticky-buy]');
  if (!bar) return;
  var targets = document.querySelectorAll('[data-buy-main]');
  if (!targets.length || !('IntersectionObserver' in window)) return;

  var visible = new Map();
  function update() {
    var any = false;
    visible.forEach(function (v) { if (v) any = true; });
    bar.classList.toggle('is-shown', !any);
  }

  var io = new IntersectionObserver(function (entries) {
    entries.forEach(function (e) { visible.set(e.target, e.isIntersecting); });
    update();
  });
  Array.prototype.forEach.call(targets, function (el) {
    visible.set(el, true);
    io.observe(el);
  });
})();
