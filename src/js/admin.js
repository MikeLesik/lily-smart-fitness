/* ============================================
   ADMIN — /admin/ (только для email из ADMIN_EMAILS)
   Вид с 05.12.2026 (задача Михаила «сделай по дизайну админку качественно»):
   сверху сводка (продажи, вопросы, новые люди, последние покупки), под ней
   навигация по разделам, каждый раздел карточкой: вопросы с сайта, люди,
   выдать доступ, уведомления в Telegram, выгрузка в CSV.
   Под сводкой «Аналитика»: посетители, путь к покупке, столбики по дням,
   откуда пришли, окно чата (/api/admin/analytics, данные из PostHog).
   API: /api/admin/summary, /api/admin/analytics, /api/admin/users, /api/admin/grant, /api/admin/revoke,
        /api/admin/export, /api/admin/telegram, /api/admin/questions, /api/admin/waitlist, /api/admin/emails, /api/catalog.
   «Вопросы с сайта»: то, что посетительницы передали Лиле из окна
   «Задать вопрос» (js/chat.js), с отметкой «Отвечено».
   «Письма» (с 06.12.2026): письма-цепочки (server/email-chains.ts), включена ли цепочка, счётчики,
   текст каждого письма и пробное письмо себе на почту.
   С 26.12.2026 (Михаил: «Все делай» про шесть доработок):
   «Сегодня» (/api/admin/today): кому написать самой; «Реклама» (/api/admin/ads): расход из Meta рядом с заявками
   и покупками сайта; у человека «История» (видео, письма, начатая оплата, лист ожидания), пометка «тест»,
   продление доступа, оплата переводом и письмо «Доступ открыт» заново (/api/admin/user, /api/admin/entitlement);
   в «Письмах» кому ушло, доставка и очередь на 7 дней; в листе ожидания список почт и удаление записи.
   ============================================ */

