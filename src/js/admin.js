/* ============================================
   ADMIN — /admin/ (только для email из ADMIN_EMAILS)
   Вид с 05.12.2026 (задача Михаила «сделай по дизайну админку качественно»):
   сверху сводка (продажи, вопросы, новые люди, последние покупки), под ней
   навигация по разделам, каждый раздел карточкой: вопросы с сайта, люди,
   выдать доступ, уведомления в Telegram, выгрузка в CSV.
   API: /api/admin/summary, /api/admin/users, /api/admin/grant, /api/admin/revoke,
        /api/admin/export, /api/admin/telegram, /api/admin/questions, /api/catalog.
   «Вопросы с сайта»: то, что посетительницы передали Лиле из окна
   «Задать вопрос» (js/chat.js), с отметкой «Отвечено».
   ============================================ */

(function () {
  'use strict';

  var app = document.getElementById('app');
  var catalog = { categories: [], bundles: [] };
  var searchTimer = null;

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
    return cur === 'EUR' ? '€' + n : n + ' ' + cur;
  }

  function plural(n, forms) {
    var a = Math.abs(n) % 100, b = a % 10;
    if (a > 10 && a < 20) return forms[2];
    if (b > 1 && b < 5) return forms[1];
    if (b === 1) return forms[0];
    return forms[2];
  }

  var SOURCE = { stripe: 'покупка', manual: 'вручную', free: 'бесплатно' };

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
        '<a href="#summary">Сводка</a>' +
        '<a href="#questions">Вопросы<span class="adm-count" id="nav-q" hidden></span></a>' +
        '<a href="#people">Люди</a>' +
        '<a href="#grant">Выдать доступ</a>' +
        '<a href="#telegram">Telegram</a>' +
        '<a href="#export">Выгрузка</a>' +
      '</nav>' +

      card('summary', 'Сводка', '', '<div id="summary-body"><p class="adm-hint">Загружаем…</p></div>') +

      card('questions', 'Вопросы с сайта', 'Что посетительницы передали Лиле из окна «Задать вопрос». Ответь в Telegram или письмом и отметь «Отвечено».',
        '<div id="questions-body" aria-live="polite"><p class="adm-hint">Загружаем…</p></div>') +

      card('people', 'Люди', 'Все, кто входил на сайт: доступы и заказы. Новые сверху.',
        '<label class="adm-search"><span class="visually-hidden">Поиск по email</span>' +
          '<input class="cab-input" type="search" id="search" placeholder="Поиск по email" autocomplete="off"></label>' +
        '<p class="adm-hint adm-found" id="found" aria-live="polite"></p>' +
        '<div class="adm-people" id="users"></div>') +

      card('grant', 'Выдать доступ', 'Например, после оплаты переводом. Если такого email ещё нет, человек появится в списке и войдёт по коду из письма.',
        '<form class="adm-form" id="grant-form" novalidate>' +
          '<label><span class="adm-field">Email</span><input class="cab-input" type="email" name="email" autocomplete="off" required></label>' +
          '<label><span class="adm-field">Программа</span><select class="adm-select" name="scope">' + scopeOptions() + '</select></label>' +
          '<button type="submit" class="btn-primary">Выдать</button>' +
        '</form>' +
        '<p class="adm-msg" id="grant-msg" role="status" hidden></p>') +

      card('telegram', 'Уведомления в Telegram', '',
        '<div id="tg" aria-live="polite"><p class="adm-hint">Загружаем…</p></div>' +
        '<p class="adm-msg" id="tg-msg" role="status" hidden></p>') +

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
    document.getElementById('tg').addEventListener('click', onTelegramClick);
    document.getElementById('tg').addEventListener('change', onTelegramChange);
    document.getElementById('questions-body').addEventListener('click', onQuestionClick);
    loadSummary();
    loadTelegram();
    loadQuestions();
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
      '</div>';
    var recent = d.recent.length
      ? '<h3 class="adm-h3">Последние покупки</h3><ul class="adm-rows">' + d.recent.map(function (o) {
          var refunded = o.status === 'refunded';
          return '<li class="adm-row' + (refunded ? ' adm-row--off' : '') + '">' +
            '<span class="adm-row-main"><span class="adm-row-title">' + esc(o.items.map(scopeTitle).join(', ') || 'заказ') + '</span>' +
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
      '<p class="adm-hint">Пишет о новых покупках и возвратах («Покупки»), о вопросах, которые посетительницы передали Лиле с сайта («Вопросы»), и о неполадках («Сбои»). ' +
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
    telegramAction({ action: 'set', chatId: chatId, purchases: flags.purchases === true, alerts: flags.alerts === true, questions: flags.questions === true }, 'Сохранено.');
  }

  /* ---------- Люди: доступы и заказы ---------- */

  function renderUser(u) {
    var utm = [u.utm.utm_source, u.utm.utm_medium, u.utm.utm_campaign].filter(Boolean).join(' / ');
    var ents = u.entitlements.map(function (e) {
      var expired = !!e.expiresAt && e.expiresAt * 1000 <= Date.now();
      var active = e.status === 'active' && !expired;
      var term = e.expiresAt ? (expired ? ' · закончился ' : ' · до ') + date(e.expiresAt) : '';
      return '<li class="adm-line' + (active ? '' : ' adm-line--off') + '">' +
        '<span>' + esc(scopeTitle(e.scope)) + ' <span class="adm-row-sub">' + esc(SOURCE[e.source] || e.source) + esc(term) + (e.status === 'active' ? '' : ' · отозван') + '</span></span>' +
        (active ? '<button type="button" class="adm-link" data-revoke="' + esc(e.id) + '" data-label="' + esc(scopeTitle(e.scope) + ' для ' + u.email) + '">Отозвать</button>' : '') +
      '</li>';
    }).join('');
    var orders = u.orders.map(function (o) {
      return '<li class="adm-line' + (o.status === 'refunded' ? ' adm-line--off' : '') + '">' +
        '<span>' + esc(scopeTitle(o.scope)) + ' <span class="adm-row-sub">' + esc(money(o.amount, o.currency)) + ' · ' +
        esc(o.status === 'refunded' ? 'отменён' : 'оплачено') + ' · ' + esc(date(o.createdAt)) + '</span></span>' +
        (o.receiptUrl ? '<a class="adm-link" href="' + esc(o.receiptUrl) + '" target="_blank" rel="noopener">Чек</a>' : '') + '</li>';
    }).join('');
    var head = '<div class="adm-person-head"><div class="adm-row-title adm-email">' + esc(u.email) + '</div>' +
        '<div class="adm-row-sub">с ' + esc(date(u.createdAt)) + ' · ' + esc(u.locale) + (u.marketingConsent ? ' · согласие на письма' : '') +
        (utm ? ' · ' + esc(utm) : '') + '</div></div>';
    // Ни доступов, ни заказов: одна тихая строка вместо двух пустых колонок
    if (!ents && !orders) {
      return '<article class="adm-person adm-person--empty">' + head + '<div class="adm-row-sub adm-person-none">доступов и заказов нет</div></article>';
    }
    return '<article class="adm-person">' + head +
      '<div class="adm-person-col"><span class="adm-col-label">Доступы</span>' +
        (ents ? '<ul class="adm-lines">' + ents + '</ul>' : '<span class="adm-row-sub">нет</span>') + '</div>' +
      '<div class="adm-person-col"><span class="adm-col-label">Заказы</span>' +
        (orders ? '<ul class="adm-lines">' + orders + '</ul>' : '<span class="adm-row-sub">нет</span>') + '</div>' +
    '</article>';
  }

  function showUsers(list, query) {
    var box = document.getElementById('users');
    var found = document.getElementById('found');
    found.textContent = query
      ? (list.length ? 'Нашлось: ' + list.length : 'Никого не нашли по «' + query + '».')
      : (list.length ? 'Всего в списке: ' + list.length : '');
    box.innerHTML = list.map(renderUser).join('') || (query ? '' : '<p class="adm-hint adm-empty">Пользователей пока нет.</p>');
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
    var email = form.email.value.trim();
    var scope = form.scope.value;
    var btn = form.querySelector('button');
    btn.disabled = true;
    api('/api/admin/grant', { email: email, scope: scope }).then(function (res) {
      btn.disabled = false;
      msg.hidden = false;
      if (res.ok) {
        msg.textContent = res.data.existing
          ? 'У ' + email + ' уже есть доступ к «' + scopeTitle(scope) + '».'
          : 'Готово: доступ к «' + scopeTitle(scope) + '» открыт для ' + email + (res.data.expiresAt ? ' до ' + date(res.data.expiresAt) : '') + '.';
        form.email.value = '';
        document.getElementById('search').value = email;
        loadUsers();
        loadSummary();
      } else {
        msg.textContent = res.data.error === 'invalid_email' ? 'Проверь email.' : 'Не получилось выдать доступ (' + (res.data.error || res.status) + ').';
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
