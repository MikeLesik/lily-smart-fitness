// Админка src/js/admin.js в браузерной среде (вид с 05.12.2026): сводка сверху, блок «Вопросы с сайта» (то, что передали Лиле
// из окна «Задать вопрос»), люди, третья галочка «Вопросы» у получателей в Telegram, раздел «Письма» (с 06.12.2026).
// Сервер подменён; сами маршруты проверяют tests/chat.test.ts, tests/admin-summary.test.ts и tests/admin-emails.test.ts.
import { describe, expect, it, vi } from 'vitest';
import { $, $$, click, doc, FakeServer, flush, read, setup, text, win } from './harness';

setup();

const SCRIPT = read('src/js/admin.js');
const PAGE = read('src/admin/index.html');

const CATALOG = {
  client: 21,
  categories: [
    {
      slug: 'glutes',
      title: { ru: 'Круглые ягодицы', en: 'Round glutes' },
      free: false,
      videos: [
        { id: 'glutes-01', title: { ru: 'Тренировка 1', en: 'Workout 1' } },
        { id: 'glutes-02', title: { ru: 'Тренировка 2', en: 'Workout 2' } },
      ],
    },
  ],
  bundles: [],
};

const QUESTIONS = [
  {
    id: 'q1',
    contact: 'anna_fit',
    kind: 'telegram',
    message: 'Хочу сопровождение.\nЦель: спина.',
    page: 'program',
    slug: 'glutes',
    locale: 'ru',
    status: 'new',
    notified: true,
    createdAt: 1796400000,
    userEmail: null,
  },
  {
    id: 'q2',
    contact: 'kate@example.com',
    kind: 'email',
    message: '<b>Не приходит код</b>',
    page: 'account',
    slug: null,
    locale: 'en',
    status: 'done',
    notified: false,
    createdAt: 1796300000,
    userEmail: 'kate@example.com',
  },
];

const TELEGRAM = {
  configured: true,
  bot: { username: 'lily_coach_bot', name: 'Lily' },
  chats: [{ chatId: '111', title: 'Лиля', purchases: true, alerts: false, questions: true, chat: true }],
  candidates: [],
};

const SUMMARY = {
  sales: {
    today: { count: 0, sum: 0 },
    week: { count: 2, sum: 13800 },
    month: { count: 3, sum: 20700 },
    total: { count: 20, sum: 138000 },
  },
  refunds: 1,
  users: { total: 40, week: 5 },
  leads: { total: 12, week: 3 },
  questions: { waiting: 1 },
  recent: [
    { email: 'olga@example.com', items: ['glutes'], amount: 6900, currency: 'eur', status: 'paid', createdAt: 1796400000 },
    { email: 'nina@example.com', items: ['glutes'], amount: 6950, currency: 'eur', status: 'refunded', createdAt: 1796300000 },
  ],
};

/** Как отдаёт functions/api/admin/analytics.ts: 30 дней, последний = сегодня, продажа в предпоследний день. */
function analytics(days = 30, withPosthog = true) {
  const daily = Array.from({ length: days }, (_, i) => ({
    day: new Date(Date.UTC(2026, 10, 6 + i)).toISOString().slice(0, 10),
    visitors: withPosthog ? (i === days - 1 ? 17 : i) : null,
    sales: i === days - 2 ? 1 : 0,
    sum: i === days - 2 ? 6900 : 0,
  }));
  const base = { configured: withPosthog, days, from: daily[0].day, sales: { count: 1, sum: 6900 }, daily };
  if (!withPosthog) return base;
  return {
    ...base,
    visitors: { total: 50, previous: 40 },
    funnel: { visitors: 50, program: 19, preview: 7, buy: 6, checkout: 4, bought: 1 },
    sources: [
      { source: 'instagram', visitors: 30, program: 12, preview: 6, buy: 5, checkout: 3, bought: 1 },
      { source: 'direct', visitors: 15, program: 5, preview: 1, buy: 1, checkout: 1, bought: 0 },
      { source: 'l.facebook.com', visitors: 5, program: 2, preview: 0, buy: 0, checkout: 0, bought: 0 },
      { source: 'meta_ads', visitors: 4, program: 3, preview: 1, buy: 0, checkout: 0, bought: 0 },
    ],
    countries: [
      { country: 'ES', visitors: 28, program: 11, preview: 4, buy: 4, checkout: 2, bought: 1 },
      { country: 'DE', visitors: 14, program: 6, preview: 3, buy: 2, checkout: 2, bought: 0 },
      { country: '', visitors: 8, program: 2, preview: 0, buy: 0, checkout: 0, bought: 0 },
    ],
    chat: { opens: 9, people: 7, messages: 12, leads: 2 },
  };
}

const NO_UTM = { utm_source: null, utm_medium: null, utm_campaign: null };

/** Как отдаёт functions/api/admin/emails.ts (два письма из семи). */
const EMAILS = {
  state: 'off',
  consent: 3,
  unsubscribed: 1,
  sentToday: 0,
  dayLimit: 50,
  letters: [
    {
      key: 'lead-1',
      kind: 'marketing',
      subject: { ru: 'Твой бесплатный урок ждёт в кабинете', en: 'Your free lesson is waiting in your account' },
      sent: 4,
      lastSentAt: Date.UTC(2026, 11, 5, 12) / 1000,
    },
    {
      key: 'start-nudge',
      kind: 'service',
      subject: { ru: 'С чего начать программу «Круглые ягодицы»', en: 'Where to start with “Round glutes”' },
      sent: 0,
      lastSentAt: null,
    },
  ],
};

/** Как отдаёт functions/api/admin/users.ts. */
const USERS = [
  {
    id: 'u1',
    email: 'olga@example.com',
    locale: 'ru',
    createdAt: 1796300000,
    marketingConsent: false,
    utm: { utm_source: 'instagram', utm_medium: null, utm_campaign: null },
    entitlements: [{ id: 'e1', scope: 'glutes', source: 'stripe', status: 'active', expiresAt: null, createdAt: 1796400000 }],
    orders: [{ scope: 'glutes', amount: 6900, currency: 'eur', status: 'paid', receiptUrl: null, createdAt: 1796400000 }],
  },
  { id: 'u2', email: 'guest@example.com', locale: 'en', createdAt: 1796200000, marketingConsent: false, utm: NO_UTM, entitlements: [], orders: [] },
];

/** Текст плитки сводки: подпись, число и строка под ним через пробел. */
function tile(el: ReturnType<typeof $>): string {
  return Array.from(el?.children ?? []).map((c) => text(c)).join(' ');
}

function server(questions: unknown[] = QUESTIONS, users: unknown[] = []): FakeServer {
  return new FakeServer()
    .on('GET /api/admin/users?limit=200', { body: { users } })
    .on('GET /api/admin/summary', { body: SUMMARY })
    .on('GET /api/admin/analytics?days=30', { body: analytics(30) })
    .on('GET /api/admin/analytics?days=7', { body: analytics(7) })
    .on('GET /api/catalog', { body: CATALOG })
    .on('GET /api/admin/telegram', { body: TELEGRAM })
    .on('POST /api/admin/telegram', { body: { ok: true } })
    .on('GET /api/admin/questions', { body: { questions } })
    .on('POST /api/admin/questions', { body: { ok: true } })
    .on('GET /api/admin/waitlist', { body: { programs: [] } })
    .on('GET /api/admin/emails', { body: EMAILS })
    .on('GET /api/admin/emails?queue=7', { body: { queue: [] } })
    .on('GET /api/admin/today', { body: NOTHING_TODAY })
    .on('GET /api/admin/ads?days=7', { body: ADS_OFF });
}

