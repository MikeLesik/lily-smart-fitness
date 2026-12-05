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
   ============================================ */

(function () {
  'use strict';

  var ALLOWED = [
    'page_view', 'lead_submit', 'login_code_sent', 'login_success', 'preview_play', 'checkout_start', 'video_start', 'video_complete',
    'chat_open', 'chat_message', 'chat_lead', 'chat_buy_click', 'buy_open'
  ];
  var UTM_KEYS = ['utm_source', 'utm_medium', 'utm_campaign'];
  var STORE_KEY = 'lily_utm';
  var VID_KEY = 'lily_vid';
  var OFF_KEY = 'lily_stats_off';
  // 13 месяцев с первого визита; новые визиты срок не продлевают
  var VID_TTL = 395 * 24 * 60 * 60 * 1000;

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
          }
        } catch (e) { /* хранилище недоступно: состояние не меняется */ }
        paint();
      });
    });
    Array.prototype.forEach.call(boxes, function (box) { box.hidden = false; });
    paint();
  }
})();
