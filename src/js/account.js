/* ============================================
   ACCOUNT — личный кабинет /account/
   Маршруты (hash): #/ программы, #/c/<slug> категория,
   #/v/<id> просмотр, #/profile профиль, #/receipt/<id> чек.
   Данные: /api/me, /api/catalog, /api/progress,
   /api/videos/<id>/playback. Доступ решает сервер,
   здесь только отображение.
   Сеть: все запросы идут через api() (таймаут, один
   повтор GET); сбой первой загрузки = экран ошибки.
   ============================================ */

(function () {
  'use strict';

  // Версия этого файла: то же число, что в адресе account.js?v=N на обеих страницах кабинета
  // (src/account/ и src/en/account/; равенство проверяет tests/ui/version.test.ts).
  // Сервер в /api/catalog отдаёт client: версию скрипта, которую он ждёт. Если она больше, вкладка открыта со старым скриптом.
  var VERSION = 36;

  // Водяной знак: email зрительницы поверх платного видео. Выключен 01.12.2026 по решению Михаила («отключи знак для всех»).
  // Пока он выключен, платное видео разворачивается на весь экран кнопкой самого плеера, своя кнопка «На весь экран» не нужна.
  // Вернуть знак: поставить true (тогда у плеера платного видео снова нет своего полноэкранного режима, иначе знак пропадёт).
  var WATERMARK = false;

  // Тексты: черновик до согласования с Лилей. Язык берётся из <html lang>.
  var I18N = {
    ru: {
      dateLocale: 'ru-RU',
      decimal: ',',
      programsTitle: 'Мои программы',
      moreSection: 'Ещё программы',
      recipesSection: 'Рецепты',
      recipesSoon: 'Простые блюда Лили: завтраки, обеды и ужины, закуски и десерты. Раздел бесплатный.',
      recipesLink: 'Открыть раздел',
      workoutForms: ['тренировка', 'тренировки', 'тренировок'],
      programForms: ['программа', 'программы', 'программ'],
      minutes: '{n}\u00a0мин',
      seconds: '{n}\u00a0с',
      previewFree: 'превью\u00a0бесплатно',
      previewMark: 'превью',
      stoppedAt: 'Остановилась на\u00a0{time} из\u00a0{total}',
      stoppedAtShort: 'остановилась на {time}',
      watchedMark: 'просмотрено',
      continue: 'Продолжить',
      continueFrom: 'Продолжить с {time}',
      again: 'Смотреть снова',
      start: 'Начать',
      watch: 'Смотреть',
      preview: 'Смотреть превью · {d}',
      buy: 'Купить · {price}',
      bundleTitle: 'Все программы',
      bundleBoth: 'Обе программы и все новые',
      bundleMany: '{n}\u00a0{programs} и все новые',
      bundleInstead: 'вместо\u00a0{price}',
      back: 'Мои программы',
      toProgram: 'К программе',
      toFreeVideos: 'К бесплатным видео',
      offerText: 'Хочешь заниматься дальше? Программа «{title}»: {meta}.',
      offerAccess: 'доступ {n}\u00a0{unit}',
      monthForms: ['месяц', 'месяца', 'месяцев'],
      dayForms: ['день', 'дня', 'дней'],
      offerUntil: '{price} до {date}, потом {next}',
      offerFrom: 'с {date} {price}',
      offerAbout: 'О программе',
      offerNeeds: 'Что понадобится: {equipment}.',
      toAll: 'Ко всем программам',
      next: 'Следующее: {title}',
      lockedVideo: 'Эта тренировка входит в программу «{title}».',
      lockedProgram: 'Вся программа откроется сразу после покупки.',
      previewPart: '{part} можно посмотреть бесплатно.',
      previewFirstMinute: 'Первую минуту',
      previewMinuteHalf: 'Первые полторы минуты',
      previewFirstN: 'Первые {n} {unit}',
      secondForms: ['секунду', 'секунды', 'секунд'],
      minuteForms: ['минуту', 'минуты', 'минут'],
      lockedLabel: 'Закрыто',
      doneLabel: 'Просмотрено',
      unavailable: 'Видео временно недоступно. Попробуй позже.',
      elsewhere: 'Ты открыла видео на другом устройстве. Смотреть можно только на одном устройстве одновременно.',
      watchHere: 'Смотреть здесь',
      networkTitle: 'Нет связи с сервером',
      network: 'Проверь интернет и обнови страницу.',
      networkVideo: 'Нет связи с сервером. Проверь интернет и обнови страницу.',
      reload: 'Обновить',
      loadHelp: 'Если не помогло:',
      loadHelpText: 'Привет, Лиля! Не открывается личный кабинет.',
      saveFailed: 'Нет связи с сервером. Место остановки пока не сохраняется.',
      logoutFailed: 'Не получилось выйти. Проверь интернет и попробуй ещё раз.',
      updateNotice: 'Вышло обновление кабинета. Обнови страницу.',
      notFoundTitle: 'Такого видео нет',
      notFoundText: 'Возможно, ссылка устарела или в ней опечатка.',
      loadingVideo: 'Загружаем видео…',
      profileTitle: 'Профиль',
      email: 'Email',
      consentLabel: 'Письма от Лили: советы и новости программ',
      consentNote: 'Галочка отключает только советы и рецепты. Код входа, письмо о покупке и письма о твоей программе от неё не зависят.',
      consentNoteOff: 'Ты отписалась от всех писем. Галочка вернёт советы и письма о твоей программе. Код входа и письмо о покупке приходят всегда.',
      consentFailed: 'Не получилось сохранить. Проверь интернет и попробуй ещё раз.',
      purchases: 'Доступы',
      noPurchases: 'Покупок пока нет.',
      noPurchasesFree: 'Покупок пока нет. Начни с бесплатного урока.',
      noAccess: 'Открытых программ сейчас нет.',
      forever: 'Навсегда',
      until: 'До {date}',
      allPrograms: 'Все программы',
      writeLily: 'Написать Лиле',
      writeLilyText: 'Привет, Лиля! Пишу из личного кабинета.',
      logout: 'Выйти',
      paid: 'Оплата прошла. «{title}» уже открыта, письмо со входом отправили на почту.',
      paidAll: 'Оплата прошла. Все программы открыты, письмо со входом отправили на почту.',
      orders: 'Покупки',
      receipt: 'Чек',
      giftOrder: 'Подарок: {title}',
      giftCertificate: 'Сертификат',
      giftRedeemed: 'код активирован',
      receiptNo: '№ {number}',
      receiptTotal: 'Итого оплачено',
      receiptBuyer: 'Покупательница: {email}',
      receiptSeller: 'Продавец: Михаил Лесик, индивидуальный предприниматель (autónomo), Испания',
      receiptHelp: 'Вопросы по оплате:',
      receiptHelpLink: 'написать Лиле в Telegram',
      receiptHelpText: 'Привет, Лиля! Вопрос по оплате, чек № {number}.',
      receiptPrint: 'Сохранить или распечатать',
      receiptMissingTitle: 'Чек не найден',
      receiptMissingText: 'Такой покупки в этом кабинете нет.',
      soon: 'Скоро',
      soonVideos: 'Видео появятся скоро.',
      soonWait: 'Сообщить о старте',
      upcomingNote: 'Новые тренировки появляются здесь по мере выхода.',
      upcomingNoteDays: 'Новые тренировки выходят {days}.',
      releaseOn: 'Выйдет {date}',
      warmupBefore: 'перед каждой тренировкой',
      introBefore: 'посмотри перед началом',
      warmupFirst: 'Сначала сделай разминку:',
      toWorkout: 'Дальше: {title}',
      lockedProgramRolling: 'После покупки откроются готовые тренировки, новые появляются по мере выхода.',
      lockedProgramDays: 'После покупки откроются готовые тренировки, новые выходят {days}.',
      accessUntil: 'Доступ до\u00a0{date}',
      accessUntilShort: 'доступ до\u00a0{date}',
      accessEnded: 'Доступ закончился {date}',
      accessEndedText: 'Доступ к программе закончился {date}. Её можно купить снова, и все тренировки откроются сразу после оплаты.',
      endedShort: 'Закончился {date}',
      buyAgain: 'Купить снова · {price}',
      equipment: 'Что понадобится: {list}',
      previewOf: 'Превью\u00a0· {d}',
      previewEach: 'Превью тренировок можно посмотреть бесплатно.',
      fullWorkout: 'Смотреть тренировку целиком',
      fullscreen: 'На весь экран',
      exitFullscreen: 'Свернуть'
    },
    en: {
      dateLocale: 'en-GB',
      decimal: '.',
      programsTitle: 'My programs',
      moreSection: 'More programs',
      recipesSection: 'Recipes',
      recipesSoon: 'Lily\u2019s simple dishes: breakfasts, lunch and dinner, snacks and desserts. The section is free.',
      recipesLink: 'Open the section',
      workoutForms: ['workout', 'workouts'],
      programForms: ['program', 'programs'],
      minutes: '{n}\u00a0min',
      seconds: '{n}\u00a0sec',
      previewFree: 'free\u00a0preview',
      previewMark: 'preview',
      stoppedAt: 'Left off at\u00a0{time} of\u00a0{total}',
      stoppedAtShort: 'left off at {time}',
      watchedMark: 'watched',
      continue: 'Continue',
      continueFrom: 'Continue from {time}',
      again: 'Watch again',
      start: 'Start',
      watch: 'Watch',
      preview: 'Watch preview · {d}',
      buy: 'Buy · {price}',
      bundleTitle: 'All programs',
      bundleBoth: 'Both programs and every new one',
      bundleMany: '{n}\u00a0{programs} and every new one',
      bundleInstead: 'instead of\u00a0{price}',
      back: 'My programs',
      toProgram: 'Back to the program',
      toFreeVideos: 'All free videos',
      offerText: 'Want to keep going? The “{title}” program: {meta}.',
      offerAccess: '{n}\u00a0{unit} of access',
      monthForms: ['month', 'months'],
      dayForms: ['day', 'days'],
      offerUntil: '{price} until {date}, then {next}',
      offerFrom: 'from {date} {price}',
      offerAbout: 'About the program',
      offerNeeds: 'What you need: {equipment}.',
      toAll: 'Back to my programs',
      next: 'Next: {title}',
      lockedVideo: 'This workout is part of the “{title}” program.',
      lockedProgram: 'The whole program opens right after purchase.',
      previewPart: 'You can watch {part} for free.',
      previewFirstMinute: 'the first minute',
      previewMinuteHalf: 'the first minute and a half',
      previewFirstN: 'the first {n} {unit}',
      secondForms: ['second', 'seconds'],
      minuteForms: ['minute', 'minutes'],
      lockedLabel: 'Locked',
      doneLabel: 'Watched',
      unavailable: 'This video is temporarily unavailable. Please try again later.',
      elsewhere: 'You opened a video on another device. You can watch on one device at a time.',
      watchHere: 'Watch here',
      networkTitle: 'No connection to the server',
      network: 'Check your internet connection and reload the page.',
      networkVideo: 'No connection to the server. Check your internet connection and reload the page.',
      reload: 'Reload',
      loadHelp: 'If that does not help:',
      loadHelpText: 'Hi Lily! My account page will not open.',
      saveFailed: 'No connection to the server. Your place in the video is not being saved for now.',
      logoutFailed: 'Could not sign you out. Check your internet connection and try again.',
      updateNotice: 'Your account page has been updated. Reload the page.',
      notFoundTitle: 'Video not found',
      notFoundText: 'The link may be outdated or have a typo in it.',
      loadingVideo: 'Loading the video…',
      profileTitle: 'Profile',
      email: 'Email',
      consentLabel: 'Emails from Lily: tips and program news',
      consentNote: 'This switches off tips and recipes only. Your sign-in code, purchase email and emails about your program do not depend on it.',
      consentNoteOff: 'You have unsubscribed from all emails. Ticking this brings back tips and emails about your program. Your sign-in code and purchase email always arrive.',
      consentFailed: 'Could not save. Check your internet connection and try again.',
      purchases: 'Access',
      noPurchases: 'No purchases yet.',
      noPurchasesFree: 'No purchases yet. Start with the free lesson.',
      noAccess: 'You have no open programs right now.',
      forever: 'Lifetime access',
      until: 'Until {date}',
      allPrograms: 'All programs',
      writeLily: 'Message Lily',
      writeLilyText: 'Hi Lily! I\u2019m writing from my account.',
      logout: 'Sign out',
      paid: 'Payment received. “{title}” is already open, and we have emailed you a sign-in link.',
      paidAll: 'Payment received. All programs are open, and we have emailed you a sign-in link.',
      orders: 'Purchases',
      receipt: 'Receipt',
      giftOrder: 'Gift: {title}',
      giftCertificate: 'Certificate',
      giftRedeemed: 'code redeemed',
      receiptNo: 'No. {number}',
      receiptTotal: 'Total paid',
      receiptBuyer: 'Customer: {email}',
      receiptSeller: 'Seller: Mikhail Lesik, sole trader (autónomo), Spain',
      receiptHelp: 'Questions about your payment:',
      receiptHelpLink: 'message Lily on Telegram',
      receiptHelpText: 'Hi Lily! I have a question about my payment, receipt No. {number}.',
      receiptPrint: 'Save or print',
      receiptMissingTitle: 'Receipt not found',
      receiptMissingText: 'There is no such purchase in this account.',
      soon: 'Coming soon',
      soonVideos: 'The videos are coming soon.',
      soonWait: 'Tell me when it opens',
      upcomingNote: 'New workouts appear here as they come out.',
      upcomingNoteDays: 'New workouts come out {days}.',
      releaseOn: 'Out on {date}',
      warmupBefore: 'before every workout',
      introBefore: 'watch before you start',
      warmupFirst: 'Warm up first:',
      toWorkout: 'Next: {title}',
      lockedProgramRolling: 'After purchase the released workouts open at once, and new ones appear as they come out.',
      lockedProgramDays: 'After purchase the released workouts open at once, and new ones come out {days}.',
      accessUntil: 'Access until {date}',
      accessUntilShort: 'access until {date}',
      accessEnded: 'Access ended on {date}',
      accessEndedText: 'Your access to this program ended on {date}. You can buy it again, and every workout opens right after payment.',
      endedShort: 'Ended on {date}',
      buyAgain: 'Buy again · {price}',
      equipment: 'What you need: {list}',
      previewOf: 'Preview\u00a0· {d}',
      previewEach: 'You can watch the workout previews for free.',
      fullWorkout: 'Watch the full workout',
      fullscreen: 'Full screen',
      exitFullscreen: 'Exit full screen'
    }
  };

  var locale = (document.documentElement.lang || 'ru').toLowerCase().indexOf('en') === 0 ? 'en' : 'ru';
  var t = I18N[locale];
  // EN-кабинет живёт под /en/: вход и выход ведут в ту же языковую ветку
  var BASE = locale === 'en' ? '/en' : '';
  var TELEGRAM = 'https://t.me/LilyLesik';
  var SAVE_EVERY_MS = 15000;
  // Запрос к серверу ждёт ответа не дольше 12 секунд; GET после сбоя повторяется один раз, через короткую паузу
  var TIMEOUT_MS = 12000;
  var RETRY_PAUSE_MS = 600;
  // Вкладка вернулась на экран: если с последней удачной загрузки прошло больше минуты, тихо перечитываем доступ и каталог
  var REFRESH_AFTER_MS = 60000;
  // Перезагрузка из-за старого скрипта делается один раз: в sessionStorage лежит версия, которую ждал сервер
  var RELOAD_KEY = 'lily_reload_v';
  // Виды видео, которые этот скрипт умеет показывать (kind в /api/catalog). Незнакомый вид пропускаем.
  var KINDS = ['workout', 'preview', 'warmup', 'intro'];
  // Разделитель в мете: перенос строки только после точки, не перед ней
  var SEP = '\u00a0· ';

  var app = document.getElementById('app');
  // recent: id видео с записью прогресса, свежие первыми (сервер отдаёт по updated_at DESC)
  var state = { user: null, entitlements: [], expired: [], orders: [], catalog: { categories: [], bundles: [] }, progress: {}, recent: [] };
  var player = null; // { cleanup: fn }
  // Когда в последний раз удачно загрузили /api/me и /api/catalog (0 = ещё ни разу) и идёт ли тихое обновление
  var loadedAt = 0;
  var refreshing = false;
  // Ответ /api/catalog как пришёл (строкой): по нему видно, изменился ли каталог
  var catalogRaw = '';
  // На экране «Ты открыла видео на другом устройстве»: тихое обновление этот экран не трогает
  var takenElsewhere = false;
  // Галочка «Письма от Лили» сохраняется: пока сервер не ответил, вторым нажатием её не переключить
  var consentSaving = false;
  // ?paid=<scope> после возврата из Stripe: показываем подтверждение один раз
  var paidScope = new URLSearchParams(location.search).get('paid');
  if (paidScope) {
    try { history.replaceState(null, '', location.pathname + location.hash); } catch (e) { /* ignore */ }
  }

  function paidNotice() {
    if (!paidScope) return '';
    var scope = paidScope;
    paidScope = null;
    var cat = state.catalog.categories.find(function (c) { return c.slug === scope; });
    var text = scope === 'all' || !cat ? t.paidAll : fmt(t.paid, { title: L(cat.title) });
    return '<p class="cab-paid" role="status">' + esc(text) + '</p>';
  }

  /* ---------- helpers ---------- */

  function esc(s) {
    return String(s == null ? '' : s)
      .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
  }

  function fmt(str, vars) {
    return str.replace(/\{(\w+)\}/g, function (_, k) { return vars && k in vars ? vars[k] : ''; });
  }

  function L(obj) {
    if (!obj) return '';
    return obj[locale] || obj.ru || '';
  }

  /** Склонение: 1 тренировка, 2 тренировки, 5 тренировок; EN: 1 workout, 2 workouts. */
  function plural(n, forms) {
    if (locale === 'en') return n === 1 ? forms[0] : forms[1];
    var m10 = n % 10;
    var m100 = n % 100;
    if (m10 === 1 && m100 !== 11) return forms[0];
    if (m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20)) return forms[1];
    return forms[2];
  }

  /** 1346 → «22 мин», 90 → «1,5 мин», 40 → «40 с» (EN: «22 min», «1.5 min», «40 sec»). */
  function duration(sec) {
    if (sec < 60) return fmt(t.seconds, { n: Math.round(sec) });
    var min = sec / 60;
    var frac = min - Math.floor(min);
    if (min < 10 && frac >= 0.25 && frac < 0.75) return fmt(t.minutes, { n: Math.floor(min) + t.decimal + '5' });
    return fmt(t.minutes, { n: Math.round(min) });
  }

  /** 312 → «5:12», 3725 → «1:02:05». */
  function clock(sec) {
    sec = Math.max(0, Math.floor(sec));
    var h = Math.floor(sec / 3600);
    var m = Math.floor((sec % 3600) / 60);
    var s = sec % 60;
    var ss = (s < 10 ? '0' : '') + s;
    return h ? h + ':' + (m < 10 ? '0' : '') + m + ':' + ss : m + ':' + ss;
  }

  function price(p) {
    if (!p) return '';
    var value = p.amount / 100;
    var num = value % 1 === 0 ? String(value) : value.toFixed(2).replace('.', t.decimal);
    var symbols = { eur: '€', usd: '$', rub: '₽' };
    var sym = symbols[(p.currency || '').toLowerCase()];
    return sym === '₽' ? num + ' ₽' : (sym || '') + num;
  }

  /** Дата из секунд Unix: RU «24.11.2026», EN «24 Nov 2026» (без путаницы день/месяц). */
  function date(sec) {
    var opts = locale === 'en' ? { day: 'numeric', month: 'short', year: 'numeric' } : undefined;
    return new Date(sec * 1000).toLocaleDateString(t.dateLocale, opts);
  }

  /** Дата срока доступа: RU «25 декабря», EN «25 December»; другой год дописывается. */
  function dateLong(sec) {
    var d = new Date(sec * 1000);
    var opts = { day: 'numeric', month: 'long' };
    if (d.getFullYear() !== new Date().getFullYear()) opts.year = 'numeric';
    return d.toLocaleDateString(t.dateLocale, opts);
  }

  function telegram(text) {
    return TELEGRAM + '?text=' + encodeURIComponent(text);
  }

  /**
   * Одна попытка запроса. Всегда отвечает { ok, status, data } и никогда не отклоняется:
   * нет сети = status 0 и error 'network', сервер молчит дольше TIMEOUT_MS = status 0 и error 'timeout'
   * (запрос при этом обрывается через AbortController, где он есть).
   */
  function attempt(path, body) {
    return new Promise(function (resolve) {
      var done = false;
      var ctrl = typeof AbortController === 'function' ? new AbortController() : null;
      var timer = setTimeout(function () {
        finish({ ok: false, status: 0, data: { error: 'timeout' } });
        if (ctrl) ctrl.abort();
      }, TIMEOUT_MS);
      function finish(result) {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve(result);
      }
      function failed() {
        finish({ ok: false, status: 0, data: { error: 'network' } });
      }
      var opts = { credentials: 'same-origin', headers: {} };
      if (body !== undefined) {
        opts.method = 'POST';
        opts.headers['content-type'] = 'application/json';
        opts.body = JSON.stringify(body);
      }
      if (ctrl) opts.signal = ctrl.signal;
      try {
        fetch(path, opts).then(function (res) {
          return res.json().catch(function () { return {}; }).then(function (data) {
            finish({ ok: res.ok, status: res.status, data: data && typeof data === 'object' ? data : {} });
          });
        }).catch(failed);
      } catch (e) {
        failed();
      }
    });
  }

  /** Сбой, после которого GET стоит повторить: ответа нет (сеть, таймаут) или сервер упал (5xx без своего кода ошибки). */
  function transient(res) {
    return res.status === 0 || (res.status >= 500 && (!res.data.error || res.data.error === 'server_error'));
  }

  /**
   * Единственный вход в сеть: все запросы кабинета идут отсюда. Отвечает { ok, status, data }, не отклоняется.
   * GET (без body) после сбоя повторяется один раз; POST не повторяется.
   */
  function api(path, body) {
    return attempt(path, body).then(function (res) {
      if (body !== undefined || !transient(res)) return res;
      return new Promise(function (resolve) { setTimeout(resolve, RETRY_PAUSE_MS); }).then(function () {
        return attempt(path);
      });
    });
  }

  /** Ответа нет или сервер упал: то, о чём стоит сказать зрительнице. 401, 403, 404, 409 сюда не входят. */
  function noAnswer(res) {
    return res.status === 0 || res.status >= 500;
  }

  function toLogin() {
    var next = location.pathname + location.hash;
    location.replace(BASE + '/login/?next=' + encodeURIComponent(next));
  }

  /* ---------- доступ (отображение; решает сервер) ---------- */

  function hasCategory(cat) {
    if (cat.free) return true;
    return state.entitlements.some(function (e) { return e.scope === cat.slug || e.scope === 'all'; });
  }

  function canWatch(video, cat) {
    return video.preview || hasCategory(cat);
  }

  /** Действующее право на саму программу (не набор): у него может быть срок. */
  function ownEntitlement(cat) {
    return state.entitlements.find(function (e) { return e.scope === cat.slug; }) || null;
  }

  /** Срок, до которого открыта программа (секунды), или null (бессрочно или закрыта). */
  function accessUntil(cat) {
    if (cat.free || state.entitlements.some(function (e) { return e.scope === 'all' && !e.expiresAt; })) return null;
    var e = ownEntitlement(cat);
    return e && e.expiresAt ? e.expiresAt : null;
  }

  /** Когда закончился доступ (секунды), если программа сейчас закрыта, а раньше была куплена. */
  function endedAt(cat) {
    if (hasCategory(cat)) return null;
    var e = state.expired.find(function (x) { return x.scope === cat.slug; });
    return e ? e.expiresAt : null;
  }

  /** «Что понадобится: коврик» под названием видео; пусто, если поле не заполнено. */
  function equipmentLine(v, className) {
    var eq = L(v.equipment).trim();
    return eq ? '<span class="' + className + '">' + esc(fmt(t.equipment, { list: eq })) + '</span>' : '';
  }

  /** Платное видео: не превью и не из бесплатной категории. На нём водяной знак со своей кнопкой «На весь экран». */
  function isPaidVideo(v, cat) {
    return !v.preview && !cat.free;
  }

  function findCategory(slug) {
    return state.catalog.categories.find(function (c) { return c.slug === slug; }) || null;
  }

  function findVideo(id) {
    for (var i = 0; i < state.catalog.categories.length; i++) {
      var cat = state.catalog.categories[i];
      var video = cat.videos.find(function (v) { return v.id === id; });
      if (video) return { video: video, category: cat };
    }
    return null;
  }

  /* ---------- каталог: вид видео ---------- */

  /**
   * Вид видео: 'workout' (тренировка), 'preview', 'warmup' или 'intro'. Берём kind из каталога; в ответе без kind
   * (сервер до 01.12.2026) по прежним флагам preview, warmup, intro. Незнакомый kind = null: такое видео пропускаем,
   * чтобы новый вид не показался в старой вкладке тренировкой.
   */
  function videoKind(v) {
    if (v.kind !== undefined && v.kind !== null) return KINDS.indexOf(v.kind) !== -1 ? v.kind : null;
    return v.preview ? 'preview' : v.intro ? 'intro' : v.warmup ? 'warmup' : 'workout';
  }

  /**
   * Каталог из /api/catalog в том виде, с которым работает кабинет: видео незнакомого вида убраны,
   * флаги preview, warmup, intro выставлены по kind. Ответ не похож на каталог: null.
   */
  function readCatalog(data) {
    if (!data || !Array.isArray(data.categories)) return null;
    return {
      categories: data.categories.map(function (c) {
        var videos = [];
        (Array.isArray(c.videos) ? c.videos : []).forEach(function (v) {
          var kind = videoKind(v);
          if (!kind) return;
          videos.push(Object.assign({}, v, {
            kind: kind,
            preview: kind === 'preview',
            warmup: kind === 'warmup',
            intro: kind === 'intro'
          }));
        });
        return Object.assign({}, c, { videos: videos });
      }),
      bundles: Array.isArray(data.bundles) ? data.bundles : []
    };
  }

  /* ---------- прогресс: считаем только основные видео, без превью ---------- */

  /**
   * Основные видео, которые уже можно смотреть. Неготовые (ready: false) это места под будущие тренировки
   * программы, которая выходит частями (rolling в каталоге): см. upcomingVideos. У обычной открытой программы готовы все.
   */
  function mainVideos(cat) {
    return cat.videos.filter(function (v) { return !v.preview && !v.warmup && !v.intro && v.ready !== false; });
  }

  /** По каким дням выходят новые тренировки («по понедельникам и четвергам», releaseDays в каталоге) или пусто. */
  function releaseDays(cat) {
    return cat.releaseDays ? L(cat.releaseDays) : '';
  }

  /**
   * День выхода будущей тренировки: «7 декабря» (EN «7 December») из «2026-12-07» в каталоге, иначе пусто.
   * Прошедший день сервер не присылает: у такой тренировки остаётся «Скоро».
   */
  function releaseDay(v) {
    var m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v.releaseDate || '');
    if (!m) return '';
    return new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).toLocaleDateString(t.dateLocale, { day: 'numeric', month: 'long' });
  }

  /** Тренировки, которые ещё не вышли: в списке программы стоят последними с днём выхода или с пометкой «Скоро». */
  function upcomingVideos(cat) {
    return cat.rolling ? cat.videos.filter(function (v) { return !v.preview && !v.warmup && !v.intro && v.ready === false; }) : [];
  }

  /** Вступительное видео программы (intro в каталоге): его смотрят первым; в счёт тренировок не входит. */
  function introVideo(cat) {
    return cat.videos.find(function (v) { return v.intro && !v.preview && v.ready !== false; }) || null;
  }

  /** Разминка программы (warmup в каталоге): её делают перед каждой тренировкой; в счёт тренировок не входит. */
  function warmupVideo(cat) {
    return cat.videos.find(function (v) { return v.warmup && !v.preview && v.ready !== false; }) || null;
  }

  /**
   * «Скоро»: в категории ещё нет видео, либо программа не продаётся (comingSoon из /api/catalog: видео не готовы,
   * продажа закрыта, кончился срок) и доступа у зрительницы нет. Купить нельзя.
   * У кого доступ есть, программа с готовыми видео открыта как обычно, даже когда её сняли с продажи.
   */
  function isSoon(cat) {
    if (!mainVideos(cat).length) return true;
    return !!cat.comingSoon && !hasCategory(cat);
  }

  /** Готовое превью тренировки (previewOf = её id), иначе null. */
  function previewFor(cat, v) {
    return cat.videos.find(function (p) { return p.preview && p.previewOf === v.id && p.ready !== false; }) || null;
  }

  /** У программы превью у каждой тренировки (схема с previewOf), а не одно общее. */
  function hasWorkoutPreviews(cat) {
    return cat.videos.some(function (v) { return v.preview && v.previewOf; });
  }

  /** Превью программы: первой по порядку тренировки, у которой оно готово; иначе любое готовое. */
  function firstPreview(cat) {
    var mains = mainVideos(cat);
    for (var i = 0; i < mains.length; i++) {
      var own = previewFor(cat, mains[i]);
      if (own) return own;
    }
    return cat.videos.find(function (v) { return v.preview && v.ready !== false; }) || null;
  }

  /** Основное видео, к которому относится превью. */
  function mainOf(cat, preview) {
    if (!preview.previewOf) return null;
    return cat.videos.find(function (v) { return v.id === preview.previewOf && !v.preview && !v.warmup && !v.intro; }) || null;
  }

  /** Строка про превью над кнопками: «Превью тренировок…» или «Первую минуту можно посмотреть бесплатно.» */
  function previewText(cat, preview) {
    return hasWorkoutPreviews(cat) ? t.previewEach : previewSentence(preview.durationSec);
  }

  function isDone(v) {
    var p = state.progress[v.id];
    return !!(p && p.completed);
  }

  /** Есть место, с которого стоит продолжить (та же граница, что и для startTime плеера). */
  function resumable(v) {
    var p = state.progress[v.id];
    return !!(p && !p.completed && p.seconds > 5 && p.seconds < v.durationSec - 10);
  }

  function totalSec(videos) {
    return videos.reduce(function (s, v) { return s + v.durationSec; }, 0);
  }

  /** Σ min(seconds, durationSec) / Σ durationSec по основным видео; досмотренное = 100%. */
  function programFraction(cat) {
    var mains = mainVideos(cat);
    var total = totalSec(mains);
    if (!total) return 0;
    var watched = mains.reduce(function (s, v) {
      var p = state.progress[v.id];
      if (!p) return s;
      return s + (p.completed ? v.durationSec : Math.min(p.seconds, v.durationSec));
    }, 0);
    return Math.min(1, watched / total);
  }

  function allDone(cat) {
    var mains = mainVideos(cat);
    return mains.length > 0 && mains.every(isDone);
  }

  function hasRecord(cat) {
    return mainVideos(cat).some(function (v) { return !!state.progress[v.id]; });
  }

  /** Одна подпись на всех экранах. */
  function actionLabel(cat) {
    if (allDone(cat)) return t.again;
    if (hasRecord(cat)) return t.continue;
    return t.start;
  }

  /** С какого видео продолжить: в открытой программе первое недосмотренное основное (превью пропускаем). */
  function resumeVideo(cat) {
    if (!hasCategory(cat)) return firstPreview(cat);
    var mains = mainVideos(cat);
    return mains.find(function (v) { return !isDone(v); }) || mains[0] || null;
  }

  /** Что откроется после покупки: вся программа или, если она выходит частями, готовые тренировки. */
  function lockedText(cat) {
    if (!upcomingVideos(cat).length) return t.lockedProgram;
    return releaseDays(cat) ? fmt(t.lockedProgramDays, { days: releaseDays(cat) }) : t.lockedProgramRolling;
  }

  /** «7 тренировок · 137 мин» (только основные видео). Бесплатный урок: только время, без счёта. Видео нет: «Скоро». */
  function countMeta(cat) {
    if (isSoon(cat)) return t.soon;
    var mains = mainVideos(cat);
    var n = mains.length;
    if (cat.free) return duration(totalSec(mains));
    return n + '\u00a0' + plural(n, t.workoutForms) + SEP + duration(totalSec(mains));
  }

  /** Мета открытой программы: место остановки, «просмотрено» или состав. */
  function progressMeta(cat) {
    var v = resumeVideo(cat);
    if (allDone(cat)) return countMeta(cat) + SEP + t.watchedMark;
    if (v && resumable(v)) {
      return fmt(t.stoppedAt, { time: clock(state.progress[v.id].seconds), total: duration(v.durationSec) });
    }
    return countMeta(cat);
  }

  /** Программа для блока «Продолжить»: начатая, иначе купленная, иначе бесплатный урок. */
  function continueProgram() {
    var cats = state.catalog.categories.filter(function (c) { return hasCategory(c) && !isSoon(c); });
    if (!cats.length) return null;
    var started = [];
    state.recent.forEach(function (id) {
      var f = findVideo(id);
      if (f && !f.video.preview && cats.indexOf(f.category) !== -1 && started.indexOf(f.category) === -1) {
        started.push(f.category);
      }
    });
    function unfinished(c) { return !allDone(c); }
    return started.find(unfinished) ||
      cats.find(function (c) { return !c.free && unfinished(c); }) ||
      cats.find(function (c) { return c.free && unfinished(c); }) ||
      started[0] || cats[0];
  }

  /** Покупка через Stripe Checkout: data-buy подхватывает js/buy.js. */
  function buyButton(scope, title, p, again) {
    return '<a class="btn-primary" href="#" data-buy="' + esc(scope) + '" data-buy-title="' + esc(title) + '"' +
      ' data-buy-price="' + esc(price(p)) + '">' + esc(fmt(again ? t.buyAgain : t.buy, { price: price(p) })) + '</a>';
  }

  /** «Первую минуту можно посмотреть бесплатно.» */
  function previewSentence(sec) {
    var part;
    if (sec < 55) part = fmt(t.previewFirstN, { n: Math.round(sec), unit: plural(Math.round(sec), t.secondForms) });
    else if (sec <= 65) part = t.previewFirstMinute;
    else if (sec <= 100) part = t.previewMinuteHalf;
    else {
      var n = Math.round(sec / 60);
      part = fmt(t.previewFirstN, { n: n, unit: plural(n, t.minuteForms) });
    }
    return fmt(t.previewPart, { part: part });
  }

  function previewButton(v) {
    return '<a class="cab-secondary" href="#/v/' + esc(v.id) + '">' + esc(fmt(t.preview, { d: duration(v.durationSec) })) + '</a>';
  }

  /* ---------- куски разметки ---------- */

  function back(href, label) {
    return '<a class="cab-back" href="' + esc(href) + '"><span class="cab-back-label">' + esc(label) + '</span></a>';
  }

  /**
   * Видео горизонтальное 16:9. Сервер отдаёт признак у каждого видео (с 25.12.2026: горизонтальная тренировка
   * в вертикальном бесплатном разделе); без поля решает landscape программы.
   */
  function isWide(v, cat) {
    return Boolean(v && typeof v.landscape === 'boolean' ? v.landscape : cat.landscape);
  }

  /**
   * Миниатюра обложки тренировки (копия -480): 9:16, у горизонтального видео (isWide) 16:9.
   * Название рядом текстом, поэтому alt пустой.
   */
  function videoThumb(v, wide, eager) {
    if (!v.cover) return '';
    var small = v.cover.replace(/(\.[a-z0-9]+)$/i, '-480$1');
    return '<img class="cab-video-cover' + (wide ? ' cab-video-cover--wide' : '') + '" src="' + esc(small) + '" alt=""' +
      (wide ? ' width="854" height="480"' : ' width="480" height="854"') + ' loading="' + (eager ? 'eager' : 'lazy') + '" decoding="async">';
  }

  function cover(src, eager) {
    if (!src) return '<span class="cab-thumb" aria-hidden="true"><span class="cab-cover"></span></span>';
    var webp = /\.jpe?g$/i.test(src) ? src.replace(/\.jpe?g$/i, '.webp') : null;
    return '<picture class="cab-thumb">' +
      (webp ? '<source type="image/webp" srcset="' + esc(webp) + '">' : '') +
      '<img class="cab-cover" src="' + esc(src) + '" alt="" width="88" height="110" loading="' + (eager ? 'eager' : 'lazy') + '" decoding="async">' +
    '</picture>';
  }

  var ICON_CHECK = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.6" aria-hidden="true" focusable="false"><path d="M3 8.5l3.2 3L13 4.5"/></svg>';
  var ICON_LOCK = '<svg viewBox="0 0 16 16" fill="none" stroke="currentColor" stroke-width="1.4" aria-hidden="true" focusable="false"><rect x="3.5" y="7" width="9" height="6.5" rx="1"/><path d="M5.5 7V5a2.5 2.5 0 015 0v2"/></svg>';

  /* ---------- «Мои программы» ---------- */

  function continueCard(cat) {
    var v = resumeVideo(cat);
    var href = v ? '#/v/' + v.id : '#/c/' + cat.slug;
    var pct = Math.round(programFraction(cat) * 100);
    // Дата конца доступа видна сразу на первом экране кабинета (просьба Лили 08.12.2026: «чтобы видели, когда курс пропадёт»)
    var until = accessUntil(cat);
    return '<a class="cab-continue" href="' + esc(href) + '">' +
      cover(cat.cover, true) +
      '<div class="cab-continue-body">' +
        '<h2 class="cab-continue-title">' + esc(L(cat.title)) + '</h2>' +
        '<span class="cab-meta">' + esc(progressMeta(cat)) + '</span>' +
        (until ? '<span class="cab-meta cab-continue-until">' + esc(fmt(t.accessUntil, { date: dateLong(until) })) + '</span>' : '') +
        '<span class="cab-bar" aria-hidden="true"><span style="width:' + pct + '%"></span></span>' +
      '</div>' +
      '<span class="btn-primary">' + esc(actionLabel(cat)) + '</span>' +
    '</a>';
  }

  /**
   * Бесплатное видео, за которым она пришла (страница /free/<slug>/ записала его в заявку, сервер отдаёт user.leadVideo):
   * пока оно не досмотрено и программ у неё нет, оно стоит первой карточкой главного экрана вместо раздела
   * «Бесплатные видео» (с 28.12.2026: карточка раздела вела на урок о диастазе, а не на её тренировку).
   */
  function leadVideo(cont) {
    var id = state.user && state.user.leadVideo;
    if (!id || !cont || !cont.free) return null;
    var v = mainVideos(cont).find(function (x) { return x.id === id; });
    return v && !isDone(v) ? v : null;
  }

  function leadCard(v, cat) {
    var res = resumable(v);
    var meta = res
      ? fmt(t.stoppedAt, { time: clock(state.progress[v.id].seconds), total: duration(v.durationSec) })
      : duration(v.durationSec);
    return '<a class="cab-continue cab-continue--video" href="#/v/' + esc(v.id) + '">' +
      videoThumb(v, isWide(v, cat), true) +
      '<div class="cab-continue-body">' +
        '<h2 class="cab-continue-title">' + esc(L(v.title)) + '</h2>' +
        '<span class="cab-meta">' + esc(meta) + '</span>' +
      '</div>' +
      '<span class="btn-primary">' + esc(res ? t.continue : t.watch) + '</span>' +
    '</a>';
  }

  function programRow(cat) {
    var open = hasCategory(cat);
    var until = open ? accessUntil(cat) : null;
    var ended = endedAt(cat);
    var meta = isSoon(cat) ? t.soon
      : ended ? fmt(t.accessEnded, { date: dateLong(ended) })
      : open ? progressMeta(cat) + (until ? SEP + fmt(t.accessUntilShort, { date: dateLong(until) }) : '')
      : countMeta(cat) + (firstPreview(cat) ? SEP + t.previewFree : '');
    var end = open
      ? '<span class="cab-row-arrow" aria-hidden="true">→</span>'
      : '<span class="cab-row-price">' + esc(price(cat.price)) + '</span>';
    return '<li><a class="cab-row" href="#/c/' + esc(cat.slug) + '">' +
      cover(cat.cover, false) +
      '<span class="cab-row-body"><span class="cab-row-title">' + esc(L(cat.title)) + '</span>' +
      '<span class="cab-row-meta">' + esc(meta) + '</span></span>' +
      end + '</a></li>';
  }

  function bundleRow(bundle) {
    var cats = state.catalog.categories.filter(function (c) {
      return !c.free && c.price && (bundle.categories === '*' || bundle.categories.indexOf(c.slug) !== -1);
    });
    var n = cats.length;
    var sum = cats.reduce(function (s, c) {
      return c.price.currency === bundle.price.currency ? s + c.price.amount : s;
    }, 0);
    var meta = n === 2 ? t.bundleBoth : fmt(t.bundleMany, { n: n, programs: plural(n, t.programForms) });
    if (sum > bundle.price.amount) meta += SEP + fmt(t.bundleInstead, { price: price({ amount: sum, currency: bundle.price.currency }) });
    var title = L(bundle.title) || t.bundleTitle;
    return '<li><a class="cab-row" href="#" data-buy="' + esc(bundle.slug) + '" data-buy-title="' + esc(title) + '" data-buy-price="' + esc(price(bundle.price)) + '">' +
      cover(bundle.cover, false) +
      '<span class="cab-row-body"><span class="cab-row-title">' + esc(title) + '</span>' +
      '<span class="cab-row-meta">' + esc(meta) + '</span></span>' +
      '<span class="cab-row-price">' + esc(price(bundle.price)) + '</span></a></li>';
  }

  function renderPrograms() {
    var cats = state.catalog.categories;
    var cont = continueProgram();
    var lead = leadVideo(cont);
    // Её тренировка стоит карточкой: раздел бесплатных видео тогда идёт ниже строкой, урок в нём никуда не девается
    var open = cats.filter(function (c) { return hasCategory(c) && (c !== cont || lead); });
    var locked = cats.filter(function (c) { return !hasCategory(c); });
    var hasAll = state.entitlements.some(function (e) { return e.scope === 'all'; });
    var bundle = state.catalog.bundles.find(function (b) { return b.slug === 'all'; });
    var lockedPaid = locked.filter(function (c) { return !c.free; }).length;

    var html = '<h1 class="cab-title">' + esc(t.programsTitle) + '</h1>' + paidNotice();
    if (lead) html += leadCard(lead, cont);
    else if (cont) html += continueCard(cont);
    if (open.length) html += '<ul class="cab-rows">' + open.map(programRow).join('') + '</ul>';
    if (locked.length) {
      html += '<h2 class="cab-section-title">' + esc(t.moreSection) + '</h2>' +
        '<ul class="cab-rows">' + locked.map(programRow).join('') +
        (bundle && !bundle.comingSoon && !hasAll && lockedPaid > 1 ? bundleRow(bundle) : '') +
        '</ul>';
    }
    // Бесплатный раздел рецептов: отдельная страница /recipes/ (с 05.12.2026 наполнен)
    html += '<h2 class="cab-section-title">' + esc(t.recipesSection) + '</h2>' +
      '<p class="cab-text">' + esc(t.recipesSoon) + ' <a class="cab-inline-link" href="' + BASE + '/recipes/">' + esc(t.recipesLink) + '</a></p>';
    app.innerHTML = html;
  }

  /* ---------- программа ---------- */

  function videoItem(v, open, cat) {
    var p = state.progress[v.id];
    var res = open && resumable(v);
    // Закрытая программа (не купленная, срок не заканчивался): строка с готовым превью ведёт на него
    var preview = !open && !endedAt(cat) ? previewFor(cat, v) : null;
    var meta = res
      ? fmt(t.stoppedAt, { time: clock(p.seconds), total: duration(v.durationSec) })
      : duration(v.durationSec);
    var stateHtml = '';
    if (!open && !preview) {
      stateHtml = '<span class="cab-video-state">' + ICON_LOCK + '<span class="visually-hidden">' + esc(t.lockedLabel) + '</span></span>';
    } else if (isDone(v)) {
      stateHtml = '<span class="cab-video-state cab-video-state--done">' + ICON_CHECK + '<span class="visually-hidden">' + esc(t.doneLabel) + '</span></span>';
    }
    var bar = res
      ? '<span class="cab-video-bar" style="width:' + Math.round(Math.min(p.seconds / v.durationSec, 1) * 100) + '%" aria-hidden="true"></span>'
      : '';
    var about = L(v.description).trim();
    var inner = videoThumb(v, isWide(v, cat)) +
      '<span class="cab-video-body"><span class="cab-video-title">' + esc(L(v.title)) + '</span>' +
      equipmentLine(v, 'cab-video-equip') +
      '<span class="cab-video-meta">' + esc(meta) + '</span>' +
      (preview ? '<span class="cab-video-preview">' + esc(fmt(t.previewOf, { d: duration(preview.durationSec) })) + '</span>' : '') +
      (about ? '<span class="cab-video-about">' + esc(about) + '</span>' : '') +
      '</span>' +
      stateHtml + bar;
    var cls = 'cab-video' + (v.cover ? ' cab-video--cover' : '');
    if (open) return '<li><a class="' + cls + '" href="#/v/' + esc(v.id) + '">' + inner + '</a></li>';
    if (preview) return '<li><a class="' + cls + '" href="#/v/' + esc(preview.id) + '">' + inner + '</a></li>';
    return '<li><div class="' + cls + ' cab-video--locked">' + inner + '</div></li>';
  }

  /**
   * Строка разминки или вступительного видео: с пометкой «перед каждой тренировкой» / «посмотри перед началом».
   * В закрытой программе под замком.
   */
  function warmupItem(w, open, cat) {
    var about = L(w.description).trim();
    var inner = videoThumb(w, isWide(w, cat)) +
      '<span class="cab-video-body"><span class="cab-video-title">' + esc(L(w.title)) + '</span>' +
      '<span class="cab-video-meta">' + esc(duration(w.durationSec) + SEP + (w.intro ? t.introBefore : t.warmupBefore)) + '</span>' +
      (about ? '<span class="cab-video-about">' + esc(about) + '</span>' : '') +
      '</span>' +
      (open ? '' : '<span class="cab-video-state">' + ICON_LOCK + '<span class="visually-hidden">' + esc(t.lockedLabel) + '</span></span>');
    var cls = 'cab-video' + (w.cover ? ' cab-video--cover' : '');
    return open
      ? '<li><a class="' + cls + '" href="#/v/' + esc(w.id) + '">' + inner + '</a></li>'
      : '<li><div class="' + cls + ' cab-video--locked">' + inner + '</div></li>';
  }

  function renderCategory(slug) {
    var cat = findCategory(slug);
    if (!cat) return renderPrograms();
    var open = hasCategory(cat);
    var mains = mainVideos(cat);
    var soon = isSoon(cat);

    var html = back('#/', t.back) +
      '<div class="cab-head">' +
        '<h1 class="cab-title">' + esc(L(cat.title)) + '</h1>' +
        (cat.subtitle ? '<p class="cab-sub">' + esc(L(cat.subtitle)) + '</p>' : '') +
        // до покупки рядом со счётом тренировок стоит срок доступа: его не было видно до окна оплаты
        (soon ? '' : '<p class="cab-meta">' + esc(countMeta(cat) + (open ? '' : offerAccess(cat))) + '</p>') +
        (open && accessUntil(cat) ? '<p class="cab-meta cab-access">' + esc(fmt(t.accessUntil, { date: dateLong(accessUntil(cat)) })) + '</p>' : '') +
      '</div>' + paidNotice();

    // «Скоро»: видео ещё нет, ни покупки, ни превью, ни пустого списка
    if (soon) {
      // Лист ожидания живёт на странице программы (форма #wait); у бесплатного раздела такой страницы нет
      app.innerHTML = html + '<p class="cab-text">' + esc(t.soonVideos) + '</p>' +
        (cat.free ? '' : '<div class="cab-actions"><a class="cab-secondary" href="' + BASE + '/programs/' + esc(cat.slug) + '/#wait">' + esc(t.soonWait) + '</a></div>');
      return;
    }

    var lead = introVideo(cat);
    if (open) {
      // Вступительное видео стоит над кнопкой «Начать»: его смотрят первым (решение Михаила 01.12.2026)
      if (lead) html += '<ul class="cab-videos cab-videos--lead">' + warmupItem(lead, true, cat) + '</ul>';
      var v = resumeVideo(cat);
      if (v) {
        var label = resumable(v) ? fmt(t.continueFrom, { time: clock(state.progress[v.id].seconds) }) : actionLabel(cat);
        html += '<div class="cab-actions"><a class="btn-primary" href="#/v/' + esc(v.id) + '">' + esc(label) + '</a></div>';
      }
    } else if (endedAt(cat)) {
      // Срок закончился: видео закрыты, программу можно купить снова
      html += '<p class="cab-text">' + esc(fmt(t.accessEndedText, { date: dateLong(endedAt(cat)) })) + '</p>' +
        '<div class="cab-actions">' + buyButton(cat.slug, L(cat.title), cat.price, true) + '</div>';
    } else {
      var preview = firstPreview(cat);
      // срок цены над кнопкой, как в блоке под бесплатным видео: по ссылке «О программе» он не должен пропадать
      html += '<p class="cab-text">' + esc((preview ? previewText(cat, preview) + ' ' : '') + lockedText(cat)) + '</p>' + offerPrice(cat) +
        '<div class="cab-actions">' + buyButton(cat.slug, L(cat.title), cat.price) + (preview ? previewButton(preview) : '') + '</div>';
    }

    // В списке только основные видео: в купленной превью не нужно, в закрытой оно на кнопке.
    var upcoming = upcomingVideos(cat);
    var warm = warmupVideo(cat);
    html += '<ol class="cab-videos">' + (lead && !open ? warmupItem(lead, false, cat) : '') + (warm ? warmupItem(warm, open, cat) : '') +
      mains.map(function (v) { return videoItem(v, open, cat); }).join('') +
      upcoming.map(function (v) {
        return '<li><div class="cab-video cab-video--locked"><span class="cab-video-body">' +
          '<span class="cab-video-title">' + esc(L(v.title)) + '</span>' +
          '<span class="cab-video-meta">' + esc(releaseDay(v) ? fmt(t.releaseOn, { date: releaseDay(v) }) : t.soon) + '</span></span></div></li>';
      }).join('') + '</ol>' +
      (upcoming.length ? '<p class="cab-text cab-upcoming-note">' +
        esc(releaseDays(cat) ? fmt(t.upcomingNoteDays, { days: releaseDays(cat) }) : t.upcomingNote) + '</p>' : '');
    app.innerHTML = html;
  }

  /* ---------- просмотр ---------- */

  function loadStreamSdk() {
    if (window.Stream) return Promise.resolve(window.Stream);
    if (loadStreamSdk.p) return loadStreamSdk.p;
    loadStreamSdk.p = new Promise(function (resolve) {
      var s = document.createElement('script');
      s.src = 'https://embed.cloudflarestream.com/embed/sdk.latest.js';
      s.onload = function () { resolve(window.Stream || null); };
      s.onerror = function () { resolve(null); };
      document.head.appendChild(s);
    });
    return loadStreamSdk.p;
  }

  function saveProgress(videoId, seconds, completed, beacon) {
    var prev = state.progress[videoId] || { seconds: 0, completed: false };
    state.progress[videoId] = { videoId: videoId, seconds: Math.floor(seconds), completed: prev.completed || !!completed };
    state.recent = [videoId].concat(state.recent.filter(function (id) { return id !== videoId; }));
    var body = { videoId: videoId, seconds: seconds, completed: !!completed };
    if (beacon && navigator.sendBeacon) {
      navigator.sendBeacon('/api/progress', new Blob([JSON.stringify(body)], { type: 'application/json' }));
      return;
    }
    api('/api/progress', body).then(connectionNote).catch(function () { /* сбой сохранения не должен ронять страницу */ });
  }

  /**
   * Строка под видео «Нет связи с сервером. Место остановки пока не сохраняется.»: появляется, когда сохранение
   * или проверка устройства остались без ответа, и уходит после первого удачного запроса. Отказы (401, 403, 404) не в счёт.
   */
  function connectionNote(res) {
    var el = document.getElementById('conn');
    if (!el || (!res.ok && !noAnswer(res))) return;
    el.textContent = res.ok ? '' : t.saveFailed;
    el.hidden = res.ok;
  }

  /**
   * Замер страницы видео (с 28.12.2026), событие video_page { state }: плеер показан (shown), скрипт плеера не
   * подключился и запуск не виден (no_sdk), 10 и 30 секунд на экране без запуска (wait10, wait30), вместо плеера отказ
   * (locked, elsewhere, unavailable, network). Список состояний тот же, что MARKS.video_page в functions/api/events.ts.
   */
  function pageState(state, v, cat) {
    if (window.track) window.track('video_page', { slug: cat ? cat.slug : undefined, video_id: v.id, state: state });
  }

  function attachProgress(iframe, video, onEnded) {
    var found = findVideo(video.id);
    var cat = found ? found.category : null;
    var meta = { slug: found ? found.category.slug : undefined, video_id: video.id };
    var started = false;
    pageState('shown', video, cat);
    // Страница на экране, а запуск так и не нажали: отметки через 10 и 30 секунд (свёрнутая вкладка не в счёт)
    function waited(state) {
      if (!started && iframe.isConnected && document.visibilityState === 'visible') pageState(state, video, cat);
    }
    var waits = [
      setTimeout(function () { waited('wait10'); }, 10000),
      setTimeout(function () { waited('wait30'); }, 30000)
    ];
    function stopWaits() { waits.forEach(clearTimeout); }
    var completed = false;
    function complete() {
      if (completed) return;
      completed = true;
      if (window.track) window.track('video_complete', meta);
    }
    var lastSaved = 0;
    var current = 0;
    var listeners = [];
    var stream = null;

    function flush(beacon, completed) {
      if (current > 0 || completed) saveProgress(video.id, current, completed, beacon);
    }
    function onHide() { if (document.visibilityState === 'hidden') flush(true); }
    document.addEventListener('visibilitychange', onHide);
    window.addEventListener('pagehide', onHide);

    loadStreamSdk().then(function (Stream) {
      if (!Stream && iframe.isConnected) {
        // Без скрипта плеера запуск не виден: отметки ожидания были бы неправдой
        stopWaits();
        pageState('no_sdk', video, cat);
      }
      if (!Stream || !iframe.isConnected) return;
      stream = Stream(iframe);
      function on(ev, fn) { stream.addEventListener(ev, fn); listeners.push([ev, fn]); }
      on('play', function () {
        if (started) return;
        started = true;
        if (window.track) window.track(video.preview && !(found && hasCategory(found.category)) ? 'preview_play' : 'video_start', meta);
      });
      on('timeupdate', function () {
        current = stream.currentTime || 0;
        if (current >= video.durationSec * 0.9) complete();
        if (Date.now() - lastSaved > SAVE_EVERY_MS) {
          lastSaved = Date.now();
          flush(false);
        }
      });
      on('pause', function () { flush(false); });
      on('ended', function () {
        complete();
        current = video.durationSec;
        flush(false, true);
        if (onEnded) onEnded();
      });
    }).catch(function () { /* плеер не подключился: видео играет, прогресс не пишется */ });

    return function cleanup() {
      stopWaits();
      flush(true);
      document.removeEventListener('visibilitychange', onHide);
      window.removeEventListener('pagehide', onHide);
      if (stream) listeners.forEach(function (l) { stream.removeEventListener(l[0], l[1]); });
    };
  }

  /** Следующее видео: в открытой программе по основным, в закрытой по порядку (превью → закрытое). */
  function nextVideo(v, cat) {
    var seq = hasCategory(cat) ? mainVideos(cat) : cat.videos;
    var i = seq.indexOf(v);
    if (i === -1) return seq[0] || null;
    return seq[i + 1] || null;
  }

  function afterLink(v, cat) {
    // Превью тренировки: дальше сама тренировка (программа открыта) или покупка и возврат к программе
    if (v.preview && v.previewOf) {
      var main = mainOf(cat, v);
      var toProgram = '<a class="cab-secondary" href="#/c/' + esc(cat.slug) + '">' + esc(t.toProgram) + '</a>';
      if (hasCategory(cat)) {
        return (main ? '<a class="btn-primary" href="#/v/' + esc(main.id) + '">' + esc(t.fullWorkout) + '</a>' : '') + toProgram;
      }
      var canBuy = !isSoon(cat) && !cat.free && cat.price;
      return (canBuy ? buyButton(cat.slug, L(cat.title), cat.price, !!endedAt(cat)) : '') + toProgram;
    }
    // Вступительное видео: дальше разминка, если она есть, иначе тренировка
    if (v.intro && hasCategory(cat) && warmupVideo(cat)) {
      var w = warmupVideo(cat);
      return '<a class="btn-primary" href="#/v/' + esc(w.id) + '">' + esc(fmt(t.toWorkout, { title: L(w.title) })) + '</a>' +
        '<a class="cab-secondary" href="#/c/' + esc(cat.slug) + '">' + esc(t.toProgram) + '</a>';
    }
    // Разминка: дальше тренировка, на которой остановилась (или первая)
    if (v.warmup || v.intro) {
      var go = hasCategory(cat) ? resumeVideo(cat) : null;
      return (go ? '<a class="btn-primary" href="#/v/' + esc(go.id) + '">' + esc(fmt(t.toWorkout, { title: L(go.title) })) + '</a>' : '') +
        '<a class="cab-secondary" href="#/c/' + esc(cat.slug) + '">' + esc(t.toProgram) + '</a>';
    }
    var next = nextVideo(v, cat);
    if (next) {
      return '<a class="cab-secondary" href="#/v/' + esc(next.id) + '">' + esc(fmt(t.next, { title: L(next.title) })) + '</a>';
    }
    if (hasCategory(cat) && allDone(cat)) return '<a class="cab-secondary" href="#/">' + esc(t.toAll) + '</a>';
    // Бесплатный раздел не программа: под его видео «К бесплатным видео», программа стоит блоком ниже (programOffer)
    return '<a class="cab-secondary" href="#/c/' + esc(cat.slug) + '">' + esc(cat.free ? t.toFreeVideos : t.toProgram) + '</a>';
  }

  function videoMeta(v, cat) {
    var meta = duration(v.durationSec);
    var p = state.progress[v.id];
    if (v.preview && !hasCategory(cat)) meta += SEP + t.previewMark;
    else if (resumable(v)) meta += SEP + fmt(t.stoppedAtShort, { time: clock(p.seconds) });
    else if (isDone(v)) meta += SEP + t.watchedMark;
    return meta;
  }

  /** Видео без плеера: закрыто (знаем заранее или сервер ответил 403), открыто на другом устройстве или недоступно. */
  function renderVideoBlocked(v, cat, kind) {
    pageState(kind, v, cat);
    document.body.classList.remove('cab-wide');
    var preview = firstPreview(cat);
    var ended = endedAt(cat);
    var box;
    if (kind === 'locked' && ended) {
      box = '<section class="cab-locked"><p class="cab-text">' + esc(fmt(t.accessEndedText, { date: dateLong(ended) })) + '</p>' +
        '<div class="cab-actions">' + buyButton(cat.slug, L(cat.title), cat.price, true) + '</div></section>';
    } else if (kind === 'locked') {
      // Своё превью этой тренировки, если оно есть, иначе общее
      preview = previewFor(cat, v) || preview;
      var text = fmt(t.lockedVideo, { title: L(cat.title) }) + (preview ? ' ' + previewText(cat, preview) : '');
      box = '<section class="cab-locked"><p class="cab-text">' + esc(text) + '</p>' +
        '<div class="cab-actions">' + buyButton(cat.slug, L(cat.title), cat.price) + (preview ? previewButton(preview) : '') + '</div></section>';
    } else if (kind === 'elsewhere') {
      box = '<section class="cab-panel"><p class="cab-text">' + esc(t.elsewhere) + '</p>' +
        '<div class="cab-actions"><button type="button" class="btn-primary" data-action="reload">' + esc(t.watchHere) + '</button></div></section>';
    } else {
      box = '<section class="cab-panel"><p class="cab-text">' + esc(kind === 'unavailable' ? t.unavailable : t.networkVideo) + '</p>' +
        '<div class="cab-actions"><button type="button" class="cab-secondary" data-action="reload">' + esc(t.reload) + '</button></div></section>';
    }
    app.innerHTML = back('#/c/' + cat.slug, L(cat.title)) +
      '<div class="cab-head">' +
        '<h1 class="cab-title cab-watch-title">' + esc(L(v.title)) + '</h1>' +
        equipmentLine(v, 'cab-watch-equip') +
        '<p class="cab-meta">' + esc(duration(v.durationSec)) + '</p>' +
      '</div>' +
      box +
      (L(v.description) ? '<p class="cab-video-desc">' + esc(L(v.description)) + '</p>' : '');
  }

  function renderUnknownVideo() {
    app.innerHTML = '<h1 class="cab-title">' + esc(t.notFoundTitle) + '</h1>' +
      '<p class="cab-text">' + esc(t.notFoundText) + '</p>' +
      '<div class="cab-actions"><a class="btn-primary" href="#/">' + esc(t.back) + '</a></div>';
  }

  /* ---------- водяной знак и полный экран ---------- */

  /**
   * Email зрителя поверх платного видео: полупрозрачный, раз в 15–25 секунд плавно переезжает.
   * left/top в процентах и такой же сдвиг transform держат надпись внутри кадра при любой ширине.
   */
  function startWatermark(box, email) {
    var mark = document.createElement('div');
    mark.className = 'cab-watermark';
    mark.setAttribute('aria-hidden', 'true');
    mark.textContent = email;
    box.appendChild(mark);
    var timer = null;
    function place() {
      var x = Math.round(Math.random() * 100);
      var y = Math.round(5 + Math.random() * 80);
      mark.style.left = x + '%';
      mark.style.top = y + '%';
      mark.style.transform = 'translate(-' + x + '%, -' + y + '%)';
    }
    function loop() {
      timer = setTimeout(function () {
        place();
        loop();
      }, 15000 + Math.random() * 10000);
    }
    place();
    loop();
    return function stop() {
      clearTimeout(timer);
      if (mark.parentNode) mark.parentNode.removeChild(mark);
    };
  }

  function fullscreenElement() {
    return document.fullscreenElement || document.webkitFullscreenElement || null;
  }

  function exitFullscreen() {
    var fn = document.exitFullscreen || document.webkitExitFullscreen;
    if (fn) {
      try {
        var p = fn.call(document);
        if (p && p.catch) p.catch(function () { /* ignore */ });
      } catch (e) { /* ignore */ }
    }
  }

  /** Своя кнопка «На весь экран» для контейнера плеера. Где Fullscreen API для элементов нет (iPhone), кнопки нет. */
  function setupFullscreen(box) {
    var wrap = document.getElementById('fs');
    var request = box.requestFullscreen || box.webkitRequestFullscreen;
    var enabled = document.fullscreenEnabled || document.webkitFullscreenEnabled;
    if (!wrap || !request || !enabled) return;
    var exit = document.createElement('button');
    exit.type = 'button';
    exit.className = 'cab-fs-exit';
    exit.setAttribute('data-action', 'fullscreen');
    exit.textContent = t.exitFullscreen;
    box.appendChild(exit);
    wrap.hidden = false;
  }

  function toggleFullscreen() {
    var box = document.getElementById('player');
    if (!box) return;
    if (fullscreenElement()) return exitFullscreen();
    var request = box.requestFullscreen || box.webkitRequestFullscreen;
    try {
      var p = request.call(box);
      if (p && p.catch) p.catch(function () { /* ignore */ });
    } catch (e) { /* ignore */ }
  }

  /* ---------- одно устройство на аккаунт ---------- */

  var HEARTBEAT_MS = 30000;

  /**
   * Платное видео смотрят на одном устройстве аккаунта. Раз в 30 секунд спрашиваем сервер,
   * не открыли ли видео на другом; если открыли, onTaken убирает плеер. Сбой сети плеер не трогает:
   * под видео появляется строка «Нет связи с сервером…» (connectionNote).
   */
  function startDeviceGuard(videoId, onTaken) {
    var timer = setInterval(function () {
      api('/api/videos/' + encodeURIComponent(videoId) + '/heartbeat', {}).then(function (res) {
        if (!timer) return;
        if (res.status === 401) return toLogin();
        connectionNote(res);
        if (res.ok && res.data.active === false) onTaken();
      }).catch(function () { /* сбой проверки не должен ронять страницу */ });
    }, HEARTBEAT_MS);
    return function stop() {
      clearInterval(timer);
      timer = null;
    };
  }

  /** На странице тренировки: «Сначала разминка» со ссылкой на неё (если у программы есть разминка и она открыта). */
  function warmupNote(v, cat) {
    var w = warmupVideo(cat);
    if (!w || v.warmup || v.intro || v.preview || !hasCategory(cat)) return '';
    return '<p class="cab-text cab-warmup-note">' + esc(t.warmupFirst) + ' <a class="cab-inline-link" href="#/v/' + esc(w.id) + '">' +
      esc(L(w.title) + ', ' + duration(w.durationSec)) + '</a></p>';
  }

  /**
   * Под бесплатным видео: первая по порядку каталога программа, которую можно купить и которой у неё ещё нет,
   * с кнопкой «Купить» (окно покупки открывает buy.js) и ссылкой на программу. Всё куплено или продавать нечего: пусто.
   */
  /** «10 января» из «2027-01-10» (plus дней); день календарный, часовой пояс зрительницы на него не влияет. */
  function dayMonth(date, plus) {
    var p = date.split('-');
    var d = new Date(Date.UTC(Number(p[0]), Number(p[1]) - 1, Number(p[2]) + (plus || 0), 12));
    return d.toLocaleDateString(t.dateLocale, { day: 'numeric', month: 'long', timeZone: 'UTC' });
  }

  /**
   * Объявленное повышение цены (priceRise в /api/catalog): зачёркнутая цена после срока, цена сейчас и срок,
   * «€89 €69 до 10 января». Зачёркнута цена, которая будет: подсказка «с 11 января €89». Без повышения строки нет.
   */
  function offerPrice(p) {
    var rise = p.priceRise;
    if (!rise || !rise.until || !rise.price) return '';
    return '<p class="cab-offer-price"><s title="' + esc(fmt(t.offerFrom, { date: dayMonth(rise.until, 1), price: price(rise.price) })) + '">' +
      esc(price(rise.price)) + '</s> ' + esc(fmt(t.offerUntil, { price: price(p.price), date: dayMonth(rise.until), next: price(rise.price) })) + '</p>';
  }

  /** Срок доступа программы в блоке под бесплатным видео: « · доступ 2 месяца» (до окна оплаты его не было видно). */
  function offerAccess(p) {
    if (p.accessUntil) return SEP + fmt(t.accessUntilShort, { date: dayMonth(p.accessUntil) });
    if (p.accessMonths) return SEP + fmt(t.offerAccess, { n: p.accessMonths, unit: plural(p.accessMonths, t.monthForms) });
    if (p.accessDays) return SEP + fmt(t.offerAccess, { n: p.accessDays, unit: plural(p.accessDays, t.dayForms) });
    return '';
  }

  function programOffer(v, cat) {
    if (!cat.free || v.preview) return '';
    var p = state.catalog.categories.find(function (c) {
      return !c.free && c.price && !isSoon(c) && !hasCategory(c);
    });
    if (!p) return '';
    return '<section class="cab-panel cab-offer">' +
      '<p class="cab-text">' + esc(fmt(t.offerText, { title: L(p.title), meta: countMeta(p) + offerAccess(p) })) + '</p>' +
      // что понадобится: до оплаты (под бесплатной тренировкой «можно без веса» об инвентаре программы не было ни слова)
      (L(p.equipment) ? '<p class="cab-text cab-offer-needs">' + esc(fmt(t.offerNeeds, { equipment: L(p.equipment) })) + '</p>' : '') +
      offerPrice(p) +
      '<div class="cab-actions">' + buyButton(p.slug, L(p.title), p.price, !!endedAt(p)) +
        '<a class="cab-secondary" href="#/c/' + esc(p.slug) + '">' + esc(t.offerAbout) + '</a></div>' +
      '</section>';
  }

  function renderVideo(id) {
    var found = findVideo(id);
    // Видео ещё не загружено (ready: false): как будто его нет, сервер ответит 404
    if (!found || found.video.ready === false) return renderUnknownVideo();
    var v = found.video;
    var cat = found.category;
    var paid = isPaidVideo(v, cat);

    // Доступ решает сервер; если и так ясно, что закрыто, плеер не рисуем и API не зовём.
    if (!canWatch(v, cat)) return renderVideoBlocked(v, cat, 'locked');

    document.body.classList.add('cab-wide');
    app.innerHTML =
      back('#/c/' + cat.slug, L(cat.title)) +
      '<div class="cab-watch' + (isWide(v, cat) ? ' cab-watch--wide' : '') + '">' +
        // Горизонтальное видео (landscape у видео или у программы в каталоге): плеер 16:9
        '<div class="cab-player' + (isWide(v, cat) ? ' cab-player--wide' : '') + '" id="player"><p class="cab-player-msg" role="status">' + esc(t.loadingVideo) + '</p></div>' +
        '<div class="cab-watch-info">' +
          '<h1 class="cab-title cab-watch-title">' + esc(L(v.title)) + '</h1>' +
          equipmentLine(v, 'cab-watch-equip') +
          '<p class="cab-meta">' + esc(videoMeta(v, cat)) + '</p>' +
          // Пусто и скрыто, пока сохранение прогресса и проверка устройства получают ответ (connectionNote)
          '<p class="cab-notice" id="conn" role="status" hidden></p>' +
          (L(v.description) ? '<p class="cab-video-desc">' + esc(L(v.description)) + '</p>' : '') +
          warmupNote(v, cat) +
          (v.preview && v.previewOf && !hasCategory(cat) && !isSoon(cat) && !endedAt(cat)
            ? '<p class="cab-text cab-watch-note">' + esc(lockedText(cat)) + '</p>'
            : '') +
          (paid && WATERMARK ? '<div class="cab-actions cab-fs-actions" id="fs" hidden><button type="button" class="cab-secondary" data-action="fullscreen">' + esc(t.fullscreen) + '</button></div>' : '') +
          '<div class="cab-actions" id="after">' + afterLink(v, cat) + '</div>' +
          programOffer(v, cat) +
        '</div>' +
      '</div>';

    var box = document.getElementById('player');
    api('/api/videos/' + encodeURIComponent(id) + '/playback').then(function (res) {
      if (!box.isConnected) return;
      if (res.status === 401) return toLogin();
      if (!res.ok) {
        var err = res.data && res.data.error;
        if (err === 'not_found') renderUnknownVideo();
        else renderVideoBlocked(v, cat, res.status === 403 || err === 'forbidden' ? 'locked' : err === 'video_unavailable' ? 'unavailable' : 'network');
        focusHeading();
        return;
      }
      var url = res.data.url;
      var params = [];
      // Продолжить с места остановки, если видео не досмотрено.
      if (resumable(v)) params.push('startTime=' + state.progress[v.id].seconds + 's');
      // Обложка тренировки как постер плеера (полная, 1080)
      if (v.cover) params.push('poster=' + encodeURIComponent(location.origin + v.cover));
      // Английский кабинет: английские субтитры включены сразу, если они есть у видео (видео на русском)
      if (locale === 'en' && v.captions && v.captions.indexOf('en') !== -1) params.push('defaultTextTrack=en');
      if (params.length) url += (url.indexOf('?') === -1 ? '?' : '&') + params.join('&');
      var iframe = document.createElement('iframe');
      iframe.src = url;
      iframe.title = L(v.title);
      // Платное видео: без встроенного полноэкранного режима плеера, иначе водяной знак пропадёт.
      // Вместо него своя кнопка разворачивает контейнер вместе со знаком.
      var marked = paid && WATERMARK;
      iframe.allow = 'accelerometer; gyroscope; autoplay; encrypted-media; picture-in-picture' + (marked ? '' : '; fullscreen');
      iframe.allowFullscreen = !marked;
      box.innerHTML = '';
      box.appendChild(iframe);
      var stopMark = marked && state.user ? startWatermark(box, state.user.email) : null;
      if (marked) setupFullscreen(box);
      var stopProgress = state.user
        ? attachProgress(iframe, v, function () {
          // Досмотрела последнее: «К программе» меняется на «Ко всем программам».
          var after = document.getElementById('after');
          if (after) after.innerHTML = afterLink(v, cat);
        })
        : null;
      var stopGuard = paid && state.user
        ? startDeviceGuard(v.id, function () {
          if (player) {
            player.cleanup();
            player = null;
          }
          renderVideoBlocked(v, cat, 'elsewhere');
          takenElsewhere = true;
          focusHeading();
        })
        : null;
      player = {
        cleanup: function () {
          if (stopGuard) stopGuard();
          if (stopProgress) stopProgress();
          if (stopMark) stopMark();
          if (fullscreenElement() === box) exitFullscreen();
        }
      };
    }).catch(function () {
      // api() не отклоняется; сюда попадает только сбой в самом обработчике. Показываем то же, что при сбое сети.
      try {
        if (!box.isConnected) return;
        renderVideoBlocked(v, cat, 'network');
        focusHeading();
      } catch (e) { /* ignore */ }
    });
  }

  /* ---------- профиль ---------- */

  function renderProfile() {
    var titles = {};
    state.catalog.categories.forEach(function (c) { titles[c.slug] = L(c.title); });
    var items = state.entitlements.map(function (e) {
      var name = e.scope === 'all' ? t.allPrograms : (titles[e.scope] || e.scope);
      var until = e.expiresAt ? fmt(t.until, { date: date(e.expiresAt) }) : t.forever;
      return '<li><span class="cab-list-value">' + esc(name) + '</span><span class="cab-list-note">' + esc(until) + '</span></li>';
    }).concat(state.expired.map(function (e) {
      return '<li><span class="cab-list-value">' + esc(titles[e.scope] || e.scope) + '</span><span class="cab-list-note">' +
        esc(fmt(t.endedShort, { date: date(e.expiresAt) })) + '</span></li>';
    }));
    // Бесплатного урока пока нет (нет видео): не зовём к нему
    var free = state.catalog.categories.find(function (c) { return c.free && !isSoon(c); });

    var purchases = items.length
      ? '<ul class="cab-list">' + items.join('') + '</ul>'
      // Купленный подарок доступа покупательнице не даёт: такие заказы не делают её «бывшей покупательницей»
      : (state.orders || []).some(function (o) { return !o.gift; })
        ? '<p class="cab-text">' + esc(t.noAccess) + '</p>'
        : '<p class="cab-text">' + esc(free ? t.noPurchasesFree : t.noPurchases) + '</p>' +
        (free ? '<div class="cab-actions cab-empty-actions"><a class="cab-secondary" href="#/c/' + esc(free.slug) + '">' + esc(L(free.title)) + '</a></div>' : '');

    var orders = (state.orders || []).filter(function (o) { return o.status !== 'refunded'; }).map(function (o) {
      var note = price({ amount: o.amount, currency: o.currency }) + SEP + date(o.createdAt) +
        (o.gift && o.gift.status === 'redeemed' ? SEP + t.giftRedeemed : '');
      var link = SEP + '<a class="cab-inline-link" href="#/receipt/' + esc(o.id) + '">' + esc(t.receipt) + '</a>';
      // Подарок: ссылка на страницу сертификата с кодом (её можно переслать или распечатать)
      if (o.gift && o.gift.token) {
        link += SEP + '<a class="cab-inline-link" href="' + esc(BASE + '/gift/certificate/?t=' + encodeURIComponent(o.gift.token)) + '">' + esc(t.giftCertificate) + '</a>';
      }
      return '<li><span class="cab-list-value">' + esc(orderName(o)) + '</span><span class="cab-list-note">' + esc(note) + link + '</span></li>';
    });

    app.innerHTML =
      '<h1 class="cab-title">' + esc(t.profileTitle) + '</h1>' +
      '<ul class="cab-list"><li><span class="cab-list-label">' + esc(t.email) + '</span>' +
        '<span class="cab-list-value">' + esc(state.user.email) + '</span></li>' + consentRow() + '</ul>' +
      '<h2 class="cab-section-title">' + esc(t.purchases) + '</h2>' +
      purchases +
      (orders.length ? '<h2 class="cab-section-title">' + esc(t.orders) + '</h2><ul class="cab-list">' + orders.join('') + '</ul>' : '') +
      '<div class="cab-actions">' +
        '<a class="btn-primary" href="' + esc(telegram(t.writeLilyText)) + '" target="_blank" rel="noopener">' + esc(t.writeLily) + '</a>' +
      '</div>' +
      '<div class="cab-logout"><button type="button" class="cab-link" data-action="logout">' + esc(t.logout) + '</button></div>' +
      '<p class="cab-text cab-logout-error" id="logout-error" role="alert" hidden></p>';
  }

  /**
   * Галочка «Письма от Лили» (с 06.12.2026): согласие на письма после бесплатного урока и новости программ.
   * Служебные письма купившим (с чего начать, новая тренировка, доступ заканчивается) от неё не зависят, их выключает
   * только отписка из письма. Ответ сервера без marketingConsent (до 06.12.2026): строки нет.
   * Отписалась по ссылке из письма (user.unsubscribed): подпись говорит, что отписана от всех писем и что галочка
   * их вернёт; поставила галочку, сервер отписку снял, подпись снова обычная.
   */
  function consentRow() {
    if (!state.user || typeof state.user.marketingConsent !== 'boolean') return '';
    return '<li class="cab-consent-row">' +
      '<label class="cab-consent"><input type="checkbox" id="consent" data-consent aria-describedby="consent-note"' +
        (state.user.marketingConsent ? ' checked' : '') + '><span>' + esc(t.consentLabel) + '</span></label>' +
      '<span class="cab-list-note cab-consent-note" id="consent-note">' + esc(state.user.unsubscribed ? t.consentNoteOff : t.consentNote) + '</span>' +
      '<span class="cab-list-note cab-consent-note" id="consent-error" role="alert" hidden></span>' +
    '</li>';
  }

  /** Сохраняет галочку: POST /api/consent. Не сохранилось: галочка возвращается, под ней строка об ошибке. */
  function saveConsent(box) {
    var wanted = box.checked;
    var note = document.getElementById('consent-error');
    if (note) note.hidden = true;
    consentSaving = true;
    box.setAttribute('aria-busy', 'true');
    api('/api/consent', { consent: wanted }).then(function (res) {
      consentSaving = false;
      box.removeAttribute('aria-busy');
      if (res.status === 401) return toLogin();
      if (res.ok && typeof res.data.marketingConsent === 'boolean') {
        state.user.marketingConsent = res.data.marketingConsent;
        box.checked = res.data.marketingConsent;
        // Сохранённая галочка значит, что отписки больше нет: включение её снимает, а снять галочку можно только с включённой
        state.user.unsubscribed = false;
        var about = document.getElementById('consent-note');
        if (about) about.textContent = t.consentNote;
        return;
      }
      box.checked = !wanted;
      if (note) {
        note.textContent = t.consentFailed;
        note.hidden = false;
      }
    });
  }

  /* ---------- чек ---------- */

  /** Название покупки: из заказа (сервер помнит и снятые с сайта программы), иначе из каталога. */
  function orderName(o) {
    var name;
    if (o.title) name = L(o.title);
    else if (o.scope === 'all') name = t.allPrograms;
    else {
      var cat = findCategory(o.scope);
      name = cat ? L(cat.title) : o.scope;
    }
    return o.gift ? fmt(t.giftOrder, { title: name }) : name;
  }

  /**
   * Свой чек вместо страницы Stripe: там реквизиты общего аккаунта и чужая вёрстка.
   * Это подтверждение оплаты, не налоговый документ. Возвращённые заказы не показываем.
   */
  function renderReceipt(id) {
    var o = (state.orders || []).find(function (x) { return x.id === id && x.status !== 'refunded'; });
    if (!o) {
      app.innerHTML = back('#/profile', t.profileTitle) +
        '<h1 class="cab-title">' + esc(t.receiptMissingTitle) + '</h1>' +
        '<p class="cab-text">' + esc(t.receiptMissingText) + '</p>';
      return;
    }
    var sum = price({ amount: o.amount, currency: o.currency });
    var paid = new Date(o.createdAt * 1000).toLocaleDateString(t.dateLocale, { day: 'numeric', month: 'long', year: 'numeric' });
    document.title = t.receipt + ' ' + o.number + ' · Lily';
    app.innerHTML = back('#/profile', t.profileTitle) +
      '<article class="cab-receipt">' +
        '<p class="cab-receipt-brand" aria-hidden="true">LILY</p>' +
        '<h1 class="cab-title cab-receipt-title">' + esc(t.receipt) + '</h1>' +
        '<p class="cab-receipt-meta">' + esc(fmt(t.receiptNo, { number: o.number }) + SEP + paid) + '</p>' +
        '<dl class="cab-receipt-lines">' +
          '<div class="cab-receipt-line"><dt>' + esc(orderName(o)) + '</dt><dd>' + esc(sum) + '</dd></div>' +
          '<div class="cab-receipt-line cab-receipt-total"><dt>' + esc(t.receiptTotal) + '</dt><dd>' + esc(sum) + '</dd></div>' +
        '</dl>' +
        '<p class="cab-receipt-note">' + esc(fmt(t.receiptBuyer, { email: state.user.email })) + '</p>' +
        '<p class="cab-receipt-note">' + esc(t.receiptSeller) + '</p>' +
        '<p class="cab-receipt-note cab-receipt-help">' + esc(t.receiptHelp) + ' <a class="cab-inline-link" href="' +
          esc(telegram(fmt(t.receiptHelpText, { number: o.number }))) + '" target="_blank" rel="noopener">' + esc(t.receiptHelpLink) + '</a></p>' +
      '</article>' +
      '<div class="cab-actions cab-receipt-actions">' +
        '<button type="button" class="cab-secondary" data-action="print">' + esc(t.receiptPrint) + '</button>' +
      '</div>';
  }

  /**
   * Первая загрузка не удалась (нет ответа /api/me или /api/catalog, либо ответ не разобрать): вместо «Загружаем кабинет…»
   * короткая строка, кнопка перезагрузки и ссылка на Лилю в Telegram.
   */
  function renderLoadError() {
    app.innerHTML = '<h1 class="cab-title">' + esc(t.networkTitle) + '</h1>' +
      '<p class="cab-text">' + esc(t.network) + '</p>' +
      '<div class="cab-actions"><button type="button" class="cab-secondary" data-action="reload">' + esc(t.reload) + '</button></div>' +
      '<p class="cab-text cab-load-help">' + esc(t.loadHelp) + ' <a class="cab-inline-link" href="' + esc(telegram(t.loadHelpText)) +
        '" target="_blank" rel="noopener">' + esc(t.receiptHelpLink) + '</a></p>';
  }

  /* ---------- версия скрипта ---------- */

  /** Строка над содержимым «Вышло обновление кабинета. Обнови страницу.» с кнопкой. Стоит вне #app: смена экрана её не стирает. */
  function showUpdateNotice() {
    if (document.getElementById('update') || !app.parentNode) return;
    var box = document.createElement('div');
    box.className = 'cab-update';
    box.id = 'update';
    box.setAttribute('role', 'status');
    box.innerHTML = '<p class="cab-notice">' + esc(t.updateNotice) +
      ' <button type="button" class="cab-inline-link">' + esc(t.reload) + '</button></p>';
    box.querySelector('button').addEventListener('click', function () { location.reload(); });
    app.parentNode.insertBefore(box, app);
  }

  /**
   * Сервер ждёт скрипт новее этого (client в /api/catalog больше VERSION): вкладка открыта со старым account.js.
   * Один раз перезагружаем страницу; отметка в sessionStorage хранит версию, которую ждал сервер. Если после перезагрузки
   * скрипт всё ещё старый (страница из кеша) или перезагружать нельзя (mayReload = false: на экране плеер; отметку
   * не записать), показываем строку про обновление и работаем дальше. В ответе нет client: ничего не делаем.
   * Возвращает true, если страница перезагружается и рисовать её незачем.
   */
  function staleScript(client, mayReload) {
    if (typeof client !== 'number' || !(client > VERSION)) return false;
    var mark = String(client);
    if (mayReload) {
      try {
        if (sessionStorage.getItem(RELOAD_KEY) !== mark) {
          sessionStorage.setItem(RELOAD_KEY, mark);
          // Перезагружаем, только если отметка записалась: без неё страница перезагружалась бы по кругу
          if (sessionStorage.getItem(RELOAD_KEY) === mark) {
            // Подтверждение оплаты ещё не показано: возвращаем ?paid в адрес, чтобы оно пережило перезагрузку
            if (paidScope) {
              try {
                history.replaceState(null, '', location.pathname + '?paid=' + encodeURIComponent(paidScope) + location.hash);
              } catch (e) { /* ignore */ }
            }
            location.reload();
            return true;
          }
        }
      } catch (e) { /* sessionStorage недоступен: обходимся строкой */ }
    }
    showUpdateNotice();
    return false;
  }

  /* ---------- router ---------- */

  function syncTitle() {
    var h1 = app.querySelector('h1');
    if (h1) document.title = h1.textContent + ' · Lily';
    return h1;
  }

  function focusHeading() {
    var h1 = syncTitle();
    if (!h1) return;
    h1.tabIndex = -1;
    h1.focus({ preventScroll: true });
  }

  /** Рисует экран по адресу (hash). Плеер прежнего экрана снимается. */
  function render() {
    if (player) {
      player.cleanup();
      player = null;
    }
    takenElsewhere = false;
    document.body.classList.remove('cab-wide');
    var h = location.hash.replace(/^#/, '') || '/';
    var m;
    var nav = 'programs';
    if ((m = h.match(/^\/c\/([\w-]+)$/))) renderCategory(m[1]);
    else if ((m = h.match(/^\/v\/([\w-]+)$/))) renderVideo(m[1]);
    else if (h === '/profile') { renderProfile(); nav = 'profile'; }
    else if ((m = h.match(/^\/receipt\/([\w-]+)$/))) { renderReceipt(m[1]); nav = 'profile'; }
    else renderPrograms();

    document.querySelectorAll('[data-nav]').forEach(function (a) {
      if (a.getAttribute('data-nav') === nav) a.setAttribute('aria-current', 'page');
      else a.removeAttribute('aria-current');
    });
  }

  /** Переход на другой экран: рисуем, поднимаем страницу к началу, фокус на заголовок. */
  function route() {
    render();
    window.scrollTo(0, 0);
    focusHeading();
  }

  app.addEventListener('click', function (e) {
    // Галочка писем ещё сохраняется: второе нажатие не переключает её
    if (consentSaving && e.target.closest('[data-consent]')) {
      e.preventDefault();
      return;
    }
    var el = e.target.closest('[data-action]');
    if (!el) return;
    var action = el.getAttribute('data-action');
    if (action === 'reload') location.reload();
    if (action === 'print') window.print();
    if (action === 'fullscreen') toggleFullscreen();
    if (action === 'logout') {
      el.disabled = true;
      api('/api/auth/logout', {}).then(function (res) {
        // Сервер не ответил: сессия осталась. Остаёмся в кабинете и даём попробовать ещё раз.
        if (noAnswer(res)) {
          el.disabled = false;
          var note = document.getElementById('logout-error');
          if (note) {
            note.textContent = t.logoutFailed;
            note.hidden = false;
          }
          return;
        }
        location.replace(BASE + '/login/');
      }).catch(function () { el.disabled = false; });
    }
  });

  app.addEventListener('change', function (e) {
    var box = e.target.closest ? e.target.closest('[data-consent]') : null;
    if (box) saveConsent(box);
  });

  /* ---------- данные: первая загрузка и тихое обновление ---------- */

  /** Кладёт ответы /api/me и /api/catalog в state; catalog уже разобран readCatalog. */
  function applyData(me, rawCatalog, catalog) {
    state.user = me.user;
    state.entitlements = me.entitlements || [];
    state.expired = me.expired || [];
    state.orders = me.orders || [];
    state.catalog = catalog;
    catalogRaw = JSON.stringify(rawCatalog);
    loadedAt = Date.now();
  }

  /** Всё, от чего зависит экран: права, истёкшие права, покупки и каталог. Изменилась строка = экран пора перерисовать. */
  function fingerprint() {
    return JSON.stringify([state.entitlements, state.expired, state.orders]) + catalogRaw;
  }

  /** Экран, который тихое обновление не перерисовывает: плеер (играет или загружается) и «открыто на другом устройстве». */
  function keepScreen() {
    return !!document.getElementById('player') || takenElsewhere;
  }

  /**
   * Вкладка вернулась на экран (или страница восстановлена из кеша переходов): если с последней удачной загрузки
   * прошло больше минуты, тихо перечитываем /api/me и /api/catalog. Так доступ, выданный вручную в админке, виден без перезагрузки.
   * Экран перерисовывается, только если что-то изменилось; плеер на экране не трогаем, обновляем одни данные.
   * Сбой молчит: экран остаётся как был, следующая попытка при следующем возвращении.
   */
  function refresh() {
    if (refreshing || !loadedAt || Date.now() - loadedAt <= REFRESH_AFTER_MS) return;
    refreshing = true;
    Promise.all([api('/api/me'), api('/api/catalog')]).then(function (r) {
      refreshing = false;
      var me = r[0];
      var cat = r[1];
      var catalog = cat.ok ? readCatalog(cat.data) : null;
      if (!me.ok || !catalog) return;
      var keep = keepScreen();
      if (!me.data.user) {
        // Сессия закончилась. Плеер на экране не трогаем: ко входу отправит следующий запрос к серверу.
        if (!keep) toLogin();
        return;
      }
      var before = fingerprint();
      applyData(me.data, cat.data, catalog);
      if (staleScript(cat.data.client, !keep)) return;
      if (keep || fingerprint() === before) return;
      var focused = app.contains(document.activeElement);
      render();
      if (focused) focusHeading();
      else syncTitle();
    }).catch(function () { refreshing = false; });
  }

  Promise.all([api('/api/me'), api('/api/catalog'), api('/api/progress')]).then(function (r) {
    var me = r[0];
    var cat = r[1];
    var prog = r[2];
    if (me.ok && !me.data.user) return toLogin();
    var catalog = cat.ok ? readCatalog(cat.data) : null;
    if (!me.ok || !catalog) {
      renderLoadError();
      focusHeading();
      return;
    }
    // Скрипт старее, чем ждёт сервер: страница перезагружается, рисовать её незачем
    if (staleScript(cat.data.client, true)) return;
    applyData(me.data, cat.data, catalog);
    (prog.ok && Array.isArray(prog.data.progress) ? prog.data.progress : []).forEach(function (p) {
      state.progress[p.videoId] = p;
      state.recent.push(p.videoId);
    });
    window.addEventListener('hashchange', route);
    document.addEventListener('visibilitychange', function () {
      if (document.visibilityState === 'visible') refresh();
    });
    window.addEventListener('pageshow', function (e) {
      if (e.persisted) refresh();
    });
    route();
  }).catch(function () {
    // Ответы пришли, но экран не нарисовался: честная ошибка лучше вечной «Загружаем кабинет…»
    try {
      renderLoadError();
      focusHeading();
    } catch (e) { /* ignore */ }
  });
})();