/** Как отдаёт functions/api/admin/today.ts, когда писать некому. */
const NOTHING_TODAY = { unpaid: [], notStarted: [], ending: [], bounced: [], questions: 0 };
/** Как отдаёт functions/api/admin/ads.ts без ключа Meta и без людей с рекламы. */
const ADS_OFF = {
  configured: false,
  days: 7,
  since: '2026-12-20',
  until: '2026-12-26',
  totals: { spend: 0, impressions: 0, clicks: 0, leads: 0, checkouts: 0, purchases: 0, revenue: 0 },
  campaigns: [],
  other: [],
};

const DAY = 86400;
const nowSec = () => Math.floor(Date.now() / 1000);

function fill(selector: string, value: string): void {
  const el = $(selector) as unknown as { value: string } | null;
  if (!el) throw new Error('Нет поля ' + selector);
  el.value = value;
}

async function submit(selector: string): Promise<void> {
  const form = $(selector);
  if (!form) throw new Error('Нет формы ' + selector);
  form.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
  await flush();
}

const posted = (s: FakeServer, path: string) => s.calls.filter((c) => c.method === 'POST' && c.path === path).map((c) => c.body);

/** Тело страницы админки без её тегов script и запуск admin.js. */
async function boot(s: FakeServer): Promise<void> {
  win.history.replaceState(null, '', '/admin/');
  doc.documentElement.setAttribute('lang', 'ru');
  const from = PAGE.indexOf('<header');
  const to = PAGE.indexOf('<script', from);
  doc.body.innerHTML = PAGE.slice(from, to);
  vi.stubGlobal('fetch', s.fetch);
  new Function(SCRIPT)();
  await flush();
}

describe('админка: сводка и разделы', () => {
  it('разделы по порядку и навигация к ним', async () => {
    await boot(server());
    expect($$('.adm-card').map((c) => c.id)).toEqual(['today', 'summary', 'analytics', 'ads', 'questions', 'people', 'grant', 'telegram', 'emails', 'waitlist', 'export']);
    expect($$('.adm-nav a').map((a) => a.getAttribute('href'))).toEqual([
      '#today',
      '#summary',
      '#analytics',
      '#ads',
      '#questions',
      '#people',
      '#grant',
      '#telegram',
      '#emails',
      '#waitlist',
      '#export',
    ]);
    expect(text($('.adm-nav a[href="#emails"]'))).toBe('Письма');
  });

  it('сводка: продажи суммой в евро, как на сайте, вопросы ссылкой на раздел, последние покупки с возвратом', async () => {
    await boot(server());
    const tiles = $$('#summary .adm-stat').map(tile);
    expect(tiles[0]).toBe('Продажи сегодня 0 продаж нет');
    expect(tiles[1]).toBe('За 7 дней 2 €138');
    expect(tiles[3]).toMatch(/^Всего 20 €1\s380 · возвратов 1$/);
    const q = $('#summary a.adm-stat');
    expect(q?.getAttribute('href')).toBe('#questions');
    expect(tile(q)).toBe('Вопросы ждут ответа 1 открыть');
    expect(tiles[5]).toBe('Новые люди за 7 дней 5 всего 40');

    const rows = $$('#summary .adm-row');
    expect(rows).toHaveLength(2);
    expect(text(rows[0])).toContain('Круглые ягодицы');
    expect(text(rows[0])).toContain('€69');
    expect(rows[1].className).toContain('adm-row--off');
    expect(text(rows[1])).toContain('€69,50');
    expect(text(rows[1])).toContain('возврат');
  });

  it('сводка не загрузилась: остальные разделы работают', async () => {
    const s = server().on('GET /api/admin/summary', { status: 500, body: { error: 'server' } });
    await boot(s);
    expect(text($('#summary'))).toContain('Не получилось загрузить сводку');
    expect($$('#questions .adm-q')).toHaveLength(2);
  });

  it('люди: доступы и заказы колонками; без них одна строка', async () => {
    await boot(server(QUESTIONS, USERS));
    expect(text($('#found'))).toBe('Всего в списке: 2');
    const people = $$('#users .adm-person');
    expect(people).toHaveLength(2);
    expect(text(people[0])).toContain('Круглые ягодицы');
    expect(text(people[0])).toContain('instagram');
    expect(text(people[0])).toContain('€69');
    expect(people[0].querySelector('[data-revoke="e1"]')).not.toBeNull();
    expect(people[1].className).toContain('adm-person--empty');
    expect(text(people[1])).toContain('доступов и заказов нет');
  });

  it('подарок: у заказа код и кто активировал, у права получательницы код вместо «покупка»', async () => {
    const day = Date.UTC(2026, 11, 5, 12) / 1000;
    const giftOrder = (gift: unknown) => ({ scope: 'glutes', amount: 6900, currency: 'eur', status: 'paid', receiptUrl: null, createdAt: day, gift });
    const users = [
      {
        ...USERS[0],
        email: 'giver@example.com',
        entitlements: [],
        orders: [
          giftOrder({ code: 'LILY-ABCD-EFGH', status: 'redeemed', validUntil: day + 365 * 86400, redeemedAt: day, redeemedBy: 'friend@example.com' }),
          giftOrder({ code: 'LILY-WAIT-2345', status: 'active', validUntil: Date.UTC(2027, 11, 5, 12) / 1000, redeemedAt: null, redeemedBy: null }),
        ],
      },
      {
        ...USERS[0],
        id: 'u3',
        email: 'friend@example.com',
        entitlements: [{ id: 'e3', scope: 'glutes', source: 'stripe', status: 'active', expiresAt: null, createdAt: day, giftCode: 'LILY-ABCD-EFGH' }],
        orders: [],
      },
    ];
    await boot(server(QUESTIONS, users));
    const people = $$('#users .adm-person');
    const giver = text(people[0]);
    expect(giver).toContain('Подарок: Круглые ягодицы');
    expect(giver).toContain('код LILY-ABCD-EFGH · активировала friend@example.com 05.12.2026');
    expect(giver).toContain('код LILY-WAIT-2345 · ждёт активации до 05.12.2027');
    expect(text(people[1])).toContain('подарок, код LILY-ABCD-EFGH');
  });
});

