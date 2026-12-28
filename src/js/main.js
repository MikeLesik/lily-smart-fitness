/* ============================================
   MAIN JS: главная lily.coach (RU и EN)
   Шапка при прокрутке, мобильное меню, FAQ, появление блоков,
   липкая кнопка, плавные якоря, счётчики, ленты со scroll-snap,
   обёртка аналитики window.track, витрина программ из /api/catalog
   ============================================ */

(function () {
  'use strict';

  var html = document.documentElement;
  var locale = (html.lang || 'ru').toLowerCase().indexOf('en') === 0 ? 'en' : 'ru';
  var prefix = locale === 'en' ? '/en' : '';

  /* -----------------------------------------
     1. Шапка: фон после 80 px прокрутки
     ----------------------------------------- */
  var nav = document.querySelector('.nav');
  var hero = document.querySelector('.hero');

  function handleNavScroll() {
    if (!nav) return;
    nav.classList.toggle('scrolled', window.scrollY > 80);
  }

  /* -----------------------------------------
     2. Мобильное меню: aria-expanded, Esc, фокус
     ----------------------------------------- */
  var burger = document.querySelector('.burger');
  var overlay = document.querySelector('.mobile-overlay');

  function setMobileMenu(isOpen, opts) {
    if (!burger || !overlay) return;
    // Закрытие: фокус из меню возвращается на бургер, пункты меню становятся невидимыми
    var returnFocus = !isOpen && overlay.contains(document.activeElement);
    burger.classList.toggle('open', isOpen);
    overlay.classList.toggle('open', isOpen);
    if (nav) nav.classList.toggle('menu-open', isOpen);
    burger.setAttribute('aria-expanded', String(isOpen));
    overlay.setAttribute('aria-hidden', String(!isOpen));
    document.body.style.overflow = isOpen ? 'hidden' : '';
    handleStickyCta();
    if (returnFocus) burger.focus();
    if (isOpen && opts && opts.focusFirst) {
      // Оверлей становится видимым с переходом: фокус чуть позже
      setTimeout(function () {
        var first = overlay.querySelector('a');
        if (first) first.focus();
      }, 60);
    }
  }

  function closeMobileMenu() {
    setMobileMenu(false);
  }

  if (burger) {
    burger.addEventListener('click', function (e) {
      // С клавиатуры (detail === 0) фокус сразу на первый пункт
      setMobileMenu(!burger.classList.contains('open'), { focusFirst: e.detail === 0 });
    });
  }

  if (overlay) {
    overlay.querySelectorAll('a').forEach(function (link) {
      link.addEventListener('click', closeMobileMenu);
    });
  }

  document.addEventListener('keydown', function (e) {
    if (!burger || !overlay || !burger.classList.contains('open')) return;
    if (e.key === 'Escape') {
      closeMobileMenu();
      burger.focus();
      return;
    }
    // Пока меню открыто, Tab и Shift+Tab ходят по кругу: бургер (он же «закрыть») и пункты меню.
    // Страница под меню фокус не получает.
    if (e.key !== 'Tab' || e.ctrlKey || e.metaKey) return;
    var items = [burger].concat(Array.prototype.slice.call(overlay.querySelectorAll('a[href]')));
    var i = items.indexOf(document.activeElement);
    var next = e.shiftKey
      ? (i <= 0 ? items.length - 1 : i - 1)
      : (i === -1 ? 1 : (i + 1) % items.length);
    e.preventDefault();
    (items[next] || burger).focus();
  });

  // Меню только для телефона: при переходе на десктоп закрываем
  window.addEventListener('resize', function () {
    if (window.innerWidth >= 1024 && burger && burger.classList.contains('open')) closeMobileMenu();
  }, { passive: true });

  /* -----------------------------------------
     3. FAQ: открыт один вопрос
     ----------------------------------------- */
  var faqItems = document.querySelectorAll('.faq-item');

  faqItems.forEach(function (item) {
    var question = item.querySelector('.faq-question');
    if (!question) return;

    question.addEventListener('click', function () {
      var isActive = item.classList.contains('active');
      faqItems.forEach(function (other) {
        other.classList.remove('active');
        var btn = other.querySelector('.faq-question');
        if (btn) btn.setAttribute('aria-expanded', 'false');
      });
      if (!isActive) {
        item.classList.add('active');
        question.setAttribute('aria-expanded', 'true');
      }
    });
  });

  /* -----------------------------------------
     4. Появление блоков (IntersectionObserver)
     ----------------------------------------- */
  var revealObserver = null;

  if ('IntersectionObserver' in window) {
    revealObserver = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          entry.target.classList.add('visible');
          revealObserver.unobserve(entry.target);
        }
      });
    }, { threshold: 0.12, rootMargin: '0px 0px -40px 0px' });
  }

  function observeReveal(root) {
    (root || document).querySelectorAll('.reveal:not(.visible)').forEach(function (el) {
      if (revealObserver) revealObserver.observe(el);
      else el.classList.add('visible');
    });
  }

  observeReveal();

  /* -----------------------------------------
     5. Липкая кнопка (телефон): после первого экрана,
        прячется, пока открыто меню
     ----------------------------------------- */
  var stickyCta = document.querySelector('.sticky-cta');
  // Блоки со своей главной кнопкой (data-sticky-off: программы, бесплатный урок, сопровождение). Пока такой блок
  // стоит под панелью, она прячется: иначе закрывает «Купить» на карточке и кнопку тарифа (разбор главной 28.12.2026).
  var stickyOff = document.querySelectorAll('[data-sticky-off]');

  function ownButtonUnderPanel() {
    var line = window.innerHeight - 32; // середина панели, её высота 64 px
    for (var i = 0; i < stickyOff.length; i++) {
      var box = stickyOff[i].getBoundingClientRect();
      if (box.top < line && box.bottom > line) return true;
    }
    return false;
  }

  function handleStickyCta() {
    if (!stickyCta || !hero) return;
    var heroBottom = hero.offsetTop + hero.offsetHeight;
    var isMenuOpen = burger && burger.classList.contains('open');
    var past = window.scrollY > heroBottom - 80 && !isMenuOpen;
    // is-parked: панель убрана ради кнопки блока; кнопка чата при этом остаётся маленькой (css/chat.css)
    var parked = past && ownButtonUnderPanel();
    var isVisible = past && !parked;
    stickyCta.classList.toggle('visible', isVisible);
    stickyCta.classList.toggle('is-parked', parked);
    stickyCta.setAttribute('aria-hidden', String(!isVisible));
    stickyCta.inert = !isVisible;
  }

  /* -----------------------------------------
     6. Плавная прокрутка к якорям с учётом шапки
     ----------------------------------------- */
  document.addEventListener('click', function (e) {
    var link = e.target.closest && e.target.closest('a[href^="#"]');
    if (!link) return;
    var targetId = link.getAttribute('href');
    if (targetId === '#') {
      e.preventDefault();
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    var target = document.getElementById(targetId.slice(1));
    if (!target) return;
    e.preventDefault();
    var navHeight = nav ? nav.offsetHeight : 0;
    var top = target.getBoundingClientRect().top + window.pageYOffset - navHeight;
    window.scrollTo({ top: Math.max(0, top), behavior: 'smooth' });
    if (history.replaceState) history.replaceState(null, '', targetId);
  });

  /* -----------------------------------------
     7. Счётчики (5+, 360+)
     ----------------------------------------- */
  var countEls = document.querySelectorAll('.count-up');
  var reduceMotion = window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  function animateCount(el) {
    var target = parseInt(el.getAttribute('data-target'), 10);
    var duration = 1600;
    var start = null;

    function step(timestamp) {
      if (!start) start = timestamp;
      var progress = Math.min((timestamp - start) / duration, 1);
      var eased = 1 - Math.pow(1 - progress, 3);
      el.textContent = Math.floor(eased * target);
      if (progress < 1) requestAnimationFrame(step);
      else el.textContent = target;
    }

    requestAnimationFrame(step);
  }

  if ('IntersectionObserver' in window && countEls.length && !reduceMotion) {
    var countObserver = new IntersectionObserver(function (entries) {
      entries.forEach(function (entry) {
        if (entry.isIntersecting) {
          animateCount(entry.target);
          countObserver.unobserve(entry.target);
        }
      });
    }, { threshold: 0.5 });

    countEls.forEach(function (el) {
      // Без JS и до прокрутки в разметке стоит итоговое число
      el.textContent = '0';
      countObserver.observe(el);
    });
  }

  /* -----------------------------------------
     8. Ленты: мягкий край справа, пока есть что листать
     ----------------------------------------- */
  var peekUpdaters = [];

  document.querySelectorAll('.scroll-peek').forEach(function (wrapper) {
    var scroller = wrapper.querySelector('.horizontal-scroll');
    if (!scroller) return;

    function updatePeek() {
      var hasOverflow = scroller.scrollWidth > scroller.clientWidth + 1;
      var atEnd = scroller.scrollLeft + scroller.clientWidth >= scroller.scrollWidth - 5;
      wrapper.classList.toggle('has-overflow', hasOverflow && !atEnd);
      wrapper.classList.toggle('scrolled-end', atEnd);
    }

    scroller.addEventListener('scroll', updatePeek, { passive: true });
    peekUpdaters.push(updatePeek);
    updatePeek();
  });

  /* -----------------------------------------
     8б. Лента тарифов открывается на «Интеграции» (карточка «Популярное»)
     Михаил 28.12.2026: «по умолчанию сделай эту программу». Порядок карточек прежний, «Старт» остаётся слева.
     Где тарифы стоят сеткой или «Интеграция» и так целиком на экране (планшет), ничего не двигаем.
     ----------------------------------------- */
  (function () {
    var list = document.querySelector('.pricing-list');
    var featured = list && list.querySelector('.pricing-card--featured');
    if (!featured || list.scrollWidth <= list.clientWidth + 1) return;
    var card = featured.getBoundingClientRect();
    var view = list.getBoundingClientRect();
    if (card.left >= view.left && card.right <= view.right) return;
    var pad = parseFloat(window.getComputedStyle(list).paddingLeft) || 0;
    list.scrollLeft += card.left - view.left - pad;
  })();

  /* -----------------------------------------
     8a. Длинный текст (отзывы, история в «Обо мне»): свёрнут, кнопка раскрывает целиком
     -----------------------------------------
     Кнопка [data-more] управляет текстом из aria-controls. Число строк задаёт CSS
     (--clamp-lines). Текст, который длиннее всего на одну строку, виден полностью.
     Без JS кнопка скрыта, а текст виден целиком.
  */
  var clampFitters = [];

  document.querySelectorAll('button[data-more][aria-controls]').forEach(function (more) {
    var text = document.getElementById(more.getAttribute('aria-controls'));
    if (!text) return;

    function fitText() {
      if (more.getAttribute('aria-expanded') === 'true') return;
      text.classList.remove('is-clamped');
      var style = getComputedStyle(text);
      var lineHeight = parseFloat(style.lineHeight);
      var maxLines = (parseInt(style.getPropertyValue('--clamp-lines'), 10) || 6) + 1;
      var isLong = lineHeight > 0 && Math.round(text.scrollHeight / lineHeight) > maxLines;
      text.classList.toggle('is-clamped', isLong);
      more.hidden = !isLong;
    }

    more.addEventListener('click', function () {
      var open = more.getAttribute('aria-expanded') !== 'true';
      more.setAttribute('aria-expanded', String(open));
      text.classList.toggle('is-clamped', !open);
      more.textContent = open ? more.getAttribute('data-less') : more.getAttribute('data-more');
    });

    clampFitters.push(fitText);
    fitText();
  });

  // Высота строк меняется, когда догружается шрифт
  if (clampFitters.length && document.fonts && document.fonts.ready) {
    document.fonts.ready.then(function () {
      clampFitters.forEach(function (fn) { fn(); });
    });
  }

  window.addEventListener('resize', function () {
    peekUpdaters.forEach(function (fn) { fn(); });
    clampFitters.forEach(function (fn) { fn(); });
  }, { passive: true });

  /* -----------------------------------------
     9. Аналитика: обёртка
     -----------------------------------------
     Если подключат PostHog/Метрику, переопределить window.track.
     Пока пишем в dataLayer (если есть) и console.debug.
  */
  if (typeof window.track !== 'function') {
    window.track = function (event, payload) {
      try {
        if (Array.isArray(window.dataLayer)) {
          window.dataLayer.push(Object.assign({ event: event }, payload || {}));
        }
        if (window.console && console.debug) {
          console.debug('[track]', event, payload || {});
        }
      } catch (e) {
        /* no-op */
      }
    };
  }

  // Делегированный клик по элементам с data-analytics
  document.addEventListener('click', function (e) {
    var el = e.target.closest && e.target.closest('[data-analytics]');
    if (!el) return;
    var payload = {};
    Array.prototype.forEach.call(el.attributes, function (attr) {
      if (attr.name.indexOf('data-analytics-') === 0) {
        payload[attr.name.replace('data-analytics-', '')] = attr.value;
      }
    });
    window.track(el.getAttribute('data-analytics'), payload);
  });

  /* -----------------------------------------
     10. Программы: карточки из /api/catalog
     -----------------------------------------
     Контейнер: <div class="programs-list" data-programs data-locale="ru|en">.
     Бесплатная категория здесь не продаётся (у неё свой блок #free).
     «Купить» с data-buy открывает покупку (js/buy.js).
     comingSoon из каталога (видео ещё нет): вместо «Купить» тихая надпись «Скоро»,
     в #free вместо «Получить урок» ссылка на Telegram-канал.
     Цена «от» в первом экране и липкой кнопке: [data-min-price].
     Каталог не пришёл (8 секунд на ответ, одна повторная попытка): в контейнере одна кнопка
     «Смотреть программы» на /programs/, цены остаются теми, что в разметке.
  */
  var CHANNEL = 'https://t.me/Lily_Smart_Fitness';
  var T = {
    ru: {
      buy: 'Купить',
      soon: 'Скоро',
      wait: 'сообщить о старте',
      freeSoon: 'Урок скоро появится.',
      freeChannel: 'Следить в Telegram-канале',
      seePrograms: 'Смотреть программы',
      bundleMeta: function (n) { return n + ' ' + plural(n, ['программа', 'программы', 'программ']) + ' и все новые'; },
      bundleSubtitle: function (sum) { return 'Одна оплата вместо ' + sum; },
      meta: function (n, min) { return n + ' ' + plural(n, ['тренировка', 'тренировки', 'тренировок']) + ' · ' + min + ' мин'; },
      count: function (n) { return n + ' ' + plural(n, ['тренировка', 'тренировки', 'тренировок']); },
      access: function (d) { return 'доступ ' + d + ' ' + plural(d, ['день', 'дня', 'дней']); },
      months: function (m) { return 'доступ ' + m + ' ' + plural(m, ['месяц', 'месяца', 'месяцев']); },
      // программа с датой конца доступа (accessUntil в каталоге, «2027-01-31»): «доступ до 31 января»
      until: function (date) { return 'доступ до ' + this.dayMonth(date); },
      // объявленное повышение цены (priceRise в /api/catalog): «до 10 января» рядом с ценой
      priceUntil: function (date) { return 'до ' + this.dayMonth(date); },
      priceFrom: function (date) { return 'с ' + this.dayMonth(date); },
      dayMonth: function (date) {
        var p = date.split('-');
        return Number(p[2]) + ' ' +
          ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'][Number(p[1]) - 1];
      }
    },
    en: {
      buy: 'Buy',
      soon: 'Coming soon',
      wait: 'tell me when it opens',
      freeSoon: 'The lesson is coming soon.',
      freeChannel: 'Follow on Telegram',
      seePrograms: 'See the programs',
      bundleMeta: function (n) { return n + ' ' + (n === 1 ? 'program' : 'programs') + ' and all new ones'; },
      bundleSubtitle: function (sum) { return 'One payment instead of ' + sum; },
      meta: function (n, min) { return n + ' ' + (n === 1 ? 'workout' : 'workouts') + ' · ' + min + ' min'; },
      count: function (n) { return n + ' ' + (n === 1 ? 'workout' : 'workouts'); },
      access: function (d) { return d + ' ' + (d === 1 ? 'day' : 'days') + ' of access'; },
      months: function (m) { return m + ' ' + (m === 1 ? 'month' : 'months') + ' of access'; },
      until: function (date) { return 'access until ' + this.dayMonth(date); },
      // в карточке месяц коротко («until 10 Jan»): с полным срок не помещается рядом с кнопкой на телефоне
      priceUntil: function (date) { return 'until ' + this.dayMonth(date).replace(/^(\d+ [A-Za-z]{3})[a-z]*$/, '$1'); },
      priceFrom: function (date) { return 'from ' + this.dayMonth(date); },
      dayMonth: function (date) {
        var p = date.split('-');
        return Number(p[2]) + ' ' +
          ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][Number(p[1]) - 1];
      }
    }
  }[locale];

  function escapeHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  /** Следующий день: «2027-01-10» → «2027-01-11». */
  function nextDay(date) {
    var p = date.split('-');
    return new Date(Date.UTC(Number(p[0]), Number(p[1]) - 1, Number(p[2]) + 1)).toISOString().slice(0, 10);
  }

  function formatPrice(p) {
    if (!p) return '';
    var v = p.amount / 100;
    var sym = { eur: '€', usd: '$' }[(p.currency || '').toLowerCase()];
    var num = v % 1 === 0 ? String(v) : v.toFixed(2);
    return sym ? sym + num : num + ' ' + String(p.currency || '').toUpperCase();
  }

  function plural(n, forms) {
    var m10 = n % 10, m100 = n % 100;
    if (m10 === 1 && m100 !== 11) return forms[0];
    if (m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20)) return forms[1];
    return forms[2];
  }

  function L(o) {
    return o ? (o[locale] || o.ru || '') : '';
  }

  function coverHtml(cover) {
    if (!cover) return '';
    var webp = /\.jpe?g$/i.test(cover) ? cover.replace(/\.jpe?g$/i, '.webp') : '';
    return '<div class="program-card-cover"><picture>' +
      (webp ? '<source srcset="' + escapeHtml(webp) + '" type="image/webp">' : '') +
      '<img src="' + escapeHtml(cover) + '" alt="" width="480" height="600" loading="lazy" decoding="async">' +
      '</picture></div>';
  }

  function programCard(item, opts) {
    var title = L(item.title);
    var price = formatPrice(item.price);
    var href = opts.href;
    var meta, subtitle, term = '';

    if (opts.bundle) {
      meta = T.bundleMeta(opts.count);
      subtitle = opts.sum ? T.bundleSubtitle(opts.sum) : '';
    } else {
      var mains = (item.videos || []).filter(function (v) { return !v.preview && !v.warmup && !v.intro; });
      var seconds = mains.reduce(function (s, v) { return s + (v.durationSec || 0); }, 0);
      // «Скоро»: строки «0 тренировок» нет, «Скоро» стоит внизу на месте кнопки, срок доступа под ним.
      // Продаётся: срок доступа в мете после состава.
      // Программа выходит частями (rolling): пишем только число тренировок, минут всей программы ещё нет
      var pending = item.rolling && mains.some(function (v) { return v.ready === false; });
      meta = item.comingSoon ? '' : pending ? T.count(mains.length) : T.meta(mains.length, Math.max(1, Math.round(seconds / 60)));
      // Срок: дата конца доступа (accessUntil) сильнее срока в днях
      term = item.accessUntil ? T.until(item.accessUntil) : item.accessMonths ? T.months(item.accessMonths) : item.accessDays ? T.access(item.accessDays) : '';
      if (term && meta) meta += ' · ' + term;
      // «Скоро» у программы: срок доступа наверху, а внизу ссылка к листу ожидания (форма #wait на странице программы)
      if (item.comingSoon) meta = term;
      subtitle = L(item.subtitle);
    }

    var action = item.comingSoon && !opts.bundle
      ? '<a class="program-card-soon program-card-wait" href="' + escapeHtml(href) + '#wait"' +
          // доступ к программе уже есть: buy.js поставит здесь «Открыть» (кнопкой, как у купленной)
          ' data-wait="' + escapeHtml(item.slug) + '" data-wait-title="' + escapeHtml(title) + '"' +
          ' data-owned-class="btn-primary program-card-buy"' +
          ' aria-label="' + escapeHtml(T.soon + ': ' + title + ', ' + T.wait) + '">' + escapeHtml(T.soon) +
          '<span class="program-card-term">' + escapeHtml(T.wait) + '</span>' +
        '</a>'
      : item.comingSoon
      ? '<span class="program-card-soon">' + escapeHtml(T.soon) +
          (term ? '<span class="program-card-term">' + escapeHtml(term) + '</span>' : '') +
        '</span>'
      : '<a class="btn-primary program-card-buy" href="' + escapeHtml(href) + '"' +
          ' data-buy="' + escapeHtml(item.slug) + '"' +
          ' data-buy-title="' + escapeHtml(title) + '"' +
          ' data-buy-price="' + escapeHtml(price) + '"' +
          ' data-analytics="course_buy_click" data-analytics-slug="' + escapeHtml(item.slug) + '"' +
          ' aria-label="' + escapeHtml(T.buy + ': ' + title + ', ' + price) + '">' +
          T.buy +
        '</a>';

    return '' +
      '<article class="program-card">' +
        coverHtml(item.cover) +
        '<div class="program-card-body">' +
          (meta ? '<p class="program-card-meta">' + escapeHtml(meta) + '</p>' : '') +
          '<h3 class="program-card-title"><a class="program-card-link" href="' + escapeHtml(href) + '">' + escapeHtml(title) + '</a></h3>' +
          (subtitle ? '<p class="program-card-subtitle">' + escapeHtml(subtitle) + '</p>' : '') +
          '<div class="program-card-footer">' +
            // Объявленное повышение цены: «€69 до 10 января» (у программы «Скоро» не пишем, купить её нельзя)
            // у объявленной программы цены ещё нет: строки с ценой нет, в подвале карточки только «Скоро»
            (!price ? '' : '<span class="program-card-price">' + escapeHtml(price) +
              (item.priceRise && !item.comingSoon && !opts.bundle
                // зачёркнута цена после срока (это цена, которая будет: подсказка «с 11 января €89»), рядом срок
                ? ' <s class="program-card-was" title="' + escapeHtml(T.priceFrom(nextDay(item.priceRise.until)) + ' ' + formatPrice(item.priceRise.price)) + '">' +
                    escapeHtml(formatPrice(item.priceRise.price)) + '</s>' +
                  ' <span class="program-card-term">' + escapeHtml(T.priceUntil(item.priceRise.until)) + '</span>'
                : '') +
            '</span>') +
            action +
          '</div>' +
        '</div>' +
      '</article>';
  }

  /** #free: урока ещё нет (comingSoon) → вместо «Оставь email…» и кнопки строка «скоро» и ссылка на канал. */
  function renderFreeSoon(cat) {
    var free = (cat.categories || []).filter(function (c) { return c.free; })[0];
    if (!free || !free.comingSoon) return;
    document.querySelectorAll('[data-free-offer]').forEach(function (el) { el.textContent = T.freeSoon; });
    document.querySelectorAll('.free-cta').forEach(function (btn) {
      var link = document.createElement('a');
      link.className = 'text-link free-channel';
      link.href = CHANNEL;
      link.target = '_blank';
      link.rel = 'noopener';
      link.textContent = T.freeChannel;
      btn.replaceWith(link);
    });
  }

  function renderCatalog(cat) {
    renderFreeSoon(cat);
    // Объявленная программа (comingSoon без цены): карточка «Скоро» с листом ожидания, в цену «от» и в сумму не идёт
    var paid = (cat.categories || []).filter(function (c) { return !c.free && (c.price || c.comingSoon); });
    if (!paid.length) return;
    var priced = paid.filter(function (c) { return c.price; });

    // Цена «от»: самая низкая цена программы, которую сейчас можно купить; купить нечего, значит самая низкая из всех
    var onSale = priced.filter(function (c) { return !c.comingSoon; });
    var min = (onSale.length ? onSale : priced).reduce(function (m, c) { return !m || c.price.amount < m.amount ? c.price : m; }, null);
    // цены нет ни у одной программы: в разметке остаётся запасное значение
    if (min) document.querySelectorAll('[data-min-price]').forEach(function (el) { el.textContent = formatPrice(min); });

    var sumAmount = priced.reduce(function (s, c) { return s + c.price.amount; }, 0);
    var sum = priced.length ? formatPrice({ amount: sumAmount, currency: priced[0].price.currency }) : '';

    var cards = paid.map(function (c) {
      return programCard(c, { href: prefix + '/programs/' + encodeURIComponent(c.slug) + '/' });
    });

    if (priced.length > 1) {
      (cat.bundles || []).forEach(function (b) {
        if (!b.price) return;
        cards.push(programCard(b, {
          bundle: true,
          count: priced.length,
          sum: sumAmount > b.price.amount ? sum : '',
          href: prefix + '/programs/'
        }));
      });
    }

    document.querySelectorAll('[data-programs]').forEach(function (list) {
      list.innerHTML = cards.join('');
    });
    // Программа одна: ссылка «Все программы» ведёт к той же единственной карточке, прячем её
    document.querySelectorAll('.programs-all').forEach(function (a) { a.hidden = paid.length < 2; });
    peekUpdaters.forEach(function (fn) { fn(); });
  }

  /** Каталог не пришёл: вместо карточек одна кнопка на страницу программ (её рисует сервер).
      Цены [data-min-price] и блок #free не трогаем: в разметке остаются запасные значения. */
  function renderCatalogFallback() {
    document.querySelectorAll('[data-programs]').forEach(function (list) {
      if (list.children.length) return;
      var link = document.createElement('a');
      link.className = 'btn-primary programs-fallback';
      link.href = prefix + '/programs/';
      link.textContent = T.seePrograms;
      list.appendChild(link);
    });
    // Под кнопкой не нужна вторая ссылка туда же
    document.querySelectorAll('.programs-all').forEach(function (a) { a.hidden = true; });
    peekUpdaters.forEach(function (fn) { fn(); });
  }

  /** GET /api/catalog с пределом по времени. Каталог или null (нет сети, ошибка сервера, не уложились в срок). */
  function fetchCatalog(ms) {
    return new Promise(function (resolve) {
      var ctrl = window.AbortController ? new AbortController() : null;
      var settled = false;
      function done(cat) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(cat || null);
      }
      var timer = setTimeout(function () {
        done(null);
        if (ctrl) ctrl.abort();
      }, ms);
      fetch('/api/catalog', { headers: { Accept: 'application/json' }, signal: ctrl ? ctrl.signal : undefined })
        .then(function (r) { return r.ok ? r.json() : null; })
        .then(done, function () { done(null); });
    });
  }

  /** 8 секунд на ответ и одна повторная попытка. */
  function loadCatalog(retries) {
    return fetchCatalog(8000).then(function (cat) {
      return cat || !retries ? cat : loadCatalog(retries - 1);
    });
  }

  if (document.querySelector('[data-programs], [data-min-price], .free-cta') && window.fetch) {
    loadCatalog(1).then(function (cat) {
      if (!cat) return renderCatalogFallback();
      try {
        renderCatalog(cat);
      } catch (e) {
        renderCatalogFallback();
      }
    });
  }

  /* -----------------------------------------
     Прокрутка
     ----------------------------------------- */
  window.addEventListener('scroll', function () {
    handleNavScroll();
    handleStickyCta();
  }, { passive: true });

  handleNavScroll();
  handleStickyCta();

})();
