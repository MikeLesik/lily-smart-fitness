/* ============================================
   ADMIN — /admin/ (только для email из ADMIN_EMAILS)
   Пользователи и их права, ручная выдача и отзыв доступа,
   выгрузка лидов и покупателей в CSV.
   API: /api/admin/users, /api/admin/grant, /api/admin/revoke,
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

  function money(amount, currency) {
    return (amount / 100).toFixed(2).replace('.00', '') + ' ' + String(currency || '').toUpperCase();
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

  function renderShell() {
    app.innerHTML =
      '<h1 class="cab-title">Админка</h1>' +

      '<section class="adm-block" aria-labelledby="grant-title">' +
        '<h2 class="cab-section-title" id="grant-title">Выдать доступ</h2>' +
        '<p class="cab-text">Например, после оплаты переводом. Если такого email ещё нет, пользователь создастся; войти он сможет по коду из письма.</p>' +
        '<form class="adm-form" id="grant-form" novalidate>' +
          '<label><span class="cab-label">Email</span><input class="cab-input" type="email" name="email" autocomplete="off" required></label>' +
          '<label><span class="cab-label">Программа</span><select name="scope">' + scopeOptions() + '</select></label>' +
          '<button type="submit" class="btn-primary">Выдать</button>' +
        '</form>' +
        '<p class="adm-msg" id="grant-msg" role="status" hidden></p>' +
      '</section>' +

      '<section class="adm-block" aria-labelledby="q-title">' +
        '<h2 class="cab-section-title" id="q-title">Вопросы с сайта</h2>' +
        '<div id="questions" aria-live="polite"><p class="cab-text">Загружаем…</p></div>' +
      '</section>' +

      '<section class="adm-block" aria-labelledby="export-title">' +
        '<h2 class="cab-section-title" id="export-title">Выгрузка</h2>' +
        '<div class="adm-links">' +
          '<a class="cab-secondary" href="/api/admin/export?type=buyers">Покупатели (CSV)</a>' +
          '<a class="cab-secondary" href="/api/admin/export?type=leads">Лиды бесплатного урока (CSV)</a>' +
        '</div>' +
      '</section>' +

      '<section class="adm-block" aria-labelledby="tg-title">' +
        '<h2 class="cab-section-title" id="tg-title">Уведомления в Telegram</h2>' +
        '<div id="tg" aria-live="polite"><p class="cab-text">Загружаем…</p></div>' +
        '<p class="adm-msg" id="tg-msg" role="status" hidden></p>' +
      '</section>' +

      '<section class="adm-block" aria-labelledby="users-title">' +
        '<h2 class="cab-section-title" id="users-title">Пользователи</h2>' +
        '<label><span class="cab-label">Поиск по email</span><input class="cab-input" type="search" id="search" autocomplete="off"></label>' +
        '<div class="adm-users" id="users" aria-live="polite"></div>' +
      '</section>';

    document.getElementById('grant-form').addEventListener('submit', onGrant);
    document.getElementById('search').addEventListener('input', function () {
      clearTimeout(searchTimer);
      searchTimer = setTimeout(loadUsers, 300);
    });
    document.getElementById('users').addEventListener('click', onRevoke);
    document.getElementById('tg').addEventListener('click', onTelegramClick);
    document.getElementById('tg').addEventListener('change', onTelegramChange);
    document.getElementById('questions').addEventListener('click', onQuestionClick);
    loadTelegram();
    loadQuestions();
  }

  /* ---------- Вопросы с сайта: что передали Лиле из окна «Задать вопрос» ---------- */

  var PAGE = { home: 'главная', program: 'страница программы', programs: 'список программ', account: 'кабинет', free: 'бесплатный урок', other: 'сайт' };

  function renderQuestion(q) {
    var contact = q.kind === 'telegram'
      ? '<a class="cab-inline-link" href="https://t.me/' + encodeURIComponent(q.contact) + '" target="_blank" rel="noopener">@' + esc(q.contact) + '</a>'
      : '<a class="cab-inline-link" href="mailto:' + esc(q.contact) + '">' + esc(q.contact) + '</a>';
    var where = q.slug ? 'программа «' + scopeTitle(q.slug) + '»' : (PAGE[q.page] || q.page);
    var meta = [date(q.createdAt), where];
    if (q.locale === 'en') meta.push('английская версия');
    if (q.userEmail && q.userEmail !== q.contact) meta.push('кабинет ' + q.userEmail);
    if (!q.notified) meta.push('в Telegram не ушло');
    var done = q.status === 'done';
    return '<article class="adm-user adm-q' + (done ? ' adm-q--done' : '') + '">' +
      '<div><div class="adm-user-email">' + contact + '</div>' +
        '<div class="adm-user-meta">' + esc(meta.join(' · ')) + '</div></div>' +
      '<p class="adm-q-text">' + esc(q.message) + '</p>' +
      '<div class="adm-chips"><div class="adm-chip"><span>' + (done ? 'Отвечено' : 'Ждёт ответа') + '</span>' +
        '<button type="button" class="adm-revoke" data-q="' + esc(q.id) + '" data-q-status="' + (done ? 'new' : 'done') + '">' +
        (done ? 'Вернуть' : 'Отвечено') + '</button></div></div>' +
    '</article>';
  }

  function loadQuestions() {
    api('/api/admin/questions').then(function (res) {
      var box = document.getElementById('questions');
      if (!res.ok) {
        box.innerHTML = '<p class="cab-text">Не получилось загрузить вопросы. Обнови страницу.</p>';
        return;
      }
      var list = res.data.questions || [];
      var waiting = list.filter(function (q) { return q.status !== 'done'; }).length;
      box.innerHTML = list.length
        ? '<p class="cab-text">' + (waiting ? 'Ждут ответа: ' + waiting + '.' : 'Все вопросы отвечены.') + ' Ответь в Telegram или письмом и отметь «Отвечено».</p>' +
          '<div class="adm-users">' + list.map(renderQuestion).join('') + '</div>'
        : '<p class="cab-text">Пока никто не передавал вопросов. Они появляются здесь, когда посетительница в окне «Задать вопрос» нажимает «Передать Лиле».</p>';
    });
  }

  function onQuestionClick(e) {
    var btn = e.target.closest('[data-q]');
    if (!btn) return;
    btn.disabled = true;
    api('/api/admin/questions', { id: btn.getAttribute('data-q'), status: btn.getAttribute('data-q-status') }).then(loadQuestions);
  }

  /* ---------- Уведомления в Telegram: кто получает сообщения о покупках, вопросах с сайта и сбоях ---------- */

  function tgMessage(text) {
    var msg = document.getElementById('tg-msg');
    msg.textContent = text || '';
    msg.hidden = !text;
  }

  function renderTelegram(d) {
    if (!d.configured) {
      return '<p class="cab-text">Бот ещё не подключён: на сайте не задан ключ бота (TELEGRAM_BOT_TOKEN). Когда ключ появится, здесь можно будет выбрать, кому приходят уведомления.</p>';
    }
    if (!d.bot) {
      return '<p class="cab-text">Telegram не отвечает' + (d.error ? ': ' + esc(d.error) : '') + '. Проверь ключ бота и обнови список.</p>' +
        '<div class="adm-links"><button type="button" class="cab-secondary" data-tg="reload">Обновить</button></div>';
    }
    var link = 'https://t.me/' + encodeURIComponent(d.bot.username);
    var chats = d.chats.map(function (c) {
      return '<div class="adm-user">' +
        '<div class="adm-user-email">' + esc(c.title) + '</div>' +
        '<div class="adm-tg-row">' +
          '<label class="adm-check"><input type="checkbox" data-tg-flag="purchases" data-chat="' + esc(c.chatId) + '"' + (c.purchases ? ' checked' : '') + '> Покупки</label>' +
          '<label class="adm-check"><input type="checkbox" data-tg-flag="questions" data-chat="' + esc(c.chatId) + '"' + (c.questions ? ' checked' : '') + '> Вопросы</label>' +
          '<label class="adm-check"><input type="checkbox" data-tg-flag="alerts" data-chat="' + esc(c.chatId) + '"' + (c.alerts ? ' checked' : '') + '> Сбои</label>' +
          '<button type="button" class="adm-revoke" data-tg="test" data-chat="' + esc(c.chatId) + '">Проверить</button>' +
          '<button type="button" class="adm-revoke" data-tg="remove" data-chat="' + esc(c.chatId) + '">Отключить</button>' +
        '</div>' +
      '</div>';
    }).join('');
    var candidates = d.candidates.map(function (c) {
      return '<div class="adm-chip">' +
        '<span>' + esc(c.title) + (c.username ? ' (@' + esc(c.username) + ')' : '') + '</span>' +
        '<button type="button" class="adm-revoke" data-tg="add" data-chat="' + esc(c.chatId) + '">Подключить</button>' +
      '</div>';
    }).join('');
    return '<p class="cab-text">Бот <a class="cab-inline-link" href="' + link + '" target="_blank" rel="noopener">@' + esc(d.bot.username) + '</a> пишет о новых покупках и возвратах («Покупки»), о вопросах, которые посетительницы передали Лиле из окна «Задать вопрос» («Вопросы»), и о неполадках на сайте («Сбои»). ' +
      'Чтобы получать сообщения, открой бота и нажми «Старт»: бот ответит, а чат появится ниже в «Написали боту». ' +
      'Кнопка «Админка» в боте открывает эту страницу прямо в Telegram.</p>' +
      (chats ? '<div class="adm-users">' + chats + '</div>' : '<p class="cab-text">Пока никто не подключён.</p>') +
      (candidates ? '<p class="cab-label adm-tg-sub">Написали боту</p><div class="adm-chips">' + candidates + '</div>' : '') +
      '<div class="adm-links"><button type="button" class="cab-secondary" data-tg="reload">Обновить список</button>' +
      '<button type="button" class="cab-secondary" data-tg="setup">Обновить профиль бота</button></div>';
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
        : '<p class="cab-text">Не получилось загрузить настройки. Обнови страницу.</p>';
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

  function renderUser(u) {
    var utm = [u.utm.utm_source, u.utm.utm_medium, u.utm.utm_campaign].filter(Boolean).join(' / ');
    var ents = u.entitlements.map(function (e) {
      var expired = !!e.expiresAt && e.expiresAt * 1000 <= Date.now();
      var active = e.status === 'active' && !expired;
      var term = e.expiresAt ? (expired ? ' · закончился ' : ' · до ') + date(e.expiresAt) : '';
      return '<div class="adm-chip' + (active ? '' : ' adm-chip--off') + '">' +
        '<span>' + esc(scopeTitle(e.scope)) + ' · ' + esc(SOURCE[e.source] || e.source) + esc(term) + (e.status === 'active' ? '' : ' · отозван') + '</span>' +
        (active ? '<button type="button" class="adm-revoke" data-revoke="' + esc(e.id) + '" data-label="' + esc(scopeTitle(e.scope) + ' для ' + u.email) + '">Отозвать</button>' : '') +
      '</div>';
    }).join('') || '<span class="adm-user-meta">доступов нет</span>';
    var orders = u.orders.map(function (o) {
      return '<div class="adm-chip"><span>' + esc(scopeTitle(o.scope)) + ' · ' + esc(money(o.amount, o.currency)) + ' · ' +
        esc(o.status === 'refunded' ? 'отменён' : 'оплачено') + ' · ' + esc(date(o.createdAt)) + '</span>' +
        (o.receiptUrl ? '<a class="adm-revoke" href="' + esc(o.receiptUrl) + '" target="_blank" rel="noopener">Чек</a>' : '') + '</div>';
    }).join('') || '<span class="adm-user-meta">заказов нет</span>';
    return '<article class="adm-user">' +
      '<div><div class="adm-user-email">' + esc(u.email) + '</div>' +
        '<div class="adm-user-meta">с ' + esc(date(u.createdAt)) + ' · ' + esc(u.locale) + (u.marketingConsent ? ' · согласие на письма' : '') +
        (utm ? ' · ' + esc(utm) : '') + '</div></div>' +
      '<div class="adm-chips">' + ents + '</div>' +
      '<div class="adm-chips">' + orders + '</div>' +
    '</article>';
  }

  function loadUsers() {
    var box = document.getElementById('users');
    var q = document.getElementById('search').value.trim();
    api('/api/admin/users?limit=200' + (q ? '&q=' + encodeURIComponent(q) : '')).then(function (res) {
      if (!res.ok) {
        box.innerHTML = '<p class="cab-text">Не получилось загрузить список. Обнови страницу.</p>';
        return;
      }
      box.innerHTML = res.data.users.length
        ? res.data.users.map(renderUser).join('')
        : '<p class="cab-text">Никого не нашли.</p>';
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
      app.innerHTML = '<h1 class="cab-title">Нет доступа</h1><p class="cab-text">Админка открыта только для email из списка админов. Войди под таким email.</p>' +
        '<div class="cab-actions"><a class="cab-secondary" href="/account/">В кабинет</a></div>';
      return;
    }
    if (!users.ok || !r[1].ok) {
      app.innerHTML = '<h1 class="cab-title">Нет связи с сервером</h1><p class="cab-text">Обнови страницу.</p>';
      return;
    }
    catalog = r[1].data;
    renderShell();
    document.getElementById('users').innerHTML = users.data.users.length
      ? users.data.users.map(renderUser).join('')
      : '<p class="cab-text">Пользователей пока нет.</p>';
  });
})();