describe('админка: аналитика', () => {
  it('посетители к прошлому периоду, путь к покупке с долями, источники по-человечески, окно чата', async () => {
    const s = server();
    await boot(s);
    expect(s.count('GET /api/admin/analytics?days=30')).toBe(1);
    expect($('#analytics [data-days="30"]')?.getAttribute('aria-pressed')).toBe('true');

    const tiles = $$('#analytics .adm-stat').map(tile);
    expect(tiles[0]).toBe('Посетители 50 +25% к прошлым 30 дням');
    expect(tiles[1]).toBe('Открыли программу 19 38% посетителей');
    expect(tiles[2]).toBe('Начали оплату 4 8% посетителей');
    expect(tiles[3]).toBe('Продажи 1 €69');

    const steps = $$('#analytics .adm-step');
    expect(steps.map((st) => text(st.querySelector('.adm-step-label')))).toEqual([
      'Зашли на сайт',
      'Открыли страницу программы',
      'Смотрели превью',
      'Нажали «Купить»',
      'Начали оплату',
      'Оплатили',
    ]);
    expect(text(steps[3].querySelector('.adm-step-n'))).toBe('6 12%');
    expect(text(steps[5].querySelector('.adm-step-n'))).toBe('1 2%');
    // Полоса от числа зашедших: ширина ставится из скрипта, не атрибутом style в разметке
    const fills = $$('#analytics .adm-fill') as unknown as { style: { width: string } }[];
    expect(fills[0].style.width).toBe('100.0%');
    expect(fills[1].style.width).toBe('38.0%');

    const sources = $$('#analytics [data-rows="sources"] .adm-row');
    expect(sources.map((r) => text(r.querySelector('.adm-row-main .adm-row-title')))).toEqual(['Instagram', 'Напрямую или из закладок', 'l.facebook.com', 'Реклама Meta']);
    expect(text(sources[0].querySelector('.adm-row-sub'))).toBe('программу смотрели 12 · нажали «Купить» 5 · начали оплату 3 · купили 1');
    expect(tile(sources[0].querySelector('.adm-row-side'))).toBe('30 60%');

    // Из каких стран: название по-русски, пустой код = не определена
    const countryRows = $$('#analytics [data-rows="countries"] .adm-row');
    expect(countryRows.map((r) => text(r.querySelector('.adm-row-main .adm-row-title')))).toEqual(['Испания', 'Германия', 'Страна не определена']);
    expect(text(countryRows[0].querySelector('.adm-row-sub'))).toBe('программу смотрели 11 · нажали «Купить» 4 · начали оплату 2 · купили 1');
    expect(tile(countryRows[0].querySelector('.adm-row-side'))).toBe('28 56%');
    expect(text($('#analytics'))).toContain('Из каких стран');

    expect(text($('#analytics'))).toContain('Открывали 9 раз (7 человек), вопросов помощнику 12, передали Лиле 2.');
  });

  it('столбики по дням: сегодня выбран сразу, нажатие на день и стрелки меняют строку под графиком', async () => {
    await boot(server());
    const bars = $$('#analytics .adm-chart-bar');
    expect(bars).toHaveLength(30);
    expect($$('#analytics .adm-chart-sale')).toHaveLength(1);
    expect(text($('#readout'))).toBe('5 дек: 17 посетителей · продаж нет');
    expect(bars[29].getAttribute('class')).toContain('is-on');

    $('#analytics [data-i="28"]')?.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
    expect(text($('#readout'))).toBe('4 дек: 28 посетителей · 1 продажа €69');

    $('#analytics .adm-chart')?.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'ArrowLeft', bubbles: true }));
    expect(text($('#readout'))).toBe('3 дек: 27 посетителей · продаж нет');
  });

  it('период: кнопка «7 дней» перечитывает раздел за 7 дней', async () => {
    const s = server();
    await boot(s);
    await click($('#analytics [data-days="7"]'));
    expect(s.count('GET /api/admin/analytics?days=7')).toBe(1);
    expect($('#analytics [data-days="7"]')?.getAttribute('aria-pressed')).toBe('true');
    expect($('#analytics [data-days="30"]')?.getAttribute('aria-pressed')).toBe('false');
    expect($$('#analytics .adm-chart-bar')).toHaveLength(7);
    expect(tile($('#analytics .adm-stat'))).toBe('Посетители 50 +25% к прошлым 7 дням');
  });

  it('период раньше начала счёта посетителей: строка «считаем со 2 декабря», сравнения нет, ранние дни без числа', async () => {
    const d = analytics(30);
    const since = d.daily[26].day;
    const body = {
      ...d,
      visitorsSince: since,
      daily: d.daily.map((x) => (x.day < since ? { ...x, visitors: null } : x)),
      visitors: { total: 50, previous: null },
    };
    const s = server().on('GET /api/admin/analytics?days=30', { body });
    await boot(s);
    expect(since).toBe('2026-12-02');
    expect(tile($('#analytics .adm-stat'))).toBe('Посетители 50 сравнить пока не с чем');
    expect(text($('#analytics .adm-since'))).toBe(
      'Посетителей считаем со 2 декабря: раньше сайт не узнавал человека, зашедшего снова на другой день, и считал его заново.',
    );
    $('#analytics [data-i="3"]')?.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
    expect(text($('#readout'))).toBe('9 нояб: посетителей тогда не считали · продаж нет');
  });

  it('без ключа PostHog: объяснение и продажи по дням', async () => {
    const s = server().on('GET /api/admin/analytics?days=30', { body: analytics(30, false) });
    await boot(s);
    expect(text($('#analytics .adm-msg'))).toContain('когда в сайт будет записан ключ PostHog');
    expect($$('#analytics .adm-step')).toHaveLength(0);
    expect(text($('#analytics .adm-h3'))).toBe('Продажи по дням');
    expect(text($('#readout'))).toBe('5 дек: продаж нет');
  });
});

describe('админка: вопросы с сайта', () => {
  it('список: контакт ссылкой, откуда спросили, текст как текст, сколько ждут ответа', async () => {
    await boot(server());
    const rows = $$('#questions .adm-q');
    expect(rows).toHaveLength(2);
    expect(text($('#nav-q'))).toBe('1');

    expect(rows[0].querySelector('.adm-q-contact a')?.getAttribute('href')).toBe('https://t.me/anna_fit');
    expect(text(rows[0].querySelector('.adm-q-contact'))).toBe('@anna_fit');
    expect(text(rows[0].querySelector('.adm-row-sub'))).toContain('программа «Круглые ягодицы»');
    expect(rows[0].querySelector('.adm-q-text')?.textContent).toBe('Хочу сопровождение.\nЦель: спина.');
    expect(text(rows[0].querySelector('a.adm-btn'))).toBe('Ответить в Telegram');
    expect(text(rows[0].querySelector('[data-q]'))).toBe('Отвечено');

    // Отвеченный: свёрнут, приглушён, почта ссылкой, пометки «английская версия» и «в Telegram не ушло»; разметка в тексте не исполняется
    expect(rows[1].closest('details.adm-done')).not.toBeNull();
    expect(rows[1].className).toContain('adm-q--done');
    expect(rows[1].querySelector('.adm-q-contact a')?.getAttribute('href')).toBe('mailto:kate@example.com');
    expect(text(rows[1].querySelector('.adm-row-sub'))).toMatch(/кабинет · английская версия · в Telegram не ушло$/);
    expect(rows[1].querySelector('.adm-q-text b')).toBeNull();
    expect(rows[1].querySelector('.adm-q-text')?.textContent).toBe('<b>Не приходит код</b>');
    expect(rows[1].querySelector('a.adm-btn')).toBeNull();
    expect(text(rows[1].querySelector('[data-q]'))).toBe('Вернуть в «ждут ответа»');
  });

  it('«Отвечено» отправляет отметку и перечитывает список', async () => {
    const s = server();
    await boot(s);
    await click($('#questions [data-q="q1"]'));
    expect(s.calls.find((c) => c.method === 'POST' && c.path === '/api/admin/questions')?.body).toEqual({ id: 'q1', status: 'done' });
    expect(s.count('GET /api/admin/questions')).toBe(2);
    expect(s.count('GET /api/admin/summary')).toBe(2);
  });

  it('вопросов ещё нет: объяснение, откуда они берутся', async () => {
    await boot(server([]));
    expect(text($('#questions'))).toContain('Пока никто не передавал вопросов');
  });

  it('получатели в Telegram: галочки «Вопросы» и «Чат» уходят на сервер вместе с остальными', async () => {
    const s = server();
    await boot(s);
    const boxes = $$('#tg [data-tg-flag]');
    expect(boxes.map((b) => b.getAttribute('data-tg-flag'))).toEqual(['purchases', 'questions', 'chat', 'alerts']);
    const questions = boxes[1] as unknown as { checked: boolean };
    expect(questions.checked).toBe(true);
    questions.checked = false;
    boxes[1].dispatchEvent(new win.Event('change', { bubbles: true }));
    await flush();
    expect(s.calls.find((c) => c.method === 'POST' && c.path === '/api/admin/telegram')?.body).toEqual({
      action: 'set',
      chatId: '111',
      purchases: true,
      alerts: false,
      questions: false,
      chat: true,
    });
  });
});

