/* ============================================
   BUY — покупка программы через Stripe.
   Любой элемент с data-buy="<scope>" открывает окно покупки:
   сверху программа (обложка, название, состав, цена), ниже оплата.
   Карта: POST /api/checkout → { url } → страница оплаты Stripe
   (гостья перед этим вводит email).
   Кошельки (Apple Pay, Google Pay): кнопка прямо в окне,
   без перехода на страницу Stripe. Работают, когда сервер отдаёт
   в /api/catalog публичный ключ Stripe (wallet.key) и браузер
   покупательницы умеет кошелёк; иначе в окне только оплата картой.
   Купленная программа: вместо «Купить» ссылка «Открыть» в кабинет.
   Тексты: черновик до согласования с Лилей.
   ============================================ */

(function () {
  'use strict';

  var lang = (document.documentElement.lang || 'ru').toLowerCase().indexOf('en') === 0 ? 'en' : 'ru';
  var T = {
    ru: {
      titleShort: 'Покупка программы',
      email: 'Email',
      emailHint: 'На эту почту откроется доступ и придёт письмо со входом в кабинет.',
      pay: 'Перейти к оплате',
      payCard: 'Оплатить картой',
      sending: 'Открываем оплату…',
      total: 'К оплате',
      // «Доступ 2 месяца» и сумма без этих слов читались как подписка
      once: 'Одна оплата, без подписки',
      note: 'Доступ откроется сразу после оплаты.',
      // Разбор 28.12.2026: в окне не было сказано, кто принимает оплату, и не было выхода «спросить»
      secure: 'Оплату принимает Stripe: карта, Apple Pay, Google Pay.',
      ask: 'Вопрос перед оплатой',
      askUrl: 'https://t.me/LilyLesik?text=%D0%9F%D1%80%D0%B8%D0%B2%D0%B5%D1%82%2C%20%D0%9B%D0%B8%D0%BB%D1%8F%21%20%D0%A3%20%D0%BC%D0%B5%D0%BD%D1%8F%20%D0%B2%D0%BE%D0%BF%D1%80%D0%BE%D1%81.',
      // Гостья платит кошельком без ввода email: говорим, на какую почту придёт доступ
      noteWallet: {
        apple: 'Доступ откроется сразу после оплаты, на почту из Apple Pay.',
        google: 'Доступ откроется сразу после оплаты, на почту из Google Pay.',
        both: 'Доступ откроется сразу после оплаты, на почту из Apple Pay или Google Pay.'
      },
      count: function (n) { return n + ' ' + plural(n, ['тренировка', 'тренировки', 'тренировок']); },
      access: function (d) { return 'доступ ' + d + ' ' + plural(d, ['день', 'дня', 'дней']); },
      months: function (m) { return 'доступ ' + m + ' ' + plural(m, ['месяц', 'месяца', 'месяцев']); },
      until: function (date) {
        var p = date.split('-');
        return 'доступ до ' + Number(p[2]) + ' ' +
          ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'][Number(p[1]) - 1];
      },
      close: 'Закрыть',
      account: 'Открыть кабинет',
      navAccount: 'Кабинет',
      open: 'Открыть',
      ownedTitle: 'Программа уже в твоём кабинете',
      errors: {
        invalid_email: 'Проверь email: кажется, в нём опечатка.',
        empty_email: 'Введи email: на него придёт доступ.',
        already_owned: 'Эта программа уже есть в твоём кабинете.',
        rate_limited: 'Слишком много попыток. Попробуй через час.',
        payments_unavailable: 'Оплата временно недоступна. Напиши Лиле в Telegram: @LilyLesik.',
        stripe_error: 'Не получилось открыть оплату. Попробуй ещё раз через минуту.',
        wallet_failed: 'Оплата не прошла. Попробуй ещё раз или оплати картой.',
        invalid_scope: 'Эта программа сейчас не продаётся.',
        coming_soon: 'Программа скоро появится.',
        network: 'Нет связи. Проверь интернет и попробуй ещё раз.'
      }
    },
    en: {
      titleShort: 'Buy a program',
      email: 'Email',
      emailHint: 'Your access is linked to this email. We will send a sign-in link there.',
      pay: 'Continue to payment',
      payCard: 'Pay by card',
      sending: 'Opening payment…',
      total: 'Total',
      once: 'One payment, no subscription',
      note: 'Access opens right after payment.',
      secure: 'Payment is handled by Stripe: card, Apple Pay, Google Pay.',
      ask: 'Ask before you pay',
      askUrl: 'https://t.me/LilyLesik?text=Hi%20Lily%21%20I%20have%20a%20question.',
      noteWallet: {
        apple: 'Access opens right after payment, on the email from Apple Pay.',
        google: 'Access opens right after payment, on the email from Google Pay.',
        both: 'Access opens right after payment, on the email from Apple Pay or Google Pay.'
      },
      count: function (n) { return n + ' ' + (n === 1 ? 'workout' : 'workouts'); },
      access: function (d) { return d + ' ' + (d === 1 ? 'day' : 'days') + ' of access'; },
      months: function (m) { return m + ' ' + (m === 1 ? 'month' : 'months') + ' of access'; },
      until: function (date) {
        var p = date.split('-');
        return 'access until ' + Number(p[2]) + ' ' +
          ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'][Number(p[1]) - 1];
      },
      close: 'Close',
      account: 'Open my account',
      navAccount: 'Account',
      open: 'Open',
      ownedTitle: 'This program is in your account',
      errors: {
        invalid_email: 'Please check your email address.',
        empty_email: 'Enter your email: access will open for it.',
        already_owned: 'This program is already in your account.',
        rate_limited: 'Too many attempts. Please try again in an hour.',
        payments_unavailable: 'Payment is temporarily unavailable. Message Lily on Telegram: @LilyLesik.',
        stripe_error: 'Could not open the payment page. Please try again in a minute.',
        wallet_failed: 'The payment did not go through. Please try again or pay by card.',
        invalid_scope: 'This program is not on sale right now.',
        coming_soon: 'This program is coming soon.',
        network: 'No connection. Check your internet and try again.'
      }
    }
  }[lang];

  /* ---------- UTM: первое касание (этап 6 расширит) ---------- */
  var UTM_KEY = 'lily_utm';
  function storage() { try { return window.localStorage; } catch (e) { return null; } }
  (function captureUtm() {
    var q = new URLSearchParams(location.search);
    var utm = {};
    ['utm_source', 'utm_medium', 'utm_campaign'].forEach(function (k) { if (q.get(k)) utm[k] = q.get(k).slice(0, 100); });
    var s = storage();
    if (Object.keys(utm).length && s && !s.getItem(UTM_KEY)) {
      try { s.setItem(UTM_KEY, JSON.stringify(utm)); } catch (e) { /* ignore */ }
    }
  })();
  function utm() {
    var s = storage();
    try { return JSON.parse((s && s.getItem(UTM_KEY)) || '{}'); } catch (e) { return {}; }
  }

  /* ---------- helpers ---------- */
  function plural(n, forms) {
    var m10 = n % 10, m100 = n % 100;
    if (m10 === 1 && m100 !== 11) return forms[0];
    if (m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20)) return forms[1];
    return forms[2];
  }

  function formatPrice(p) {
    if (!p) return '';
    var v = p.amount / 100;
    var num = v % 1 === 0 ? String(v) : v.toFixed(2).replace('.', lang === 'en' ? '.' : ',');
    var sym = { eur: '€', usd: '$' }[(p.currency || '').toLowerCase()];
    return sym ? sym + num : num + ' ' + (p.currency || '').toUpperCase();
  }

  var CHECKOUT_TIMEOUT_MS = 15000;
  var INFO_TIMEOUT_MS = 8000;

  /** Секунды от запуска скрипта, с десятыми: отметки времени для подготовки кошелька. */
  var T0 = Date.now();
  function sinceStart() { return Math.round((Date.now() - T0) / 100) / 10; }

  /**
   * fetch + JSON с пределом по времени. Всегда отвечает { ok, data } и никогда не отклоняется:
   * нет сети → data.error = 'network'; не уложились в срок → 'timeout' (запрос обрывается).
   */
  function request(url, opts, ms) {
    return new Promise(function (resolve) {
      var ctrl = window.AbortController ? new AbortController() : null;
      var settled = false;
      function done(result) {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        resolve(result);
      }
      var timer = setTimeout(function () {
        done({ ok: false, data: { error: 'timeout' } });
        if (ctrl) ctrl.abort();
      }, ms);
      if (ctrl) opts.signal = ctrl.signal;
      fetch(url, opts).then(function (res) {
        return res.json().catch(function () { return {}; }).then(function (data) {
          done({ ok: res.ok, data: data });
        });
      }).catch(function () {
        done({ ok: false, data: { error: 'network' } });
      });
    });
  }

  var mePromise = null;
  var meValue = null; // ответ /api/me, когда он пришёл: по нему «Купить» купленной программы сразу ведёт в кабинет
  function getMe() {
    if (!mePromise) {
      mePromise = request('/api/me', { credentials: 'same-origin' }, INFO_TIMEOUT_MS)
        .then(function (res) {
          meValue = res.ok ? res.data : { user: null };
          return meValue;
        });
    }
    return mePromise;
  }

  /* ---------- уже куплено: вместо «Купить» ведём в кабинет ---------- */
  /** У вошедшей есть действующий доступ к программе (право на неё или на все программы). */
  function isOwned(me, scope) {
    var list = (me && me.user && me.entitlements) || [];
    return list.some(function (e) { return e.scope === scope || e.scope === 'all'; });
  }

  /** Кабинет, сразу на странице программы. */
  function accountUrl(scope) {
    return (lang === 'en' ? '/en' : '') + '/account/' + (scope && scope !== 'all' ? '#/c/' + encodeURIComponent(scope) : '');
  }

  /** Кнопки «Купить» купленных программ становятся ссылкой «Открыть» в кабинет: купленное заново не предлагаем. */
  function markOwned(me) {
    document.querySelectorAll('[data-buy]').forEach(function (el) {
      var scope = el.getAttribute('data-buy');
      if (!isOwned(me, scope)) return;
      var title = el.getAttribute('data-buy-title');
      el.removeAttribute('data-buy');
      el.removeAttribute('data-analytics'); // это уже не нажатие «Купить»
      el.setAttribute('data-owned', scope);
      el.setAttribute('href', accountUrl(scope));
      el.textContent = T.open;
      if (el.hasAttribute('aria-label')) el.setAttribute('aria-label', T.open + (title ? ': ' + title : ''));
    });
  }

  /**
   * Программа «Скоро» (продажа закрыта), а у вошедшей доступ к ней уже есть (купила раньше или выдан вручную):
   * вместо «Скоро» и листа ожидания ссылка «Открыть» в кабинет. [data-wait] это «Скоро» на карточке
   * (класс ссылки в data-owned-class), form[data-waitlist] это лист ожидания на странице программы.
   */
  function openLink(scope, className, title) {
    var a = document.createElement('a');
    a.className = className;
    a.href = accountUrl(scope);
    a.setAttribute('data-owned', scope);
    a.textContent = T.open;
    if (title) a.setAttribute('aria-label', T.open + ': ' + title);
    return a;
  }

  function markOwnedSoon(me) {
    document.querySelectorAll('[data-wait]').forEach(function (el) {
      var scope = el.getAttribute('data-wait');
      if (!isOwned(me, scope)) return;
      el.replaceWith(openLink(scope, el.getAttribute('data-owned-class') || 'btn-primary', el.getAttribute('data-wait-title')));
    });
    document.querySelectorAll('form[data-waitlist]').forEach(function (form) {
      var scope = form.getAttribute('data-waitlist');
      if (!isOwned(me, scope)) return;
      var box = form.parentNode;
      var heading = box && box.querySelector('h2');
      if (heading) heading.textContent = T.ownedTitle;
      // «Открыть» первой в ряду кнопок под формой («Написать Лиле», «Задать вопрос»), с тем же отступом между ними
      var actions = box && box.querySelector('.prg-actions');
      var link = openLink(scope, 'btn-primary', '');
      if (actions) {
        actions.insertBefore(link, actions.firstChild);
        form.remove();
      } else {
        form.replaceWith(link);
      }
    });
  }

  /** Карточки программ и кабинет рисуются после загрузки страницы: следим за новыми кнопками «Купить». */
  function watchOwned(me) {
    if (!me || !me.user || !(me.entitlements || []).length) return;
    markOwned(me);
    markOwnedSoon(me);
    if (window.MutationObserver && document.body) {
      new MutationObserver(function () { markOwned(me); markOwnedSoon(me); }).observe(document.body, { childList: true, subtree: true });
    }
  }

  var catalogPromise = null;
  var catValue; // ответ /api/catalog, когда он пришёл: undefined = ещё ждём, null = каталог не пришёл
  /** Ответ /api/catalog (один запрос на страницу) или null, если каталог не пришёл. */
  function getCatalog() {
    if (!catalogPromise) {
      catalogPromise = request('/api/catalog', {}, INFO_TIMEOUT_MS)
        .then(function (res) {
          catValue = res.ok ? res.data : null;
          return catValue;
        });
    }
    return catalogPromise;
  }

  /**
   * Программа по scope из каталога: название, цена, обложка, строки «8 тренировок» и «Доступ до 31 января»
   * (meta) и «скоро» (comingSoon: видео ещё нет).
   */
  function infoOf(cat, scope) {
    if (!cat) return {};
    var item = (cat.categories || []).concat(cat.bundles || []).find(function (c) { return c.slug === scope; });
    if (!item) return {};
    // Тренировки без превью, разминки и вступления: тот же счёт, что на карточке программы
    var mains = (item.videos || []).filter(function (v) { return !v.preview && !v.warmup && !v.intro; });
    // Срок: дата конца доступа (accessUntil) сильнее срока в днях
    var term = item.accessUntil ? T.until(item.accessUntil) : item.accessMonths ? T.months(item.accessMonths) : item.accessDays ? T.access(item.accessDays) : '';
    return {
      title: item.title[lang] || item.title.ru,
      price: formatPrice(item.price),
      comingSoon: !!item.comingSoon,
      cover: item.cover || '',
      meta: [mains.length ? T.count(mains.length) : '', term ? term.charAt(0).toUpperCase() + term.slice(1) : ''].filter(Boolean)
    };
  }

  /**
   * Сессия оплаты. Ответа нет 15 секунд: data.error = 'timeout', в окне общий текст stripe_error.
   * ui 'wallet': сессия для кнопок кошельков, в ответе clientSecret вместо url; ждём её не дольше ms.
   */
  function checkout(scope, email, ui, ms) {
    return request('/api/checkout', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ scope: scope, email: email || undefined, utm: utm(), locale: lang, ui: ui || undefined })
    }, ms || CHECKOUT_TIMEOUT_MS);
  }

  /* ---------- один запрос покупки на страницу ---------- */
  // Занято: от нажатия «Купить» до окна с email или ухода в Stripe, и пока окно ждёт ответа.
  // Второе нажатие в это время ничего не делает, иначе в Stripe появятся две сессии оплаты.
  var pending = false;
  var trigger = null; // кнопка [data-buy], с которой начали

  // Кнопки покупки это ссылки, атрибута disabled у них нет: aria-disabled и aria-busy.
  function markTrigger(on) {
    if (!trigger) return;
    if (on) {
      trigger.setAttribute('aria-busy', 'true');
      trigger.setAttribute('aria-disabled', 'true');
    } else {
      trigger.removeAttribute('aria-busy');
      trigger.removeAttribute('aria-disabled');
    }
  }

  function lock(el) {
    pending = true;
    trigger = el || null;
    markTrigger(true);
  }

  function unlock() {
    pending = false;
    markTrigger(false);
    trigger = null;
  }

  /* ---------- кошельки: Apple Pay и Google Pay в окне покупки ---------- */
  // Кнопки рисует Stripe (Express Checkout Element) поверх сессии оплаты, которую создаёт наш сервер (ui: 'wallet').
  // После оплаты Stripe.js сам ведёт на /api/checkout/complete, туда же, куда возвращает страница оплаты Stripe.
  // Адрес Stripe.js и версия API на сервере (WALLET_API_VERSION в server/stripe.ts) из одного выпуска Stripe: меняются вместе.
  // Кнопку готовим заранее, сразу после загрузки страницы с «Купить» (см. warm): Stripe.js весит треть мегабайта,
  // сессия создаётся около секунды, и после нажатия покупательница ждала бы кнопку 2–3 секунды.
  // На страницах без «Купить» Stripe.js не загружается.
  var STRIPE_JS = 'https://js.stripe.com/endive/stripe.js';
  var STRIPE_JS_TIMEOUT_MS = 8000;
  // Сколько кошелёк может готовиться при открытом окне (Stripe.js, сессия, ответ Stripe, есть ли кнопки).
  // Дольше: считаем, что его нет, и оставляем оплату картой.
  var WALLET_DEADLINE_MS = 8000;
  // Заранее, пока окно закрыто, ждать можно дольше: на медленной связи кошелёк успеет к нажатию, а не оборвётся на полпути
  var WALLET_EARLY_DEADLINE_MS = 30000;
  // Готовый кошелёк живёт на странице полчаса (сессия оплаты Stripe живёт не меньше), потом создаётся заново.
  var WALLET_TTL_MS = 30 * 60 * 1000;
  // Stripe ответил, что кошельков в этом браузере нет: до конца вкладки больше не спрашиваем.
  var WALLET_NONE_KEY = 'lily_wallet_none';
  // Ошибки сервера, которые покупательница должна увидеть сама; остальные значат только «кошелька нет».
  var WALLET_SHOWN_ERRORS = { already_owned: 1, coming_soon: 1, invalid_scope: 1 };
  // Сессия оплаты кошелька живёт во вкладке 25 минут: на следующей странице сайта новая не создаётся
  var WALLET_SECRET_KEY = 'lily_wallet_cs';
  var WALLET_SECRET_TTL_MS = 25 * 60 * 1000;

  function tabStorage() { try { return window.sessionStorage; } catch (e) { return null; } }

  /** Чья сессия: вошедшая (её id) или гостья. После входа или выхода сессия нужна новая: в ней другая почта. */
  function secretOwner() { return (meValue && meValue.user && meValue.user.id) || 'guest'; }

  function readSecrets() {
    var store = tabStorage();
    try { return JSON.parse((store && store.getItem(WALLET_SECRET_KEY)) || '{}') || {}; } catch (e) { return {}; }
  }

  function writeSecrets(map) {
    var store = tabStorage();
    try { if (store) store.setItem(WALLET_SECRET_KEY, JSON.stringify(map)); } catch (e) { /* ignore */ }
  }

  /** Сессия кошелька этой программы, созданная в этой вкладке не больше 25 минут назад, или null. */
  function cachedSecret(scope) {
    var e = readSecrets()[scope];
    return e && e.secret && e.owner === secretOwner() && e.lang === lang && Date.now() - e.at < WALLET_SECRET_TTL_MS ? e : null;
  }

  function saveSecret(scope, secret) {
    var map = readSecrets();
    map[scope] = { secret: secret, at: Date.now(), owner: secretOwner(), lang: lang };
    writeSecrets(map);
  }

  function dropSecret(scope) {
    var map = readSecrets();
    if (!map[scope]) return;
    delete map[scope];
    writeSecrets(map);
  }

  /**
   * Публичный ключ Stripe из каталога или null: кошельки выключены на сервере, браузер не умеет ни Apple Pay
   * (ApplePaySession), ни Google Pay (Payment Request API), либо Stripe в этой вкладке уже ответил «кнопок нет».
   * null = Stripe.js не загружается вовсе, в окне только оплата картой.
   */
  function walletKey(cat) {
    var key = cat && cat.wallet && cat.wallet.key;
    if (!key) return null;
    if (!window.ApplePaySession && !window.PaymentRequest) return null;
    var store = tabStorage();
    try { if (store && store.getItem(WALLET_NONE_KEY)) return null; } catch (e) { /* ignore */ }
    return key;
  }

  var stripeJsPromise = null;
  /** Stripe.js по первому нажатию «Купить»: конструктор Stripe или null (не загрузился за 8 секунд). */
  function loadStripeJs() {
    if (window.Stripe) return Promise.resolve(window.Stripe);
    if (stripeJsPromise) return stripeJsPromise;
    stripeJsPromise = new Promise(function (resolve) {
      var el = document.createElement('script');
      var timer = setTimeout(function () { done(null); }, STRIPE_JS_TIMEOUT_MS);
      function done(value) {
        clearTimeout(timer);
        if (!value) stripeJsPromise = null; // следующая покупка попробует ещё раз
        resolve(value);
      }
      el.src = STRIPE_JS;
      el.async = true;
      el.onload = function () { done(window.Stripe || null); };
      el.onerror = function () { el.remove(); done(null); };
      document.head.appendChild(el);
    });
    return stripeJsPromise;
  }

  var stripe = null;
  function stripeFor(StripeJs, key) {
    if (!stripe) {
      // assistant: в песочнице Stripe.js рисует поверх страницы свою панель для тестов, на предпросмотре она не нужна
      stripe = StripeJs(key, { locale: lang, developerTools: { assistant: { enabled: false } } });
    }
    return stripe;
  }

  /** Какие кошельки покажет Stripe: { apple, google }. */
  function walletKinds(methods) {
    function on(v) { return v === true || !!(v && v.available); }
    return { apple: !!methods && on(methods.applePay), google: !!methods && on(methods.googlePay) };
  }

  // scope → кошелёк. status: loading (готовится) → ready (кнопки есть, платить можно) | none (кнопок нет) | failed.
  var wallets = {};
  // scope → ответ сервера, который касается и оплаты картой («уже куплено», «скоро»): второй раз за ним не ходим
  var refused = {};

  function setStatus(w, status) {
    if (w.status === status) return;
    w.status = status;
    if (status !== 'loading') {
      clearTimeout(w.deadline);
      w.marks.settled = sinceStart();
    }
    if (current && current.wallet === w) render();
  }

  /** Срок, за который кошелёк должен определиться: вышел, а он всё готовится, значит кошелька нет. */
  function setDeadline(w, ms) {
    clearTimeout(w.deadline);
    if (w.status !== 'loading') return;
    w.deadline = setTimeout(function () { if (w.status === 'loading') failWallet(w); }, ms);
  }

  /** Пересчитывает состояние: готов, когда Stripe показал кнопку и загрузил действия оплаты. */
  function updateWallet(w) {
    if (w.status === 'failed') return;
    if (w.available === false) setStatus(w, 'none');
    else if (w.available && w.actions) setStatus(w, 'ready');
    else setStatus(w, 'loading');
  }

  /** Кошелёк не получился: убираем его со страницы, следующая покупка начнёт заново. */
  function failWallet(w) {
    setStatus(w, 'failed');
    dropSecret(w.scope); // следующая попытка возьмёт у сервера новую сессию
    placeWallet(w, null);
    try { if (w.element) w.element.destroy(); } catch (e) { /* ignore */ }
    w.element = null;
    if (wallets[w.scope] === w) delete wallets[w.scope];
  }

  /** Ставит кнопки кошелька в host (или снимает со страницы, если host пуст). Stripe допускает снять и поставить заново. */
  function placeWallet(w, host) {
    w.host = host;
    if (!w.element || w.mounted === host) return;
    try {
      if (w.mounted) w.element.unmount();
      w.mounted = null;
      if (host) {
        host.textContent = '';
        w.element.mount(host);
        w.mounted = host;
      }
    } catch (e) {
      failWallet(w);
    }
  }

  /**
   * Кошелёк для программы: один на scope, пока страница открыта. Загружает Stripe.js, просит у сервера сессию,
   * создаёт кнопки. Кнопки появляются в окне покупки: туда их ставит placeWallet.
   */
  function prepareWallet(scope, key, early) {
    var w = wallets[scope];
    if (w && Date.now() - w.at < WALLET_TTL_MS) return w;
    if (w) failWallet(w);
    var kept = cachedSecret(scope);
    w = wallets[scope] = {
      scope: scope, at: kept ? kept.at : Date.now(), status: 'loading',
      available: null, kinds: null, actions: null, element: null, price: '', error: null,
      host: null, mounted: null, deadline: 0,
      // Отметки времени (секунды от запуска скрипта): видны в окне в режиме отладки, ?walletdebug=1
      marks: { start: sinceStart(), early: !!early, kept: !!kept }
    };
    setDeadline(w, early ? WALLET_EARLY_DEADLINE_MS : WALLET_DEADLINE_MS);
    var session = kept
      ? Promise.resolve({ ok: true, data: { clientSecret: kept.secret } })
      : checkout(scope, '', 'wallet', WALLET_DEADLINE_MS).then(function (res) {
        if (res.ok && res.data.clientSecret) saveSecret(scope, res.data.clientSecret);
        return res;
      });
    var script = loadStripeJs().then(function (StripeJs) {
      w.marks.js = sinceStart();
      return StripeJs;
    });
    session = session.then(function (res) {
      w.marks.session = sinceStart();
      return res;
    });
    Promise.all([script, session]).then(function (r) {
      var StripeJs = r[0];
      var res = r[1];
      if (w.status !== 'loading') return; // срок вышел, пока ждали
      if (!res.ok || !res.data.clientSecret) {
        if (WALLET_SHOWN_ERRORS[res.data.error]) refused[scope] = w.error = res.data.error;
        failWallet(w);
        return;
      }
      if (!StripeJs) { failWallet(w); return; }
      var sdk = stripeFor(StripeJs, key).initCheckoutElementsSdk({
        clientSecret: res.data.clientSecret,
        // Скругление как у наших кнопок
        elementsOptions: { appearance: { variables: { borderRadius: '2px' } } }
      });
      // Сумма сессии от Stripe: в окне показываем именно её (если Stripe дал её числом), а не цену из каталога
      sdk.on('change', function (session) {
        var total = session && session.total && session.total.total;
        var minor = total && total.minorUnitsAmount;
        if (typeof minor !== 'number' || !session.currency) return;
        w.price = formatPrice({ amount: minor, currency: session.currency });
        if (current && current.wallet === w) render();
      });
      var el = sdk.createExpressCheckoutElement({
        buttonHeight: 48,
        buttonType: { applePay: 'buy', googlePay: 'buy' },
        // Только Apple Pay и Google Pay: остальные быстрые кнопки Stripe здесь не нужны
        paymentMethods: { link: 'never', amazonPay: 'never', paypal: 'never', klarna: 'never' }
      });
      w.element = el;
      // Приходит после первой отрисовки и при каждом изменении: какие кнопки покажет Stripe (undefined = никаких)
      el.on('availablepaymentmethodschange', function (e) {
        if (w.marks.available == null) w.marks.available = sinceStart();
        w.kinds = walletKinds(e && e.paymentMethods);
        w.available = w.kinds.apple || w.kinds.google;
        var store = tabStorage();
        try {
          if (store && w.available) store.removeItem(WALLET_NONE_KEY);
          else if (store) store.setItem(WALLET_NONE_KEY, '1');
        } catch (err) { /* ignore */ }
        updateWallet(w);
      });
      el.on('loaderror', function () { failWallet(w); });
      el.on('confirm', function (e) { confirmWallet(w, e); });
      sdk.loadActions().then(function (loaded) {
        if (!loaded || loaded.type !== 'success') { failWallet(w); return; }
        w.actions = loaded.actions;
        w.marks.actions = sinceStart();
        updateWallet(w);
      }, function () { failWallet(w); });
      placeWallet(w, w.host);
      w.marks.mount = sinceStart();
    }).catch(function () { failWallet(w); });
    return w;
  }

  /** Покупательница подтвердила оплату в окне Apple Pay или Google Pay. */
  function confirmWallet(w, event) {
    // Идёт другая оплата (или кошелёк не готов): эту не начинаем, окну кошелька отвечаем отказом
    if (pending || !w.actions) {
      if (event && typeof event.paymentFailed === 'function') event.paymentFailed({ reason: 'fail' });
      return;
    }
    lock();
    dropSecret(w.scope); // сессия уходит в оплату: на следующей странице понадобится новая
    if (current) {
      current.error = null;
      current.paying = true;
      render();
    }
    if (window.track) window.track('checkout_start', { slug: w.scope, method: (event && event.expressPaymentType) || 'wallet' });
    function failed() {
      unlock();
      if (!current) return;
      current.paying = false;
      current.error = 'wallet_failed';
      render();
    }
    w.actions.confirm({ expressCheckoutConfirmEvent: event }).then(function (res) {
      // Оплата прошла: Stripe.js сам уводит на /api/checkout/complete. Сюда с ошибкой приходим сразу.
      if (res && res.type === 'error') { failed(); return; }
      // Переход не состоялся (его остановили): через 10 секунд покупка снова доступна
      leaveTimer = setTimeout(reset, 10000);
    }, failed);
  }

  /* ---------- окно покупки ---------- */
  // Сверху что покупаем: обложка, название, состав и срок, цена. Ниже чем платим: кнопка кошелька, если он есть
  // (тогда «Оплатить картой» стоит под ней второй, спокойной кнопкой), иначе email гостьи и «Перейти к оплате».
  // Окно открывается сразу по нажатию «Купить»; пока идут ответы сервера и Stripe, на месте кнопок стоит заглушка.
  var dialog = null;
  // Состояние окна: { scope, info, loading, loggedIn, wallet, error, cardOpen, busy, paying }
  var current = null;

  function build() {
    dialog = document.createElement('dialog');
    dialog.className = 'buy-dialog';
    dialog.setAttribute('aria-labelledby', 'buy-title');
    dialog.innerHTML =
      '<form class="buy-inner" method="dialog" novalidate>' +
        '<button type="button" class="buy-close" data-buy-close aria-label="' + T.close + '">×</button>' +
        '<div class="buy-summary">' +
          '<div class="buy-cover" data-buy-cover aria-hidden="true"></div>' +
          '<div class="buy-summary-text">' +
            '<h2 class="buy-title" id="buy-title" tabindex="-1"></h2>' +
            '<p class="buy-meta" data-buy-meta></p>' +
          '</div>' +
        '</div>' +
        '<p class="buy-total" data-buy-total>' +
          '<span><span data-buy-label>' + T.total + '</span><span class="buy-once" data-buy-once>' + T.once + '</span></span>' +
          '<span class="buy-price" data-buy-sum></span>' +
        '</p>' +
        '<div class="buy-actions" data-buy-actions>' +
          '<div class="buy-wallet" data-buy-wallet hidden>' +
            '<div class="buy-wallet-buttons" data-buy-wallet-slot></div>' +
          '</div>' +
          '<div class="buy-email" data-buy-email hidden>' +
            '<label class="buy-label" for="buy-email">' + T.email + '</label>' +
            '<input class="buy-input" id="buy-email" type="email" inputmode="email" autocomplete="email" autocapitalize="off" spellcheck="false" aria-describedby="buy-email-hint buy-error" required>' +
            '<p class="buy-hint" id="buy-email-hint">' + T.emailHint + '</p>' +
          '</div>' +
          '<p class="buy-error" id="buy-error" role="alert" hidden></p>' +
          '<button type="submit" class="btn-primary buy-submit"></button>' +
          '<p class="buy-note"></p>' +
          // Без скрипта чата это обычная ссылка на Telegram Лили; с ним нажатие открывает окно «Задать вопрос»
          '<p class="buy-secure" data-buy-secure>' + T.secure + ' <a href="' + T.askUrl + '" target="_blank" rel="noopener" data-ask data-buy-ask>' + T.ask + '</a></p>' +
        '</div>' +
      '</form>';
    document.body.appendChild(dialog);
    // Закрытое окно с заранее поставленной кнопкой кошелька остаётся на странице невидимым (css/buy.css, [data-warm]):
    // inert убирает его из обхода клавишей Tab и из чтения с экрана.
    dialog.addEventListener('close', function () { if (CAN_WARM) dialog.inert = true; });
    dialog.querySelector('[data-buy-close]').addEventListener('click', close);
    // Окно покупки открыто поверх всего (верхний слой браузера): чат под ним не виден, поэтому сначала закрываем окно
    dialog.querySelector('[data-buy-ask]').addEventListener('click', close);
    dialog.addEventListener('click', function (e) { if (e.target === dialog) close(); });
    dialog.querySelector('form').addEventListener('submit', function (e) {
      e.preventDefault();
      submit();
    });
  }

  function q(sel) { return dialog.querySelector(sel); }

  /** «…на почту из Apple Pay»: гостья платит кошельком без ввода email. */
  function walletNote(w) {
    var k = (w && w.kinds) || {};
    return k.apple && k.google ? T.noteWallet.both : k.google ? T.noteWallet.google : T.noteWallet.apple;
  }

  /** Есть ли у окна кошелёк: готов или ещё готовится (под кнопку держим место). */
  function hasWallet(c) {
    var w = c.wallet;
    return !!w && !c.loading && c.error !== 'coming_soon' && c.error !== 'already_owned' &&
      (w.status === 'ready' || w.status === 'loading');
  }

  /** Рисует окно по состоянию current. Вызывается при любом изменении: ответ сервера, кошелёк, ошибка, оплата. */
  function render() {
    if (!dialog || !current) return;
    var c = current;
    var w = c.wallet;
    // Сервер отказал в сессии кошелька («уже куплено», «скоро»): это ответ и для оплаты картой
    if (w && w.error && !c.error) c.error = w.error;
    var soon = c.error === 'coming_soon';
    var owned = c.error === 'already_owned';
    var canPay = !c.loading && !soon && !owned;
    var wallet = hasWallet(c);
    var ready = wallet && w.status === 'ready';
    // Поле email нужно гостье, которая платит картой: кошелька нет или она сама выбрала «Оплатить картой»
    var emailOn = canPay && !c.loggedIn && (c.cardOpen || !wallet);
    // Рядом с кнопкой кошелька оплата картой стоит второй, спокойной кнопкой
    var secondary = canPay && wallet && !emailOn;

    // Что покупаем
    q('.buy-title').textContent = c.info.title || T.titleShort;
    var meta = q('[data-buy-meta]');
    var lines = c.info.meta || [];
    meta.textContent = '';
    lines.forEach(function (line) {
      var row = document.createElement('span');
      row.textContent = line;
      meta.appendChild(row);
    });
    meta.hidden = !lines.length && !c.loading; // пока каталог не пришёл, место под строки держим
    var price = (w && w.price) || c.info.price || '';
    q('[data-buy-sum]').textContent = price;
    q('[data-buy-total]').hidden = !price || soon || owned;
    var cover = q('[data-buy-cover]');
    cover.hidden = !c.info.cover && !c.loading;
    if (c.info.cover && cover.getAttribute('data-src') !== c.info.cover) {
      cover.setAttribute('data-src', c.info.cover);
      cover.textContent = '';
      var img = document.createElement('img');
      img.src = c.info.cover;
      img.alt = '';
      img.width = 72;
      img.height = 90;
      img.decoding = 'async';
      cover.appendChild(img);
    } else if (!c.info.cover) {
      cover.removeAttribute('data-src');
      cover.textContent = '';
    }

    // Чем платим
    var actions = q('[data-buy-actions]');
    if (c.loading) actions.setAttribute('data-loading', '');
    else actions.removeAttribute('data-loading');
    // Скрытый блок кошелька остаётся на странице невидимым (css/buy.css): кнопка Stripe в нём уже нарисована
    var box = q('[data-buy-wallet]');
    box.hidden = !wallet;
    if (CAN_WARM) box.inert = !wallet;
    if (ready) box.setAttribute('data-ready', '');
    else box.removeAttribute('data-ready');
    q('[data-buy-email]').hidden = !emailOn;

    var err = q('.buy-error');
    err.hidden = !c.error;
    // Незнакомый код и 'timeout' (сервер не ответил за 15 секунд): «Не получилось открыть оплату…»
    err.textContent = c.error ? (T.errors[c.error] || T.errors.stripe_error) : '';

    var btn = q('.buy-submit');
    btn.style.display = soon || c.loading ? 'none' : ''; // у .btn-primary свой display, hidden не сработает
    if (secondary) btn.classList.add('is-secondary');
    else btn.classList.remove('is-secondary');
    btn.disabled = !owned && (!!c.busy || !!c.paying);
    if (c.busy) btn.setAttribute('aria-busy', 'true');
    else btn.removeAttribute('aria-busy');
    // «Уже куплено»: платить не за что, кнопка ведёт в кабинет
    btn.textContent = owned ? T.account : c.busy ? T.sending : secondary ? T.payCard : T.pay;

    if (DEBUG) renderDebug(c);

    var note = q('.buy-note');
    // С полем email подпись не нужна: про доступ сказано под самим полем
    note.hidden = !canPay || emailOn;
    // Гостья с кнопкой кошелька: доступ придёт на почту из кошелька
    note.textContent = ready && !c.loggedIn ? walletNote(w) : T.note;

    q('[data-buy-secure]').hidden = !canPay;
    var ask = q('[data-buy-ask]');
    if (c.info.title) ask.setAttribute('data-ask-title', c.info.title);
    else ask.removeAttribute('data-ask-title');
  }

  // Режим отладки (?walletdebug=1 в адресе, до конца вкладки): под окном строка с временем подготовки кошелька.
  // Нужна, чтобы увидеть цифры с настоящего телефона: где именно уходит время до появления кнопки.
  var DEBUG = (function () {
    var store = tabStorage();
    try {
      if (/[?&]walletdebug=1\b/.test(location.search) && store) store.setItem('lily_wallet_debug', '1');
      return !!(store && store.getItem('lily_wallet_debug'));
    } catch (e) { return false; }
  })();

  function renderDebug(c) {
    var el = q('.buy-debug');
    if (!el) {
      el = document.createElement('p');
      el.className = 'buy-debug';
      q('.buy-inner').appendChild(el);
    }
    var w = c.wallet;
    var m = (w && w.marks) || {};
    function s(v) { return v == null ? '?' : v + ' с'; }
    el.textContent = [
      'отладка',
      'нажатие ' + s(c.atClick && c.atClick.t) + ', кошелёк тогда: ' + ((c.atClick && c.atClick.wallet) || '?'),
      w ? 'подготовка: старт ' + s(m.start) + (m.early ? ' (заранее)' : ' (по нажатию)') : 'кошелька нет',
      w ? 'stripe.js ' + s(m.js) + ' · сессия ' + s(m.session) + (m.kept ? ' (из вкладки)' : '') : '',
      w ? 'кнопка поставлена ' + s(m.mount) + ' · Stripe ответил ' + s(m.available) + ' · действия ' + s(m.actions) : '',
      w ? 'итог ' + w.status + ' в ' + s(m.settled) + ' · сейчас ' + sinceStart() + ' с' : ''
    ].filter(Boolean).join(' | ');
  }

  /**
   * Ставит в окно кнопки кошелька этой программы; кнопки другой программы из окна уходят.
   * Кошелёк этой же программы, оставшийся с прошлого открытия, не трогаем: снимать и ставить его заново незачем.
   */
  function attachWallet() {
    var slot = q('[data-buy-wallet-slot]');
    Object.keys(wallets).forEach(function (scope) {
      var other = wallets[scope];
      if (other.scope !== current.scope && other.host === slot) placeWallet(other, null);
    });
    if (current.wallet) placeWallet(current.wallet, slot);
  }

  /** Открывает окно с состоянием state. Фокус на названии программы: крестик с рамкой фокуса выглядел отдельной кнопкой. */
  function show(state) {
    if (!dialog) build();
    current = state;
    attachWallet();
    render();
    if (CAN_WARM) dialog.inert = false;
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
    q('.buy-title').focus();
  }

  function isOpen() {
    return !!dialog && (dialog.open || dialog.hasAttribute('open'));
  }

  function close() {
    if (!dialog) return;
    if (typeof dialog.close === 'function' && dialog.open) dialog.close();
    else dialog.removeAttribute('open');
  }

  var leaveTimer = null;

  /** Рабочее состояние: кнопка свободна, окно без «Открываем оплату…». */
  function reset() {
    clearTimeout(leaveTimer);
    unlock();
    if (!current) return;
    current.busy = false;
    current.paying = false;
    render();
  }

  /** Уход на страницу оплаты. Пока страница уходит, остаёмся занятыми. Если переход
      не состоялся (его остановили), через 10 секунд покупка снова доступна. */
  function leave(url) {
    window.location.assign(url);
    leaveTimer = setTimeout(reset, 10000);
  }

  /** Кнопка окна: «Перейти к оплате», «Оплатить картой» или, у купленной программы, «Открыть кабинет». */
  function submit() {
    var c = current;
    if (pending || !c || c.loading) return;
    if (c.error === 'already_owned') { window.location.assign(accountUrl(c.scope)); return; }
    // Гостья рядом с кнопкой кошелька выбрала карту: показываем поле email, оплата по следующему нажатию
    if (!c.loggedIn && hasWallet(c) && !c.cardOpen) {
      c.cardOpen = true;
      c.error = null;
      render();
      q('#buy-email').focus();
      return;
    }
    var email = c.loggedIn ? '' : q('#buy-email').value.trim();
    if (!c.loggedIn && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      c.error = email ? 'invalid_email' : 'empty_email';
      render();
      q('#buy-email').focus();
      return;
    }
    c.error = null;
    c.busy = true;
    lock();
    render();
    checkout(c.scope, email).then(function (res) {
      if (res.ok && res.data.url) {
        if (window.track) window.track('checkout_start', { slug: c.scope, method: 'card' });
        leave(res.data.url);
        return;
      }
      unlock();
      c.busy = false;
      c.error = res.data.error || 'stripe_error';
      if (current === c) render();
    });
  }

  /**
   * Заполняет состояние окна ответами /api/me и каталога: обложка, состав и срок программы, вошла или нет,
   * «скоро» или кошелёк (он готовится здесь же, если ещё не готов).
   */
  function fill(state, me, cat) {
    var fromCatalog = infoOf(cat, state.scope);
    state.info = {
      title: state.info.title || fromCatalog.title || '',
      price: state.info.price || fromCatalog.price || '',
      cover: fromCatalog.cover || '',
      meta: fromCatalog.meta || []
    };
    state.loggedIn = !!(me && me.user);
    state.loading = false;
    if (fromCatalog.comingSoon) {
      state.error = 'coming_soon';
      return;
    }
    // Сервер уже отказал в оплате этой программы (узнали, пока готовили кошелёк заранее): показываем его ответ
    if (refused[state.scope]) {
      state.error = refused[state.scope];
      return;
    }
    var key = walletKey(cat);
    var had = wallets[state.scope];
    // Что было с кошельком в момент нажатия: готов, готовился или его ещё не начинали
    state.atClick = { t: sinceStart(), wallet: key ? (had ? had.status : 'not started') : 'off' };
    state.wallet = key ? prepareWallet(state.scope, key) : null;
    // Окно открыто: дольше обычных 8 секунд место под кнопку не держим
    if (state.wallet) setDeadline(state.wallet, WALLET_DEADLINE_MS);
  }

  /** Гостья без кошелька: сразу в поле email. */
  function focusEmail() {
    if (!q('[data-buy-email]').hidden) q('#buy-email').focus();
  }

  /**
   * Покупка: окно открывается сразу. Если /api/me и каталог уже пришли (их просят, когда «Купить» появилась
   * на экране), оно открывается готовым, с кнопкой кошелька на месте. Иначе сначала с названием и ценой с кнопки
   * и заглушкой вместо кнопок, пока идут ответы. «Скоро»: окно с этой строкой, без оплаты.
   * Купленная программа: вместо окна сразу программа в кабинете.
   * el: кнопка, с которой начали (необязательно); пока идёт запрос, она помечена занятой.
   */
  function start(scope, info, el) {
    if (pending) return;
    if (meValue && isOwned(meValue, scope)) { window.location.assign(accountUrl(scope)); return; }
    var state = {
      scope: scope,
      info: { title: (info && info.title) || '', price: (info && info.price) || '', cover: '', meta: [] },
      loading: true, loggedIn: false, wallet: null, error: null, cardOpen: false, busy: false, paying: false
    };
    if (meValue && catValue !== undefined) {
      fill(state, meValue, catValue);
      show(state);
      focusEmail();
      return;
    }
    lock(el);
    show(state);
    Promise.all([getMe(), getCatalog()]).then(function (r) {
      unlock();
      if (current !== state || !isOpen()) return; // окно закрыли, пока ждали
      // Уже куплено (кнопку не успели переделать в «Открыть»): не оплата, а сразу программа в кабинете
      if (isOwned(r[0], scope)) {
        close();
        window.location.assign(accountUrl(scope));
        return;
      }
      fill(state, r[0], r[1]);
      attachWallet();
      render();
      focusEmail();
    }).catch(function () {
      unlock();
      if (current !== state) return;
      state.loading = false;
      state.error = 'network';
      render();
    });
  }

  /* ---------- кошелёк заранее ---------- */
  // Кнопку кошелька готовим сразу после загрузки страницы, на которой есть «Купить»: на телефоне Stripe нужно
  // несколько секунд (скрипт 330 КБ, сессия оплаты, отрисовка), и к нажатию кнопка должна уже стоять в окне.
  // Невидимое закрытое окно держит уже нарисованную кнопку; inert нужен, чтобы до неё нельзя было дойти клавишей Tab.
  // В режиме экономии трафика (Save-Data) заранее ничего не грузим: кошелёк готовится по нажатию.
  var CAN_WARM = 'inert' in document.createElement('div') && !(navigator.connection && navigator.connection.saveData);
  var warmed = false;

  /**
   * Готовит кошелёк программы scope: Stripe.js, сессия оплаты, кнопка в закрытом окне.
   * Один раз на страницу и для одной программы: у остальных кошелёк готовится по нажатию.
   */
  function warm(scope) {
    if (warmed || !CAN_WARM) return;
    warmed = true;
    Promise.all([getMe(), getCatalog()]).then(function (r) {
      var me = r[0];
      var cat = r[1];
      if (isOpen()) return; // покупку уже начали: кошелёк готовит само окно
      if (isOwned(me, scope) || infoOf(cat, scope).comingSoon) return;
      var key = walletKey(cat);
      if (!key) return;
      if (!dialog) build();
      dialog.setAttribute('data-warm', '');
      dialog.inert = true;
      placeWallet(prepareWallet(scope, key, true), q('[data-buy-wallet-slot]'));
    });
  }

  (function warmFirstButton() {
    if (!CAN_WARM) return;
    /** Первая на странице «Купить» программы, которой у покупательницы ещё нет. */
    function scan() {
      if (warmed) return;
      var buttons = document.querySelectorAll('[data-buy]');
      for (var i = 0; i < buttons.length; i++) {
        var scope = buttons[i].getAttribute('data-buy');
        if (scope && !isOwned(meValue, scope)) { warm(scope); return; }
      }
    }
    function begin() {
      // Сначала /api/me: у купленных программ «Купить» станет «Открыть», их готовить не нужно
      getMe().then(function () {
        scan();
        // Карточки программ и кабинет рисуются после загрузки страницы
        if (!warmed && window.MutationObserver && document.body) {
          new MutationObserver(scan).observe(document.body, { childList: true, subtree: true });
        }
      });
    }
    // После полной загрузки страницы: подготовка не спорит с её собственными картинками и видео
    if (document.readyState === 'complete') begin();
    else window.addEventListener('load', begin);
  })();

  // Палец или курсор уже на «Купить»: каталог (обложка, состав, ключ кошельков) просим заранее, до самого нажатия
  document.addEventListener('pointerdown', function (e) {
    if (e.target.closest && e.target.closest('[data-buy]')) getCatalog();
  }, { passive: true });

  document.addEventListener('click', function (e) {
    var el = e.target.closest && e.target.closest('[data-buy]');
    if (!el) return;
    e.preventDefault();
    // Шаг «Нажали Купить» в пути к покупке (админка, «Аналитика»): до него «Начали оплату» считалось только при переходе к оплате
    if (window.track) window.track('buy_open', { slug: el.getAttribute('data-buy') });
    start(el.getAttribute('data-buy'), {
      title: el.getAttribute('data-buy-title') || '',
      price: el.getAttribute('data-buy-price') || ''
    }, el);
  });

  /* Ссылка из письма о начатой оплате: /programs/<slug>/?pay=<slug>#buy. Окно покупки этой программы открывается само,
     без второго нажатия «Купить» (кошелёк к этому времени готовится, как при обычной загрузке страницы).
     Открываем только программу, чья «Купить» есть на странице; уже купленную start() ведёт в кабинет.
     Метку из адреса убираем: обновление страницы и «Назад» окно заново не открывают. */
  (function openFromLink() {
    var query;
    try { query = new URLSearchParams(location.search); } catch (e) { return; }
    var scope = query.get('pay');
    if (!scope || !/^[a-z0-9-]{1,40}$/.test(scope)) return;
    var el = document.querySelector('[data-buy="' + scope + '"]');
    if (!el) return;
    var info = { title: el.getAttribute('data-buy-title') || '', price: el.getAttribute('data-buy-price') || '' };
    query.delete('pay');
    var rest = query.toString();
    try {
      window.history.replaceState(window.history.state, '', location.pathname + (rest ? '?' + rest : '') + location.hash);
    } catch (e) { /* адрес останется с меткой: окно всё равно откроется */ }
    function open() {
      if (isOpen()) return;
      if (window.track) window.track('buy_open', { slug: scope, from: 'link' });
      start(scope, info);
    }
    // /api/me сначала: уже купленную программу start() откроет в кабинете, а не предложит оплатить
    getMe().then(open, open);
  })();

  /* Возврат со страницы Stripe кнопкой «Назад»: браузер достаёт страницу из своего кеша (bfcache)
     такой, какой она ушла: кнопка занята, окно пишет «Открываем оплату…». Возвращаем рабочее состояние. */
  window.addEventListener('pageshow', function (e) {
    if (e.persisted) reset();
  });

  /* Вошедшая: «Войти» ведёт в кабинет (data-nav-login; со значением "long" пишем «Открыть кабинет»),
     а у купленных программ вместо «Купить» стоит «Открыть». */
  getMe().then(function (me) {
    if (!me || !me.user) return;
    document.querySelectorAll('[data-nav-login]').forEach(function (a) {
      a.href = accountUrl();
      a.textContent = a.getAttribute('data-nav-login') === 'long' ? T.account : T.navAccount;
    });
    watchOwned(me);
  });

  window.LilyBuy = { start: start };
})();
