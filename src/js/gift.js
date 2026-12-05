/* ============================================
   GIFT — подарочный сертификат (с 05.12.2026)
   Страница /gift/ (server/pages/gift.ts):
   - [data-gift-form]: программа и почта → POST /api/checkout { gift: true } → страница оплаты Stripe;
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
        copyFailed: 'Copy this text and send it:'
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
        copyFailed: 'Скопируй этот текст и отправь:'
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
    var payLabel = pay.getAttribute('data-label') || pay.textContent;
    var busy = false;

    var chosen = function () { return form.querySelector('input[name="scope"]:checked'); };
    var updateLabel = function () {
      var c = chosen();
      pay.textContent = payLabel.replace('{price}', c ? c.getAttribute('data-price') : '');
    };
    form.addEventListener('change', function (e) {
      if (e.target && e.target.name === 'scope') updateLabel();
    });

    var showError = function (text) {
      error.textContent = text;
      error.hidden = !text;
    };

    // Вошла: сертификат по умолчанию на почту кабинета (поменять можно)
    fetch('/api/me', { credentials: 'same-origin' })
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (me) {
        if (me && me.user && me.user.email && !email.value) email.value = me.user.email;
      })
      .catch(function () {});

    var release = function () {
      busy = false;
      pay.disabled = false;
      updateLabel();
    };
    // Вернулась со страницы Stripe кнопкой «Назад»: браузер достаёт страницу из памяти с нажатой кнопкой
    window.addEventListener('pageshow', function (e) {
      if (e.persisted) release();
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