describe('админка: лист ожидания', () => {
  const WAIT = [
    { scope: 'postpartum', title: 'Послеродовое восстановление', waiting: 3, notified: 0, onSale: false },
    { scope: 'glutes', title: 'Круглые ягодицы', waiting: 2, notified: 1, onSale: true },
  ];

  it('счёт по программам; кнопка письма только у открытой программы, где ждут', async () => {
    await boot(server().on('GET /api/admin/waitlist', { body: { programs: WAIT } }));
    const rows = $$('#waitlist .adm-row');
    expect(rows).toHaveLength(2);
    expect(text(rows[0].querySelector('.adm-row-side'))).toBe('3ждут');
    expect(text(rows[0].querySelector('.adm-row-sub'))).toContain('программа «Скоро»');
    expect(rows[0].querySelector('[data-waitlist-send]')).toBeNull();
    expect(text(rows[1].querySelector('.adm-row-sub'))).toBe('программа открыта: можно отправить письмо · письмо уже ушло 1');
    expect(text(rows[1].querySelector('[data-waitlist-send]'))).toBe('Разослать письмо о старте');
  });

  it('«Разослать» спрашивает подтверждение, шлёт и перечитывает список; отказ ничего не шлёт', async () => {
    const s = server()
      .on('GET /api/admin/waitlist', { body: { programs: WAIT } })
      .on('POST /api/admin/waitlist', { body: { ok: true, sent: 2, failed: 0 } });
    await boot(s);
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    await click($('#waitlist [data-waitlist-send]'));
    expect(confirm).toHaveBeenCalledWith('Отправить письмо о старте: 2 адреса? Каждому уйдёт одно письмо.');
    expect(s.count('POST /api/admin/waitlist')).toBe(0);

    confirm.mockReturnValue(true);
    await click($('#waitlist [data-waitlist-send]'));
    expect(s.calls.find((c) => c.method === 'POST' && c.path === '/api/admin/waitlist')?.body).toEqual({ scope: 'glutes' });
    expect(text($('#waitlist-msg'))).toBe('Отправлено: 2.');
    expect(s.count('GET /api/admin/waitlist')).toBe(2);
  });

  it('никто не оставлял почту: объяснение, где форма', async () => {
    await boot(server());
    expect(text($('#waitlist'))).toContain('Пока никто не оставлял почту');
  });
});

describe('админка: письма', () => {
  const POST = (s: FakeServer) => s.calls.filter((c) => c.method === 'POST' && c.path === '/api/admin/emails').map((c) => c.body);

  it('цепочка выключена: строка состояния, счётчики, письма с темой, видом и сколько ушло', async () => {
    await boot(server());
    expect(text($('#emails .adm-status'))).toBe('Цепочка выключена: письма никому не уходят.');
    expect(text($('#emails-body > .adm-hint'))).toBe('Согласий 3 · отписались 1 · сегодня ушло 0 из 50');
    const rows = $$('#emails .adm-mail');
    expect(rows).toHaveLength(2);
    expect(text(rows[0].querySelector('.adm-row-title'))).toBe('Твой бесплатный урок ждёт в кабинете');
    expect(text(rows[0].querySelector('.adm-row-sub'))).toBe('советы · через день после бесплатного урока · последнее 5 дек');
    expect(text(rows[0].querySelector('.adm-row-side'))).toBe('4ушло');
    expect(text(rows[1].querySelector('.adm-row-sub'))).toBe('служебное · через 3 дня после открытия доступа, если не начала');
    expect(text(rows[1].querySelector('.adm-row-side'))).toBe('0ушло');
    expect(rows.map((r) => Array.from(r.querySelectorAll('button')).map((b) => text(b)))).toEqual([
      ['Текст', 'Отправить мне пробное', 'Кому ушло'],
      ['Текст', 'Отправить мне пробное'],
    ]);
  });

  it('письма для пришедших за бесплатной тренировкой подписаны своим сроком', async () => {
    const workout = (key: string, ru: string) => ({ key, kind: 'marketing', subject: { ru, en: ru }, sent: 0, lastSentAt: null });
    const letters = [
      workout('lead-1-workout', 'Твоя бесплатная тренировка ждёт в кабинете'),
      workout('lead-workout-tips', 'Тренировка для ягодиц: на что смотреть, когда повторяешь'),
      workout('lead-2-workout', 'Как Лиля прошла путь от боли до сильного тела'),
    ];
    await boot(server().on('GET /api/admin/emails', { body: { ...EMAILS, letters } }));
    expect($$('#emails .adm-mail').map((row) => text(row.querySelector('.adm-row-sub')))).toEqual([
      'советы · через день после бесплатной тренировки',
      'советы · на 3-й день после бесплатной тренировки, вместо рецепта',
      // с 26.12.2026 письма идут через день: история Лили стоит четвёртой, на седьмой день
      'советы · на 7-й день после тренировки',
    ]);
  });

  it('цепочка включена', async () => {
    await boot(server().on('GET /api/admin/emails', { body: { ...EMAILS, state: 'on', sentToday: 7 } }));
    expect(text($('#emails .adm-status'))).toBe('Цепочка включена: письма уходят сами.');
    expect(text($('#emails-body > .adm-hint'))).toContain('сегодня ушло 7 из 50');
  });

  it('«Текст» показывает текстовую версию под строкой, без фрейма; второе нажатие прячет', async () => {
    const letter = { subject: 'Твой бесплатный урок ждёт в кабинете', text: 'Привет!\n\n<b>Урок</b> ждёт: https://lily.coach/account/' };
    const s = server().on('GET /api/admin/emails?letter=lead-1&lang=ru', { body: letter });
    await boot(s);
    const btn = $('#emails [data-mail-text="lead-1"]');
    const box = $('#mail-text-lead-1');
    expect(btn?.getAttribute('aria-controls')).toBe('mail-text-lead-1');
    expect(box?.hasAttribute('hidden')).toBe(true);

    await click(btn);
    expect(box?.hasAttribute('hidden')).toBe(false);
    expect(btn?.getAttribute('aria-expanded')).toBe('true');
    expect(box?.textContent).toBe(`Тема: ${letter.subject}\n\n${letter.text}`);
    // Текст как текст: разметка из письма не исполняется, фрейма нет
    expect(box?.querySelector('b')).toBeNull();
    expect($$('#emails iframe')).toHaveLength(0);

    await click(btn);
    expect(box?.hasAttribute('hidden')).toBe(true);
    expect(btn?.getAttribute('aria-expanded')).toBe('false');
    expect(s.count('GET /api/admin/emails?letter=lead-1&lang=ru')).toBe(1);
  });

  it('язык English: темы, текст и пробное письмо по-английски', async () => {
    const s = server()
      .on('GET /api/admin/emails?letter=lead-1&lang=en', { body: { subject: 'Your free lesson is waiting in your account', text: 'Hi!' } })
      .on('POST /api/admin/emails', { body: { ok: true, to: 'boss@example.com' } });
    await boot(s);
    expect($('#emails [data-mail-lang="ru"]')?.getAttribute('aria-pressed')).toBe('true');
    await click($('#emails [data-mail-lang="en"]'));
    expect($('#emails [data-mail-lang="en"]')?.getAttribute('aria-pressed')).toBe('true');
    expect($('#emails [data-mail-lang="ru"]')?.getAttribute('aria-pressed')).toBe('false');
    expect(text($('#emails .adm-mail .adm-row-title'))).toBe('Your free lesson is waiting in your account');

    await click($('#emails [data-mail-text="lead-1"]'));
    expect($('#mail-text-lead-1')?.textContent).toBe('Тема: Your free lesson is waiting in your account\n\nHi!');

    await click($('#emails [data-mail-test="start-nudge"]'));
    expect(POST(s)).toEqual([{ letter: 'start-nudge', lang: 'en' }]);
    expect(text($('#mail-msg-start-nudge'))).toBe('Пробное письмо «Where to start with “Round glutes”» ушло на boss@example.com.');
  });

  it('«Отправить мне пробное»: шлёт письмо и язык, строка с почтой под этим письмом', async () => {
    const s = server().on('POST /api/admin/emails', { body: { ok: true, to: 'boss@example.com' } });
    await boot(s);
    await click($('#emails [data-mail-test="lead-1"]'));
    expect(POST(s)).toEqual([{ letter: 'lead-1', lang: 'ru' }]);
    expect(text($('#mail-msg-lead-1'))).toBe('Пробное письмо «Твой бесплатный урок ждёт в кабинете» ушло на boss@example.com.');
    expect($('#mail-msg-start-nudge')?.hasAttribute('hidden')).toBe(true);
  });

  it('пробных больше 20 за час или почта не приняла: понятная строка', async () => {
    await boot(server().on('POST /api/admin/emails', { status: 429, body: { error: 'limit' } }));
    await click($('#emails [data-mail-test="lead-1"]'));
    expect(text($('#mail-msg-lead-1'))).toBe('Пробных писем было больше 20 за час. Подожди немного и попробуй снова.');

    await boot(server().on('POST /api/admin/emails', { status: 502, body: { error: 'email_failed' } }));
    await click($('#emails [data-mail-test="lead-1"]'));
    expect(text($('#mail-msg-lead-1'))).toBe('Почта не приняла письмо. Попробуй ещё раз позже.');
  });

  it('раздел не загрузился: строка об этом, остальные разделы работают', async () => {
    await boot(server().on('GET /api/admin/emails', { status: 500, body: { error: 'server_error' } }));
    expect(text($('#emails'))).toContain('Не получилось загрузить письма');
    expect($$('#questions .adm-q')).toHaveLength(2);
  });
});

