/* ============================================
   ANALYTICS — события в PostHog через /api/events
   Без скрипта PostHog и без cookie. Посетителя узнаём по
   случайному номеру в его браузере (localStorage.lily_vid,
   живёт 13 месяцев с первого визита): так один человек
   считается один раз, а не заново каждый день. Номер нужен
   только для счёта посетителей этого сайта. Если браузер
   не даёт хранить, сервер считает по-старому: хеш IP и
   браузера, меняется каждый день.
   Отказ: кнопка [data-stats-toggle] в политике ставит
   localStorage.lily_stats_off, стирает номер, и события
   с этого устройства больше не уходят.
   window.track(event, props) отправляет только события из плана:
   page_view, lead_submit, login_code_sent, login_success,
   preview_play, checkout_start, video_start, video_complete,
   и события окна «Задать вопрос» (js/chat.js): chat_open,
   chat_message, chat_lead, chat_buy_click (без текста вопросов),
   и buy_open: нажали «Купить», открылось окно покупки (js/buy.js).
   purchase отправляет сервер из вебхука Stripe.
   Замер (раздел в конце файла): page_time и page_scroll,
   сколько были на странице и докуда долистали.
   Метка рекламного клика (с 25.12.2026): если в адресе есть
   fbclid вместе с utm_source=meta_ads, в localStorage.lily_utm
   рядом с метками UTM пишется fbc = fb.1.<время>.<fbclid>.
   Семь дней она уходит с событиями на /api/events, а оттуда
   сервер шлёт события этого человека в Meta (server/meta-capi.ts);
   её же buy.js и gift.js передают с оплатой. Скрипта Meta и
   её cookie на сайте нет. Отказ от учёта метку стирает.
   ============================================ */

