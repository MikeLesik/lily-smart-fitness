/* ============================================
   CHAT — окно «Задать вопрос»: AI-помощник Лили прямо на сайте.
   Любой элемент с data-ask открывает окно (без скрипта это обычная ссылка на Telegram Лили).
   Вид с 24.12.2026 (Михаил выбрал из макетов «во весь экран»): тёмное окно, пока переписки нет,
   сверху фото Лили с крупным «Привет!» и подписью «AI-помощник Лили», готовые вопросы лентой карточек.
   Вопрос уходит на POST /api/chat, ответ приходит потоком и печатается по мере появления.
   Под ответом кнопки, которые назвал сервер: «Купить» (тот же data-buy, что на странице),
   «Смотреть превью», «Передать Лиле» и другие. Кнопки одной программы собраны в карточку
   с её обложкой и строкой «8 тренировок, доступ 2 месяца» (обложку и строку присылает сервер).
   «Передать Лиле» открывает в этом же окне форму: контакт и вопрос → POST /api/chat/lead.
   Переписка хранится только во вкладке (sessionStorage.lily_chat) и переходит со страницы на страницу.
   Помощник выключен (на сервере нет ключа): окно предлагает оставить вопрос Лиле или написать ей в Telegram.
   События аналитики (window.track): chat_open, chat_message, chat_lead, chat_buy_click.
   Тексты в словаре I18N ru/en, язык по <html lang>. Все тексты черновые, до согласования с Лилей.
   ============================================ */