/* ---------- Доработки 26.12.2026: «Сегодня», история человека, оплата переводом, продление, реклама ---------- */

describe('админка: что сделать сегодня', () => {
  const today = () => ({
    unpaid: [{ userId: 'u7', email: 'vera@example.com', scope: 'glutes', startedAt: nowSec() - 2 * DAY - 60, letters: ['checkout-1'] }],
    notStarted: [{ userId: 'u8', email: 'ira@example.com', scope: 'glutes', grantedAt: nowSec() - 5 * DAY - 60, source: 'manual' }],
    ending: [
      { userId: 'u9', email: 'gone@example.com', scope: 'glutes', expiresAt: nowSec() - 2 * DAY - 60 },
      { userId: 'u10', email: 'zoya@example.com', scope: 'glutes', expiresAt: nowSec() + 5 * DAY - 60 },
    ],
    bounced: [{ userId: 'u11', email: 'bad@example.com', letter: 'lead-1', bouncedAt: nowSec() - DAY - 60 }],
    questions: 1,
  });

  it('группы с людьми: кто, какая программа и когда; у каждой «Написать» письмом', async () => {
    await boot(server().on('GET /api/admin/today', { body: today() }));
    const unpaid = $$('#today [data-today="unpaid"] .adm-row');
    expect(unpaid).toHaveLength(1);
    expect(text(unpaid[0])).toContain('vera@example.com');
    expect(text(unpaid[0])).toContain('Круглые ягодицы · 2 дня назад · первое письмо ушло');
    expect(unpaid[0].querySelector('a[href^="mailto:vera@example.com"]')).not.toBeNull();
    expect(text(unpaid[0].querySelector('a[href^="mailto:"]'))).toBe('Написать');

    expect(text($('#today [data-today="notStarted"] .adm-row'))).toContain('Круглые ягодицы · доступ открыт 5 дней назад · вручную');
    const ending = $$('#today [data-today="ending"] .adm-row').map((r) => text(r));
    expect(ending[0]).toContain('gone@example.com');
    expect(ending[0]).toContain('закончился 2 дня назад');
    expect(ending[1]).toContain('осталось 5 дней');
    expect(text($('#today [data-today="bounced"] .adm-row'))).toContain('bad@example.com');
    expect(text($('#today [data-today="bounced"] .adm-row'))).toContain('Твой бесплатный урок ждёт в кабинете');
    expect($('#today a[href="#questions"]')).not.toBeNull();
    expect(text($('#today'))).toContain('Вопросы без ответа: 1');
    expect(text($('#nav-today'))).toBe('6');
  });

  it('«Карточка» находит человека в разделе «Люди»', async () => {
    const s = server().on('GET /api/admin/today', { body: today() }).on('GET /api/admin/users?limit=200&q=vera%40example.com', { body: { users: [] } });
    await boot(s);
    await click($('#today [data-person="vera@example.com"]'));
    expect(($('#search') as unknown as { value: string }).value).toBe('vera@example.com');
    expect(s.count('GET /api/admin/users?limit=200&q=vera%40example.com')).toBe(1);
  });

  it('писать некому: одна строка об этом, без числа в навигации', async () => {
    await boot(server());
    expect(text($('#today-body'))).toContain('Сегодня писать некому');
    expect(($('#nav-today') as unknown as { hidden: boolean }).hidden).toBe(true);
    expect($$('#today .adm-row')).toHaveLength(0);
  });

  it('блок не загрузился: строка об этом, остальные разделы работают', async () => {
    await boot(server().on('GET /api/admin/today', { status: 500, body: { error: 'server' } }));
    expect(text($('#today-body'))).toContain('Не получилось загрузить');
    expect($$('#questions .adm-q')).toHaveLength(2);
  });
});

