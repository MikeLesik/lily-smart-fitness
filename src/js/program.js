/* ============================================
   PROGRAM — страница /programs/<slug>/: превью-плеер и липкая полоса покупки.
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
    load(false);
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
