/* ============================================
   GIFT — подарочный сертификат (с 05.12.2026)
   Страница /gift/ (server/pages/gift.ts):
   - [data-gift-form]: программа и почта → POST /api/checkout { gift: true } → страница оплаты Stripe;
     с Apple Pay или Google Pay (с 05.12.2026) над почтой кнопка кошелька: оплата прямо на странице, без Stripe
     (сессия { gift: true, ui: 'wallet' } и Stripe.js, как в окне покупки js/buy.js), карта второй кнопкой;
   - [data-gift-redeem]: код подарка → POST /api/gift/redeem. Не вошла: сервер проверяет код и отвечает 401,
     страница ведёт на вход и после него активирует код сама (код ждёт во вкладке, sessionStorage.lily_gift_code).
   Ссылка из сертификата /gift/#LILY-XXXX-XXXX сразу подставляет код.
   Страница сертификата: [data-gift-print] печать или PDF, [data-gift-share] переслать (меню «Поделиться» или копия текста).
   Язык по <html lang>. Тексты черновые до согласования с Лилей.
   ============================================ */

(function () {
  'use strict';

  var EN = (document.documentElement.getAttribute('lang') || '').indexOf('en') === 0;
  var PREFIX = EN ? '/en' : '';
  var CODE_KEY = 'lily_gift_code';
  var MONTHS = EN
    ? ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December']
    : ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];

  var T = EN
    ? {
        sending: 'Opening payment…',
        checking: 'Checking…',
        invalidEmail: 'Please check your email address: it seems to have a typo.',
        pay: {
          rate_limited: 'Too many attempts. Please try again in an hour.',
          payments_unavailable: 'Payment is temporarily unavailable. Message Lily on Telegram: @LilyLesik.',
          coming_soon: 'This program is coming soon, it cannot be gifted yet.',
          invalid_scope: 'This program is not on sale right now.',
          other: 'Could not open the payment page. Please try again in a minute.'
        },
        done: function (title, until) { return 'Done! “' + title + '” is in your account' + (until ? ', access until ' + until : '') + '.'; },
        again: function (title) { return '“' + title + '” is already in your account: you activated this code earlier.'; },
        open: 'Open the program',
        loginText: function (title, term) { return 'Gift: “' + title + '”' + (term ? ', ' + term : '') + '. Sign in with your email so the program stays in your account.'; },
        login: 'Sign in and activate',
        days: function (n) { return n + (n === 1 ? ' day' : ' days') + ' of access from activation'; },
        months: function (n) { return n + (n === 1 ? ' month' : ' months') + ' of access from activation'; },
        until: function (date) { return 'access until ' + date; },
        errors: {
          invalid_code: 'There is no such code. Check the letters and digits: codes have no zero and no letter O.',
          used: 'This code has already been activated.',
          expired: 'This code can no longer be activated. Message Lily on Telegram: @LilyLesik.',
          cancelled: 'This gift was cancelled.',
          unavailable: 'This gift cannot be activated right now. Message Lily on Telegram: @LilyLesik, she will help.',
          already_owned: function (title) { return 'You already have access to “' + title + '”. The code is still unused: you can give it to someone else.'; },
          rate_limited: 'Too many attempts. Please try again in an hour.',
          network: 'No connection. Check your internet and try again.'
        },
        copied: 'The text is copied: paste it into a message.',
        copyFailed: 'Copy this text and send it:',
        walletNote: {
          apple: 'The certificate will come to your Apple Pay email.',
          google: 'The certificate will come to your Google Pay email.',
          both: 'The certificate will come to your Apple Pay or Google Pay email.'
        },
        walletTo: function (address) { return 'The certificate will come to ' + address + '.'; },
        walletFailed: 'The payment did not go through. Please try again or pay by card.'
      }
    : {
        sending: 'Открываем оплату…',
        checking: 'Проверяем…',
        invalidEmail: 'Проверь email: кажется, в нём опечатка.',
        pay: {
          rate_limited: 'Слишком много попыток. Попробуй через час.',
          payments_unavailable: 'Оплата временно недоступна. Напиши Лиле в Telegram: @LilyLesik.',
          coming_soon: 'Программа скоро появится, подарить её пока нельзя.',
          invalid_scope: 'Эта программа сейчас не продаётся.',
          other: 'Не получилось открыть оплату. Попробуй ещё раз через минуту.'
        },
        done: function (title, until) { return 'Готово! Программа «' + title + '» в твоём кабинете' + (until ? ', доступ до ' + until : '') + '.'; },
        again: function (title) { return 'Программа «' + title + '» уже в твоём кабинете: ты активировала этот код раньше.'; },
        open: 'Открыть программу',
        loginText: function (title, term) { return 'Подарок: «' + title + '»' + (term ? ', ' + term : '') + '. Войди по своей почте, чтобы программа осталась в твоём кабинете.'; },
        login: 'Войти и активировать',
        days: function (n) { return 'доступ ' + n + ' ' + plural(n, ['день', 'дня', 'дней']) + ' с активации'; },
        months: function (n) { return 'доступ ' + n + ' ' + plural(n, ['месяц', 'месяца', 'месяцев']) + ' с активации'; },
        until: function (date) { return 'доступ до ' + date; },
        errors: {
          invalid_code: 'Такого кода нет. Проверь буквы и цифры: в коде нет нуля и буквы О.',
          used: 'Этот код уже активирован.',
          expired: 'Срок активации этого кода прошёл. Напиши Лиле в Telegram: @LilyLesik.',
          cancelled: 'Этот подарок отменён.',
          unavailable: 'Этот подарок сейчас не активируется. Напиши Лиле в Telegram: @LilyLesik, она поможет.',
          already_owned: function (title) { return 'У тебя уже есть доступ к программе «' + title + '». Код не потрачен: его можно подарить другой.'; },
          rate_limited: 'Слишком много попыток. Попробуй через час.',
          network: 'Нет связи. Проверь интернет и попробуй ещё раз.'
        },
        copied: 'Текст скопирован: вставь его в сообщение.',
        copyFailed: 'Скопируй этот текст и отправь:',
        // Гостья платит кошельком без ввода почты: говорим, куда придёт сертификат (в одну строку на 360 px)
        walletNote: {
          apple: 'Сертификат придёт на почту из Apple Pay.',
          google: 'Сертификат придёт на почту из Google Pay.',
          both: 'Сертификат придёт на почту из Apple Pay или Google Pay.'
        },
        walletTo: function (address) { return 'Сертификат придёт на ' + address + '.'; },
        walletFailed: 'Оплата не прошла. Попробуй ещё раз или оплати картой.'
      };

  function plural(n, forms) {
    var n10 = n % 10, n100 = n % 100;
    if (n10 === 1 && n100 !== 11) return forms[0];
    if (n10 >= 2 && n10 <= 4 && (n100 < 10 || n100 >= 20)) return forms[1];
    return forms[2];
  }

  function track(event, props) {
    if (typeof window.track === 'function') window.track(event, props || {});
  }

  function tabStorage() { try { return window.sessionStorage; } catch (e) { return null; } }

  function utm() {
    try {
      var raw = window.localStorage.getItem('lily_utm');
      var v = raw ? JSON.parse(raw) : null;
      return v && typeof v === 'object' ? v : {};
    } catch (e) {
      return {};
    }
  }

  function post(url, body) {
    return fetch(url, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body)
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        return { ok: res.ok, status: res.status, data: data || {} };
      });
    }, function () {
      return { ok: false, status: 0, data: { error: 'network' } };
    });
  }

  function titleOf(t) {
    if (!t) return '';
    return (EN ? t.en : t.ru) || t.ru || '';
  }

  /** «3 февраля 2027» из даты «2027-02-03» или секунд Unix (момент показываем днём по часам зрительницы, как кабинет). */
  function dateText(value) {
    if (typeof value === 'number') {
      var d = new Date(value * 1000);
      return d.getDate() + ' ' + MONTHS[d.getMonth()] + ' ' + d.getFullYear();
    }
    var p = String(value).split('-');
    return Number(p[2]) + ' ' + MONTHS[Number(p[1]) - 1] + ' ' + Number(p[0]);
  }

  function termText(term) {
    if (!term) return '';
    if (term.months) return T.months(term.months);
    if (term.days) return T.days(term.days);
    if (term.until) return T.until(dateText(term.until));
    return '';
  }

  /* ---------- подарить: программа, почта, оплата ---------- */

  var form = document.querySelector('[data-gift-form]');
  if (form) {
    var email = form.querySelector('input[type="email"]');
    var pay = form.querySelector('[data-gift-pay]');
    var error = form.querySelector('[data-gift-error]');
    var payNote = form.querySelector('[data-gift-pay-note]');
    var payLabel = pay.getAttribute('data-label') || pay.textContent;
    var cardLabel = pay.getAttribute('data-card-label') || payLabel;
    var noteText = payNote ? payNote.textContent : '';
    var busy = false;
    var wallet = null; // кошелёк на странице (см. ниже), status 'ready' = кнопка Apple Pay или Google Pay видна
    var meEmail = '';

    var chosen = function () { return form.querySelector('input[name="scope"]:checked'); };
    var updateLabel = function () {
      var c = chosen();
      var label = wallet && wallet.status === 'ready' ? cardLabel : payLabel;
      pay.textContent = label.replace('{price}', c ? c.getAttribute('data-price') : '');
    };

    var showError = function (text) {
      error.textContent = text;
      error.hidden = !text;
    };

    // Вошла: сертификат по умолчанию на почту кабинета (поменять можно)
    fetch('/api/me', { credentials: 'same-origin' })
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (me) {
        if (me && me.user && me.user.email) {
          meEmail = me.user.email;
          if (!email.value) email.value = meEmail;
          renderWallet();
        }
      })
      .catch(function () {});

    var release = function () {
      busy = false;
      pay.disabled = false;
      updateLabel();
    };

    /* ----- Apple Pay и Google Pay на странице (как в окне покупки, js/buy.js) ----- */
    // Адрес Stripe.js и версия API сессии (WALLET_API_VERSION в server/stripe.ts) из одного выпуска: меняются вместе
    var STRIPE_JS = 'https://js.stripe.com/endive/stripe.js';
    var STRIPE_JS_TIMEOUT_MS = 8000;
    // Сколько кошелёк может готовиться (Stripe.js, сессия, ответ Stripe): дольше, значит его нет, остаётся карта
    var WALLET_DEADLINE_MS = 30000;
    // Сессия оплаты кошелька живёт на странице полчаса, потом создаётся новая
    var WALLET_TTL_MS = 30 * 60 * 1000;
    // Stripe ответил, что кошельков в этом браузере нет: до конца вкладки не спрашиваем (общий ключ с js/buy.js)
    var WALLET_NONE_KEY = 'lily_wallet_none';
    var walletBox = form.querySelector('[data-gift-wallet]');
    var walletHost = form.querySelector('[data-gift-wallet-button]');
    var walletNote = form.querySelector('[data-gift-wallet-note]');
    var stripeJsPromise = null;
    var stripe = null;
    var walletKey = null;

    var loadStripeJs = function () {
      if (window.Stripe) return Promise.resolve(window.Stripe);
      if (stripeJsPromise) return stripeJsPromise;
      stripeJsPromise = new Promise(function (resolve) {
        var el = document.createElement('script');
        var timer = setTimeout(function () { done(null); }, STRIPE_JS_TIMEOUT_MS);
        function done(value) {
          clearTimeout(timer);
          if (!value) stripeJsPromise = null;
          resolve(value);
        }
        el.src = STRIPE_JS;
        el.async = true;
        el.onload = function () { done(window.Stripe || null); };
        el.onerror = function () { el.remove(); done(null); };
        document.head.appendChild(el);
      });
      return stripeJsPromise;
    };

    var renderWallet = function () {
      if (!walletBox) return;
      var ready = !!wallet && wallet.status === 'ready';
      walletBox.hidden = !ready;
      if ('inert' in walletBox) walletBox.inert = !ready;
      form.classList.toggle('has-wallet', ready);
      // Кошелёк главный: карта становится второй, спокойной кнопкой
      pay.classList.toggle('is-secondary', ready);
      if (payNote) payNote.textContent = ready ? payNote.getAttribute('data-card-note') || noteText : noteText;
      if (ready) {
        var k = wallet.kinds || {};
        walletNote.textContent = meEmail ? T.walletTo(meEmail) : T.walletNote[k.apple && k.google ? 'both' : k.apple ? 'apple' : 'google'];
      }
      if (!busy) updateLabel();
    };

    var dropWallet = function (w) {
      clearTimeout(w.deadline);
      w.status = 'failed';
      try { if (w.element) w.element.destroy(); } catch (e) { /* ignore */ }
      w.element = null;
      if (wallet === w) {
        wallet = null;
        walletHost.textContent = '';
        renderWallet();
      }
    };

    var confirmWallet = function (w, event) {
      // Идёт другая оплата или кошелёк не готов: окну кошелька отвечаем отказом
      if (busy || !w.actions) {
        if (event && typeof event.paymentFailed === 'function') event.paymentFailed({ reason: 'fail' });
        return;
      }
      busy = true;
      pay.disabled = true;
      showError('');
      track('checkout_start', { slug: w.scope, kind: 'gift', method: (event && event.expressPaymentType) || 'wallet' });
      var failed = function () {
        release();
        showError(T.walletFailed);
      };
      w.actions.confirm({ expressCheckoutConfirmEvent: event }).then(function (res) {
        // Оплата прошла: Stripe.js сам уводит на /api/checkout/complete, оттуда на сертификат
        if (res && res.type === 'error') { failed(); return; }
        setTimeout(release, 10000); // переход не состоялся: через 10 секунд страница снова в работе
      }, failed);
    };

    /** Кошелёк для выбранной программы: сессия оплаты подарка, Stripe.js, кнопка. Готов = кнопка видна. */
    var prepareWallet = function () {
      if (!walletKey || !walletBox) return;
      var c = chosen();
      var scope = c ? c.value : '';
      if (!scope) return;
      if (wallet && wallet.scope === scope && Date.now() - wallet.at < WALLET_TTL_MS) return;
      if (wallet) dropWallet(wallet);
      var w = wallet = { scope: scope, at: Date.now(), status: 'loading', kinds: null, available: null, actions: null, element: null, deadline: 0 };
      renderWallet();
      w.deadline = setTimeout(function () { if (w.status === 'loading') dropWallet(w); }, WALLET_DEADLINE_MS);
      var update = function () {
        if (w.status === 'failed') return;
        if (w.available === false) { dropWallet(w); return; }
        if (w.available && w.actions) {
          clearTimeout(w.deadline);
          w.status = 'ready';
          if (wallet === w) renderWallet();
        }
      };
      Promise.all([
        loadStripeJs(),
        post('/api/checkout', { scope: scope, gift: true, ui: 'wallet', locale: EN ? 'en' : 'ru', utm: utm() })
      ]).then(function (r) {
        if (w.status !== 'loading' || wallet !== w) return;
        var StripeJs = r[0];
        var res = r[1];
        if (!StripeJs || !res.ok || !res.data.clientSecret) { dropWallet(w); return; }
        if (!stripe) stripe = StripeJs(walletKey, { locale: EN ? 'en' : 'ru', developerTools: { assistant: { enabled: false } } });
        var sdk = stripe.initCheckoutElementsSdk({
          clientSecret: res.data.clientSecret,
          elementsOptions: { appearance: { variables: { borderRadius: '2px' } } }
        });
        var el = sdk.createExpressCheckoutElement({
          buttonHeight: 48,
          buttonType: { applePay: 'buy', googlePay: 'buy' },
          paymentMethods: { link: 'never', amazonPay: 'never', paypal: 'never', klarna: 'never' }
        });
        w.element = el;
        el.on('availablepaymentmethodschange', function (e) {
          var m = e && e.paymentMethods;
          var on = function (v) { return v === true || !!(v && v.available); };
          w.kinds = { apple: !!m && on(m.applePay), google: !!m && on(m.googlePay) };
          w.available = w.kinds.apple || w.kinds.google;
          var store = tabStorage();
          try {
            if (store && w.available) store.removeItem(WALLET_NONE_KEY);
            else if (store) store.setItem(WALLET_NONE_KEY, '1');
          } catch (err) { /* ignore */ }
          update();
        });
        el.on('loaderror', function () { dropWallet(w); });
        el.on('confirm', function (e) { confirmWallet(w, e); });
        sdk.loadActions().then(function (loaded) {
          if (!loaded || loaded.type !== 'success') { dropWallet(w); return; }
          w.actions = loaded.actions;
          update();
        }, function () { dropWallet(w); });
        walletHost.textContent = '';
        el.mount(walletHost);
      }).catch(function () { dropWallet(w); });
    };

    // Ключ Stripe приходит в каталоге. Без ключа, в браузере без Apple Pay и Google Pay, в режиме экономии трафика
    // и когда Stripe в этой вкладке уже ответил «кнопок нет», Stripe.js не загружается: остаётся оплата картой.
    var walletPossible = !!walletBox && (window.ApplePaySession || window.PaymentRequest) &&
      !(navigator.connection && navigator.connection.saveData);
    try { if (walletPossible && tabStorage() && tabStorage().getItem(WALLET_NONE_KEY)) walletPossible = false; } catch (e) { /* ignore */ }
    if (walletPossible) {
      fetch('/api/catalog', { credentials: 'same-origin' })
        .then(function (res) { return res.ok ? res.json() : null; })
        .then(function (cat) {
          walletKey = (cat && cat.wallet && cat.wallet.key) || null;
          prepareWallet();
        })
        .catch(function () {});
    }

    form.addEventListener('change', function (e) {
      if (e.target && e.target.name === 'scope') {
        updateLabel();
        prepareWallet(); // у другой программы своя сессия оплаты
      }
    });

    // Вернулась со страницы Stripe кнопкой «Назад»: браузер достаёт страницу из памяти с нажатой кнопкой.
    // Сессия кошелька могла уйти в оплату: готовим новую.
    window.addEventListener('pageshow', function (e) {
      if (!e.persisted) return;
      release();
      if (wallet) dropWallet(wallet);
      prepareWallet();
    });
    // Страница пролежала открытой дольше получаса: сессия кошелька устарела, готовим новую
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible' && wallet && Date.now() - wallet.at >= WALLET_TTL_MS) prepareWallet();
    });

    form.addEventListener('submit', function (e) {
      e.preventDefault();
      if (busy) return;
      var value = (email.value || '').trim();
      if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(value)) {
        email.setAttribute('aria-invalid', 'true');
        showError(T.invalidEmail);
        email.focus();
        return;
      }
      email.removeAttribute('aria-invalid');
      showError('');
      var scope = chosen() ? chosen().value : '';
      busy = true;
      pay.disabled = true;
      pay.textContent = T.sending;
      // Начало оплаты, как у «Купить», с пометкой подарка (window.track пропускает только события из плана)
      track('checkout_start', { slug: scope, kind: 'gift' });
      post('/api/checkout', { scope: scope, email: value, gift: true, locale: EN ? 'en' : 'ru', utm: utm() }).then(function (r) {
        if (r.ok && r.data.url) {
          window.location.assign(r.data.url);
          return;
        }
        release();
        var code = r.data.error;
        if (code === 'invalid_email') {
          email.setAttribute('aria-invalid', 'true');
          showError(T.invalidEmail);
          email.focus();
        } else if (code === 'network') {
          showError(T.errors.network);
        } else {
          showError(T.pay[code] || T.pay.other);
        }
      });
    });
  }

  /* ---------- получила подарок: ввести код ---------- */

  var redeem = document.querySelector('[data-gift-redeem]');
  if (redeem) {
    var input = redeem.querySelector('input[name="code"]');
    var button = redeem.querySelector('button[type="submit"]');
    var result = redeem.querySelector('[data-gift-result]');
    var buttonLabel = button.textContent;
    var sending = false;

    var show = function (text, ok, action) {
      result.innerHTML = '';
      var p = document.createElement('p');
      p.className = 'cab-error' + (ok ? ' cab-error--ok' : '');
      p.textContent = text;
      result.appendChild(p);
      if (action) result.appendChild(action);
      result.hidden = false;
    };

    var link = function (href, text, onClick) {
      var a = document.createElement('a');
      a.className = 'btn-primary gift-result-action';
      a.href = href;
      a.textContent = text;
      if (onClick) a.addEventListener('click', onClick);
      return a;
    };

    var submit = function () {
      if (sending) return;
      var code = (input.value || '').trim();
      if (!code) {
        input.focus();
        return;
      }
      sending = true;
      button.disabled = true;
      button.textContent = T.checking;
      post('/api/gift/redeem', { code: code }).then(function (r) {
        sending = false;
        button.disabled = false;
        button.textContent = buttonLabel;
        var d = r.data;
        var title = titleOf(d.title || (d.gift && d.gift.title));
        if (r.ok) {
          var store = tabStorage();
          if (store) store.removeItem(CODE_KEY);
          input.removeAttribute('aria-invalid');
          // Активирован: поле и кнопка больше не нужны, остаются ответ и «Открыть программу»
          redeem.classList.add('is-done');
          show(d.again ? T.again(title) : T.done(title, d.expiresAt ? dateText(d.expiresAt) : ''), true,
            link(PREFIX + '/account/#/c/' + encodeURIComponent(d.scope), T.open));
          return;
        }
        if (d.error === 'login_required') {
          // Код годится: войти и вернуться сюда, код ждёт во вкладке
          show(T.loginText(title, termText(d.gift && d.gift.term)), true,
            link(PREFIX + '/login/?next=' + encodeURIComponent(PREFIX + '/gift/?redeem=1#redeem'), T.login, function () {
              var store = tabStorage();
              if (store) store.setItem(CODE_KEY, code);
            }));
          return;
        }
        var store2 = tabStorage();
        if (store2) store2.removeItem(CODE_KEY);
        if (d.error === 'invalid_code') input.setAttribute('aria-invalid', 'true');
        var message = d.error === 'already_owned' ? T.errors.already_owned(title) : T.errors[d.error] || T.errors.network;
        show(message, false);
      });
    };

    redeem.addEventListener('submit', function (e) {
      e.preventDefault();
      submit();
    });
    input.addEventListener('input', function () { input.removeAttribute('aria-invalid'); });

    // Ссылка из сертификата: /gift/#LILY-XXXX-XXXX
    var hash = '';
    try {
      hash = decodeURIComponent((window.location.hash || '').slice(1));
    } catch (e) {
      hash = '';
    }
    if (/^LILY-[A-Z0-9]{4}-[A-Z0-9]{4}$/i.test(hash)) {
      input.value = hash.toUpperCase();
      if (window.history && window.history.replaceState) window.history.replaceState(null, '', window.location.pathname + window.location.search + '#redeem');
      var box = document.getElementById('redeem');
      if (box && box.scrollIntoView) box.scrollIntoView();
    }

    // Вернулась после входа: код ждал во вкладке, активируем сразу
    var params = new URLSearchParams(window.location.search);
    var saved = tabStorage() && tabStorage().getItem(CODE_KEY);
    if (params.get('redeem') === '1' && saved) {
      input.value = saved;
      var box2 = document.getElementById('redeem');
      if (box2 && box2.scrollIntoView) box2.scrollIntoView();
      submit();
    }
  }

  /* ---------- сертификат: распечатать, переслать ---------- */

  var printBtn = document.querySelector('[data-gift-print]');
  if (printBtn) {
    printBtn.addEventListener('click', function () {
      window.print();
    });
  }

  var shareBtn = document.querySelector('[data-gift-share]');
  if (shareBtn) {
    var msg = document.querySelector('[data-gift-share-msg]');
    var text = shareBtn.getAttribute('data-share-text') || '';
    var say = function (t) { if (msg) msg.textContent = t; };
    shareBtn.addEventListener('click', function () {
      if (navigator.share) {
        navigator.share({ title: shareBtn.getAttribute('data-share-title') || '', text: text }).catch(function () {});
        return;
      }
      var fallback = function () { say(T.copyFailed + ' ' + text); };
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(text).then(function () { say(T.copied); }, fallback);
      } else {
        fallback();
      }
    });
  }
})();