describe('админка: карточка человека', () => {
  const person = (over: Record<string, unknown> = {}) => ({
    id: 'u5',
    email: 'vera@example.com',
    locale: 'ru',
    createdAt: 1796300000,
    marketingConsent: true,
    utm: { utm_source: 'meta_ads', utm_medium: 'paid', utm_campaign: 'glutes_lead_1_feed' },
    test: false,
    admin: false,
    verifiedAt: 1796300100,
    unsubscribedAt: null,
    lastLoginAt: 1796400000,
    entitlements: [
      { id: 'e5', scope: 'glutes', source: 'manual', status: 'active', expiresAt: nowSec() + 20 * DAY, createdAt: 1796400000, paid: { amount: 650000, currency: 'rub' }, note: 'перевод на карту' },
    ],
    orders: [],
    history: {
      progress: [
        { videoId: 'glutes-02', seconds: 125, completed: false, updatedAt: 1796500000 },
        { videoId: 'glutes-01', seconds: 1380, completed: true, updatedAt: 1796400000 },
      ],
      letters: [
        { key: 'start-nudge:glutes', sentAt: 1796450000, deliveredAt: 1796450005, openedAt: null, bouncedAt: null },
        { key: 'lead-1', sentAt: 1796350000, deliveredAt: null, openedAt: null, bouncedAt: 1796350009 },
      ],
      checkout: [{ scope: 'glutes', createdAt: 1796390000 }],
      waitlist: [{ scope: 'glutes', createdAt: 1796310000 }],
    },
    ...over,
  });

  const withPerson = (p: unknown) => server(QUESTIONS, [p]);

  it('оплата переводом и заметка у доступа; пометки «тест» и «админ» у почты', async () => {
    await boot(server(QUESTIONS, [person(), person({ id: 'u6', email: 'probe@example.com', test: true }), person({ id: 'u1', email: 'boss@example.com', admin: true })]));
    const people = $$('#users .adm-person');
    expect(text(people[0].querySelector('.adm-line'))).toContain('вручную');
    expect(text(people[0].querySelector('.adm-line'))).toContain('оплата 6 500 ₽');
    expect(text(people[0].querySelector('.adm-line'))).toContain('перевод на карту');
    expect(people[0].querySelector('.adm-tag')).toBeNull();
    expect(text(people[1].querySelector('.adm-tag'))).toBe('тест');
    expect(text(people[2].querySelector('.adm-tag'))).toBe('админ');
    expect(text(people[1].querySelector('[data-test-user]'))).toBe('Снять пометку «тест»');
    // Админа тестовым помечать незачем: он и так не идёт в цифры
    expect(people[2].querySelector('[data-test-user]')).toBeNull();
    expect(text(people[0].querySelector('.adm-person-head'))).toContain('последний вход');
  });

  it('«История»: что смотрела, какие письма получила и дошли ли они, начатая оплата, лист ожидания, следующее письмо', async () => {
    const queue = [{ at: nowSec() + 2 * DAY, userId: 'u5', email: 'vera@example.com', letter: 'lead-1', key: 'lead-1' }];
    await boot(withPerson(person()).on('GET /api/admin/emails?queue=7', { body: { queue } }));
    const btn = $('[data-history="u5"]');
    expect(text(btn)).toBe('История · видео 2 · писем 2');
    expect(($('#history-u5') as unknown as { hidden: boolean }).hidden).toBe(true);

    await click(btn);
    const box = $('#history-u5');
    expect((box as unknown as { hidden: boolean }).hidden).toBe(false);
    expect(btn?.getAttribute('aria-expanded')).toBe('true');
    const lines = $$('#history-u5 li').map((l) => text(l));
    expect(lines.find((l) => l.includes('Тренировка 1'))).toContain('досмотрела');
    expect(lines.find((l) => l.includes('Тренировка 2'))).toContain('начала, 2 мин');
    // У письма с подстановками в теме показано название без них и к чему оно относится: образец темы был бы про другую программу
    expect(lines.find((l) => l.includes('С чего начать программу'))).toContain('Круглые ягодицы · дошло');
    expect(lines.find((l) => l.includes('С чего начать программу'))).not.toContain('«');
    expect(lines.find((l) => l.includes('Твой бесплатный урок ждёт в кабинете') && l.includes('не дошло'))).toBeDefined();
    expect(text(box)).toContain('Начинала оплату');
    expect(text(box)).toContain('Лист ожидания');
    expect(text(box)).toContain('Следующее письмо');

    await click(btn);
    expect((box as unknown as { hidden: boolean }).hidden).toBe(true);
    expect(btn?.getAttribute('aria-expanded')).toBe('false');
  });

  it('история пустая: строка об этом', async () => {
    await boot(withPerson(person({ history: { progress: [], letters: [], checkout: [], waitlist: [] } })));
    expect(text($('[data-history="u5"]'))).toBe('История');
    await click($('[data-history="u5"]'));
    expect(text($('#history-u5'))).toContain('Видео не открывала, писем от сайта не получала');
  });

  it('«Пометить тестовой» отправляет пометку и перечитывает людей и сводку', async () => {
    const s = withPerson(person()).on('POST /api/admin/user', { body: { ok: true } });
    await boot(s);
    expect(text($('[data-test-user="u5"]'))).toBe('Пометить тестовой');
    await click($('[data-test-user="u5"]'));
    expect(posted(s, '/api/admin/user')).toEqual([{ id: 'u5', test: true }]);
    expect(s.count('GET /api/admin/users?limit=200')).toBe(2);
    expect(s.count('GET /api/admin/summary')).toBe(2);
  });

  it('«Продлить» спрашивает число дней и шлёт его; отмена и не число ничего не шлют', async () => {
    const s = withPerson(person()).on('POST /api/admin/entitlement', { body: { ok: true, expiresAt: nowSec() + 50 * DAY } });
    await boot(s);
    const prompt = vi.fn<() => string | null>(() => null);
    vi.stubGlobal('prompt', prompt);
    await click($('[data-extend="e5"]'));
    expect(prompt).toHaveBeenCalledTimes(1);
    expect(posted(s, '/api/admin/entitlement')).toEqual([]);

    prompt.mockReturnValue('месяц');
    await click($('[data-extend="e5"]'));
    expect(posted(s, '/api/admin/entitlement')).toEqual([]);
    expect(text($('#person-msg-u5'))).toContain('целое число дней');

    prompt.mockReturnValue(' 30 ');
    await click($('[data-extend="e5"]'));
    expect(posted(s, '/api/admin/entitlement')).toEqual([{ id: 'e5', action: 'extend', days: 30 }]);
    expect(s.count('GET /api/admin/users?limit=200')).toBe(2);
  });

  it('«Оплата» открывает форму с записанной суммой; сохранение шлёт сумму в копейках', async () => {
    const s = withPerson(person()).on('POST /api/admin/entitlement', { body: { ok: true } });
    await boot(s);
    expect(($('#pay-e5') as unknown as { hidden: boolean }).hidden).toBe(true);
    await click($('[data-pay="e5"]'));
    expect(($('#pay-e5') as unknown as { hidden: boolean }).hidden).toBe(false);
    expect(($('#pay-e5 [name="amount"]') as unknown as { value: string }).value).toBe('6500');
    expect(($('#pay-e5 [name="currency"]') as unknown as { value: string }).value).toBe('rub');
    expect(($('#pay-e5 [name="note"]') as unknown as { value: string }).value).toBe('перевод на карту');

    fill('#pay-e5 [name="amount"]', '7 000,50');
    await submit('#pay-e5');
    expect(posted(s, '/api/admin/entitlement')).toEqual([{ id: 'e5', action: 'payment', amount: 700050, currency: 'rub', note: 'перевод на карту' }]);
  });

  it('сумма с копейками стоит в поле двумя знаками после запятой', async () => {
    const paid = { ...person().entitlements[0], paid: { amount: 700050, currency: 'eur' } };
    await boot(withPerson(person({ entitlements: [paid] })));
    expect(($('#pay-e5 [name="amount"]') as unknown as { value: string }).value).toBe('7000,50');
    expect(($('#pay-e5 [name="currency"]') as unknown as { value: string }).value).toBe('eur');
  });

  it('оплату можно записать только у ручного доступа; пустая сумма стирает запись', async () => {
    const bought = { id: 'e9', scope: 'glutes', source: 'stripe', status: 'active', expiresAt: nowSec() + 20 * DAY, createdAt: 1796400000 };
    const s = server(QUESTIONS, [person({ entitlements: [bought, ...person().entitlements] })]).on('POST /api/admin/entitlement', { body: { ok: true } });
    await boot(s);
    expect($('[data-pay="e9"]')).toBeNull();
    expect($('[data-extend="e9"]')).not.toBeNull();
    await click($('[data-pay="e5"]'));
    fill('#pay-e5 [name="amount"]', '');
    await submit('#pay-e5');
    expect(posted(s, '/api/admin/entitlement')).toEqual([{ id: 'e5', action: 'payment', amount: null, currency: 'rub', note: 'перевод на карту' }]);
  });

  it('«Письмо о доступе» после подтверждения шлёт письмо и пишет, куда оно ушло', async () => {
    const s = withPerson(person()).on('POST /api/admin/entitlement', { body: { ok: true, to: 'vera@example.com' } });
    await boot(s);
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    await click($('[data-access-mail="e5"]'));
    expect(confirm).toHaveBeenCalledWith('Отправить письмо «Доступ открыт» на vera@example.com?');
    expect(posted(s, '/api/admin/entitlement')).toEqual([]);

    confirm.mockReturnValue(true);
    await click($('[data-access-mail="e5"]'));
    expect(posted(s, '/api/admin/entitlement')).toEqual([{ id: 'e5', action: 'email' }]);
    expect(text($('#person-msg-u5'))).toBe('Письмо «Доступ открыт» ушло на vera@example.com.');
  });
});