(function () {
  'use strict';

  var LANG = (document.documentElement.lang || 'ru').toLowerCase().indexOf('en') === 0 ? 'en' : 'ru';
  var PREFIX = LANG === 'en' ? '/en' : '';
  var TELEGRAM = 'https://t.me/LilyLesik';

  var I18N = {
    ru: {
      title: 'Задать вопрос',
      titleProgram: 'Вопрос о программе',
      sub: 'Отвечает AI-помощник Лили',
      close: 'Закрыть',
      hi: 'Привет!',
      tag: 'AI-помощник Лили',
      photoAlt: 'Лиля Лесик',
      hello: 'Я AI-помощник Лили. Помогу выбрать программу, расскажу про оплату и вход в кабинет. Личный вопрос передам Лиле.',
      helloProgram: 'Я AI-помощник Лили. Отвечу про программу «{title}», оплату и вход в кабинет. Личный вопрос передам Лиле.',
      suggest: 'Частые вопросы',
      log: 'Переписка',
      inputLabel: 'Твой вопрос',
      placeholder: 'Напиши вопрос',
      send: 'Отправить',
      typing: 'Помощник печатает',
      said: 'Помощник: ',
      lily: 'Лиле лично: Telegram',
      launcher: 'Задать вопрос',
      clear: 'Очистить переписку',
      retry: 'Повторить',
      errNetwork: 'Нет связи. Проверь интернет и попробуй ещё раз.',
      errServer: 'Не получилось ответить. Попробуй ещё раз или передай вопрос Лиле.',
      errBusy: 'Сейчас много вопросов сразу. Попробуй через минуту.',
      errLimit: 'На сегодня вопросов помощнику достаточно. Остальное лучше спросить у Лили.',
      errLong: 'Слишком длинно: сократи до {n} знаков.',
      off: 'Помощник сейчас не на связи. Оставь вопрос Лиле, она ответит лично.',
      actBuy: 'Купить · {price}',
      actProgram: 'О программе',
      actPreview: 'Смотреть превью',
      actPreviewShort: 'Превью',
      actFree: 'Бесплатный урок',
      actFreeWorkout: 'Бесплатная тренировка',
      actPrograms: 'Все программы',
      actCoaching: 'Тарифы сопровождения',
      actGift: 'Подарить программу',
      actLogin: 'Войти в кабинет',
      actAccount: 'Открыть кабинет',
      actAsk: 'Передать Лиле',
      actTelegram: 'Написать в Telegram',
      leadTitle: 'Вопрос Лиле',
      leadSub: 'Лиля ответит лично',
      leadText: 'Напиши, как с тобой связаться, и проверь вопрос.',
      leadContact: 'Email или ник в Telegram',
      leadMessage: 'Вопрос',
      leadNote: 'Лиля получит только этот текст и контакт.',
      leadSend: 'Отправить Лиле',
      leadBack: 'Назад к переписке',
      leadBadContact: 'Проверь контакт: нужен email или ник в Telegram.',
      leadEmpty: 'Напиши вопрос.',
      leadLimit: 'Сегодня ты уже передала Лиле два вопроса. Если срочно, напиши ей в Telegram.',
      leadError: 'Не получилось отправить. Попробуй ещё раз или напиши Лиле в Telegram.',
      leadDoneTelegram: 'Готово, вопрос у Лили. Она ответит тебе в Telegram.',
      leadDoneEmail: 'Готово, вопрос у Лили. Она ответит тебе на почту.',
      leadSaved: 'Вопрос записан, Лиля увидит его чуть позже. Если срочно, напиши ей в Telegram.',
      tgText: 'Привет, Лиля! У меня вопрос.',
      tgTextProgram: 'Привет, Лиля! У меня вопрос про программу «{title}».'
    },
    en: {
      title: 'Ask a question',
      titleProgram: 'A question about the program',
      sub: 'Lily’s AI assistant answers',
      close: 'Close',
      hi: 'Hi!',
      tag: 'Lily’s AI assistant',
      photoAlt: 'Lily Lesik',
      hello: 'I’m Lily’s AI assistant. I can help you choose a program and explain payment and signing in. A personal question I’ll pass on to Lily.',
      helloProgram: 'I’m Lily’s AI assistant. Ask me about the “{title}” program, payment and signing in. A personal question I’ll pass on to Lily.',
      suggest: 'Common questions',
      log: 'Conversation',
      inputLabel: 'Your question',
      placeholder: 'Type your question',
      send: 'Send',
      typing: 'The assistant is typing',
      said: 'Assistant: ',
      lily: 'Lily in person: Telegram',
      launcher: 'Ask a question',
      clear: 'Clear the chat',
      retry: 'Try again',
      errNetwork: 'No connection. Check your internet and try again.',
      errServer: 'I couldn’t answer. Try again or pass your question to Lily.',
      errBusy: 'Too many questions at once. Try again in a minute.',
      errLimit: 'That’s enough questions for the assistant today. Lily can answer the rest.',
      errLong: 'Too long: please keep it under {n} characters.',
      off: 'The assistant is offline right now. Leave your question for Lily and she will answer personally.',
      actBuy: 'Buy · {price}',
      actProgram: 'About the program',
      actPreview: 'Watch the preview',
      actPreviewShort: 'Preview',
      actFree: 'Free lesson',
      actFreeWorkout: 'Free workout',
      actPrograms: 'All programs',
      actCoaching: 'Coaching plans',
      actGift: 'Gift a program',
      actLogin: 'Sign in',
      actAccount: 'Open my account',
      actAsk: 'Pass to Lily',
      actTelegram: 'Message on Telegram',
      leadTitle: 'A question for Lily',
      leadSub: 'Lily will answer personally',
      leadText: 'Tell her how to reach you and check your question.',
      leadContact: 'Email or Telegram username',
      leadMessage: 'Question',
      leadNote: 'Lily gets only this text and your contact.',
      leadSend: 'Send to Lily',
      leadBack: 'Back to the chat',
      leadBadContact: 'Check the contact: an email or a Telegram username.',
      leadEmpty: 'Type your question.',
      leadLimit: 'You have already sent Lily two questions today. If it is urgent, message her on Telegram.',
      leadError: 'Couldn’t send it. Try again or message Lily on Telegram.',
      leadDoneTelegram: 'Done, Lily has your question. She will reply on Telegram.',
      leadDoneEmail: 'Done, Lily has your question. She will reply by email.',
      leadSaved: 'Your question is saved, Lily will see it a little later. If it is urgent, message her on Telegram.',
      tgText: 'Hi Lily! I have a question.',
      tgTextProgram: 'Hi Lily! I have a question about the “{title}” program.'
    }
  };
  var T = I18N[LANG];

  var MAX_CHARS = 800;       // сообщение помощнику
  var MAX_LEAD = 1000;       // вопрос Лиле
  var HISTORY = 12;          // сколько последних сообщений уходит на сервер
  var KEEP = 40;             // сколько сообщений хранит вкладка
  var IDLE_MS = 40000;       // сервер молчит дольше: считаем, что связи нет
  var STORE = 'lily_chat';

  function fmt(str, vars) {
    return str.replace(/\{(\w+)\}/g, function (_, k) { return vars[k] != null ? vars[k] : ''; });
  }

  function el(tag, className, text) {
    var node = document.createElement(tag);
    if (className) node.className = className;
    if (text != null) node.textContent = text;
    return node;
  }

  /* ---------- фото Лили и значки ---------- */

  // Тот же портрет, что в «Обо мне» на главной, с той же версией в адресе: браузер берёт его из кеша
  var PHOTO = '/assets/images/lily-about';
  var PHOTO_V = '?v=4';

  /** <picture> с портретом Лили: webp и запасной jpg. Появляется плавно, когда загрузился. */
  function photoNode(alt) {
    var pic = el('picture');
    var webp = el('source');
    webp.setAttribute('type', 'image/webp');
    webp.setAttribute('srcset', PHOTO + '.webp' + PHOTO_V);
    var img = el('img');
    img.setAttribute('src', PHOTO + '.jpg' + PHOTO_V);
    img.setAttribute('alt', alt);
    img.setAttribute('width', '720');
    img.setAttribute('height', '900');
    img.setAttribute('decoding', 'async');
    function shown() { img.classList.add('is-loaded'); }
    if (img.complete && img.naturalWidth) shown();
    else img.addEventListener('load', shown);
    pic.appendChild(webp);
    pic.appendChild(img);
    return pic;
  }

  /** Фото просим заранее (страница загрузилась, палец на кнопке): экран приветствия открывается уже с ним. */
  var photoAsked = false;
  function warmPhoto() {
    if (photoAsked || typeof Image !== 'function') return;
    photoAsked = true;
    try { new Image().src = PHOTO + '.webp' + PHOTO_V; } catch (e) { /* без фото окно тоже работает */ }
  }

  var ICON_SEND = '<svg viewBox="0 0 24 24" aria-hidden="true" focusable="false"><path d="M12 19V5M6 11l6-6 6 6" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>';
  var ICON_GO = '<svg viewBox="0 0 28 10" aria-hidden="true" focusable="false"><path d="M0 5h27M22.5 0.5 27 5l-4.5 4.5" fill="none" stroke="currentColor" stroke-width="1.1"/></svg>';

  function track(event, props) {
    try { if (typeof window.track === 'function') window.track(event, props || {}); } catch (e) { /* статистика не мешает чату */ }
  }

  /* ---------- где открыто окно ---------- */

  function pageOf() {
    var p = location.pathname.replace(/^\/en(?=\/|$)/, '') || '/';
    var m = /^\/programs\/([\w-]+)\/?$/.exec(p);
    if (m) return { page: 'program', slug: m[1] };
    if (/^\/programs\/?$/.test(p)) return { page: 'programs', slug: null };
    if (/^\/account(\/|$)/.test(p)) return { page: 'account', slug: null };
    // /free/<программа>/: бесплатная тренировка-проба программы; /free/: урок, программы у него нет
    var f = /^\/free\/([\w-]+)\/?$/.exec(p);
    if (f) return { page: 'free', slug: f[1] };
    if (/^\/free(\/|$)/.test(p)) return { page: 'free', slug: null };
    if (p === '/' || p === '/index.html') return { page: 'home', slug: null };
    return { page: 'other', slug: null };
  }
  var ctx = pageOf();
  var programTitle = ''; // название программы страницы, с кнопки data-ask-title

  /* ---------- номер посетителя: для дневного лимита на сервере ---------- */

  function randomHex() {
    var bytes = new Uint8Array(16);
    try { window.crypto.getRandomValues(bytes); } catch (e) { for (var i = 0; i < 16; i++) bytes[i] = Math.floor(Math.random() * 256); }
    var hex = '';
    for (var j = 0; j < 16; j++) hex += (bytes[j] < 16 ? '0' : '') + bytes[j].toString(16);
    return hex;
  }
  var memoryId = null;
  function visitor() {
    // Номер статистики (analytics.js), если он есть: тот же человек на всех страницах и в любой день
    try {
      var saved = JSON.parse(window.localStorage.getItem('lily_vid') || 'null');
      if (saved && /^[a-f0-9]{32}$/.test(saved.id)) return saved.id;
    } catch (e) { /* хранилище закрыто */ }
    try {
      var id = window.sessionStorage.getItem('lily_chat_vid');
      if (!/^[a-f0-9]{32}$/.test(id || '')) {
        id = randomHex();
        window.sessionStorage.setItem('lily_chat_vid', id);
      }
      return id;
    } catch (e) {
      memoryId = memoryId || randomHex();
      return memoryId;
    }
  }

  /* ---------- переписка: только во вкладке ---------- */

  // { role: 'user' | 'assistant' | 'note', text, actions, dropped }
  // note: служебная строка окна (нет связи, вопрос передан), на сервер не уходит.
  // dropped: вопрос, на который ответа не было; в историю для сервера не идёт.
  var messages = [];

  function load() {
    try {
      var saved = JSON.parse(window.sessionStorage.getItem(STORE) || 'null');
      if (saved && saved.v === 1 && Array.isArray(saved.messages)) {
        messages = saved.messages.filter(function (m) {
          return m && typeof m.text === 'string' && (m.role === 'user' || m.role === 'assistant' || m.role === 'note');
        }).slice(-KEEP);
      }
    } catch (e) { messages = []; }
  }

  function save() {
    try {
      // Только то, что нужно показать после перезагрузки: без узлов страницы и без кнопки «Повторить»
      var keep = messages.filter(function (m) { return !m.streaming && m.text; }).slice(-KEEP).map(function (m) {
        return { role: m.role, text: m.text, actions: m.actions || [], dropped: !!m.dropped };
      });
      window.sessionStorage.setItem(STORE, JSON.stringify({ v: 1, messages: keep }));
    } catch (e) { /* не сохранилось: переписка живёт до перезагрузки страницы */ }
  }

  /** Последние сообщения для сервера: вопросы и ответы, без служебных строк и без вопросов, оставшихся без ответа. */
  function historyFor() {
    return messages.filter(function (m) {
      return (m.role === 'user' || m.role === 'assistant') && !m.dropped && !m.streaming && m.text;
    }).slice(-HISTORY).map(function (m) {
      return m.role === 'assistant'
        ? { role: 'assistant', text: m.text, actions: (m.actions || []).map(function (a) { return { kind: a.kind, slug: a.slug }; }) }
        : { role: 'user', text: m.text };
    });
  }

  function lastQuestion() {
    for (var i = messages.length - 1; i >= 0; i--) if (messages[i].role === 'user') return messages[i].text;
    return '';
  }

  /* ---------- настройки с сервера: включён ли помощник, готовые вопросы ---------- */

  var config = null;        // { enabled, suggestions }
  var configPromise = null;

  function loadConfig() {
    if (configPromise) return configPromise;
    var url = '/api/chat?page=' + encodeURIComponent(ctx.page) + (ctx.slug ? '&slug=' + encodeURIComponent(ctx.slug) : '') + '&lang=' + LANG;
    configPromise = fetch(url, { credentials: 'same-origin' })
      .then(function (res) { return res.ok ? res.json() : null; })
      .then(function (data) {
        if (!data) { configPromise = null; return null; }
        config = { enabled: data.enabled !== false, suggestions: Array.isArray(data.suggestions) ? data.suggestions.slice(0, 4) : [] };
        if (dialog) renderIntro();
        return config;
      })
      .catch(function () { configPromise = null; return null; });
    return configPromise;
  }

  /* ---------- окно ---------- */

  var dialog = null;
  var logEl, liveEl, formEl, inputEl, sendEl, leadEl, footEl, introEl, heroEl, introBody, titleEl, subEl;
  var trigger = null;     // кнопка, с которой открыли: туда вернётся фокус
  var sending = false;
  var view = 'chat';      // chat | lead

  function telegramUrl() {
    var text = programTitle ? fmt(T.tgTextProgram, { title: programTitle }) : T.tgText;
    return TELEGRAM + '?text=' + encodeURIComponent(text);
  }

  function build() {
    dialog = el('dialog', 'chat-dialog');
    dialog.setAttribute('aria-labelledby', 'chat-title');

    var head = el('div', 'chat-head');
    // Экран приветствия: поверх фото знак и подпись, кто отвечает. Диктору то же говорят заголовок и строка под ним.
    var mark = el('span', 'chat-mark');
    mark.setAttribute('aria-hidden', 'true');
    head.appendChild(mark);
    var tag = el('p', 'chat-tag', T.tag);
    tag.setAttribute('aria-hidden', 'true');
    head.appendChild(tag);
    // Идёт переписка: маленькое фото Лили, заголовок и «Отвечает AI-помощник Лили»
    var avatar = el('span', 'chat-avatar');
    avatar.appendChild(photoNode(''));
    head.appendChild(avatar);
    var names = el('div', 'chat-names');
    titleEl = el('h2', 'chat-title');
    titleEl.id = 'chat-title';
    titleEl.tabIndex = -1;
    names.appendChild(titleEl);
    subEl = el('p', 'chat-sub', T.sub);
    names.appendChild(subEl);
    head.appendChild(names);
    var close = el('button', 'chat-close', '×');
    close.type = 'button';
    close.setAttribute('aria-label', T.close);
    close.addEventListener('click', closeDialog);
    head.appendChild(close);

    logEl = el('div', 'chat-log');
    logEl.setAttribute('role', 'log');
    logEl.setAttribute('aria-label', T.log);
    // Диктор читает ответ один раз, целиком, из отдельной строки: по буквам, пока он печатается, читать нечего
    logEl.setAttribute('aria-live', 'off');
    logEl.tabIndex = 0;
    introEl = el('div', 'chat-intro');
    // Фото с «Привет!» собрано один раз: при каждой перерисовке приветствия оно не мигает
    heroEl = el('div', 'chat-hero');
    heroEl.appendChild(photoNode(T.photoAlt));
    heroEl.appendChild(el('p', 'chat-hello', T.hi));
    introBody = el('div', 'chat-intro-body');
    introEl.appendChild(heroEl);
    introEl.appendChild(introBody);
    logEl.appendChild(introEl);

    liveEl = el('p', 'chat-sr');
    liveEl.setAttribute('role', 'status');
    liveEl.setAttribute('aria-live', 'polite');

    formEl = el('form', 'chat-form');
    formEl.noValidate = true;
    var label = el('label', 'chat-sr', T.inputLabel);
    label.htmlFor = 'chat-input';
    inputEl = el('textarea', 'chat-input');
    inputEl.id = 'chat-input';
    inputEl.rows = 1;
    inputEl.maxLength = MAX_CHARS;
    inputEl.placeholder = T.placeholder;
    inputEl.setAttribute('enterkeyhint', 'send');
    inputEl.setAttribute('autocomplete', 'off');
    sendEl = el('button', 'chat-send');
    sendEl.type = 'submit';
    sendEl.setAttribute('aria-label', T.send);
    sendEl.innerHTML = ICON_SEND;
    // Поле и кнопка стоят в одной скруглённой рамке
    var compose = el('div', 'chat-compose');
    compose.appendChild(inputEl);
    compose.appendChild(sendEl);
    formEl.appendChild(label);
    formEl.appendChild(compose);

    leadEl = el('form', 'chat-lead');
    leadEl.noValidate = true;
    leadEl.hidden = true;

    footEl = el('div', 'chat-foot');

    dialog.appendChild(head);
    dialog.appendChild(logEl);
    dialog.appendChild(liveEl);
    dialog.appendChild(formEl);
    dialog.appendChild(leadEl);
    dialog.appendChild(footEl);
    document.body.appendChild(dialog);

    formEl.addEventListener('submit', function (e) {
      e.preventDefault();
      send(inputEl.value);
    });
    inputEl.addEventListener('keydown', function (e) {
      // Enter отправляет, Shift+Enter переносит строку; пока идёт набор иероглифов или подсказки, Enter не трогаем
      if (e.key === 'Enter' && !e.shiftKey && !e.isComposing) {
        e.preventDefault();
        send(inputEl.value);
      }
    });
    inputEl.addEventListener('input', growInput);
    // Нажатие мимо окна закрывает его, как окно покупки
    dialog.addEventListener('click', function (e) { if (e.target === dialog) closeDialog(); });
    dialog.addEventListener('close', onClosed);
    dialog.addEventListener('cancel', function (e) {
      // Esc в форме «Вопрос Лиле» возвращает к переписке, а не закрывает окно
      if (view === 'lead') { e.preventDefault(); showChat(); }
    });
  }

  /** Заголовок и строка под ним: переписка с помощником или форма «Вопрос Лиле». */
  function setHead() {
    titleEl.textContent = view === 'lead' ? T.leadTitle : (ctx.page === 'program' ? T.titleProgram : T.title);
    subEl.textContent = view === 'lead' ? T.leadSub : T.sub;
  }

  function growInput() {
    inputEl.style.height = 'auto';
    inputEl.style.height = Math.min(inputEl.scrollHeight + 2, 120) + 'px';
  }

  function isOpen() {
    return !!dialog && (dialog.open || dialog.hasAttribute('open'));
  }

  /** Экран с пальцем: поле не получает фокус само, чтобы клавиатура не закрыла готовые вопросы. */
  function isTouch() {
    return !!(window.matchMedia && window.matchMedia('(hover: none), (pointer: coarse)').matches);
  }

  function openDialog(from) {
    trigger = from || null;
    var title = from && from.getAttribute('data-ask-title');
    if (title) programTitle = title;
    if (!dialog) build();
    view = 'chat';
    setHead();
    renderAll();
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal();
    } else {
      dialog.classList.add('chat-dialog--plain');
      dialog.setAttribute('open', '');
    }
    document.documentElement.classList.add('chat-open');
    watchViewport(true);
    scrollDown(true);
    if (isTouch() || (config && !config.enabled)) titleEl.focus();
    else inputEl.focus();
    loadConfig();
    track('chat_open', { slug: ctx.slug || undefined });
  }

  function closeDialog() {
    if (!dialog) return;
    if (typeof dialog.close === 'function' && dialog.open) dialog.close();
    else { dialog.removeAttribute('open'); onClosed(); }
  }

  function onClosed() {
    document.documentElement.classList.remove('chat-open');
    watchViewport(false);
    // Ответ, который ещё печатается, не обрываем: окно откроют снова, и он уже будет на месте
    if (trigger && document.contains(trigger)) { try { trigger.focus({ preventScroll: true }); } catch (e) { trigger.focus(); } }
    trigger = null;
  }

  /* ---------- телефон: окно держится над клавиатурой ---------- */

  var watching = false;
  function fit() {
    if (!dialog) return;
    var vv = window.visualViewport;
    if (!vv) return;
    // Высота страницы без клавиатуры минус видимая часть: столько снизу закрыто клавиатурой.
    // Safari на iPhone при вводе сам сдвигает видимую часть вниз (offsetTop): тогда закрыто 0, окно уже стоит над клавиатурой.
    var full = document.documentElement.clientHeight;
    var covered = Math.max(0, full - (vv.offsetTop + vv.height));
    dialog.style.setProperty('--chat-bottom', Math.round(covered) + 'px');
    dialog.style.setProperty('--chat-vh', Math.round(vv.height) + 'px');
    // Клавиатура открыта, если видимая часть заметно ниже всей страницы, как бы браузер её ни сдвинул
    var keyboard = full - vv.height > 120;
    if (keyboard !== dialog.classList.contains('is-keyboard')) {
      dialog.classList.toggle('is-keyboard', keyboard);
      applyState();
      scrollDown(true);
    }
  }
  function watchViewport(on) {
    var vv = window.visualViewport;
    if (!vv || on === watching) { if (on) fit(); return; }
    watching = on;
    vv[on ? 'addEventListener' : 'removeEventListener']('resize', fit);
    vv[on ? 'addEventListener' : 'removeEventListener']('scroll', fit);
    if (on) fit();
    else if (dialog) { dialog.classList.remove('is-keyboard'); applyState(); }
  }

  /* ---------- отрисовка ---------- */

  function nearBottom() {
    return logEl.scrollHeight - logEl.scrollTop - logEl.clientHeight < 80;
  }

  function scrollDown(force) {
    if (!logEl) return;
    // Переписки нет: приветствие читают сверху (фото, «Привет!»), а не с конца
    if (!messages.length) { logEl.scrollTop = 0; return; }
    if (force || nearBottom()) logEl.scrollTop = logEl.scrollHeight;
  }

  /**
   * Вид окна. Экран приветствия с фото (is-hero): переписки ещё нет, помощник включён, клавиатура закрыта.
   * С клавиатурой фото убрано, приветствие и вопросы остаются. Когда переписка идёт, приветствия нет совсем;
   * строка «не на связи» с кнопками к Лиле видна всегда.
   */
  function applyState() {
    if (!dialog) return;
    var off = !!(config && !config.enabled);
    var empty = view === 'chat' && !messages.length;
    heroEl.hidden = off;
    introEl.hidden = !empty && !off;
    dialog.classList.toggle('is-hero', empty && !off && !dialog.classList.contains('is-keyboard'));
  }

  function say(text) {
    // Тот же текст два раза подряд диктор не прочтёт: сначала очищаем строку
    liveEl.textContent = '';
    window.setTimeout(function () { liveEl.textContent = text; }, 30);
  }

  /** Приветствие и готовые вопросы; когда помощник выключен, вместо них строка «не на связи». */
  function renderIntro() {
    introBody.textContent = '';
    var off = config && !config.enabled;
    var hello = el('div', 'chat-msg chat-msg--bot' + (off ? ' chat-msg--note' : ''));
    var text = off ? T.off : (ctx.page === 'program' && programTitle ? fmt(T.helloProgram, { title: programTitle }) : T.hello);
    hello.appendChild(el('p', 'chat-text', text));
    if (off) hello.appendChild(actionsRow([{ kind: 'ask_lily' }, { kind: 'telegram' }]));
    introBody.appendChild(hello);
    formEl.hidden = off || view !== 'chat';

    var list = !off && config && config.suggestions.length && !messages.length ? config.suggestions : [];
    if (list.length) {
      // Подпись видна глазами; диктору её же говорит название группы
      var label = el('p', 'chat-suggest-label', T.suggest);
      label.setAttribute('aria-hidden', 'true');
      introBody.appendChild(label);
      // Лента карточек: листается вбок, у каждой стрелка внизу
      var box = el('div', 'chat-suggest');
      box.setAttribute('role', 'group');
      box.setAttribute('aria-label', T.suggest);
      list.forEach(function (q) {
        var b = el('button', 'chat-suggest-item');
        b.type = 'button';
        b.appendChild(el('span', '', q));
        var go = el('span', 'chat-suggest-go');
        go.innerHTML = ICON_GO;
        b.appendChild(go);
        b.addEventListener('click', function () { send(q); });
        box.appendChild(b);
      });
      introBody.appendChild(box);
    }
    applyState();
  }

  function renderFoot() {
    footEl.textContent = '';
    var links = el('p', 'chat-foot-links');
    var tg = el('a', '', T.lily);
    tg.href = telegramUrl();
    tg.target = '_blank';
    tg.rel = 'noopener';
    links.appendChild(tg);
    if (messages.length) {
      var clear = el('button', '', T.clear);
      clear.type = 'button';
      clear.addEventListener('click', function () {
        if (sending) return;
        messages = [];
        save();
        renderAll();
        if (!isTouch()) inputEl.focus();
      });
      links.appendChild(clear);
    }
    footEl.appendChild(links);
  }

  /** Страница бесплатной тренировки программы из ответа сервера: только свой адрес вида /free/<имя>/. */
  function freePath(a) {
    return typeof a.path === 'string' && /^\/free\/[a-z0-9-]+\/$/.test(a.path) ? a.path : '';
  }

  function hrefOf(a) {
    switch (a.kind) {
      case 'program': return PREFIX + '/programs/' + a.slug + '/';
      case 'preview': return ctx.page === 'program' && ctx.slug === a.slug ? '#preview' : PREFIX + '/programs/' + a.slug + '/#preview';
      case 'buy': return ctx.page === 'program' && ctx.slug === a.slug ? '#buy' : PREFIX + '/programs/' + a.slug + '/#buy';
      case 'free': return PREFIX + (freePath(a) || '/free/');
      case 'programs': return PREFIX + '/programs/';
      case 'coaching': return PREFIX + '/#services';
      // Подарок: страница «Подарить программу», программа выбрана заранее, если сервер её назвал
      case 'gift': return PREFIX + '/gift/' + (/^[a-z0-9-]{1,40}$/.test(a.slug || '') ? '?program=' + a.slug : '');
      case 'login': return PREFIX + '/login/';
      case 'account': return PREFIX + '/account/' + (a.slug ? '#/c/' + a.slug : '');
      case 'telegram': return telegramUrl();
      default: return '#';
    }
  }

  var LABELS = {
    program: 'actProgram', preview: 'actPreview', free: 'actFree', programs: 'actPrograms', coaching: 'actCoaching',
    login: 'actLogin', account: 'actAccount', ask_lily: 'actAsk', telegram: 'actTelegram', gift: 'actGift'
  };

  /** Кнопка под ответом. Первая в ряду главная (золотая), если это оплата. В карточке программы подписи короче. */
  function actionNode(a, inCard) {
    if (a.kind === 'ask_lily') {
      var b = el('button', 'chat-btn', T.actAsk);
      b.type = 'button';
      b.addEventListener('click', showLead);
      return b;
    }
    // Страница программы уже открыта: кнопка «О программе» ничего не даст
    if (a.kind === 'program' && ctx.page === 'program' && ctx.slug === a.slug) return null;
    if (!LABELS[a.kind] && a.kind !== 'buy') return null;
    var link = el('a', 'chat-btn');
    link.href = hrefOf(a);
    if (a.kind === 'buy') {
      link.className = 'chat-btn chat-btn--primary';
      link.textContent = fmt(T.actBuy, { price: a.price || '' }).replace(/\s·\s$/, '');
      // Тот же data-buy, что у кнопок на странице: окно покупки открывает js/buy.js
      link.setAttribute('data-buy', a.slug);
      link.setAttribute('data-buy-title', a.title || '');
      link.setAttribute('data-buy-price', a.price || '');
      link.addEventListener('click', function () {
        track('chat_buy_click', { slug: a.slug });
        closeDialog();
      });
      return link;
    }
    link.textContent = inCard && a.kind === 'preview' ? T.actPreviewShort : a.kind === 'free' && freePath(a) ? T.actFreeWorkout : T[LABELS[a.kind]];
    if (a.kind === 'telegram') {
      link.target = '_blank';
      link.rel = 'noopener';
      return link;
    }
    if (a.kind === 'preview' && link.getAttribute('href') === '#preview') link.setAttribute('data-preview-play', '');
    // Переход внутри этой же страницы (превью, тарифы на главной): окно закрывается, страница прокручивается
    link.addEventListener('click', function () { if (link.getAttribute('href').charAt(0) === '#' || link.pathname === location.pathname) closeDialog(); });
    return link;
  }

  /** Оплата всегда первая в ряду: это главная кнопка. */
  function buyFirst(actions) {
    return (actions || []).slice().sort(function (a, b) { return (b.kind === 'buy') - (a.kind === 'buy'); });
  }

  function actionsRow(actions) {
    var row = el('div', 'chat-actions');
    buyFirst(actions).forEach(function (a) {
      var node = actionNode(a);
      if (node) row.appendChild(node);
    });
    return row;
  }

  /* ---------- карточка программы под ответом ---------- */

  var CARD_KINDS = { buy: true, preview: true, program: true };

  /** Обложка только с этого сайта: переписка лежит в хранилище вкладки, адрес оттуда на веру не берём. */
  function ownCover(cover) {
    return typeof cover === 'string' && /^\/assets\/images\/[\w\-./]+\.(?:jpe?g|webp|png)(?:\?v=\d+)?$/.test(cover) && cover.indexOf('..') === -1;
  }

  /** Кнопка, из которой получается карточка: про программу, с обложкой, и сама кнопка на этой странице нужна. */
  function cardable(a) {
    if (!a || CARD_KINDS[a.kind] !== true || !a.slug || !a.title || !ownCover(a.cover)) return false;
    return !(a.kind === 'program' && ctx.page === 'program' && ctx.slug === a.slug);
  }

  /** Карточка этой программы уже стоит под одним из прошлых ответов. */
  function cardShownBefore(m, slug) {
    var at = messages.indexOf(m);
    for (var i = (at === -1 ? messages.length : at) - 1; i >= 0; i--) {
      var earlier = messages[i].actions || [];
      for (var j = 0; j < earlier.length; j++) if (earlier[j] && earlier[j].slug === slug && cardable(earlier[j])) return true;
    }
    return false;
  }

  /**
   * Кнопки одной программы (оплата, превью, страница) уходят в её карточку, остальные остаются рядом под ответом.
   * Карточка программы показывается один раз за переписку: в следующих ответах её кнопки стоят обычным рядом.
   */
  function splitActions(actions, m) {
    var cards = [];
    var bySlug = Object.create(null);
    var rest = [];
    (actions || []).forEach(function (a) {
      if (!a) return;
      if (cardable(a) && !cardShownBefore(m, a.slug)) {
        var card = bySlug[a.slug];
        if (!card) {
          card = bySlug[a.slug] = { title: a.title, cover: a.cover, meta: typeof a.meta === 'string' ? a.meta : '', actions: [] };
          cards.push(card);
        }
        card.actions.push(a);
      } else {
        rest.push(a);
      }
    });
    return { cards: cards, rest: rest };
  }

  /** Обложка, название, «8 тренировок, доступ 2 месяца» и кнопки. Без кнопок карточки нет. */
  function cardNode(c) {
    var row = el('div', 'chat-card-actions');
    buyFirst(c.actions).forEach(function (a) {
      var node = actionNode(a, true);
      if (node) row.appendChild(node);
    });
    if (!row.childNodes.length) return null;

    var card = el('div', 'chat-card');
    var pic = el('picture', 'chat-card-cover');
    if (/\.jpe?g(?:\?|$)/.test(c.cover)) {
      var webp = el('source');
      webp.setAttribute('type', 'image/webp');
      webp.setAttribute('srcset', c.cover.replace(/\.jpe?g(?=\?|$)/, '.webp'));
      pic.appendChild(webp);
    }
    var img = el('img');
    img.setAttribute('src', c.cover);
    img.setAttribute('alt', '');
    img.setAttribute('width', '480');
    img.setAttribute('height', '600');
    img.setAttribute('loading', 'lazy');
    img.setAttribute('decoding', 'async');
    pic.appendChild(img);

    var body = el('div', 'chat-card-body');
    body.appendChild(el('p', 'chat-card-title', c.title));
    if (c.meta) body.appendChild(el('p', 'chat-card-meta', c.meta));
    body.appendChild(row);
    card.appendChild(pic);
    card.appendChild(body);
    return card;
  }

  function messageNode(m) {
    var kind = m.role === 'user' ? 'user' : m.role === 'note' ? 'bot chat-msg--note' : 'bot';
    var node = el('div', 'chat-msg chat-msg--' + kind + (m.streaming ? ' is-streaming' : ''));
    node.appendChild(el('p', 'chat-text', m.text));
    if (m.streaming) node.setAttribute('aria-busy', 'true');
    if (m.actions && m.actions.length) {
      var parts = splitActions(m.actions, m);
      parts.cards.forEach(function (c) {
        var card = cardNode(c);
        if (card) node.appendChild(card);
      });
      var row = actionsRow(parts.rest);
      if (row.childNodes.length) node.appendChild(row);
    }
    if (m.retry) {
      var again = el('button', 'chat-btn', T.retry);
      again.type = 'button';
      again.addEventListener('click', function () { retry(m); });
      var box = node.querySelector('.chat-actions') || node.appendChild(el('div', 'chat-actions'));
      box.insertBefore(again, box.firstChild);
    }
    m.node = node;
    return node;
  }

  function renderAll() {
    renderIntro();
    Array.prototype.slice.call(logEl.querySelectorAll('.chat-msg')).forEach(function (n) { if (!introEl.contains(n)) n.remove(); });
    messages.forEach(function (m) { logEl.appendChild(messageNode(m)); });
    renderFoot();
    formEl.hidden = view !== 'chat' || !!(config && !config.enabled);
    logEl.hidden = view !== 'chat';
    footEl.hidden = view !== 'chat';
    leadEl.hidden = view !== 'lead';
    sendEl.disabled = sending;
    applyState();
  }

  function push(m) {
    messages.push(m);
    if (messages.length === 1) renderIntro(); // готовые вопросы больше не нужны
    logEl.appendChild(messageNode(m));
    renderFoot();
    scrollDown(true);
    return m;
  }

  function redraw(m) {
    var old = m.node;
    var fresh = messageNode(m);
    if (old && old.parentNode) old.parentNode.replaceChild(fresh, old);
  }

  /* ---------- вопрос помощнику ---------- */

  var aborter = null;

  function send(raw) {
    var text = String(raw || '').trim();
    if (!text || sending) return;
    if (text.length > MAX_CHARS) {
      push({ role: 'note', text: fmt(T.errLong, { n: MAX_CHARS }) });
      return;
    }
    if (config && !config.enabled) return;

    var history = historyFor();
    var question = push({ role: 'user', text: text });
    inputEl.value = '';
    growInput();
    var answer = push({ role: 'assistant', text: '', actions: [], streaming: true });
    sending = true;
    sendEl.disabled = true;
    say(T.typing);
    track('chat_message', { slug: ctx.slug || undefined });

    function fail(message, actions, canRetry) {
      question.dropped = true;
      answer.role = 'note';
      answer.streaming = false;
      answer.text = message;
      answer.actions = actions || [];
      answer.retry = canRetry ? text : null;
      finish();
      say(message);
    }
    function finish() {
      // Если переписка была прокручена до конца, после появления кнопок она остаётся у конца
      var stick = nearBottom();
      sending = false;
      aborter = null;
      sendEl.disabled = false;
      redraw(answer);
      save();
      if (stick) scrollDown(true);
    }

    var idle = null;
    aborter = typeof AbortController === 'function' ? new AbortController() : null;
    function alive() {
      window.clearTimeout(idle);
      idle = window.setTimeout(function () { if (aborter) aborter.abort(); }, IDLE_MS);
    }
    alive();

    var settled = false;
    function onEvent(ev) {
      if (!ev || settled) return;
      if (ev.type === 'delta' && typeof ev.text === 'string') {
        answer.text += ev.text;
        var p = answer.node && answer.node.querySelector('.chat-text');
        var stick = nearBottom();
        if (p) p.textContent = answer.text;
        if (stick) scrollDown(true);
      } else if (ev.type === 'done') {
        settled = true;
        answer.text = typeof ev.text === 'string' && ev.text ? ev.text : answer.text;
        answer.actions = Array.isArray(ev.actions) ? ev.actions : [];
        answer.streaming = false;
        finish();
        say(T.said + answer.text);
      } else if (ev.type === 'fallback') {
        // Ответа нет (модель отказалась или вернула пустой текст): сервер прислал, что сказать вместо него
        settled = true;
        fail(ev.text || T.errServer, Array.isArray(ev.actions) ? ev.actions : [{ kind: 'ask_lily' }, { kind: 'telegram' }], false);
      }
    }

    fetch('/api/chat', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ message: text, history: history, page: ctx.page, slug: ctx.slug, lang: LANG, visitor: visitor() }),
      signal: aborter ? aborter.signal : undefined
    }).then(function (res) {
      if (!res.ok) {
        return res.json().catch(function () { return {}; }).then(function (data) {
          window.clearTimeout(idle);
          var lily = [{ kind: 'ask_lily' }, { kind: 'telegram' }];
          if (res.status === 429) fail(T.errLimit, lily, false);
          else if (data.error === 'not_configured') { config = { enabled: false, suggestions: [] }; messages.pop(); messages.pop(); sending = false; renderAll(); }
          else if (data.error === 'busy') fail(T.errBusy, [], true);
          else if (data.error === 'too_long') fail(fmt(T.errLong, { n: data.max || MAX_CHARS }), [], false);
          else fail(T.errServer, lily, true);
        });
      }
      return readStream(res, onEvent, alive).then(function () {
        window.clearTimeout(idle);
        if (settled) return;
        // Поток кончился без последнего события: что успело прийти, оставляем как ответ
        if (answer.text.trim()) { settled = true; answer.streaming = false; finish(); say(T.said + answer.text); }
        else fail(T.errNetwork, [], true);
      });
    }).catch(function () {
      window.clearTimeout(idle);
      if (settled) return;
      if (answer.text.trim()) { answer.streaming = false; finish(); }
      else fail(T.errNetwork, [], true);
    });
  }

  /** Читает поток событий (data: {...}), зовёт onEvent на каждое. Браузер без потоков получает ответ целиком. */
  function readStream(res, onEvent, alive) {
    var buffer = '';
    function feed(chunk) {
      buffer += chunk;
      var end;
      while ((end = buffer.indexOf('\n\n')) !== -1) {
        var block = buffer.slice(0, end);
        buffer = buffer.slice(end + 2);
        if (block.indexOf('data:') !== 0) continue;
        try { onEvent(JSON.parse(block.slice(5))); } catch (e) { /* не JSON: пропускаем */ }
      }
    }
    if (!res.body || !res.body.getReader || typeof TextDecoder !== 'function') {
      return res.text().then(function (text) { feed(text + '\n\n'); });
    }
    var reader = res.body.getReader();
    var decoder = new TextDecoder();
    function pump() {
      return reader.read().then(function (step) {
        if (step.done) { feed(decoder.decode() + '\n\n'); return; }
        alive();
        feed(decoder.decode(step.value, { stream: true }));
        return pump();
      });
    }
    return pump();
  }

  function retry(note) {
    if (sending) return;
    var text = note.retry;
    // Убираем неудачную пару (вопрос и строку об ошибке) и задаём вопрос заново
    var at = messages.indexOf(note);
    if (at > 0 && messages[at - 1].role === 'user') messages.splice(at - 1, 2);
    else if (at >= 0) messages.splice(at, 1);
    renderAll();
    send(text);
  }

  /* ---------- вопрос Лиле ---------- */

  var leadContact = '';

  function showLead() {
    if (sending) return;
    view = 'lead';
    leadEl.textContent = '';
    leadEl.appendChild(el('p', 'chat-lead-text', T.leadText));

    var contactBox = el('div');
    var contactLabel = el('label', 'chat-label', T.leadContact);
    contactLabel.htmlFor = 'chat-contact';
    var contact = el('input', 'chat-field');
    contact.id = 'chat-contact';
    contact.type = 'text';
    contact.name = 'contact';
    contact.maxLength = 254;
    contact.setAttribute('autocomplete', 'email');
    contact.setAttribute('autocapitalize', 'none');
    contact.setAttribute('autocorrect', 'off');
    contact.spellcheck = false;
    contact.value = leadContact;
    contactBox.appendChild(contactLabel);
    contactBox.appendChild(contact);

    var messageBox = el('div');
    var messageLabel = el('label', 'chat-label', T.leadMessage);
    messageLabel.htmlFor = 'chat-lead-message';
    var message = el('textarea', 'chat-field');
    message.id = 'chat-lead-message';
    message.name = 'message';
    message.rows = 4;
    message.maxLength = MAX_LEAD;
    message.value = lastQuestion();
    messageBox.appendChild(messageLabel);
    messageBox.appendChild(message);
    messageBox.appendChild(el('p', 'chat-hint', T.leadNote));

    var error = el('p', 'chat-error');
    error.setAttribute('role', 'alert');
    error.hidden = true;

    var actions = el('div', 'chat-lead-actions');
    var submit = el('button', 'chat-btn chat-btn--primary', T.leadSend);
    submit.type = 'submit';
    var back = el('button', 'chat-back', T.leadBack);
    back.type = 'button';
    back.addEventListener('click', showChat);
    actions.appendChild(submit);
    actions.appendChild(back);

    leadEl.appendChild(contactBox);
    leadEl.appendChild(messageBox);
    leadEl.appendChild(error);
    leadEl.appendChild(actions);
    leadEl.onsubmit = function (e) {
      e.preventDefault();
      submitLead(contact, message, error, submit);
    };

    setHead();
    renderAll();
    (contact.value ? message : contact).focus();
  }

  function showChat() {
    view = 'chat';
    setHead();
    renderAll();
    scrollDown(true);
    if (isTouch() || formEl.hidden) titleEl.focus();
    else inputEl.focus();
  }

  function validContact(value) {
    var v = value.trim();
    if (/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v)) return 'email';
    var nick = v.replace(/^(?:https?:\/\/)?(?:t\.me|telegram\.me)\//i, '').replace(/^@/, '');
    return /^[A-Za-z][A-Za-z0-9_]{3,31}$/.test(nick) ? 'telegram' : null;
  }

  function submitLead(contact, message, error, submit) {
    function fail(text, field) {
      error.textContent = text;
      error.hidden = false;
      if (field) field.focus();
    }
    var kind = validContact(contact.value);
    if (!kind) return fail(T.leadBadContact, contact);
    var text = message.value.trim();
    if (text.length < 3) return fail(T.leadEmpty, message);
    error.hidden = true;
    submit.disabled = true;
    leadContact = contact.value.trim();

    fetch('/api/chat/lead', {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ contact: leadContact, message: text, page: ctx.page, slug: ctx.slug, lang: LANG, visitor: visitor() })
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        submit.disabled = false;
        if (res.ok && data.ok) {
          track('chat_lead', { slug: ctx.slug || undefined });
          var done = data.notified ? (kind === 'email' ? T.leadDoneEmail : T.leadDoneTelegram) : T.leadSaved;
          view = 'chat';
          setHead();
          renderAll();
          push({ role: 'note', text: done, actions: data.notified ? [] : [{ kind: 'telegram' }] });
          save();
          say(done);
          titleEl.focus();
          return;
        }
        if (res.status === 429) fail(T.leadLimit);
        else if (data.error === 'invalid_contact') fail(T.leadBadContact, contact);
        else if (data.error === 'empty') fail(T.leadEmpty, message);
        else fail(T.leadError);
      });
    }).catch(function () {
      submit.disabled = false;
      fail(T.leadError);
    });
  }

  /* ---------- кнопка в углу экрана ---------- */

  /**
   * Круглая кнопка с логотипом в правом нижнем углу, всегда на виду (Михаил, 04.12.2026: «не вижу на сайте помощника…
   * выделить кнопкой, которая всегда на экране, и поставить значок лого»). Это ещё один [data-ask]: окно открывает общий
   * обработчик ниже. На странице программы берёт её название у кнопки из блока покупки. Пока окно открыто, прячется (chat.css).
   */
  function buildLauncher() {
    if (!document.body || document.querySelector('.chat-launcher')) return;
    var b = el('button', 'chat-launcher');
    b.type = 'button';
    b.setAttribute('data-ask', '');
    b.setAttribute('aria-label', T.launcher);
    b.title = T.launcher;
    var named = document.querySelector('[data-ask-title]');
    if (named) b.setAttribute('data-ask-title', named.getAttribute('data-ask-title'));
    var img = document.createElement('img');
    img.src = '/assets/images/favicon.png';
    img.alt = '';
    img.width = 28;
    img.height = 30;
    b.appendChild(img);
    document.body.appendChild(b);
  }

  /* ---------- запуск ---------- */

  load();
  buildLauncher();

  document.addEventListener('click', function (e) {
    var from = e.target.closest && e.target.closest('[data-ask]');
    if (!from) return;
    // Ctrl, Cmd или средняя кнопка: человек сам хочет открыть ссылку (Telegram) в новой вкладке
    if (e.metaKey || e.ctrlKey || e.shiftKey || e.button) return;
    e.preventDefault();
    openDialog(from);
  });

  // Палец уже на кнопке: настройки (включён ли помощник, готовые вопросы) просим до самого нажатия
  document.addEventListener('pointerdown', function (e) {
    if (e.target.closest && e.target.closest('[data-ask]')) { loadConfig(); warmPhoto(); }
  }, { passive: true });

  // И заранее, когда страница загрузилась и браузер свободен: окно откроется уже с готовыми вопросами
  function warm() {
    if (!document.querySelector('[data-ask]')) return;
    if (navigator.connection && navigator.connection.saveData) return;
    function early() { loadConfig(); warmPhoto(); }
    if (window.requestIdleCallback) window.requestIdleCallback(early, { timeout: 4000 });
    else window.setTimeout(early, 1500);
  }
  if (document.readyState === 'complete') warm();
  else window.addEventListener('load', warm);

  window.LilyChat = { open: openDialog };
})();
