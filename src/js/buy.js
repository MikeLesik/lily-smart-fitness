/* ============================================
   BUY — покупка программы через Stripe.
   Любой элемент с data-buy="<scope>" открывает покупку.
   Карта: POST /api/checkout → { url } → страница оплаты Stripe
   (вошедшая уходит туда сразу, гостья сначала вводит email).
   Кошельки (Apple Pay, Google Pay): кнопки прямо в окне покупки,
   без перехода на страницу Stripe. Работают, когда сервер отдаёт
   в /api/catalog публичный ключ Stripe (wallet.key) и браузер
   покупательницы умеет кошелёк; иначе всё идёт по пути «карта».
   Тексты: черновик до согласования с Лилей.
   ============================================ */

(function () {
  'use strict';

  var lang = (document.documentElement.lang || 'ru').toLowerCase().indexOf('en') === 0 ? 'en' : 'ru';
  var T = {
    ru: {
      title: 'Оплата: «{title}»',
      titleShort: 'Оплата программы',
      text: 'Укажи email: на него откроется доступ, и придёт письмо со входом в кабинет.',
      email: 'Email',
      pay: 'Перейти к оплате · {price}',
      payShort: 'Перейти к оплате',
      sending: 'Открываем оплату…',
      note: 'Оплата через Stripe: карта, Apple Pay или Google Pay.',
      or: 'или картой',
      walletEmail: 'Доступ откроется на почту из Apple Pay или Google Pay.',
      walletTotal: 'К оплате {total}.',
      close: 'Закрыть',
      account: 'Открыть кабинет',
      navAccount: 'Кабинет',
      open: 'Открыть',
      ownedTitle: '«{title}»',
      ownedTitleShort: 'Программа уже твоя',
      errors: {
        invalid_email: 'Проверь email: кажется, в нём опечатка.',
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
      title: 'Buy “{title}”',
      titleShort: 'Buy a program',
      text: 'Enter your email. Your access is linked to it, and we will email you a sign-in link.',
      email: 'Email',
      pay: 'Continue to payment · {price}',
      payShort: 'Continue to payment',
      sending: 'Opening payment…',
      note: 'Payment via Stripe: card, Apple Pay or Google Pay.',
      or: 'or pay by card',
      walletEmail: 'Your access is linked to the email from Apple Pay or Google Pay.',
      walletTotal: 'Total: {total}.',
      close: 'Close',
      account: 'Open my account',
      navAccount: 'Account',
      open: 'Open',
      ownedTitle: '“{title}”',
      ownedTitleShort: 'You already have this program',
      errors: {
        invalid_email: 'Please check your email address.',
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
  function fmt(str, vars) {
    return str.replace(/\{(\w+)\}/g, function (_, k) { return vars && vars[k] != null ? vars[k] : ''; });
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
  function getMe() {
    if (!mePromise) {
      mePromise = request('/api/me', { credentials: 'same-origin' }, INFO_TIMEOUT_MS)
        .then(function (res) { return res.ok ? res.data : { user: null }; });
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

  /** Карточки программ и кабинет рисуются после загрузки страницы: следим за новыми кнопками «Купить». */
  function watchOwned(me) {
    if (!me || !me.user || !(me.entitlements || []).length) return;
    markOwned(me);
    if (window.MutationObserver && document.body) {
      new MutationObserver(function () { markOwned(me); }).observe(document.body, { childList: true, subtree: true });
    }
  }

  var catalogPromise = null;
  /** Ответ /api/catalog (один запрос на страницу) или null, если каталог не пришёл. */
  function getCatalog() {
    if (!catalogPromise) {
      catalogPromise = request('/api/catalog', {}, INFO_TIMEOUT_MS)
        .then(function (res) { return res.ok ? res.data : null; });
    }
    return catalogPromise;
  }

  /** Название, цена и «скоро» (comingSoon: видео ещё нет) по scope из каталога. */
  function infoOf(cat, scope) {
    if (!cat) return {};
    var item = (cat.categories || []).concat(cat.bundles || []).find(function (c) { return c.slug === scope; });
    return item ? { title: item.title[lang] || item.title.ru, price: formatPrice(item.price), comingSoon: !!item.comingSoon } : {};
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
  var STRIPE_JS = 'https://js.stripe.com/endive/stripe.js';
  var STRIPE_JS_TIMEOUT_MS = 8000;
  // Сколько кошелёк может готовиться (Stripe.js, сессия, ответ Stripe, есть ли кнопки). Дольше: считаем, что его нет.
  var WALLET_DEADLINE_MS = 8000;
  // Вошедшая ждёт кошелёк не дольше этого и уходит на страницу Stripe, как раньше.
  var WALLET_WAIT_MS = 4000;
  // Готовый кошелёк живёт на странице полчаса (сессия оплаты Stripe живёт не меньше), потом создаётся заново.
  var WALLET_TTL_MS = 30 * 60 * 1000;
  // Stripe ответил, что кошельков в этом браузере нет: до конца вкладки больше не спрашиваем.
  var WALLET_NONE_KEY = 'lily_wallet_none';
  // Ошибки сервера, которые покупательница должна увидеть сама; остальные значат только «кошелька нет».
  var WALLET_SHOWN_ERRORS = { already_owned: 1, coming_soon: 1, invalid_scope: 1 };

  function tabStorage() { try { return window.sessionStorage; } catch (e) { return null; } }

  /**
   * Публичный ключ Stripe из каталога или null: кошельки выключены на сервере, браузер не умеет ни Apple Pay
   * (ApplePaySession), ни Google Pay (Payment Request API), либо Stripe в этой вкладке уже ответил «кнопок нет».
   * null = Stripe.js не загружается вовсе, покупка идёт как раньше.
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

  /** Есть ли среди кнопок, которые покажет Stripe, Apple Pay или Google Pay. */
  function hasWallet(methods) {
    function on(v) { return v === true || !!(v && v.available); }
    return !!methods && (on(methods.applePay) || on(methods.googlePay));
  }

  // scope → кошелёк. status: loading (готовится) → ready (кнопки есть, платить можно) | none (кнопок нет) | failed.
  var wallets = {};

  function setStatus(w, status) {
    if (w.status === status) return;
    w.status = status;
    if (status !== 'loading') clearTimeout(w.deadline);
    w.waiters.slice().forEach(function (fn) { fn(); });
    if (current && current.wallet === w) renderWallet();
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

  /** Ждёт, пока кошелёк определится (любое состояние, кроме loading), но не дольше ms. */
  function walletSettled(w, ms) {
    return new Promise(function (resolve) {
      if (w.status !== 'loading') { resolve(); return; }
      var timer = setTimeout(done, ms);
      function done() {
        clearTimeout(timer);
        var i = w.waiters.indexOf(done);
        if (i >= 0) w.waiters.splice(i, 1);
        resolve();
      }
      w.waiters.push(done);
    });
  }

  /**
   * Кошелёк для программы: один на scope, пока страница открыта. Загружает Stripe.js, просит у сервера сессию,
   * создаёт кнопки. Сами кнопки появляются там, куда их поставит placeWallet (окно покупки или место для проверки).
   */
  function prepareWallet(scope, key) {
    var w = wallets[scope];
    if (w && Date.now() - w.at < WALLET_TTL_MS) return w;
    if (w) failWallet(w);
    w = wallets[scope] = {
      scope: scope, at: Date.now(), status: 'loading',
      available: null, actions: null, element: null, total: '', error: null,
      host: null, mounted: null, waiters: [], deadline: 0
    };
    w.deadline = setTimeout(function () { if (w.status === 'loading') failWallet(w); }, WALLET_DEADLINE_MS);
    Promise.all([loadStripeJs(), checkout(scope, '', 'wallet', WALLET_DEADLINE_MS)]).then(function (r) {
      var StripeJs = r[0];
      var res = r[1];
      if (w.status !== 'loading') return; // срок вышел, пока ждали
      if (!res.ok || !res.data.clientSecret) {
        if (WALLET_SHOWN_ERRORS[res.data.error]) w.error = res.data.error;
        failWallet(w);
        return;
      }
      if (!StripeJs) { failWallet(w); return; }
      var sdk = stripeFor(StripeJs, key).initCheckoutElementsSdk({
        clientSecret: res.data.clientSecret,
        // Скругление как у наших кнопок
        elementsOptions: { appearance: { variables: { borderRadius: '2px' } } }
      });
      // Stripe требует прочитать сумму сессии и показать её до подтверждения оплаты: она стоит в строке под кнопками
      sdk.on('change', function (session) {
        var total = session && session.total && session.total.total && session.total.total.amount;
        if (!total) return;
        w.total = total;
        if (current && current.wallet === w) renderWallet();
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
        w.available = hasWallet(e && e.paymentMethods);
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
        updateWallet(w);
      }, function () { failWallet(w); });
      placeWallet(w, w.host);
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
    showError(null);
    lock();
    setPaying(true);
    if (window.track) window.track('checkout_start', { slug: w.scope, method: (event && event.expressPaymentType) || 'wallet' });
    function failed() {
      unlock();
      setPaying(false);
      showError('wallet_failed');
    }
    w.actions.confirm({ expressCheckoutConfirmEvent: event }).then(function (res) {
      // Оплата прошла: Stripe.js сам уводит на /api/checkout/complete. Сюда с ошибкой приходим сразу.
      if (res && res.type === 'error') { failed(); return; }
      // Переход не состоялся (его остановили): через 10 секунд покупка снова доступна
      leaveTimer = setTimeout(reset, 10000);
    }, failed);
  }

  var probeEl = null;
  /** Невидимое место на странице, где Stripe проверяет кошелёк вошедшей до открытия окна (см. start). */
  function probe() {
    if (!probeEl) {
      probeEl = document.createElement('div');
      probeEl.className = 'buy-wallet-probe';
      probeEl.setAttribute('aria-hidden', 'true');
      document.body.appendChild(probeEl);
    }
    return probeEl;
  }

  /* ---------- окно ---------- */
  var dialog = null;
  var current = null; // { scope, info, loggedIn, wallet }

  function build() {
    dialog = document.createElement('dialog');
    dialog.className = 'buy-dialog';
    dialog.setAttribute('aria-labelledby', 'buy-title');
    dialog.innerHTML =
      '<form class="buy-inner" method="dialog" novalidate>' +
        '<button type="button" class="buy-close" data-buy-close aria-label="' + t('close') + '">×</button>' +
        '<h2 class="buy-title" id="buy-title" tabindex="-1"></h2>' +
        '<div class="buy-wallet" data-buy-wallet hidden>' +
          '<div class="buy-wallet-buttons" data-buy-wallet-slot></div>' +
          '<p class="buy-wallet-note" data-buy-wallet-note hidden></p>' +
        '</div>' +
        '<p class="buy-or" data-buy-or hidden>' + t('or') + '</p>' +
        '<p class="buy-text"></p>' +
        '<div data-buy-email>' +
          '<label class="buy-label" for="buy-email">' + t('email') + '</label>' +
          '<input class="buy-input" id="buy-email" type="email" inputmode="email" autocomplete="email" autocapitalize="off" spellcheck="false" aria-describedby="buy-error" required>' +
        '</div>' +
        '<p class="buy-error" id="buy-error" role="alert" hidden></p>' +
        '<button type="submit" class="btn-primary buy-submit"></button>' +
        '<p class="buy-note"></p>' +
      '</form>';
    document.body.appendChild(dialog);
    dialog.querySelector('[data-buy-close]').addEventListener('click', close);
    dialog.addEventListener('click', function (e) { if (e.target === dialog) close(); });
    dialog.querySelector('form').addEventListener('submit', function (e) {
      e.preventDefault();
      submit();
    });
  }

  function t(key) { return T[key]; }

  function q(sel) { return dialog.querySelector(sel); }

  function showError(code) {
    var el = q('.buy-error');
    // «Скоро»: оплатить нечего, поле email и кнопку оплаты прячем, остаётся строка и «Закрыть»
    var soon = code === 'coming_soon';
    // «Уже куплено»: платить не за что. Кнопка окна ведёт в кабинет, про оплату ни слова.
    var owned = code === 'already_owned';
    current.owned = owned;
    q('[data-buy-email]').hidden = soon || owned || current.loggedIn;
    q('.buy-text').hidden = soon || owned || current.loggedIn;
    q('.buy-submit').style.display = soon ? 'none' : ''; // у .btn-primary свой display, hidden не сработает
    q('.buy-note').hidden = soon || owned;
    q('.buy-title').textContent = owned
      ? (current.info.title ? fmt(T.ownedTitle, { title: current.info.title }) : T.ownedTitleShort)
      : (current.info.title ? fmt(T.title, { title: current.info.title }) : T.titleShort);
    if (owned) {
      var btn = q('.buy-submit');
      btn.disabled = false;
      btn.removeAttribute('aria-busy');
      btn.textContent = T.account;
    }
    if (!code) { el.hidden = true; el.textContent = ''; return; }
    // Незнакомый код и 'timeout' (сервер не ответил за 15 секунд): «Не получилось открыть оплату…»
    el.textContent = T.errors[code] || T.errors.stripe_error;
    el.hidden = false;
  }

  function setBusy(busy) {
    var btn = q('.buy-submit');
    btn.disabled = busy;
    if (busy) btn.setAttribute('aria-busy', 'true');
    else btn.removeAttribute('aria-busy');
    btn.textContent = current.owned
      ? T.account
      : busy ? T.sending : (current.info.price ? fmt(T.pay, { price: current.info.price }) : T.payShort);
  }

  /** Идёт оплата кошельком: кнопка «Перейти к оплате» на это время выключена. */
  function setPaying(on) {
    if (!dialog) return;
    q('.buy-submit').disabled = on;
  }

  /**
   * Блок кошелька в окне. Готовится: пустое место под кнопку, чтобы окно не прыгало, когда она появится.
   * Готов: кнопки, строка про почту и сумму, разделитель «или картой». Кошелька нет: блока нет, окно как раньше.
   */
  function renderWallet() {
    if (!dialog || !current) return;
    var w = current.wallet;
    var status = w ? w.status : 'none';
    var ready = status === 'ready';
    var note = q('[data-buy-wallet-note]');
    q('[data-buy-wallet]').hidden = !(ready || status === 'loading');
    q('[data-buy-or]').hidden = !ready;
    note.hidden = !ready;
    if (ready) {
      note.textContent = [current.loggedIn ? '' : T.walletEmail, w.total ? fmt(T.walletTotal, { total: w.total }) : '']
        .filter(Boolean).join(' ');
    }
  }

  /** Ставит в окно кнопки кошелька этой программы (кнопки другой программы из окна уходят). */
  function attachWallet() {
    var slot = q('[data-buy-wallet-slot]');
    Object.keys(wallets).forEach(function (scope) {
      var other = wallets[scope];
      if (other !== current.wallet && other.host === slot) placeWallet(other, null);
    });
    if (current.wallet) placeWallet(current.wallet, slot);
    renderWallet();
  }

  /** opts: loggedIn, error (код ошибки сразу в окне), wallet (кошелёк программы из prepareWallet). */
  function open(scope, info, opts) {
    if (!dialog) build();
    current = {
      scope: scope,
      info: info || {},
      loggedIn: !!(opts && opts.loggedIn),
      // С ошибкой в окне (уже куплено, скоро) платить нечем: кошелёк не показываем
      wallet: (opts && !opts.error && opts.wallet) || null
    };
    q('.buy-text').textContent = T.text;
    q('.buy-note').textContent = T.note;
    showError(opts && opts.error);
    setBusy(false);
    attachWallet();
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.setAttribute('open', '');
    }
    // Окно само ставит фокус на первый элемент, а это крестик: с рамкой фокуса он выглядит как отдельная кнопка.
    // Фокус идёт в поле email, а если его нет, на заголовок (его прочитает программа экранного доступа).
    if (!q('[data-buy-email]').hidden) q('#buy-email').focus();
    else q('.buy-title').focus();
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
    if (dialog && current) setBusy(false); // заодно включает кнопку после оплаты кошельком
  }

  /** Уход на страницу оплаты. Пока страница уходит, остаёмся занятыми. Если переход
      не состоялся (его остановили), через 10 секунд покупка снова доступна. */
  function leave(url) {
    window.location.assign(url);
    leaveTimer = setTimeout(reset, 10000);
  }

  function submit() {
    if (pending) return;
    if (current.owned) { window.location.assign(accountUrl(current.scope)); return; }
    var email = current.loggedIn ? '' : q('#buy-email').value.trim();
    if (!current.loggedIn && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      showError('invalid_email');
      q('#buy-email').focus();
      return;
    }
    showError(null);
    lock();
    setBusy(true);
    checkout(current.scope, email).then(function (res) {
      if (res.ok && res.data.url) {
        if (window.track) window.track('checkout_start', { slug: current.scope, method: 'card' });
        leave(res.data.url);
        return;
      }
      unlock();
      setBusy(false);
      showError(res.data.error || 'stripe_error');
    });
  }

  /** Вошедшая платит картой: сразу на страницу Stripe, окно открывается только с ошибкой. */
  function payByCard(scope, data) {
    return checkout(scope).then(function (res) {
      if (res.ok && res.data.url) {
        if (window.track) window.track('checkout_start', { slug: scope, method: 'card' });
        leave(res.data.url);
        return;
      }
      unlock();
      open(scope, data, { loggedIn: true, error: res.data.error || 'stripe_error' });
    });
  }

  /**
   * Покупка. «Скоро»: окно сразу с этой строкой, без email.
   * Гостья: окно с email; если кошельки включены, сверху появляются кнопки Apple Pay и Google Pay.
   * Вошедшая: если у неё есть кошелёк, окно с его кнопками и с «Перейти к оплате»; нет кошелька (или он не успел
   * определиться за 4 секунды): сразу на страницу Stripe, как раньше. Есть ли кошелёк, знает только Stripe, и только
   * когда его кнопки стоят на странице: до открытия окна они стоят в невидимом месте (probe), потом переезжают в окно.
   * el: кнопка, с которой начали (необязательно); пока идёт запрос, она помечена занятой.
   */
  function start(scope, info, el) {
    if (pending) return;
    lock(el);
    Promise.all([getMe(), getCatalog()]).then(function (r) {
      var me = r[0];
      var cat = r[1];
      var fromCatalog = infoOf(cat, scope);
      var data = info && info.title ? info : fromCatalog;
      var loggedIn = !!(me && me.user);
      // Уже куплено (кнопку не успели переделать в «Открыть»): не окно оплаты, а сразу программа в кабинете
      if (isOwned(me, scope)) {
        unlock();
        window.location.assign(accountUrl(scope));
        return;
      }
      if (fromCatalog.comingSoon) {
        unlock();
        open(scope, data, { loggedIn: loggedIn, error: 'coming_soon' });
        return;
      }
      var key = walletKey(cat);
      var wallet = key ? prepareWallet(scope, key) : null;
      if (!loggedIn) {
        unlock();
        open(scope, data, { wallet: wallet });
        return;
      }
      if (!wallet) return payByCard(scope, data);
      if (wallet.status === 'loading') placeWallet(wallet, probe());
      return walletSettled(wallet, WALLET_WAIT_MS).then(function () {
        if (wallet.error) {
          unlock();
          open(scope, data, { loggedIn: true, error: wallet.error });
          return;
        }
        if (wallet.status === 'ready') {
          unlock();
          open(scope, data, { loggedIn: true, wallet: wallet });
          return;
        }
        if (wallet.host === probeEl) placeWallet(wallet, null);
        return payByCard(scope, data);
      });
    }).catch(unlock);
  }

  document.addEventListener('click', function (e) {
    var el = e.target.closest && e.target.closest('[data-buy]');
    if (!el) return;
    e.preventDefault();
    start(el.getAttribute('data-buy'), {
      title: el.getAttribute('data-buy-title') || '',
      price: el.getAttribute('data-buy-price') || ''
    }, el);
  });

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