describe('админка: выдача доступа с оплатой', () => {
  const grantServer = () => server().on('POST /api/admin/grant', { body: { ok: true, expiresAt: null } }).on('GET /api/admin/users?limit=200&q=vera%40example.com', { body: { users: [] } });

  it('сумма, валюта и заметка уходят вместе с выдачей; сумма в копейках', async () => {
    const s = grantServer();
    await boot(s);
    fill('#grant-form [name="email"]', 'vera@example.com');
    fill('#grant-form [name="amount"]', '6500');
    fill('#grant-form [name="note"]', ' перевод на карту ');
    await submit('#grant-form');
    expect(posted(s, '/api/admin/grant')).toEqual([{ email: 'vera@example.com', scope: 'glutes', amount: 650000, currency: 'rub', note: 'перевод на карту' }]);
    expect(text($('#grant-msg'))).toContain('доступ к «Круглые ягодицы» открыт');
    expect(($('#grant-form [name="amount"]') as unknown as { value: string }).value).toBe('');
  });

  it('без суммы выдача уходит как раньше', async () => {
    const s = grantServer();
    await boot(s);
    fill('#grant-form [name="email"]', 'vera@example.com');
    await submit('#grant-form');
    expect(posted(s, '/api/admin/grant')).toEqual([{ email: 'vera@example.com', scope: 'glutes' }]);
  });

  it('сумма не число: строка об этом, доступ не выдаётся', async () => {
    const s = grantServer();
    await boot(s);
    fill('#grant-form [name="email"]', 'vera@example.com');
    fill('#grant-form [name="amount"]', 'шесть тысяч');
    await submit('#grant-form');
    expect(posted(s, '/api/admin/grant')).toEqual([]);
    expect(text($('#grant-msg'))).toContain('Проверь сумму');
  });
});

describe('админка: сводка, оплаты переводом', () => {
  it('отдельной строкой по валютам, в евро не пересчитываются', async () => {
    const summary = { ...SUMMARY, manual: [{ currency: 'eur', count: 2, sum: 5000 }, { currency: 'rub', count: 1, sum: 650000 }] };
    await boot(server().on('GET /api/admin/summary', { body: summary }));
    expect(text($('#summary .adm-manual'))).toBe('Оплаты переводом (доступы, выданные вручную): €50 · 2, 6 500 ₽ · 1');
    expect(tile($$('#summary .adm-stat')[3])).toMatch(/^Всего 20 €1\s380 · возвратов 1$/);
  });

  it('ручных оплат нет: строки нет', async () => {
    await boot(server());
    expect($('#summary .adm-manual')).toBeNull();
  });
});

describe('админка: лист ожидания, кто ждёт', () => {
  const WAIT = [
    {
      scope: 'posture',
      title: 'Осанка',
      waiting: 2,
      notified: 0,
      onSale: false,
      entries: [
        { email: 'probe@example.com', locale: 'ru', createdAt: 1796400000, notifiedAt: null, utm: null },
        { email: 'nina@example.com', locale: 'en', createdAt: 1796300000, notifiedAt: 1796350000, utm: { utm_source: 'instagram', utm_medium: 'bio', utm_campaign: null } },
      ],
    },
  ];

  it('под программой список почт: когда оставила, откуда пришла, ушло ли письмо', async () => {
    await boot(server().on('GET /api/admin/waitlist', { body: { programs: WAIT } }));
    expect($$('#waitlist .adm-row')).toHaveLength(1);
    expect(text($('#waitlist .adm-wait summary'))).toBe('Кто в листе · 2');
    const lines = $$('#waitlist .adm-wait li').map((l) => text(l));
    expect(lines[0]).toContain('probe@example.com');
    expect(lines[1]).toContain('nina@example.com');
    expect(lines[1]).toContain('instagram / bio');
    expect(lines[1]).toContain('письмо ушло');
    expect(lines[1]).toContain('английская версия');
  });

  it('«Удалить» после подтверждения убирает запись и перечитывает список', async () => {
    const s = server().on('GET /api/admin/waitlist', { body: { programs: WAIT } }).on('POST /api/admin/waitlist', { body: { ok: true } });
    await boot(s);
    const confirm = vi.fn(() => false);
    vi.stubGlobal('confirm', confirm);
    await click($('#waitlist [data-waitlist-del="probe@example.com"]'));
    expect(confirm).toHaveBeenCalledWith('Удалить probe@example.com из листа ожидания «Осанка»?');
    expect(posted(s, '/api/admin/waitlist')).toEqual([]);

    confirm.mockReturnValue(true);
    await click($('#waitlist [data-waitlist-del="probe@example.com"]'));
    expect(posted(s, '/api/admin/waitlist')).toEqual([{ action: 'delete', scope: 'posture', email: 'probe@example.com' }]);
    expect(text($('#waitlist-msg'))).toBe('Запись удалена.');
    expect(s.count('GET /api/admin/waitlist')).toBe(2);
  });
});