(function () {
  'use strict';

  var app = document.getElementById('app');
  var catalog = { categories: [], bundles: [] };
  var searchTimer = null;
  /** Период раздела «Аналитика», дней. */
  var PERIODS = [7, 30, 90];
  var period = 30;
  var analyticsSeq = 0;
  var chartDays = [];
  var chartMode = 'visitors';
  /** Раздел «Письма»: ответ /api/admin/emails и язык, на котором показываем темы, текст и шлём пробное. */
  var mails = null;
  var mailLang = 'ru';
  /** Очередь писем на 7 дней (/api/admin/emails?queue=7): null, пока не загружена или не загрузилась. */
  var queue = null;
  var queueFailed = false;
  /** Ответ /api/admin/today: перерисовывается, когда догружаются письма (названия писем берутся из них). */
  var todayData = null;
  /** Люди из последнего ответа /api/admin/users по id: из них рисуется «История». */
  var people = {};
  /** Строка под карточкой человека после перечитывания списка: id → текст. */
  var personNote = {};
  /** Период раздела «Реклама», дней. */
  var adsPeriod = 7;
  var adsSeq = 0;
  /** Программа, у которой список листа ожидания остаётся открытым после удаления записи. */
  var waitOpen = '';
  var DAY = 86400;

  function nowSec() {
    return Math.floor(Date.now() / 1000);
  }

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function api(path, body) {
    var opts = { credentials: 'same-origin', headers: {} };
    if (body !== undefined) {
      opts.method = 'POST';
      opts.headers['content-type'] = 'application/json';
      opts.body = JSON.stringify(body);
    }
    return fetch(path, opts).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        return { ok: res.ok, status: res.status, data: data };
      });
    }, function () {
      return { ok: false, status: 0, data: { error: 'network' } };
    });
  }

  function date(sec) {
    return new Date(sec * 1000).toLocaleDateString('ru-RU', { day: '2-digit', month: '2-digit', year: 'numeric' });
  }

  function shortDate(sec) {
    return new Date(sec * 1000).toLocaleDateString('ru-RU', { day: 'numeric', month: 'short' }).replace('.', '');
  }

  /** Сумма в центах, как на сайте: «€69», «€69,50», «€1 380»; не евро: «25 USD». */
  function money(amount, currency) {
    var cur = String(currency || 'eur').toUpperCase();
    var whole = amount % 100 === 0;
    var n = (amount / 100).toLocaleString('ru-RU', { minimumFractionDigits: whole ? 0 : 2, maximumFractionDigits: whole ? 0 : 2 });
    if (cur === 'EUR') return '€' + n;
    if (cur === 'RUB') return n + ' ₽';
    return n + ' ' + cur;
  }

  /** Сколько прошло: «сегодня», «вчера», «5 дней назад». */
  function ago(sec) {
    var d = Math.floor((nowSec() - sec) / DAY);
    if (d <= 0) return 'сегодня';
    if (d === 1) return 'вчера';
    return d + ' ' + plural(d, ['день', 'дня', 'дней']) + ' назад';
  }

  /** Поле формы по имени. */
  function field(form, name) {
    return form.querySelector('[name="' + name + '"]');
  }

  /** Сумма из поля: '' → null (не указана), «6500», «6 500,50» → копейки, иначе NaN. */
  function parseAmount(raw) {
    var v = String(raw || '').replace(/\s/g, '').replace(',', '.');
    if (!v) return null;
    if (!/^\d+(\.\d{1,2})?$/.test(v)) return NaN;
    return Math.round(parseFloat(v) * 100);
  }

  var CURRENCIES = [['rub', '₽ рубли'], ['eur', '€ евро'], ['usd', '$ доллары']];

  function currencyOptions(selected) {
    return CURRENCIES.map(function (c) {
      return '<option value="' + c[0] + '"' + (c[0] === selected ? ' selected' : '') + '>' + c[1] + '</option>';
    }).join('');
  }

  /** Название видео по id из каталога; незнакомое остаётся id. */
  function videoTitle(id) {
    var found = null;
    catalog.categories.forEach(function (c) {
      (c.videos || []).forEach(function (v) { if (v.id === id) found = v; });
    });
    return found && found.title ? found.title.ru : id;
  }

  function plural(n, forms) {
    var a = Math.abs(n) % 100, b = a % 10;
    if (a > 10 && a < 20) return forms[2];
    if (b > 1 && b < 5) return forms[1];
    if (b === 1) return forms[0];
    return forms[2];
  }

  var SOURCE = { stripe: 'покупка', manual: 'вручную', free: 'бесплатно' };

  // Подарочный код к заказу: кто и когда активировал или до какого дня ждёт
  function giftLine(g) {
    if (g.status === 'redeemed') return 'код ' + g.code + ' · активировала ' + (g.redeemedBy || '?') + ' ' + date(g.redeemedAt);
    if (g.status === 'cancelled') return 'код ' + g.code + ' · отменён';
    if (g.validUntil && g.validUntil * 1000 < Date.now()) return 'код ' + g.code + ' · не активирован, срок вышел ' + date(g.validUntil);
    return 'код ' + g.code + ' · ждёт активации до ' + date(g.validUntil);
  }

  function scopeTitle(scope) {
    var item = catalog.categories.concat(catalog.bundles).find(function (c) { return c.slug === scope; });
    return item ? item.title.ru : scope;
  }

  function scopeOptions() {
    return catalog.categories.concat(catalog.bundles).map(function (c) {
      return '<option value="' + esc(c.slug) + '">' + esc(c.title.ru) + (c.free ? ' (бесплатно)' : '') + '</option>';
    }).join('');
  }

  function card(id, title, hint, body) {
    return '<section class="adm-card" id="' + id + '" aria-labelledby="' + id + '-title">' +
      '<div class="adm-card-head">' +
        '<h2 class="adm-h2" id="' + id + '-title">' + title + '</h2>' +
        (hint ? '<p class="adm-hint">' + hint + '</p>' : '') +
      '</div>' + body +
    '</section>';
  }

  function renderShell() {
    var today = new Date().toLocaleDateString('ru-RU', { weekday: 'long', day: 'numeric', month: 'long' });
    app.innerHTML =
      '<div class="adm-top">' +
        '<h1 class="adm-title">Админка</h1>' +
        '<p class="adm-today">' + esc(today.charAt(0).toUpperCase() + today.slice(1)) + '</p>' +
      '</div>' +

      '<nav class="adm-nav" aria-label="Разделы админки">' +
        '<a href="#today">Сегодня<span class="adm-count" id="nav-today" hidden></span></a>' +
        '<a href="#summary">Сводка</a>' +
        '<a href="#analytics">Аналитика</a>' +
        '<a href="#ads">Реклама</a>' +
        '<a href="#questions">Вопросы<span class="adm-count" id="nav-q" hidden></span></a>' +
        '<a href="#people">Люди</a>' +
        '<a href="#grant">Выдать доступ</a>' +
        '<a href="#telegram">Telegram</a>' +
        '<a href="#emails">Письма</a>' +
        '<a href="#waitlist">Лист ожидания</a>' +
        '<a href="#export">Выгрузка</a>' +
      '</nav>' +

      card('today', 'Сегодня', 'Кому стоит написать самой: начала оплату и не закончила, доступ открыт, а тренировки не начаты, доступ кончается. Свои и тестовые учётки сюда не попадают.',
        '<div id="today-body" aria-live="polite"><p class="adm-hint">Загружаем…</p></div>') +

      card('summary', 'Сводка', '', '<div id="summary-body"><p class="adm-hint">Загружаем…</p></div>') +

      card('analytics', 'Аналитика', 'Сколько людей зашло на сайт, где они уходят по пути к покупке и откуда пришли. Только боевой сайт, без твоих заходов.',
        '<div class="adm-seg" role="group" aria-label="Период">' +
          PERIODS.map(function (d) {
            return '<button type="button" class="adm-seg-btn" data-days="' + d + '" aria-pressed="' + (d === period ? 'true' : 'false') + '">' + d + ' ' + plural(d, ['день', 'дня', 'дней']) + '</button>';
          }).join('') +
        '</div>' +
        '<div id="analytics-body" aria-live="polite"><p class="adm-hint">Загружаем…</p></div>') +

      card('ads', 'Реклама', 'Сколько потрачено в Meta и что с этого получил сайт. Из Meta цифры только читаются.',
        '<div class="adm-seg" role="group" aria-label="Период рекламы">' +
          PERIODS.map(function (d) {
            return '<button type="button" class="adm-seg-btn" data-ads-days="' + d + '" aria-pressed="' + (d === adsPeriod ? 'true' : 'false') + '">' + d + ' ' + plural(d, ['день', 'дня', 'дней']) + '</button>';
          }).join('') +
        '</div>' +
        '<div id="ads-body" aria-live="polite"><p class="adm-hint">Загружаем…</p></div>') +

      card('questions', 'Вопросы с сайта', 'Что посетительницы передали Лиле из окна «Задать вопрос». Ответь в Telegram или письмом и отметь «Отвечено».',
        '<div id="questions-body" aria-live="polite"><p class="adm-hint">Загружаем…</p></div>') +

      card('people', 'Люди', 'Все, кто входил на сайт: доступы, заказы и история. Новые сверху. Тестовая учётка работает как обычная, но не идёт в цифры сводки, блока «Сегодня» и рекламы.',
        '<label class="adm-search"><span class="visually-hidden">Поиск по email</span>' +
          '<input class="cab-input" type="search" id="search" placeholder="Поиск по email" autocomplete="off"></label>' +
        '<p class="adm-hint adm-found" id="found" aria-live="polite"></p>' +
        '<div class="adm-people" id="users"></div>') +

      card('grant', 'Выдать доступ', 'Например, после оплаты переводом. Если такого email ещё нет, человек появится в списке и войдёт по коду из письма. Сумму можно не указывать; указанная попадёт в сводку и в выгрузку покупателей.',
        '<form class="adm-form adm-form--grant" id="grant-form" novalidate>' +
          '<label><span class="adm-field">Email</span><input class="cab-input" type="email" name="email" autocomplete="off" required></label>' +
          '<label><span class="adm-field">Программа</span><select class="adm-select" name="scope">' + scopeOptions() + '</select></label>' +
          '<label><span class="adm-field">Оплата, если была</span><input class="cab-input" type="text" name="amount" inputmode="decimal" autocomplete="off" placeholder="6500"></label>' +
          '<label><span class="adm-field">Валюта</span><select class="adm-select" name="currency">' + currencyOptions('rub') + '</select></label>' +
          '<label class="adm-form-wide"><span class="adm-field">Заметка</span><input class="cab-input" type="text" name="note" maxlength="200" autocomplete="off" placeholder="перевод на карту"></label>' +
          '<button type="submit" class="btn-primary">Выдать</button>' +
        '</form>' +
        '<p class="adm-msg" id="grant-msg" role="status" hidden></p>') +

      card('telegram', 'Уведомления в Telegram', '',
        '<div id="tg" aria-live="polite"><p class="adm-hint">Загружаем…</p></div>' +
        '<p class="adm-msg" id="tg-msg" role="status" hidden></p>') +

      card('emails', 'Письма', 'Письма, которые сайт шлёт сам: советы после бесплатного урока (только с согласия) и служебные всем, у кого открыта программа (оплата на сайте или ручная выдача). Тексты черновые, до Лили. Пробное письмо придёт тебе на почту с пометкой [проба].',
        '<div id="emails-body"><p class="adm-hint">Загружаем…</p></div>') +

      card('waitlist', 'Лист ожидания', 'Кто оставил почту у программы «Скоро». Когда программу можно купить, отправь им одно письмо о старте.',
        '<div id="waitlist-body" aria-live="polite"><p class="adm-hint">Загружаем…</p></div>' +
        '<p class="adm-msg" id="waitlist-msg" role="status" hidden></p>') +

      card('export', 'Выгрузка', 'Таблицы для Excel и Google Sheets.',
        '<div class="adm-actions">' +
          '<a class="cab-secondary" href="/api/admin/export?type=buyers">Покупатели (CSV)</a>' +
          '<a class="cab-secondary" href="/api/admin/export?type=leads">Лиды бесплатного урока (CSV)</a>' +
        '</div>');

    document.getElementById('grant-form').addEventListener('submit', onGrant);
    document.getElementById('search').addEventListener('input', function () {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(loadUsers, 300);
    });
    document.getElementById('users').addEventListener('click', onRevoke);
    document.getElementById('users').addEventListener('click', onPersonClick);
    document.getElementById('users').addEventListener('submit', onPaySubmit);
    document.getElementById('today-body').addEventListener('click', onTodayClick);
    document.querySelector('#ads .adm-seg').addEventListener('click', onAdsPeriodClick);
    document.getElementById('tg').addEventListener('click', onTelegramClick);
    document.getElementById('waitlist-body').addEventListener('click', onWaitlistClick);
    document.getElementById('tg').addEventListener('change', onTelegramChange);
    document.getElementById('questions-body').addEventListener('click', onQuestionClick);
    document.getElementById('emails-body').addEventListener('click', onEmailsClick);
    document.querySelector('#analytics .adm-seg').addEventListener('click', onPeriodClick);
    loadToday();
    loadSummary();
    loadAnalytics();
    loadAds();
    loadTelegram();
    loadQuestions();
    loadWaitlist();
    loadEmails();
    loadQueue();
  }

  /* ---------- Сегодня: кому написать самой ---------- */

  function mailto(email, subject) {
    return 'mailto:' + esc(email) + (subject ? '?subject=' + encodeURIComponent(subject) : '');
  }

  /**
   * Название письма, в теме которого есть подстановки (программа, рецепт, дата): тема из content/emails.json без них.
   * Образец темы из раздела «Письма» здесь не годится: он про программу и дату образца, а не этой женщины.
   */
  var MAIL_NAME = {
    'lead-recipe': 'Рецепт от Лили',
    'lead-workout-tips': 'На что смотреть, когда повторяешь тренировку',
    'lead-3': 'Что внутри программы',
    'lead-faq': 'Три вопроса о программе',
    'price-rise': 'Цена программы вырастет',
    'checkout-2': 'Остались вопросы о программе?',
    'start-nudge': 'С чего начать программу',
    'new-workout': 'Новая тренировка в программе',
    'access-ending': 'Доступ к программе заканчивается'
  };

  /** Название письма по ключу из журнала («start-nudge:glutes»): короткое или тема письма. Письма ещё не загружены: сам ключ. */
  function letterTitle(key) {
    var base = String(key).split(':')[0];
    if (MAIL_NAME[base]) return MAIL_NAME[base];
    var l = (mails && mails.letters || []).find(function (x) { return x.key === base; });
    return l ? l.subject.ru : base;
  }

  /** Сколько осталось до конца доступа или когда он закончился. */
  function termText(expiresAt) {
    if (expiresAt <= nowSec()) return 'закончился ' + ago(expiresAt);
    var n = Math.ceil((expiresAt - nowSec()) / DAY);
    return plural(n, ['остался', 'осталось', 'осталось']) + ' ' + n + ' ' + plural(n, ['день', 'дня', 'дней']) + ', до ' + date(expiresAt);
  }

  function todayRow(email, sub, subject) {
    return '<li class="adm-row">' +
      '<span class="adm-row-main"><span class="adm-row-title">' + esc(email) + '</span>' +
        '<span class="adm-row-sub">' + esc(sub) + '</span></span>' +
      '<span class="adm-row-side adm-row-tools">' +
        '<a class="adm-link" href="' + mailto(email, subject) + '">Написать</a>' +
        '<button type="button" class="adm-link" data-person="' + esc(email) + '">Карточка</button>' +
      '</span>' +
    '</li>';
  }

  function todayGroup(kind, title, rows) {
    return rows.length ? '<h3 class="adm-h3">' + title + '</h3><ul class="adm-rows" data-today="' + kind + '">' + rows.join('') + '</ul>' : '';
  }

  var CHECKOUT_MAILS = ['писем о ней ещё не было', 'первое письмо ушло', 'оба письма ушли'];

  function renderToday(d) {
    var unpaid = d.unpaid.map(function (r) {
      return todayRow(r.email, scopeTitle(r.scope) + ' · ' + ago(r.startedAt) + ' · ' + CHECKOUT_MAILS[Math.min(r.letters.length, 2)], scopeTitle(r.scope));
    });
    var idle = d.notStarted.map(function (r) {
      return todayRow(r.email, scopeTitle(r.scope) + ' · доступ открыт ' + ago(r.grantedAt) + ' · ' + (SOURCE[r.source] || r.source), scopeTitle(r.scope));
    });
    var ending = d.ending.map(function (r) {
      return todayRow(r.email, scopeTitle(r.scope) + ' · ' + termText(r.expiresAt), scopeTitle(r.scope));
    });
    var bounced = d.bounced.map(function (r) {
      return todayRow(r.email, 'письмо «' + letterTitle(r.letter) + '» · ' + ago(r.bouncedAt) + ' · почта его не приняла', '');
    });
    var questions = d.questions
      ? '<ul class="adm-rows" data-today="questions"><li class="adm-row">' +
          '<span class="adm-row-main"><span class="adm-row-title">Вопросы без ответа: ' + d.questions + '</span>' +
            '<span class="adm-row-sub">передали Лиле из окна «Задать вопрос»</span></span>' +
          '<span class="adm-row-side"><a class="adm-link" href="#questions">Открыть</a></span>' +
        '</li></ul>'
      : '';
    var n = unpaid.length + idle.length + ending.length + bounced.length + (d.questions ? 1 : 0);
    var badge = document.getElementById('nav-today');
    badge.hidden = !n;
    badge.textContent = n ? String(n) : '';
    if (!n) {
      return '<p class="adm-hint adm-empty">Сегодня писать некому: начатых оплат без покупки, доступов без единой тренировки и заканчивающихся сроков нет.</p>';
    }
    return questions +
      todayGroup('unpaid', 'Начали оплату и не оплатили', unpaid) +
      todayGroup('notStarted', 'Доступ открыт, а тренировки не начаты', idle) +
      todayGroup('ending', 'Доступ кончается', ending) +
      todayGroup('bounced', 'Письмо не дошло', bounced);
  }

  function showToday() {
    if (todayData) document.getElementById('today-body').innerHTML = renderToday(todayData);
  }

  function loadToday() {
    api('/api/admin/today').then(function (res) {
      if (!res.ok) {
        todayData = null;
        document.getElementById('today-body').innerHTML = '<p class="adm-hint">Не получилось загрузить список на сегодня. Обнови страницу.</p>';
        return;
      }
      todayData = res.data;
      showToday();
    });
  }

  /** «Карточка»: находит человека в разделе «Люди» и показывает его. */
  function onTodayClick(e) {
    var btn = e.target.closest('[data-person]');
    if (!btn) return;
    document.getElementById('search').value = btn.getAttribute('data-person');
    loadUsers();
    var box = document.getElementById('people');
    if (box.scrollIntoView) box.scrollIntoView({ block: 'start' });
  }

  /* ---------- Сводка: продажи, вопросы, новые люди, последние покупки ---------- */

  function stat(label, value, sub, href) {
    var inner = '<span class="adm-stat-label">' + esc(label) + '</span>' +
      '<span class="adm-stat-value">' + esc(value) + '</span>' +
      (sub ? '<span class="adm-stat-sub">' + esc(sub) + '</span>' : '');
    return href
      ? '<a class="adm-stat adm-stat--link" href="' + href + '">' + inner + '</a>'
      : '<div class="adm-stat">' + inner + '</div>';
  }

  function salesSub(s) {
    return s.count ? money(s.sum, 'eur') : 'продаж нет';
  }

  function renderSummary(d) {
    var orders = ['заказ', 'заказа', 'заказов'];
    var stats =
      '<div class="adm-stats">' +
        stat('Продажи сегодня', String(d.sales.today.count), salesSub(d.sales.today)) +
        stat('За 7 дней', String(d.sales.week.count), salesSub(d.sales.week)) +
        stat('За 30 дней', String(d.sales.month.count), salesSub(d.sales.month)) +
        stat('Всего', String(d.sales.total.count), d.sales.total.count ? money(d.sales.total.sum, 'eur') + (d.refunds ? ' · возвратов ' + d.refunds : '') : 'продаж нет') +
        stat('Вопросы ждут ответа', String(d.questions.waiting), d.questions.waiting ? 'открыть' : 'все отвечены', '#questions') +
        stat('Новые люди за 7 дней', String(d.users.week), 'всего ' + d.users.total) +
        stat('Лиды урока за 7 дней', String(d.leads.week), 'всего ' + d.leads.total) +
      '</div>' +
      // Оплаты переводом записаны у доступов, выданных вручную; в евро не пересчитываются, поэтому отдельной строкой
      (d.manual && d.manual.length
        ? '<p class="adm-hint adm-manual">Оплаты переводом (доступы, выданные вручную): ' + d.manual.map(function (m) {
            return esc(money(m.sum, m.currency)) + ' · ' + m.count;
          }).join(', ') + '</p>'
        : '');
    var recent = d.recent.length
      ? '<h3 class="adm-h3">Последние покупки</h3><ul class="adm-rows">' + d.recent.map(function (o) {
          var refunded = o.status === 'refunded';
          return '<li class="adm-row' + (refunded ? ' adm-row--off' : '') + '">' +
            '<span class="adm-row-main"><span class="adm-row-title">' + esc((o.gift ? 'Подарок: ' : '') + (o.items.map(scopeTitle).join(', ') || 'заказ')) + '</span>' +
              '<span class="adm-row-sub">' + esc(o.email) + '</span></span>' +
            '<span class="adm-row-side"><span class="adm-row-title">' + esc(money(o.amount, o.currency)) + '</span>' +
              '<span class="adm-row-sub">' + esc(refunded ? 'возврат · ' + shortDate(o.createdAt) : shortDate(o.createdAt)) + '</span></span>' +
          '</li>';
        }).join('') + '</ul>'
      : '<p class="adm-hint adm-empty">Покупок пока нет: ' + d.sales.total.count + ' ' + plural(d.sales.total.count, orders) + '.</p>';
    return stats + recent;
  }

  function loadSummary() {
    api('/api/admin/summary').then(function (res) {
      document.getElementById('summary-body').innerHTML = res.ok
        ? renderSummary(res.data)
        : '<p class="adm-hint">Не получилось загрузить сводку. Обнови страницу.</p>';
    });
  }

  /* ---------- Аналитика: посетители, путь к покупке, по дням, откуда пришли, окно чата ---------- */

  var SOURCE_NAME = {
    instagram: 'Instagram',
    telegram: 'Telegram',
    tiktok: 'TikTok',
    google: 'Google',
    yandex: 'Яндекс',
    facebook: 'Facebook',
    meta_ads: 'Реклама Meta',
    direct: 'Напрямую или из закладок',
  };
  var PEOPLE = ['человек', 'человека', 'человек'];

  /** Доля в процентах: «38%», «4,5%», «<1%». */
  function pct(part, whole) {
    if (!whole || !part) return '0%';
    var p = (part / whole) * 100;
    if (p < 1) return '<1%';
    return (p < 10 ? (Math.round(p * 10) / 10).toLocaleString('ru-RU') : String(Math.round(p))) + '%';
  }

  /** «2026-12-05» → «5 дек». */
  function dayLabel(iso) {
    var p = iso.split('-');
    var d = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2]));
    return d.toLocaleDateString('ru-RU', { day: 'numeric', month: 'short', timeZone: 'UTC' }).replace('.', '');
  }

  /** Посетители против прошлого такого же периода. before null: прошлый период раньше, чем начали считать посетителей. */
  function change(now, before, days) {
    if (before === null || before === undefined) return 'сравнить пока не с чем';
    if (!before) return now ? 'раньше заходов не было' : 'заходов нет';
    var p = Math.round(((now - before) / before) * 100);
    return (p > 0 ? '+' : p < 0 ? '−' : '±') + Math.abs(p) + '% к прошлым ' + days + ' ' + plural(days, ['дню', 'дням', 'дням']);
  }

  function sourceName(s) {
    return SOURCE_NAME[s] || s;
  }

  function renderFunnel(f) {
    var steps = [
      ['Зашли на сайт', f.visitors],
      ['Открыли страницу программы', f.program],
      ['Смотрели превью', f.preview],
      ['Нажали «Купить»', f.buy || 0],
      ['Начали оплату', f.checkout],
      ['Оплатили', f.bought],
    ];
    return '<h3 class="adm-h3">Путь к покупке</h3>' +
      '<ol class="adm-funnel">' + steps.map(function (s, i) {
        var share = f.visitors ? s[1] / f.visitors : 0;
        return '<li class="adm-step">' +
          '<span class="adm-step-head"><span class="adm-step-label">' + esc(s[0]) + '</span>' +
            '<span class="adm-step-n">' + s[1] + (i ? ' <span class="adm-step-pct">' + pct(s[1], f.visitors) + '</span>' : '') + '</span></span>' +
          '<span class="adm-track" aria-hidden="true"><span class="adm-fill" data-w="' + (s[1] ? Math.max(share * 100, 0.8) : 0).toFixed(1) + '"></span></span>' +
        '</li>';
      }).join('') + '</ol>' +
      '<p class="adm-hint">Каждый человек считается один раз, проценты от зашедших. Точное число продаж в сводке.</p>';
  }

  /** Название страны по двухбуквенному коду: «ES» → «Испания». Пустой код: страна не определена. */
  var REGION = (function () {
    try { return new Intl.DisplayNames(['ru'], { type: 'region' }); } catch (e) { return null; }
  })();
  function countryName(code) {
    if (!code) return 'Страна не определена';
    try { return (REGION && REGION.of(code)) || code; } catch (e) { return code; }
  }

  /** Строки «кто пришёл и докуда дошёл»: первые семь, остальные одной строкой «другие». key: поле с названием, name: как его показать. */
  function renderRows(title, kind, list, total, key, name, hint) {
    if (!list || !list.length) return '';
    var top = list.slice(0, 7).map(function (s) { return { title: name(s[key]), s: s }; });
    var rest = list.slice(7);
    if (rest.length) {
      top.push({
        title: 'другие: ' + rest.length,
        s: rest.reduce(function (t, s) {
          t.visitors += s.visitors; t.program += s.program; t.buy += s.buy || 0; t.checkout += s.checkout; t.bought += s.bought;
          return t;
        }, { visitors: 0, program: 0, preview: 0, buy: 0, checkout: 0, bought: 0 }),
      });
    }
    return '<h3 class="adm-h3">' + title + '</h3><ul class="adm-rows" data-rows="' + kind + '">' + top.map(function (row) {
      var s = row.s;
      var sub = ['программу смотрели ' + s.program];
      if (s.buy) sub.push('нажали «Купить» ' + s.buy);
      if (s.checkout) sub.push('начали оплату ' + s.checkout);
      if (s.bought) sub.push('купили ' + s.bought);
      return '<li class="adm-row">' +
        '<span class="adm-row-main"><span class="adm-row-title">' + esc(row.title) + '</span>' +
          '<span class="adm-row-sub">' + esc(sub.join(' · ')) + '</span></span>' +
        '<span class="adm-row-side"><span class="adm-row-title">' + s.visitors + '</span>' +
          '<span class="adm-row-sub">' + pct(s.visitors, total) + '</span></span>' +
      '</li>';
    }).join('') + '</ul>' + (hint ? '<p class="adm-hint">' + hint + '</p>' : '');
  }

  function renderSources(list, total) {
    return renderRows('Откуда приходят', 'sources', list, total, 'source', sourceName);
  }

  /** Из каких стран (с 06.12.2026): страна первого захода за период, её определяет PostHog по адресу посетителя. */
  function renderCountries(list, total) {
    return renderRows('Из каких стран', 'countries', list, total, 'country', countryName,
      'Страна первого захода за период. С VPN видна страна его сервера.');
  }

  /** Столбики по дням: посетители (или продажи, пока нет PostHog), золотая метка под днём с продажей. */
  function renderChart(d) {
    chartDays = d.daily;
    chartMode = d.funnel ? 'visitors' : 'sales';
    var n = chartDays.length;
    var values = chartDays.map(function (x) { return chartMode === 'visitors' ? x.visitors || 0 : x.sales; });
    var max = Math.max.apply(null, values.concat([1]));
    var W = 10, H = 100, TOP = 86;
    var bars = '', marks = '', hits = '';
    chartDays.forEach(function (x, i) {
      var h = values[i] ? Math.max((values[i] / max) * TOP, 1.5) : 0;
      bars += '<rect class="adm-chart-bar" data-bar="' + i + '" x="' + (i * W + 2) + '" y="' + (TOP - h) + '" width="6" height="' + h + '"></rect>';
      if (x.sales) marks += '<rect class="adm-chart-sale" x="' + (i * W + 2) + '" y="92" width="6" height="8"></rect>';
      hits += '<rect class="adm-chart-hit" data-i="' + i + '" x="' + i * W + '" y="0" width="' + W + '" height="' + H + '"></rect>';
    });
    var label = chartMode === 'visitors' ? 'Посетители по дням' : 'Продажи по дням';
    return '<h3 class="adm-h3">' + label + '</h3>' +
      '<p class="adm-chart-max">больше всего: ' + max + '</p>' +
      '<svg class="adm-chart" viewBox="0 0 ' + n * W + ' ' + H + '" preserveAspectRatio="none" tabindex="0" role="img" aria-label="' +
        esc(label + ' за ' + n + ' ' + plural(n, ['день', 'дня', 'дней']) + ', стрелками можно выбрать день') + '">' +
        '<line class="adm-chart-base" x1="0" x2="' + n * W + '" y1="' + (TOP + 0.5) + '" y2="' + (TOP + 0.5) + '"></line>' +
        bars + marks + hits +
      '</svg>' +
      '<div class="adm-chart-axis"><span>' + esc(dayLabel(chartDays[0].day)) + '</span><span>сегодня</span></div>' +
      '<p class="adm-readout" id="readout" aria-live="polite"></p>' +
      (chartMode === 'visitors'
        ? '<p class="adm-legend"><span class="adm-legend-item"><span class="adm-key adm-key--bar"></span>посетители за день</span>' +
            '<span class="adm-legend-item"><span class="adm-key adm-key--sale"></span>день с продажей</span></p>'
        : '');
  }

  function showDay(i) {
    var x = chartDays[i];
    if (!x) return;
    var parts = [];
    if (chartMode === 'visitors') {
      parts.push(x.visitors === null ? 'посетителей тогда не считали'
        : x.visitors + ' ' + plural(x.visitors, ['посетитель', 'посетителя', 'посетителей']));
    }
    parts.push(x.sales ? x.sales + ' ' + plural(x.sales, ['продажа', 'продажи', 'продаж']) + ' ' + money(x.sum, 'eur') : 'продаж нет');
    var out = document.getElementById('readout');
    if (out) out.innerHTML = '<b>' + esc(dayLabel(x.day)) + '</b>: ' + esc(parts.join(' · '));
    document.querySelectorAll('#analytics .adm-chart-bar').forEach(function (b) {
      b.classList.toggle('is-on', b.getAttribute('data-bar') === String(i));
    });
    var svg = document.querySelector('#analytics .adm-chart');
    if (svg) svg.setAttribute('data-day', String(i));
  }

  function bindChart() {
    var svg = document.querySelector('#analytics .adm-chart');
    if (!svg) return;
    var pick = function (e) {
      var t = e.target.closest ? e.target.closest('[data-i]') : null;
      if (t) showDay(+t.getAttribute('data-i'));
    };
    svg.addEventListener('pointermove', pick);
    svg.addEventListener('click', pick);
    svg.addEventListener('keydown', function (e) {
      var i = +(svg.getAttribute('data-day') || chartDays.length - 1);
      if (e.key === 'ArrowLeft' && i > 0) { showDay(i - 1); e.preventDefault(); }
      if (e.key === 'ArrowRight' && i < chartDays.length - 1) { showDay(i + 1); e.preventDefault(); }
    });
    showDay(chartDays.length - 1);
  }

  /** Период начинается раньше, чем сайт стал узнавать повторные заходы: строка, с какого дня считаются посетители. */
  function sinceNote(d) {
    if (!d.visitorsSince || d.from > d.visitorsSince) return '';
    var p = d.visitorsSince.split('-');
    var date = new Date(Date.UTC(+p[0], +p[1] - 1, +p[2])).toLocaleDateString('ru-RU', { day: 'numeric', month: 'long', timeZone: 'UTC' });
    return '<p class="adm-hint adm-since">Посетителей считаем ' + (+p[2] === 2 ? 'со ' : 'с ') + esc(date) +
      ': раньше сайт не узнавал человека, зашедшего снова на другой день, и считал его заново.</p>';
  }

  function renderAnalytics(d) {
    var days = d.days;
    var head = '';
    if (!d.configured) {
      head = '<p class="adm-msg">Посетители, путь к покупке и источники появятся, когда в сайт будет записан ключ PostHog. Пока здесь только продажи.</p>';
    } else if (d.error) {
      head = '<p class="adm-msg">PostHog сейчас не ответил, посетителей не видно. Попробуй через пару минут.</p>';
    }
    if (!d.funnel) return head + renderChart(d);

    var f = d.funnel;
    var stats = '<div class="adm-stats">' +
      stat('Посетители', String(d.visitors.total), change(d.visitors.total, d.visitors.previous, days)) +
      stat('Открыли программу', String(f.program), pct(f.program, f.visitors) + ' посетителей') +
      stat('Начали оплату', String(f.checkout), pct(f.checkout, f.visitors) + ' посетителей') +
      stat('Продажи', String(d.sales.count), d.sales.count ? money(d.sales.sum, 'eur') : 'продаж нет') +
    '</div>' + sinceNote(d);
    var c = d.chat;
    var chat = '<h3 class="adm-h3">Окно «Задать вопрос»</h3>' +
      '<p class="adm-hint adm-empty">' + (c.opens
        ? 'Открывали ' + c.opens + ' ' + plural(c.opens, ['раз', 'раза', 'раз']) + ' (' + c.people + ' ' + plural(c.people, PEOPLE) + '), ' +
          'вопросов помощнику ' + c.messages + ', передали Лиле ' + c.leads + '.'
        : 'За период окно не открывали.') + '</p>';
    return head + stats + renderFunnel(f) + renderChart(d) + renderSources(d.sources, f.visitors) + renderCountries(d.countries, f.visitors) + chat;
  }

  function loadAnalytics() {
    var seq = ++analyticsSeq;
    var body = document.getElementById('analytics-body');
    body.setAttribute('aria-busy', 'true');
    api('/api/admin/analytics?days=' + period).then(function (res) {
      if (seq !== analyticsSeq) return;
      body.removeAttribute('aria-busy');
      if (!res.ok) {
        body.innerHTML = '<p class="adm-hint">Не получилось загрузить аналитику. Обнови страницу.</p>';
        return;
      }
      body.innerHTML = renderAnalytics(res.data);
      body.querySelectorAll('.adm-fill[data-w]').forEach(function (el) {
        el.style.width = el.getAttribute('data-w') + '%';
      });
      bindChart();
    });
  }

  function onPeriodClick(e) {
    var btn = e.target.closest('[data-days]');
    if (!btn) return;
    period = +btn.getAttribute('data-days');
    document.querySelectorAll('#analytics [data-days]').forEach(function (b) {
      b.setAttribute('aria-pressed', b === btn ? 'true' : 'false');
    });
    loadAnalytics();
  }

  /* ---------- Реклама: расход из Meta и то, что с рекламы получил сайт ---------- */

  var AD_STATUS = {
    ACTIVE: 'идёт', PAUSED: 'на паузе', CAMPAIGN_PAUSED: 'на паузе', ADSET_PAUSED: 'на паузе',
    ARCHIVED: 'в архиве', DELETED: 'удалена', IN_PROCESS: 'на проверке', WITH_ISSUES: 'есть проблема'
  };

  /** Цена одного: расход на число, «€2,36». */
  function per(spend, n, currency) {
    return money(Math.round(spend / n), currency);
  }

  function siteParts(site, spend, currency) {
    var parts = [];
    if (site.leads) parts.push('заявки ' + site.leads + (spend ? ' по ' + per(spend, site.leads, currency) : ''));
    if (site.checkouts) parts.push('начали оплату ' + site.checkouts);
    if (site.purchases) parts.push('покупки ' + site.purchases + (spend ? ' по ' + per(spend, site.purchases, currency) : ''));
    return parts;
  }

  function renderAds(d) {
    var cur = (d.account && d.account.currency) || 'eur';
    var t = d.totals;
    var meta = d.configured && !d.error;
    var head = '';
    if (!d.configured) {
      head = '<p class="adm-msg">Расход, показы и клики появятся, когда в сайт будет записан ключ Meta (META_ADS_TOKEN). Пока здесь только то, что видит сам сайт: заявки и покупки пришедших с рекламы.</p>';
    } else if (d.error === 'account') {
      head = '<p class="adm-msg">Ключ Meta видит несколько рекламных кабинетов. Чтобы сайт не показал чужую рекламу, запиши номер кабинета Лили в META_AD_ACCOUNT. Ниже только то, что видит сам сайт.</p>';
    } else if (d.error) {
      head = '<p class="adm-msg">Meta не ответила (' + esc(d.detail || 'нет ответа') + '). Ниже только то, что видит сам сайт.</p>';
    }
    var buys = t.purchases
      ? (meta && t.spend ? per(t.spend, t.purchases, cur) + ' за покупку · ' : '') + 'выручка ' + money(t.revenue, 'eur')
      : 'покупок нет';
    var stats = '<div class="adm-stats">' +
      (meta
        ? stat('Расход', money(t.spend, cur), t.impressions.toLocaleString('ru-RU') + ' ' + plural(t.impressions, ['показ', 'показа', 'показов'])) +
          stat('Клики', String(t.clicks), t.clicks ? per(t.spend, t.clicks, cur) + ' за клик' : 'кликов нет') +
          stat('Заявки', String(t.leads), t.leads ? (t.spend ? per(t.spend, t.leads, cur) + ' за заявку' : 'с рекламы') : 'заявок нет')
        : stat('Заявки', String(t.leads), t.leads ? 'с рекламы' : 'заявок нет') +
          stat('Начали оплату', String(t.checkouts), t.checkouts ? 'с рекламы' : 'никто не начинал')) +
      stat('Покупки', String(t.purchases), buys) +
    '</div>';

    var campaigns = d.campaigns.length
      ? '<h3 class="adm-h3">Кампании</h3><ul class="adm-rows" data-ads="campaigns">' + d.campaigns.map(function (c) {
          var sub = [AD_STATUS[c.status] || String(c.status || '').toLowerCase() || 'статус неизвестен',
            'показы ' + c.impressions.toLocaleString('ru-RU'), 'клики ' + c.clicks].concat(siteParts(c.site, c.spend, cur));
          if (c.metaLeads !== c.site.leads) sub.push('по счёту Meta заявок ' + c.metaLeads);
          if (c.metaPurchases !== c.site.purchases) sub.push('по счёту Meta покупок ' + c.metaPurchases);
          return '<li class="adm-row">' +
            '<span class="adm-row-main"><span class="adm-row-title">' + esc(c.name) + '</span>' +
              '<span class="adm-row-sub">' + esc(sub.join(' · ')) + '</span></span>' +
            '<span class="adm-row-side"><span class="adm-row-title">' + esc(money(c.spend, cur)) + '</span>' +
              '<span class="adm-row-sub">расход</span></span>' +
          '</li>';
        }).join('') + '</ul>'
      : '';
    var other = d.other.length
      ? '<h3 class="adm-h3">' + (meta ? 'С рекламы, но не из этих кампаний' : 'Пришли с рекламы') + '</h3><ul class="adm-rows" data-ads="other">' + d.other.map(function (o) {
          return '<li class="adm-row">' +
            '<span class="adm-row-main"><span class="adm-row-title">' + esc(o.utm || 'без метки кампании') + '</span>' +
              '<span class="adm-row-sub">' + esc(siteParts(o, 0, cur).join(' · ') || 'ничего') + '</span></span>' +
          '</li>';
        }).join('') + '</ul>'
      : '';
    var empty = !campaigns && !other
      ? '<p class="adm-hint adm-empty">' + (meta ? 'За период рекламу не показывали, и с неё никто не пришёл.' : 'За период с рекламы никто не пришёл.') + '</p>'
      : '';
    return head + stats + campaigns + other + empty +
      '<p class="adm-hint">Заявки, начатые оплаты и покупки считает сайт: человек первый раз пришёл по ссылке объявления. Заявка это почта за бесплатный урок.</p>';
  }

  function loadAds() {
    var seq = ++adsSeq;
    var body = document.getElementById('ads-body');
    body.setAttribute('aria-busy', 'true');
    api('/api/admin/ads?days=' + adsPeriod).then(function (res) {
      if (seq !== adsSeq) return;
      body.removeAttribute('aria-busy');
      body.innerHTML = res.ok ? renderAds(res.data) : '<p class="adm-hint">Не получилось загрузить рекламу. Обнови страницу.</p>';
    });
  }

  function onAdsPeriodClick(e) {
    var btn = e.target.closest('[data-ads-days]');
    if (!btn) return;
    adsPeriod = +btn.getAttribute('data-ads-days');
    document.querySelectorAll('#ads [data-ads-days]').forEach(function (b) {
      b.setAttribute('aria-pressed', b === btn ? 'true' : 'false');
    });
    loadAds();
  }

  /* ---------- Вопросы с сайта: что передали Лиле из окна «Задать вопрос» ---------- */

  var PAGE = { home: 'главная', program: 'страница программы', programs: 'список программ', account: 'кабинет', free: 'бесплатный урок', other: 'сайт' };

  function renderQuestion(q) {
    var tg = q.kind === 'telegram';
    var contact = tg
      ? '<a class="cab-inline-link" href="https://t.me/' + encodeURIComponent(q.contact) + '" target="_blank" rel="noopener">@' + esc(q.contact) + '</a>'
      : '<a class="cab-inline-link" href="mailto:' + esc(q.contact) + '">' + esc(q.contact) + '</a>';
    var reply = tg
      ? '<a class="cab-secondary adm-btn" href="https://t.me/' + encodeURIComponent(q.contact) + '" target="_blank" rel="noopener">Ответить в Telegram</a>'
      : '<a class="cab-secondary adm-btn" href="mailto:' + esc(q.contact) + '?subject=' + encodeURIComponent('Ваш вопрос Лиле') + '">Ответить письмом</a>';
    var where = q.slug ? 'программа «' + scopeTitle(q.slug) + '»' : (PAGE[q.page] || q.page);
    var meta = [date(q.createdAt), where];
    if (q.locale === 'en') meta.push('английская версия');
    if (q.userEmail && q.userEmail !== q.contact) meta.push('кабинет ' + q.userEmail);
    if (!q.notified) meta.push('в Telegram не ушло');
    var done = q.status === 'done';
    return '<article class="adm-q' + (done ? ' adm-q--done' : '') + '">' +
      '<div class="adm-q-head"><div class="adm-q-contact">' + contact + '</div>' +
        '<div class="adm-row-sub">' + esc(meta.join(' · ')) + '</div></div>' +
      '<p class="adm-q-text">' + esc(q.message) + '</p>' +
      '<div class="adm-q-actions">' + (done ? '' : reply) +
        '<button type="button" class="adm-link" data-q="' + esc(q.id) + '" data-q-status="' + (done ? 'new' : 'done') + '">' +
        (done ? 'Вернуть в «ждут ответа»' : 'Отвечено') + '</button></div>' +
    '</article>';
  }

  /* ---------- Лист ожидания: почты у программ «Скоро», письмо о старте ---------- */

  function renderWaitlist(list) {
    if (!list.length) {
      return '<p class="adm-hint adm-empty">Пока никто не оставлял почту. Форма стоит на странице программы, которая «Скоро».</p>';
    }
    return '<ul class="adm-rows">' + list.map(function (p) {
      var sub = p.onSale
        ? (p.waiting ? 'программа открыта: можно отправить письмо' : 'программа открыта')
        : 'программа «Скоро»: письмо уйдёт, когда её можно будет купить';
      if (p.notified) sub += ' · письмо уже ушло ' + p.notified;
      return '<li class="adm-row">' +
        '<span class="adm-row-main"><span class="adm-row-title">' + esc(p.title) + '</span>' +
          '<span class="adm-row-sub">' + esc(sub) + '</span></span>' +
        '<span class="adm-row-side"><span class="adm-row-title">' + p.waiting + '</span>' +
          '<span class="adm-row-sub">' + esc(plural(p.waiting, ['ждёт', 'ждут', 'ждут'])) + '</span>' +
          (p.onSale && p.waiting
            ? '<button type="button" class="adm-link" data-waitlist-send="' + esc(p.scope) + '" data-waitlist-n="' + p.waiting + '">Разослать письмо о старте</button>'
            : '') +
        '</span>' +
      '</li>' + waitEntries(p);
    }).join('') + '</ul>';
  }

  /** Кто оставил почту: когда, откуда пришла, ушло ли письмо о старте; запись можно удалить (пробная, опечатка). */
  function waitEntries(p) {
    if (!p.entries || !p.entries.length) return '';
    return '<li class="adm-wait"><details' + (waitOpen === p.scope ? ' open' : '') + '><summary>Кто в листе · ' + p.entries.length + '</summary><ul class="adm-lines">' +
      p.entries.map(function (e) {
        var utm = e.utm ? [e.utm.utm_source, e.utm.utm_medium, e.utm.utm_campaign].filter(Boolean).join(' / ') : '';
        var sub = [date(e.createdAt)];
        if (utm) sub.push(utm);
        if (e.locale === 'en') sub.push('английская версия');
        if (e.notifiedAt) sub.push('письмо ушло ' + shortDate(e.notifiedAt));
        return '<li class="adm-line"><span>' + esc(e.email) + ' <span class="adm-row-sub">' + esc(sub.join(' · ')) + '</span></span>' +
          '<button type="button" class="adm-link" data-waitlist-del="' + esc(e.email) + '" data-scope="' + esc(p.scope) + '" data-title="' + esc(p.title) + '">Удалить</button></li>';
      }).join('') + '</ul></details></li>';
  }

  function loadWaitlist() {
    api('/api/admin/waitlist').then(function (res) {
      document.getElementById('waitlist-body').innerHTML = res.ok
        ? renderWaitlist(res.data.programs || [])
        : '<p class="adm-hint">Не получилось загрузить лист ожидания. Обнови страницу.</p>';
    });
  }

  function onWaitlistClick(e) {
    var del = e.target.closest('[data-waitlist-del]');
    if (del) {
      var email = del.getAttribute('data-waitlist-del');
      if (!window.confirm('Удалить ' + email + ' из листа ожидания «' + del.getAttribute('data-title') + '»?')) return;
      del.disabled = true;
      waitOpen = del.getAttribute('data-scope');
      api('/api/admin/waitlist', { action: 'delete', scope: waitOpen, email: email }).then(function (res) {
        var out = document.getElementById('waitlist-msg');
        out.hidden = false;
        out.textContent = res.ok ? 'Запись удалена.' : 'Не получилось удалить. Попробуй ещё раз.';
        loadWaitlist();
      });
      return;
    }
    var btn = e.target.closest('[data-waitlist-send]');
    if (!btn) return;
    var n = +btn.getAttribute('data-waitlist-n');
    if (!window.confirm('Отправить письмо о старте: ' + n + ' ' + plural(n, ['адрес', 'адреса', 'адресов']) + '? Каждому уйдёт одно письмо.')) return;
    btn.disabled = true;
    var msg = document.getElementById('waitlist-msg');
    api('/api/admin/waitlist', { scope: btn.getAttribute('data-waitlist-send') }).then(function (res) {
      msg.hidden = false;
      msg.textContent = res.ok
        ? 'Отправлено: ' + res.data.sent + (res.data.failed ? ', не ушло: ' + res.data.failed + ' (нажми ещё раз позже)' : '') + '.'
        : 'Не получилось отправить. Попробуй ещё раз.';
      loadWaitlist();
    });
  }

  function loadQuestions() {
    api('/api/admin/questions').then(function (res) {
      var box = document.getElementById('questions-body');
      var badge = document.getElementById('nav-q');
      if (!res.ok) {
        box.innerHTML = '<p class="adm-hint">Не получилось загрузить вопросы. Обнови страницу.</p>';
        return;
      }
      var list = res.data.questions || [];
      var waiting = list.filter(function (q) { return q.status !== 'done'; });
      var done = list.filter(function (q) { return q.status === 'done'; });
      badge.hidden = !waiting.length;
      badge.textContent = waiting.length ? String(waiting.length) : '';
      if (!list.length) {
        box.innerHTML = '<p class="adm-hint adm-empty">Пока никто не передавал вопросов. Они появляются здесь, когда посетительница в окне «Задать вопрос» нажимает «Передать Лиле».</p>';
        return;
      }
      box.innerHTML =
        (waiting.length
          ? '<div class="adm-qs">' + waiting.map(renderQuestion).join('') + '</div>'
          : '<p class="adm-hint adm-empty">Все вопросы отвечены.</p>') +
        (done.length
          ? '<details class="adm-done"><summary>Отвеченные · ' + done.length + '</summary><div class="adm-qs">' + done.map(renderQuestion).join('') + '</div></details>'
          : '');
    });
  }

  function onQuestionClick(e) {
    var btn = e.target.closest('[data-q]');
    if (!btn) return;
    btn.disabled = true;
    api('/api/admin/questions', { id: btn.getAttribute('data-q'), status: btn.getAttribute('data-q-status') }).then(function () {
      loadQuestions();
      loadSummary();
    });
  }

  /* ---------- Уведомления в Telegram: кто получает сообщения о покупках, вопросах с сайта и сбоях ---------- */

  function tgMessage(text) {
    var msg = document.getElementById('tg-msg');
    msg.textContent = text || '';
    msg.hidden = !text;
  }

  function renderTelegram(d) {
    if (!d.configured) {
      return '<p class="adm-hint">Бот ещё не подключён: на сайте не задан ключ бота (TELEGRAM_BOT_TOKEN). Когда ключ появится, здесь можно будет выбрать, кому приходят уведомления.</p>';
    }
    if (!d.bot) {
      return '<p class="adm-status adm-status--bad">Telegram не отвечает' + (d.error ? ': ' + esc(d.error) : '') + '.</p>' +
        '<p class="adm-hint">Проверь ключ бота и обнови.</p>' +
        '<div class="adm-actions"><button type="button" class="cab-secondary" data-tg="reload">Обновить</button></div>';
    }
    var link = 'https://t.me/' + encodeURIComponent(d.bot.username);
    var chats = d.chats.map(function (c) {
      return '<div class="adm-tg-chat">' +
        '<div class="adm-row-title">' + esc(c.title) + '</div>' +
        '<div class="adm-tg-row">' +
          '<label class="adm-check"><input type="checkbox" data-tg-flag="purchases" data-chat="' + esc(c.chatId) + '"' + (c.purchases ? ' checked' : '') + '> Покупки</label>' +
          '<label class="adm-check"><input type="checkbox" data-tg-flag="questions" data-chat="' + esc(c.chatId) + '"' + (c.questions ? ' checked' : '') + '> Вопросы</label>' +
          '<label class="adm-check"><input type="checkbox" data-tg-flag="chat" data-chat="' + esc(c.chatId) + '"' + (c.chat ? ' checked' : '') + '> Чат</label>' +
          '<label class="adm-check"><input type="checkbox" data-tg-flag="alerts" data-chat="' + esc(c.chatId) + '"' + (c.alerts ? ' checked' : '') + '> Сбои</label>' +
          '<span class="adm-tg-tools">' +
            '<button type="button" class="adm-link" data-tg="test" data-chat="' + esc(c.chatId) + '">Проверить</button>' +
            '<button type="button" class="adm-link" data-tg="remove" data-chat="' + esc(c.chatId) + '">Отключить</button>' +
          '</span>' +
        '</div>' +
      '</div>';
    }).join('');
    var candidates = d.candidates.map(function (c) {
      return '<li class="adm-row">' +
        '<span class="adm-row-main"><span class="adm-row-title">' + esc(c.title) + '</span>' +
          (c.username ? '<span class="adm-row-sub">@' + esc(c.username) + '</span>' : '') + '</span>' +
        '<button type="button" class="cab-secondary adm-btn" data-tg="add" data-chat="' + esc(c.chatId) + '">Подключить</button>' +
      '</li>';
    }).join('');
    return '<p class="adm-status">Бот <a class="cab-inline-link" href="' + link + '" target="_blank" rel="noopener">@' + esc(d.bot.username) + '</a> на связи.</p>' +
      '<p class="adm-hint">Пишет о новых покупках и возвратах («Покупки»), о вопросах, которые посетительницы передали Лиле с сайта («Вопросы»), о каждом вопросе AI-помощнику с началом его ответа («Чат») и о неполадках («Сбои»). ' +
      'Чтобы получать сообщения, открой бота и нажми «Старт»: бот ответит, а чат появится ниже. Кнопка «Админка» в боте открывает эту страницу прямо в Telegram.</p>' +
      '<h3 class="adm-h3">Получают уведомления</h3>' +
      (chats ? '<div class="adm-tg-chats">' + chats + '</div>' : '<p class="adm-hint adm-empty">Пока никто не подключён.</p>') +
      (candidates ? '<h3 class="adm-h3">Написали боту</h3><ul class="adm-rows">' + candidates + '</ul>' : '') +
      '<div class="adm-actions">' +
        '<button type="button" class="cab-secondary" data-tg="reload">Обновить список</button>' +
        '<button type="button" class="cab-secondary" data-tg="setup">Обновить профиль бота</button>' +
      '</div>';
  }

  /** Итог настройки бота (вебхук, описание, команды, кнопка «Админка», фото) одной строкой. */
  function setupText(s) {
    if (!s) return '';
    var done = [s.webhook && 'ответы на «Старт»', s.profile && 'имя, описание и команды', s.menu && 'кнопка «Админка»', s.photo && 'фото']
      .filter(Boolean).join(', ');
    return 'Бот настроен: ' + (done || 'ничего') + '.' + (s.errors && s.errors.length ? ' Не получилось: ' + s.errors.join('; ') + '.' : '');
  }

  function loadTelegram() {
    api('/api/admin/telegram').then(function (res) {
      document.getElementById('tg').innerHTML = res.ok
        ? renderTelegram(res.data)
        : '<p class="adm-hint">Не получилось загрузить настройки. Обнови страницу.</p>';
      // Бот сам настроился при открытии админки (первый раз на боевом сайте): сказать, что сделано
      if (res.ok && res.data.setup) tgMessage(setupText(res.data.setup));
    });
  }

  function telegramAction(body, okText) {
    tgMessage('');
    return api('/api/admin/telegram', body).then(function (res) {
      if (res.ok) {
        tgMessage(res.data.setup ? setupText(res.data.setup) : okText);
      } else if (res.data.error === 'unknown_chat') {
        tgMessage('Этот чат не найден. Нажми «Обновить список» и попробуй ещё раз.');
      } else if (res.data.error === 'telegram_error') {
        tgMessage('Telegram не принял сообщение' + (res.data.detail ? ': ' + res.data.detail : '') + '.');
      } else {
        tgMessage('Не получилось. Попробуй ещё раз.');
      }
      loadTelegram();
    });
  }

  function onTelegramClick(e) {
    var btn = e.target.closest('[data-tg]');
    if (!btn) return;
    var action = btn.getAttribute('data-tg');
    var chatId = btn.getAttribute('data-chat');
    if (action === 'reload') {
      tgMessage('');
      loadTelegram();
      return;
    }
    if (action === 'remove' && !confirm('Отключить уведомления для этого чата?')) return;
    btn.disabled = true;
    telegramAction({ action: action, chatId: chatId }, {
      add: 'Подключено: в чат ушло первое сообщение.',
      test: 'Проверочное сообщение отправлено.',
      remove: 'Отключено.'
    }[action]);
  }

  function onTelegramChange(e) {
    var box = e.target.closest('[data-tg-flag]');
    if (!box) return;
    var chatId = box.getAttribute('data-chat');
    var flags = {};
    document.querySelectorAll('[data-tg-flag][data-chat="' + chatId + '"]').forEach(function (el) {
      flags[el.getAttribute('data-tg-flag')] = el.checked;
    });
    telegramAction({ action: 'set', chatId: chatId, purchases: flags.purchases === true, alerts: flags.alerts === true, questions: flags.questions === true, chat: flags.chat === true }, 'Сохранено.');
  }

  /* ---------- Письма: цепочки (server/email-chains.ts), текст каждого письма, пробное себе на почту ---------- */

  var MAIL_KIND = { marketing: 'советы', service: 'служебное' };
  /** Когда уходит письмо: правила в server/email-chains.ts (LEAD_WEEK, CHECKOUT_FIRST, NUDGE_AFTER, ENDING_BEFORE). */
  var MAIL_WHEN = {
    'lead-1': 'через день после бесплатного урока',
    'lead-1-workout': 'через день после бесплатной тренировки',
    'lead-recipe': 'на 3-й день после заявки, потом раз в неделю новый рецепт',
    'lead-workout-tips': 'на 3-й день после бесплатной тренировки, вместо рецепта',
    'lead-3': 'на 5-й день после заявки',
    'lead-2': 'на 7-й день после урока',
    'lead-2-workout': 'на 7-й день после тренировки',
    'lead-review': 'на 9-й день после заявки',
    'lead-faq': 'на 11-й день после заявки',
    'lead-4': 'на 13-й день после заявки',
    'price-rise': 'за 3 дня до повышения цены, всем с галочкой без программы',
    'checkout-1': 'через час после начатой и не законченной оплаты, от Лили',
    'checkout-2': 'через сутки после начатой и не законченной оплаты',
    'start-nudge': 'через 3 дня после открытия доступа, если не начала',
    'new-workout': 'когда выходит новая тренировка',
    'access-ending': 'за 7 дней до конца доступа'
  };
  var MAIL_LANGS = [['ru', 'Русский'], ['en', 'English']];

  function renderEmails(d) {
    var status = d.state === 'on' ? 'Цепочка включена: письма уходят сами.' : 'Цепочка выключена: письма никому не уходят.';
    var counts = 'Согласий ' + d.consent + ' · отписались ' + d.unsubscribed + ' · сегодня ушло ' + d.sentToday + ' из ' + d.dayLimit;
    var langs = '<div class="adm-seg adm-mail-langs" role="group" aria-label="Язык письма">' + MAIL_LANGS.map(function (l) {
      return '<button type="button" class="adm-seg-btn" data-mail-lang="' + l[0] + '" aria-pressed="' + (l[0] === mailLang ? 'true' : 'false') + '">' + l[1] + '</button>';
    }).join('') + '</div>';
    var rows = d.letters.map(function (l) {
      var key = esc(l.key);
      var sub = (MAIL_KIND[l.kind] || l.kind) + ' · ' + (MAIL_WHEN[l.key] || l.key) + (l.lastSentAt ? ' · последнее ' + shortDate(l.lastSentAt) : '');
      // Что сообщил Resend: только когда уведомления подключены
      if (d.delivery && l.sent) {
        sub += ' · дошло ' + (l.delivered || 0) + (l.opened ? ' · открыли ' + l.opened : '') + (l.bounced ? ' · не дошло ' + l.bounced : '');
      }
      return '<li class="adm-mail">' +
        '<div class="adm-mail-head">' +
          '<span class="adm-row-main"><span class="adm-row-title">' + esc(l.subject[mailLang]) + '</span>' +
            '<span class="adm-row-sub">' + esc(sub) + '</span></span>' +
          '<span class="adm-row-side"><span class="adm-row-title">' + l.sent + '</span><span class="adm-row-sub">ушло</span></span>' +
        '</div>' +
        '<div class="adm-mail-tools">' +
          '<button type="button" class="adm-link" data-mail-text="' + key + '" aria-expanded="false" aria-controls="mail-text-' + key + '">Текст</button>' +
          '<button type="button" class="adm-link" data-mail-test="' + key + '">Отправить мне пробное</button>' +
          (l.sent ? '<button type="button" class="adm-link" data-mail-sent="' + key + '" aria-expanded="false" aria-controls="mail-sent-' + key + '">Кому ушло</button>' : '') +
        '</div>' +
        '<p class="adm-msg" id="mail-msg-' + key + '" role="status" hidden></p>' +
        '<div class="adm-mail-text" id="mail-text-' + key + '" hidden></div>' +
        '<div class="adm-mail-sent" id="mail-sent-' + key + '" hidden></div>' +
      '</li>';
    }).join('');
    return '<p class="adm-status">' + esc(status) + '</p>' +
      '<p class="adm-hint">' + esc(counts) + '</p>' +
      (d.delivery === false
        ? '<p class="adm-hint">Дошли ли письма, сайт не знает: не подключены уведомления почтового сервиса Resend (ключ RESEND_WEBHOOK_SECRET).</p>'
        : '') +
      langs +
      '<ul class="adm-mails">' + rows + '</ul>' +
      '<h3 class="adm-h3">Очередь на 7 дней</h3>' +
      '<div id="mail-queue" aria-live="polite"></div>';
  }

  function showEmails() {
    document.getElementById('emails-body').innerHTML = mails
      ? renderEmails(mails)
      : '<p class="adm-hint">Не получилось загрузить письма. Обнови страницу.</p>';
    showQueue();
    // Названия писем в блоке «Сегодня» берутся отсюда
    showToday();
  }

  function loadEmails() {
    api('/api/admin/emails').then(function (res) {
      mails = res.ok ? res.data : null;
      showEmails();
    });
  }

  /** Что известно о письме: «не дошло», «открыла», «дошло» или только «отправлено». */
  function letterState(l) {
    if (l.bouncedAt) return 'не дошло';
    if (l.openedAt) return 'открыла';
    if (l.deliveredAt) return 'дошло';
    return 'отправлено';
  }

  /** К чему относится письмо: «new-workout:glutes-08» → название тренировки, «start-nudge:glutes» → программа. */
  function letterAbout(key) {
    var p = String(key).split(':');
    if (p.length < 2) return '';
    if (p[0] === 'new-workout') return videoTitle(p[1]);
    if (p[0] === 'start-nudge' || p[0] === 'checkout-1' || p[0] === 'checkout-2') return scopeTitle(p[1]);
    return '';
  }

  /** День очереди: «сегодня», «завтра» или дата. */
  function queueDay(at) {
    var d = Math.round((at - nowSec()) / DAY);
    return d <= 0 ? 'сегодня' : d === 1 ? 'завтра' : shortDate(at);
  }

  var QUEUE_SHOWN = 40;

  /** Очередь: что цепочка отправит сейчас и в ближайшие дни, если никто не купит и не отпишется. */
  function showQueue() {
    var box = document.getElementById('mail-queue');
    if (!box) return;
    if (queueFailed) {
      box.innerHTML = '<p class="adm-hint">Не получилось загрузить очередь. Обнови страницу.</p>';
      return;
    }
    if (!queue) {
      box.innerHTML = '<p class="adm-hint">Загружаем…</p>';
      return;
    }
    if (!queue.length) {
      box.innerHTML = '<p class="adm-hint adm-empty">В ближайшие 7 дней писем в очереди нет.</p>';
      return;
    }
    var off = mails && mails.state !== 'on';
    box.innerHTML =
      (off ? '<p class="adm-msg">Цепочка выключена: эти письма не уйдут, пока её не включат.</p>' : '') +
      '<ul class="adm-lines">' + queue.slice(0, QUEUE_SHOWN).map(function (q) {
        return '<li class="adm-line"><span>' + esc(queueDay(q.at)) + ' · ' + esc(q.email) +
          ' <span class="adm-row-sub">' + esc(q.subject || letterTitle(q.key)) + '</span></span></li>';
      }).join('') + '</ul>' +
      (queue.length > QUEUE_SHOWN ? '<p class="adm-hint">и ещё ' + (queue.length - QUEUE_SHOWN) + '</p>' : '') +
      '<p class="adm-hint">Так будет, если ничего не изменится: никто не купит и не отпишется. Одной женщине не больше одного письма в день.</p>';
  }

  function loadQueue() {
    api('/api/admin/emails?queue=7').then(function (res) {
      queue = res.ok ? res.data.queue || [] : null;
      queueFailed = !res.ok;
      showQueue();
    });
  }

  /** «Кому ушло»: получатели письма под строкой, второе нажатие прячет. */
  function toggleMailSent(btn) {
    var key = btn.getAttribute('data-mail-sent');
    var box = document.getElementById('mail-sent-' + key);
    if (!box.hidden) {
      box.hidden = true;
      btn.setAttribute('aria-expanded', 'false');
      return;
    }
    btn.disabled = true;
    api('/api/admin/emails?sent=' + encodeURIComponent(key)).then(function (res) {
      btn.disabled = false;
      if (!box.isConnected) return;
      var list = res.ok ? res.data.recipients || [] : null;
      box.innerHTML = !list
        ? '<p class="adm-hint">Не получилось загрузить список. Попробуй ещё раз.</p>'
        : '<ul class="adm-lines">' + list.map(function (r) {
            var about = letterAbout(r.key);
            return '<li class="adm-line"><span>' + esc(r.email) + ' <span class="adm-row-sub">' +
              esc([shortDate(r.sentAt), about, letterState(r)].filter(Boolean).join(' · ')) + '</span></span></li>';
          }).join('') + '</ul>' +
          (list.length === 200 ? '<p class="adm-hint">Показаны последние 200.</p>' : '');
      box.hidden = false;
      btn.setAttribute('aria-expanded', 'true');
    });
  }

  function mailMessage(key, text) {
    var msg = document.getElementById('mail-msg-' + key);
    if (!msg) return;
    msg.textContent = text || '';
    msg.hidden = !text;
  }

  /** «Текст»: текстовая версия письма под строкой (тема, абзацы, ссылки), второе нажатие прячет. */
  function toggleMailText(btn) {
    var key = btn.getAttribute('data-mail-text');
    var box = document.getElementById('mail-text-' + key);
    if (!box.hidden) {
      box.hidden = true;
      btn.setAttribute('aria-expanded', 'false');
      return;
    }
    var lang = mailLang;
    btn.disabled = true;
    api('/api/admin/emails?letter=' + encodeURIComponent(key) + '&lang=' + lang).then(function (res) {
      btn.disabled = false;
      // Пока ждали ответ, сменили язык: список уже перерисован
      if (lang !== mailLang || !box.isConnected) return;
      box.textContent = res.ok
        ? 'Тема: ' + res.data.subject + '\n\n' + res.data.text
        : 'Не получилось загрузить текст. Попробуй ещё раз.';
      box.hidden = false;
      btn.setAttribute('aria-expanded', 'true');
    });
  }

  /** Пробное письмо: только на почту админа, сервер адрес из запроса не берёт. */
  function sendTestMail(btn) {
    var key = btn.getAttribute('data-mail-test');
    var lang = mailLang;
    var letter = (mails && mails.letters || []).find(function (l) { return l.key === key; });
    btn.disabled = true;
    mailMessage(key, '');
    api('/api/admin/emails', { letter: key, lang: lang }).then(function (res) {
      btn.disabled = false;
      if (res.ok) {
        mailMessage(key, 'Пробное письмо' + (letter ? ' «' + letter.subject[lang] + '»' : '') + ' ушло на ' + res.data.to + '.');
      } else if (res.status === 429) {
        mailMessage(key, 'Пробных писем было больше 20 за час. Подожди немного и попробуй снова.');
      } else if (res.data.error === 'email_failed') {
        mailMessage(key, 'Почта не приняла письмо. Попробуй ещё раз позже.');
      } else {
        mailMessage(key, 'Не получилось отправить (' + (res.data.error || res.status) + ').');
      }
    });
  }

  function onEmailsClick(e) {
    var lang = e.target.closest('[data-mail-lang]');
    if (lang) {
      mailLang = lang.getAttribute('data-mail-lang');
      showEmails();
      // Список перерисован: фокус остаётся на выбранном языке
      var pressed = document.querySelector('[data-mail-lang="' + mailLang + '"]');
      if (pressed) pressed.focus();
      return;
    }
    var text = e.target.closest('[data-mail-text]');
    if (text) {
      toggleMailText(text);
      return;
    }
    var test = e.target.closest('[data-mail-test]');
    if (test) {
      sendTestMail(test);
      return;
    }
    var sent = e.target.closest('[data-mail-sent]');
    if (sent) toggleMailSent(sent);
  }

  /* ---------- Люди: доступы и заказы ---------- */

  /** Кнопки у доступа: продлить (есть срок), записать оплату (выдан вручную), письмо «Доступ открыт», отозвать. */
  function entTools(u, e, active) {
    var id = esc(e.id);
    var tools = '';
    if (e.status === 'active' && e.expiresAt) {
      tools += '<button type="button" class="adm-link" data-extend="' + id + '" data-user="' + esc(u.id) + '" data-until="' + e.expiresAt + '" data-label="' + esc(scopeTitle(e.scope) + ' для ' + u.email) + '">Продлить</button>';
    }
    if (e.status === 'active' && e.source === 'manual') {
      tools += '<button type="button" class="adm-link" data-pay="' + id + '" aria-expanded="false" aria-controls="pay-' + id + '">Оплата</button>';
    }
    if (active && e.source !== 'free') {
      tools += '<button type="button" class="adm-link" data-access-mail="' + id + '" data-user="' + esc(u.id) + '" data-email="' + esc(u.email) + '">Письмо о доступе</button>';
    }
    if (active) {
      tools += '<button type="button" class="adm-link" data-revoke="' + id + '" data-label="' + esc(scopeTitle(e.scope) + ' для ' + u.email) + '">Отозвать</button>';
    }
    return tools ? '<span class="adm-line-tools">' + tools + '</span>' : '';
  }

  /** Форма оплаты ручного доступа: сумма, валюта, заметка. Пустая сумма стирает запись об оплате. */
  function payForm(u, e) {
    var id = esc(e.id);
    var amount = !e.paid ? '' : e.paid.amount % 100 === 0 ? String(e.paid.amount / 100) : (e.paid.amount / 100).toFixed(2).replace('.', ',');
    return '<form class="adm-pay" id="pay-' + id + '" data-pay-form="' + id + '" data-user="' + esc(u.id) + '" hidden novalidate>' +
      '<label><span class="adm-field">Сумма</span><input class="cab-input" type="text" name="amount" inputmode="decimal" autocomplete="off" value="' + esc(amount) + '"></label>' +
      '<label><span class="adm-field">Валюта</span><select class="adm-select" name="currency">' + currencyOptions(e.paid ? e.paid.currency : 'rub') + '</select></label>' +
      '<label class="adm-form-wide"><span class="adm-field">Заметка</span><input class="cab-input" type="text" name="note" maxlength="200" autocomplete="off" value="' + esc(e.note || '') + '"></label>' +
      '<button type="submit" class="cab-secondary adm-btn">Сохранить</button>' +
    '</form>';
  }

  function renderUser(u) {
    var utm = [u.utm.utm_source, u.utm.utm_medium, u.utm.utm_campaign].filter(Boolean).join(' / ');
    var ents = u.entitlements.map(function (e) {
      var expired = !!e.expiresAt && e.expiresAt * 1000 <= Date.now();
      var active = e.status === 'active' && !expired;
      var term = e.expiresAt ? (expired ? ' · закончился ' : ' · до ') + date(e.expiresAt) : '';
      var paid = (e.paid ? ' · оплата ' + money(e.paid.amount, e.paid.currency) : '') + (e.note ? ' · ' + e.note : '');
      return '<li class="adm-line' + (active ? '' : ' adm-line--off') + '">' +
        '<span>' + esc(scopeTitle(e.scope)) + ' <span class="adm-row-sub">' + esc(e.giftCode ? 'подарок, код ' + e.giftCode : (SOURCE[e.source] || e.source)) + esc(term) + (e.status === 'active' ? '' : ' · отозван') + esc(paid) + '</span></span>' +
        entTools(u, e, active) +
        (e.status === 'active' && e.source === 'manual' ? payForm(u, e) : '') +
      '</li>';
    }).join('');
    var orders = u.orders.map(function (o) {
      return '<li class="adm-line' + (o.status === 'refunded' ? ' adm-line--off' : '') + '">' +
        '<span>' + esc((o.gift ? 'Подарок: ' : '') + scopeTitle(o.scope)) + ' <span class="adm-row-sub">' + esc(money(o.amount, o.currency)) + ' · ' +
        esc(o.status === 'refunded' ? 'отменён' : 'оплачено') + ' · ' + esc(date(o.createdAt)) + '</span>' +
        (o.gift ? '<span class="adm-row-sub adm-gift">' + esc(giftLine(o.gift)) + '</span>' : '') + '</span>' +
        (o.receiptUrl ? '<a class="adm-link" href="' + esc(o.receiptUrl) + '" target="_blank" rel="noopener">Чек</a>' : '') + '</li>';
    }).join('');
    var tag = u.admin ? '<span class="adm-tag">админ</span>' : u.test ? '<span class="adm-tag">тест</span>' : '';
    var facts = ['с ' + date(u.createdAt), u.locale];
    if (u.lastLoginAt) facts.push('последний вход ' + date(u.lastLoginAt));
    if (u.verifiedAt === null) facts.push('почта не подтверждена кодом');
    if (u.unsubscribedAt) facts.push('отписалась от писем');
    else if (u.marketingConsent) facts.push('согласие на письма');
    if (utm) facts.push(utm);
    var head = '<div class="adm-person-head"><div class="adm-row-title adm-email">' + esc(u.email) + tag + '</div>' +
        '<div class="adm-row-sub">' + esc(facts.join(' · ')) + '</div></div>';
    var h = u.history || { progress: [], letters: [] };
    var seen = (h.progress.length ? ' · видео ' + h.progress.length : '') + (h.letters.length ? ' · писем ' + h.letters.length : '');
    var uid = esc(u.id);
    var foot = '<div class="adm-person-foot">' +
        '<div class="adm-person-tools">' +
          '<button type="button" class="adm-link" data-history="' + uid + '" aria-expanded="false" aria-controls="history-' + uid + '">История' + esc(seen) + '</button>' +
          (u.admin ? '' : '<button type="button" class="adm-link" data-test-user="' + uid + '" data-test="' + (u.test ? '0' : '1') + '">' + (u.test ? 'Снять пометку «тест»' : 'Пометить тестовой') + '</button>') +
        '</div>' +
        '<p class="adm-msg" id="person-msg-' + uid + '" role="status" hidden></p>' +
        '<div class="adm-history" id="history-' + uid + '" hidden></div>' +
      '</div>';
    // Ни доступов, ни заказов: одна тихая строка вместо двух пустых колонок
    if (!ents && !orders) {
      return '<article class="adm-person adm-person--empty">' + head + '<div class="adm-row-sub adm-person-none">доступов и заказов нет</div>' + foot + '</article>';
    }
    return '<article class="adm-person">' + head +
      '<div class="adm-person-col"><span class="adm-col-label">Доступы</span>' +
        (ents ? '<ul class="adm-lines">' + ents + '</ul>' : '<span class="adm-row-sub">нет</span>') + '</div>' +
      '<div class="adm-person-col"><span class="adm-col-label">Заказы</span>' +
        (orders ? '<ul class="adm-lines">' + orders + '</ul>' : '<span class="adm-row-sub">нет</span>') + '</div>' +
      foot +
    '</article>';
  }

  /* ---------- История человека: что смотрела, какие письма получила, начатая оплата, лист ожидания ---------- */

  function histGroup(title, lines) {
    return '<div class="adm-hist-group"><span class="adm-col-label">' + esc(title) + '</span><ul class="adm-lines">' +
      lines.map(function (l) { return '<li class="adm-line"><span>' + esc(l[0]) + ' <span class="adm-row-sub">' + esc(l[1]) + '</span></span></li>'; }).join('') +
    '</ul></div>';
  }

  function watched(p) {
    if (p.completed) return 'досмотрела';
    var min = Math.round(p.seconds / 60);
    return min ? 'начала, ' + min + ' мин' : 'начала, меньше минуты';
  }

  function renderHistory(u) {
    var h = u.history || {};
    var parts = [];
    var next = (queue || []).filter(function (q) { return q.userId === u.id; })[0];
    if (next) parts.push(histGroup('Следующее письмо', [[next.subject || letterTitle(next.key), queueDay(next.at) + (mails && mails.state !== 'on' ? ' · цепочка выключена' : '')]]));
    if (h.progress && h.progress.length) {
      parts.push(histGroup('Смотрела', h.progress.map(function (p) { return [videoTitle(p.videoId), watched(p) + ' · ' + shortDate(p.updatedAt)]; })));
    }
    if (h.letters && h.letters.length) {
      parts.push(histGroup('Письма', h.letters.map(function (l) {
        return [letterTitle(l.key), [shortDate(l.sentAt), letterAbout(l.key), letterState(l)].filter(Boolean).join(' · ')];
      })));
    }
    if (h.checkout && h.checkout.length) {
      parts.push(histGroup('Начинала оплату', h.checkout.map(function (c) { return [scopeTitle(c.scope), date(c.createdAt)]; })));
    }
    if (h.waitlist && h.waitlist.length) {
      parts.push(histGroup('Лист ожидания', h.waitlist.map(function (w) { return [scopeTitle(w.scope), date(w.createdAt)]; })));
    }
    return parts.join('') || '<p class="adm-hint adm-empty">Видео не открывала, писем от сайта не получала.</p>';
  }

  function personMessage(userId, textValue) {
    var msg = document.getElementById('person-msg-' + userId);
    if (!msg) return;
    msg.textContent = textValue || '';
    msg.hidden = !textValue;
  }

  /** После действия: строка под карточкой переживает перечитывание списка. */
  function reloadPeople(userId, note) {
    if (note) personNote[userId] = note;
    loadUsers();
    loadSummary();
  }

  function onPersonClick(e) {
    var hist = e.target.closest('[data-history]');
    if (hist) {
      var id = hist.getAttribute('data-history');
      var box = document.getElementById('history-' + id);
      var open = box.hidden;
      if (open) box.innerHTML = renderHistory(people[id] || {});
      box.hidden = !open;
      hist.setAttribute('aria-expanded', open ? 'true' : 'false');
      return;
    }

    var test = e.target.closest('[data-test-user]');
    if (test) {
      test.disabled = true;
      var uid = test.getAttribute('data-test-user');
      api('/api/admin/user', { id: uid, test: test.getAttribute('data-test') === '1' }).then(function (res) {
        if (!res.ok) {
          test.disabled = false;
          personMessage(uid, 'Не получилось сохранить пометку. Попробуй ещё раз.');
          return;
        }
        // Пометка меняет цифры: сводка, «Сегодня» и реклама считаются без тестовых
        reloadPeople(uid, '');
        loadToday();
        loadAds();
      });
      return;
    }

    var ext = e.target.closest('[data-extend]');
    if (ext) {
      var owner = ext.getAttribute('data-user');
      var raw = window.prompt('На сколько дней продлить доступ: ' + ext.getAttribute('data-label') + '? Сейчас срок до ' +
        date(+ext.getAttribute('data-until')) + '; если он уже прошёл, дни отсчитаются от сегодня.', '30');
      if (raw === null || raw === undefined) return;
      var value = String(raw).trim();
      var days = Number(value);
      if (!/^\d+$/.test(value) || days < 1 || days > 730) {
        personMessage(owner, 'Нужно целое число дней, от 1 до 730.');
        return;
      }
      ext.disabled = true;
      api('/api/admin/entitlement', { id: ext.getAttribute('data-extend'), action: 'extend', days: days }).then(function (res) {
        if (!res.ok) {
          ext.disabled = false;
          personMessage(owner, 'Не получилось продлить доступ (' + (res.data.error || res.status) + ').');
          return;
        }
        reloadPeople(owner, 'Доступ продлён до ' + date(res.data.expiresAt) + '.');
        loadToday();
      });
      return;
    }

    var pay = e.target.closest('[data-pay]');
    if (pay) {
      var form = document.getElementById('pay-' + pay.getAttribute('data-pay'));
      form.hidden = !form.hidden;
      pay.setAttribute('aria-expanded', form.hidden ? 'false' : 'true');
      return;
    }

    var mail = e.target.closest('[data-access-mail]');
    if (mail) {
      var to = mail.getAttribute('data-email');
      var who = mail.getAttribute('data-user');
      if (!window.confirm('Отправить письмо «Доступ открыт» на ' + to + '?')) return;
      mail.disabled = true;
      api('/api/admin/entitlement', { id: mail.getAttribute('data-access-mail'), action: 'email' }).then(function (res) {
        mail.disabled = false;
        personMessage(who, res.ok
          ? 'Письмо «Доступ открыт» ушло на ' + res.data.to + '.'
          : res.data.error === 'not_active' ? 'Доступ уже не действует: письмо не отправлено.'
          : res.data.error === 'email_failed' ? 'Почта не приняла письмо. Попробуй ещё раз позже.'
          : 'Не получилось отправить (' + (res.data.error || res.status) + ').');
      });
    }
  }

  /** Сохранение оплаты ручного доступа: сумма уходит в минимальных единицах валюты, пустая стирает запись. */
  function onPaySubmit(e) {
    var form = e.target.closest ? e.target.closest('[data-pay-form]') : null;
    if (!form) return;
    e.preventDefault();
    var owner = form.getAttribute('data-user');
    var amount = parseAmount(field(form, 'amount').value);
    if (amount !== null && isNaN(amount)) {
      personMessage(owner, 'Проверь сумму: только число, например 6500 или 6500,50.');
      return;
    }
    var btn = form.querySelector('button');
    btn.disabled = true;
    api('/api/admin/entitlement', {
      id: form.getAttribute('data-pay-form'),
      action: 'payment',
      amount: amount,
      currency: field(form, 'currency').value,
      note: field(form, 'note').value.trim()
    }).then(function (res) {
      btn.disabled = false;
      if (!res.ok) {
        personMessage(owner, 'Не получилось сохранить оплату (' + (res.data.error || res.status) + ').');
        return;
      }
      reloadPeople(owner, amount === null ? 'Запись об оплате стёрта.' : 'Оплата записана.');
    });
  }

  function showUsers(list, query) {
    var box = document.getElementById('users');
    var found = document.getElementById('found');
    found.textContent = query
      ? (list.length ? 'Нашлось: ' + list.length : 'Никого не нашли по «' + query + '».')
      : (list.length ? 'Всего в списке: ' + list.length : '');
    people = {};
    list.forEach(function (u) { people[u.id] = u; });
    box.innerHTML = list.map(renderUser).join('') || (query ? '' : '<p class="adm-hint adm-empty">Пользователей пока нет.</p>');
    // Строка о только что сделанном действии: список перечитан, карточка нарисована заново
    Object.keys(personNote).forEach(function (id) { personMessage(id, personNote[id]); });
    personNote = {};
  }

  function loadUsers() {
    var q = document.getElementById('search').value.trim();
    api('/api/admin/users?limit=200' + (q ? '&q=' + encodeURIComponent(q) : '')).then(function (res) {
      if (!res.ok) {
        document.getElementById('users').innerHTML = '<p class="adm-hint">Не получилось загрузить список. Обнови страницу.</p>';
        return;
      }
      showUsers(res.data.users, q);
    });
  }

  function onGrant(e) {
    e.preventDefault();
    var form = e.target;
    var msg = document.getElementById('grant-msg');
    var email = field(form, 'email').value.trim();
    var scope = field(form, 'scope').value;
    var amount = parseAmount(field(form, 'amount').value);
    var note = field(form, 'note').value.trim();
    if (amount !== null && isNaN(amount)) {
      msg.hidden = false;
      msg.textContent = 'Проверь сумму: только число, например 6500 или 6500,50. Доступ не выдан.';
      return;
    }
    var body = { email: email, scope: scope };
    if (amount !== null) {
      body.amount = amount;
      body.currency = field(form, 'currency').value;
    }
    if (note) body.note = note;
    var btn = form.querySelector('button');
    btn.disabled = true;
    api('/api/admin/grant', body).then(function (res) {
      btn.disabled = false;
      msg.hidden = false;
      if (res.ok) {
        msg.textContent = res.data.existing
          ? 'У ' + email + ' уже есть доступ к «' + scopeTitle(scope) + '». Оплату можно записать в карточке человека, кнопка «Оплата».'
          : 'Готово: доступ к «' + scopeTitle(scope) + '» открыт для ' + email + (res.data.expiresAt ? ' до ' + date(res.data.expiresAt) : '') +
            (amount !== null ? ', оплата ' + money(amount, body.currency) + ' записана' : '') + '.';
        field(form, 'email').value = '';
        field(form, 'amount').value = '';
        field(form, 'note').value = '';
        document.getElementById('search').value = email;
        loadUsers();
        loadSummary();
      } else {
        msg.textContent = res.data.error === 'invalid_email' ? 'Проверь email.'
          : res.data.error === 'invalid_payment' ? 'Проверь сумму и валюту. Доступ не выдан.'
          : 'Не получилось выдать доступ (' + (res.data.error || res.status) + ').';
      }
    });
  }

  function onRevoke(e) {
    var btn = e.target.closest('[data-revoke]');
    if (!btn) return;
    if (!window.confirm('Отозвать доступ: ' + btn.getAttribute('data-label') + '?')) return;
    btn.disabled = true;
    api('/api/admin/revoke', { entitlementId: btn.getAttribute('data-revoke') }).then(function (res) {
      if (!res.ok) {
        btn.disabled = false;
        window.alert('Не получилось отозвать доступ.');
        return;
      }
      loadUsers();
    });
  }

  Promise.all([api('/api/admin/users?limit=200'), api('/api/catalog')]).then(function (r) {
    var users = r[0];
    if (users.status === 401) {
      location.replace('/login/?next=' + encodeURIComponent('/admin/'));
      return;
    }
    if (users.status === 403) {
      app.innerHTML = '<h1 class="adm-title">Нет доступа</h1><p class="adm-hint">Админка открыта только для email из списка админов. Войди под таким email.</p>' +
        '<div class="adm-actions"><a class="cab-secondary" href="/account/">В кабинет</a></div>';
      return;
    }
    if (!users.ok || !r[1].ok) {
      app.innerHTML = '<h1 class="adm-title">Нет связи с сервером</h1><p class="adm-hint">Обнови страницу.</p>';
      return;
    }
    catalog = r[1].data;
    renderShell();
    showUsers(users.data.users, '');
  });
})();
