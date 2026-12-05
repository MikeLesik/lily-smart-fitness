/* ============================================
   WAITLIST — лист ожидания программы «Скоро» (с 05.12.2026)
   Форма [data-waitlist="<slug>"] на странице программы (server/pages/program.ts, блок «Скоро»).
   POST /api/waitlist { scope, email, locale, utm } → одно письмо, когда программа откроется
   (его рассылает админ). Язык по <html lang>. Без встроенных скриптов: политика содержимого.
   ============================================ */

(function () {
  'use strict';

  var form = document.querySelector('[data-waitlist]');
  if (!form) return;

  var EN = (document.documentElement.getAttribute('lang') || '').indexOf('en') === 0;
  var T = EN
    ? {
        sending: 'Sending…',
        done: function (email) { return 'Done. We will email ' + email + ' when the program opens.'; },
        already: 'This email is already on the list. We will write when the program opens.',
        invalid: 'Check the email: it has a typo.',
        onSale: 'The program is already open. Refresh the page to buy it.',
        limit: 'Too many tries. Please try again later.',
        network: 'No connection to the server. Please try again.'
      }
    : {
        sending: 'Отправляем…',
        done: function (email) { return 'Готово. Когда программа откроется, пришлём письмо на ' + email + '.'; },
        already: 'Этот адрес уже в списке. Напишем, когда программа откроется.',
        invalid: 'Проверь адрес: в нём ошибка.',
        onSale: 'Программа уже открыта. Обнови страницу, чтобы купить.',
        limit: 'Слишком много попыток. Попробуй позже.',
        network: 'Нет связи с сервером. Попробуй ещё раз.'
      };

  var input = form.querySelector('input[type="email"]');
  var button = form.querySelector('button[type="submit"]');
  var msg = form.querySelector('.prg-wait-msg');
  var label = button.textContent;

  function say(text, ok) {
    msg.textContent = text;
    msg.hidden = false;
    msg.classList.toggle('is-ok', Boolean(ok));
  }

  function utm() {
    try {
      var raw = localStorage.getItem('lily_utm');
      var v = raw ? JSON.parse(raw) : null;
      return v && typeof v === 'object' ? v : {};
    } catch (e) {
      return {};
    }
  }

  form.addEventListener('submit', function (e) {
    e.preventDefault();
    var email = (input.value || '').trim();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email)) {
      say(T.invalid);
      input.focus();
      return;
    }
    button.disabled = true;
    button.textContent = T.sending;
    fetch('/api/waitlist', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ scope: form.getAttribute('data-waitlist'), email: email, locale: EN ? 'en' : 'ru', utm: utm() })
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (res.ok) {
          // Записали: поле и кнопка больше не нужны, остаётся строка с ответом
          input.hidden = true;
          button.hidden = true;
          say(data.added === false ? T.already : T.done(email), true);
          return;
        }
        say(data.error === 'invalid_email' ? T.invalid : data.error === 'on_sale' ? T.onSale : data.error === 'limit' ? T.limit : T.network);
      });
    }, function () {
      say(T.network);
    }).then(function () {
      button.disabled = false;
      button.textContent = label;
    });
  });
})();