describe('админка: письма, кому ушло и очередь', () => {
  const withDelivery = (delivery: boolean) => ({
    ...EMAILS,
    state: 'on',
    delivery,
    letters: [{ ...EMAILS.letters[0], delivered: 3, opened: 1, bounced: 1 }, { ...EMAILS.letters[1], delivered: 0, opened: 0, bounced: 0 }],
  });

  it('доставка подключена: у письма сколько дошло, открыли и не дошло', async () => {
    await boot(server().on('GET /api/admin/emails', { body: withDelivery(true) }));
    expect(text($('#emails .adm-mail .adm-row-sub'))).toContain('дошло 3 · открыли 1 · не дошло 1');
    expect(text($('#emails-body'))).not.toContain('не знает');
  });

  it('доставка не подключена: строка об этом, чисел доставки нет', async () => {
    await boot(server().on('GET /api/admin/emails', { body: withDelivery(false) }));
    expect(text($('#emails-body'))).toContain('Дошли ли письма, сайт не знает');
    expect(text($('#emails .adm-mail .adm-row-sub'))).not.toContain('дошло');
  });

  it('«Кому ушло» показывает получателей под письмом; у письма без отправок кнопки нет', async () => {
    const recipients = [
      { email: 'olga@example.com', key: 'lead-1', sentAt: 1796400000, deliveredAt: 1796400005, openedAt: 1796400900, bouncedAt: null },
      { email: 'bad@example.com', key: 'lead-1', sentAt: 1796300000, deliveredAt: null, openedAt: null, bouncedAt: 1796300004 },
      { email: 'new@example.com', key: 'lead-1', sentAt: 1796200000, deliveredAt: null, openedAt: null, bouncedAt: null },
    ];
    const s = server().on('GET /api/admin/emails', { body: withDelivery(true) }).on('GET /api/admin/emails?sent=lead-1', { body: { recipients } });
    await boot(s);
    expect($('[data-mail-sent="start-nudge"]')).toBeNull();
    const btn = $('[data-mail-sent="lead-1"]');
    await click(btn);
    const lines = $$('#mail-sent-lead-1 li').map((l) => text(l));
    expect(lines).toHaveLength(3);
    expect(lines[0]).toContain('olga@example.com');
    expect(lines[0]).toContain('открыла');
    expect(lines[1]).toContain('не дошло');
    expect(lines[2]).toContain('отправлено');
    expect(btn?.getAttribute('aria-expanded')).toBe('true');
    await click(btn);
    expect(($('#mail-sent-lead-1') as unknown as { hidden: boolean }).hidden).toBe(true);
    expect(s.count('GET /api/admin/emails?sent=lead-1')).toBe(1);
  });

  it('очередь на 7 дней: по дням, кому и какое письмо', async () => {
    const queue = [
      { at: nowSec(), userId: 'u1', email: 'olga@example.com', letter: 'lead-1', key: 'lead-1' },
      { at: nowSec() + 2 * DAY, userId: 'u1', email: 'olga@example.com', letter: 'lead-recipe', key: 'lead-recipe:2', subject: 'Рецепт от Лили: Сырники' },
    ];
    await boot(server().on('GET /api/admin/emails', { body: withDelivery(true) }).on('GET /api/admin/emails?queue=7', { body: { queue } }));
    const lines = $$('#mail-queue li').map((l) => text(l));
    expect(lines).toHaveLength(2);
    expect(lines[0]).toContain('сегодня');
    expect(lines[0]).toContain('olga@example.com');
    expect(lines[0]).toContain('Твой бесплатный урок ждёт в кабинете');
    // Тема из ответа сервера: такой письмо уйдёт именно ей
    expect(lines[1]).toContain('Рецепт от Лили: Сырники');
    expect(text($('#mail-queue'))).not.toContain('выключена');
  });

  it('очередь пустая или цепочка выключена: строка об этом', async () => {
    await boot(server());
    expect(text($('#mail-queue'))).toContain('В ближайшие 7 дней писем в очереди нет');
    const queue = [{ at: nowSec(), userId: 'u1', email: 'olga@example.com', letter: 'lead-1', key: 'lead-1' }];
    await boot(server().on('GET /api/admin/emails?queue=7', { body: { queue } }));
    expect(text($('#mail-queue'))).toContain('Цепочка выключена: эти письма не уйдут, пока её не включат');
  });
});

describe('админка: реклама', () => {
  const ADS = {
    configured: true,
    days: 7,
    since: '2026-12-20',
    until: '2026-12-26',
    account: { name: 'Lily', currency: 'EUR' },
    totals: { spend: 760, impressions: 3969, clicks: 48, leads: 3, checkouts: 2, purchases: 1, revenue: 6900 },
    campaigns: [
      { id: '111', name: 'Заявки: бесплатная тренировка', status: 'ACTIVE', spend: 471, impressions: 1520, clicks: 37, metaLeads: 2, metaPurchases: 0, site: { leads: 2, checkouts: 1, purchases: 0, revenue: 0 } },
      { id: '222', name: 'Свои: продажа', status: 'PAUSED', spend: 289, impressions: 2449, clicks: 11, metaLeads: 0, metaPurchases: 0, site: { leads: 0, checkouts: 1, purchases: 1, revenue: 6900 } },
    ],
    other: [{ utm: 'glutes_old_test', leads: 1, checkouts: 0, purchases: 0, revenue: 0 }],
  };

  it('расход, клики, заявки и покупки с ценой каждой; кампании строками', async () => {
    await boot(server().on('GET /api/admin/ads?days=7', { body: ADS }));
    const tiles = $$('#ads .adm-stat').map(tile);
    expect(tiles[0]).toBe('Расход €7,60 3 969 показов');
    expect(tiles[1]).toBe('Клики 48 €0,16 за клик');
    expect(tiles[2]).toBe('Заявки 3 €2,53 за заявку');
    expect(tiles[3]).toBe('Покупки 1 €7,60 за покупку · выручка €69');

    const rows = $$('#ads [data-ads="campaigns"] .adm-row');
    expect(rows).toHaveLength(2);
    expect(text(rows[0])).toContain('Заявки: бесплатная тренировка');
    expect(text(rows[0])).toContain('идёт');
    expect(text(rows[0])).toContain('клики 37 · заявки 2 по €2,36 · начали оплату 1');
    expect(text(rows[0].querySelector('.adm-row-side'))).toContain('€4,71');
    expect(text(rows[1])).toContain('на паузе');
    expect(text(rows[1])).toContain('покупки 1 по €2,89');
    expect(text($('#ads [data-ads="other"] .adm-row'))).toContain('glutes_old_test');
  });

  it('ключ Meta не записан: объяснение и цифры сайта', async () => {
    const off = { ...ADS_OFF, totals: { ...ADS_OFF.totals, leads: 2 }, other: [{ utm: 'glutes_lead_1_feed', leads: 2, checkouts: 0, purchases: 0, revenue: 0 }] };
    await boot(server().on('GET /api/admin/ads?days=7', { body: off }));
    expect(text($('#ads-body'))).toContain('ключ Meta');
    expect(tile($$('#ads .adm-stat')[0])).toBe('Заявки 2 с рекламы');
    expect(text($('#ads [data-ads="other"] .adm-row'))).toContain('glutes_lead_1_feed');
  });

  it('Meta не ответила: строка с причиной, цифры сайта на месте', async () => {
    const failed = { ...ADS_OFF, configured: true, error: 'meta', detail: 'ответ 400, код 190' };
    await boot(server().on('GET /api/admin/ads?days=7', { body: failed }));
    expect(text($('#ads-body'))).toContain('Meta не ответила (ответ 400, код 190)');
  });

  it('ключ видит несколько кабинетов: просьба записать номер кабинета, чужие цифры не показаны', async () => {
    const several = { ...ADS_OFF, configured: true, error: 'account' };
    await boot(server().on('GET /api/admin/ads?days=7', { body: several }));
    expect(text($('#ads-body'))).toContain('видит несколько рекламных кабинетов');
    expect(text($('#ads-body'))).toContain('META_AD_ACCOUNT');
    expect(tile($$('#ads .adm-stat')[0])).toBe('Заявки 0 заявок нет');
  });

  it('период: «30 дней» перечитывает раздел', async () => {
    const s = server().on('GET /api/admin/ads?days=7', { body: ADS }).on('GET /api/admin/ads?days=30', { body: { ...ADS, days: 30 } });
    await boot(s);
    await click($('#ads [data-ads-days="30"]'));
    expect(s.count('GET /api/admin/ads?days=30')).toBe(1);
    expect($('#ads [data-ads-days="30"]')?.getAttribute('aria-pressed')).toBe('true');
    expect($('#ads [data-ads-days="7"]')?.getAttribute('aria-pressed')).toBe('false');
  });
});