(function () {
  'use strict';

  var ALLOWED = [
    'page_view', 'lead_submit', 'login_code_sent', 'login_success', 'preview_play', 'checkout_start', 'video_start', 'video_complete',
    'chat_open', 'chat_message', 'chat_lead', 'chat_buy_click', 'buy_open',
    'page_time', 'page_scroll', 'hero_loop', 'video_page'
  ];
  var UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign'];
  var STORE_KEY = 'lily_utm';
  var VID_KEY = 'lily_vid';
  var OFF_KEY = 'lily_stats_off';
  // 13 месяцев с первого визита; новые визиты срок не продлевают
  var VID_TTL = 395 * 24 * 60 * 60 * 1000;
  // Метка рекламного клика живёт семь дней (столько же FBC_MAX_AGE_MS в server/meta-capi.ts)
  var FBC_TTL = 7 * 24 * 60 * 60 * 1000;
  var FBCLID = /^[A-Za-z0-9_-]{1,480}$/;
  var FBC = /^fb\.1\.(\d{13})\.[A-Za-z0-9_-]{1,480}$/;

  function storage() { try { return window.localStorage; } catch (e) { return null; } }

  // UTM этого визита; первое касание запоминаем (его же шлют buy.js и lead.js в заказ и лид)
  var visit = {};
  var q = new URLSearchParams(location.search);
  UTM_KEYS.forEach(function (k) { var v = q.get(k); if (v) visit[k] = v.slice(0, 100); });
  var s = storage();
  if (Object.keys(visit).length && s && !s.getItem(STORE_KEY)) {
    try { s.setItem(STORE_KEY, JSON.stringify(visit)); } catch (e) { /* ignore */ }
  }
  function firstTouch() {
    try { return JSON.parse((s && s.getItem(STORE_KEY)) || '{}') || {}; } catch (e) { return {}; }
  }

  var locale = (document.documentElement.lang || 'ru').toLowerCase().indexOf('en') === 0 ? 'en' : 'ru';

  /* ---------- номер посетителя и отказ от учёта ---------- */

  function statsOff() {
    try { return !!(s && s.getItem(OFF_KEY)); } catch (e) { return false; }
  }

  /* ---------- метка рекламного клика (для событий в Meta) ---------- */

  /** Запись lily_utm как объект: метки UTM первого касания и, может быть, fbc. */
  function touchRecord() {
    var saved = firstTouch();
    return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : null;
  }

  /** Метка годится: нужного вида и не старше семи дней (время клика внутри неё). */
  function freshMark(value) {
    var m = typeof value === 'string' ? FBC.exec(value) : null;
    return !!m && Date.now() - Number(m[1]) <= FBC_TTL;
  }

  /** Убирает метку из lily_utm, метки UTM остаются. */
  function dropClickMark() {
    try {
      var record = touchRecord();
      if (!record || !('fbc' in record)) return;
      delete record.fbc;
      s.setItem(STORE_KEY, JSON.stringify(record));
    } catch (e) { /* хранилище недоступно */ }
  }

  /** Годная метка из хранилища или null. */
  function clickMark() {
    var record = touchRecord();
    return record && freshMark(record.fbc) ? record.fbc : null;
  }

  // Переход по рекламе Meta: fbclid вместе с utm_source=meta_ads. Новый клик заменяет прежнюю метку,
  // метки UTM первого касания не трогаем. При отказе от учёта метка не пишется.
  var clickId = q.get('fbclid');
  if (s && clickId && visit.utm_source === 'meta_ads' && FBCLID.test(clickId) && !statsOff()) {
    try {
      var record = touchRecord();
      // Записи ещё нет или она пустая: заводим из меток этого визита, как выше
      if (!record || !Object.keys(record).length) record = JSON.parse(JSON.stringify(visit));
      record.fbc = 'fb.1.' + Date.now() + '.' + clickId;
      s.setItem(STORE_KEY, JSON.stringify(record));
    } catch (e) { /* ignore */ }
  }
  // Метка старше семи дней или не того вида больше не нужна: стираем
  if (s) {
    var kept = touchRecord();
    if (kept && 'fbc' in kept && !freshMark(kept.fbc)) dropClickMark();
  }

  function newId() {
    var bytes = new Uint8Array(16);
    try {
      window.crypto.getRandomValues(bytes);
    } catch (e) {
      for (var i = 0; i < bytes.length; i++) bytes[i] = Math.floor(Math.random() * 256);
    }
    var hex = '';
    for (var j = 0; j < bytes.length; j++) hex += (bytes[j] < 16 ? '0' : '') + bytes[j].toString(16);
    return hex;
  }

  /** Номер из браузера; нет, испорчен или старше 13 месяцев: заводим новый. null, если хранить нельзя. */
  function visitorId() {
    if (!s) return null;
    try {
      var now = Date.now();
      var saved = null;
      try { saved = JSON.parse(s.getItem(VID_KEY) || 'null'); } catch (e) { saved = null; }
      if (saved && /^[a-f0-9]{32}$/.test(saved.id) && typeof saved.t === 'number' && saved.t <= now && now - saved.t < VID_TTL) {
        return saved.id;
      }
      var id = newId();
      s.setItem(VID_KEY, JSON.stringify({ id: id, t: now }));
      // Браузер мог молча не записать (переполнено, запрещено): тогда номера нет
      return JSON.parse(s.getItem(VID_KEY) || 'null').id === id ? id : null;
    } catch (e) {
      return null;
    }
  }

  function send(event, props) {
    if (ALLOWED.indexOf(event) === -1) return;
    if (statsOff()) return;
    var utm = Object.keys(visit).length ? visit : firstTouch();
    var data = { path: location.pathname, locale: locale };
    var vid = visitorId();
    if (vid) data.vid = vid;
    UTM_KEYS.forEach(function (k) { if (utm[k]) data[k] = utm[k]; });
    Object.keys(props || {}).forEach(function (k) { if (props[k] != null) data[k] = props[k]; });
    // Метка рекламного клика только из хранилища: свойством события её не задать
    var mark = clickMark();
    if (mark) data.fbc = mark; else delete data.fbc;
    var body = JSON.stringify({ event: event, props: data });
    try {
      if (navigator.sendBeacon && navigator.sendBeacon('/api/events', new Blob([body], { type: 'application/json' }))) return;
    } catch (e) { /* fallback ниже */ }
    try {
      fetch('/api/events', { method: 'POST', headers: { 'content-type': 'application/json' }, body: body, keepalive: true, credentials: 'same-origin' })
        .catch(function () { /* ignore */ });
    } catch (e) { /* ignore */ }
  }

  window.track = send;
  send('page_view', { referrer: document.referrer || undefined });

  /* ---------- замер: сколько были на странице и докуда долистали ----------
     page_time: страница была на экране 5, 15, 30, 60, 120 и 300 секунд (скрытая вкладка не считается).
     page_scroll: пролистано 10, 25, 50, 75 и 100% того, что можно пролистать; уходит самая дальняя
     новая отметка. Каждая отметка один раз на страницу. Отметками по ходу, а не одним событием при
     уходе: встроенный браузер Instagram при закрытии страницы ничего отправить не даёт.
     Числа те же, что в MARKS в functions/api/events.ts: другое число сервер не примет.
     В кабинете, на входе и на возврате из оплаты замера нет: там он ни о чём не говорит. */

  var TIME_MARKS = [5, 15, 30, 60, 120, 300];
  var SCROLL_MARKS = [10, 25, 50, 75, 100];
  var NO_MEASURE = /^\/(?:en\/)?(?:account|login|checkout)(?:\/|$)/;

  if (!NO_MEASURE.test(location.pathname)) {
    var seconds = 0;
    var nextTime = 0;
    var clock = setInterval(function () {
      if (document.visibilityState === 'hidden') return;
      seconds += 1;
      if (seconds < TIME_MARKS[nextTime]) return;
      send('page_time', { seconds: TIME_MARKS[nextTime] });
      nextTime += 1;
      if (nextTime === TIME_MARKS.length) clearInterval(clock);
    }, 1000);

    var reached = 0;
    var waiting = false;
    var measureScroll = function () {
      waiting = false;
      var root = document.documentElement;
      // Сколько можно пролистать. Страницу в один экран не считаем
      var room = root.scrollHeight - window.innerHeight;
      if (!(room >= 200)) return;
      var y = window.pageYOffset || root.scrollTop || 0;
      var percent = y >= room - 40 ? 100 : Math.floor((y / room) * 100);
      var mark = 0;
      for (var i = 0; i < SCROLL_MARKS.length; i++) {
        if (SCROLL_MARKS[i] <= percent) mark = SCROLL_MARKS[i];
      }
      if (mark <= reached) return;
      reached = mark;
      send('page_scroll', { percent: mark });
    };
    window.addEventListener('scroll', function () {
      if (waiting) return;
      waiting = true;
      setTimeout(measureScroll, 150);
    }, { passive: true });
  }

  /* ---------- «Не учитывать мои посещения» на странице политики ---------- */

  var T = locale === 'en'
    ? { off: 'Don\u2019t count my visits', on: 'Count my visits again', state: 'Visits from this device are not counted.' }
    : { off: 'Не учитывать мои посещения', on: 'Учитывать снова', state: 'Посещения с этого устройства не учитываются.' };

  function paint() {
    var off = statsOff();
    Array.prototype.forEach.call(document.querySelectorAll('[data-stats-toggle]'), function (btn) {
      btn.textContent = off ? T.on : T.off;
      btn.setAttribute('aria-pressed', off ? 'true' : 'false');
    });
    Array.prototype.forEach.call(document.querySelectorAll('[data-stats-state]'), function (el) {
      el.textContent = off ? T.state : '';
    });
  }

  function writable() {
    try { s.setItem(OFF_KEY + '_probe', '1'); s.removeItem(OFF_KEY + '_probe'); return true; } catch (e) { return false; }
  }

  // Блок есть только в политике. Без хранилища отказ не запомнить: блок остаётся скрытым
  // (номера у такого посетителя тоже нет, сервер считает его хешем на день)
  var boxes = document.querySelectorAll('[data-stats-box]');
  if (s && boxes.length && writable()) {
    Array.prototype.forEach.call(document.querySelectorAll('[data-stats-toggle]'), function (btn) {
      btn.addEventListener('click', function () {
        try {
          if (statsOff()) {
            s.removeItem(OFF_KEY);
          } else {
            s.setItem(OFF_KEY, '1');
            s.removeItem(VID_KEY);
            dropClickMark();
          }
        } catch (e) { /* хранилище недоступно: состояние не меняется */ }
        paint();
      });
    });
    Array.prototype.forEach.call(boxes, function (box) { box.hidden = false; });
    paint();
  }
})();
