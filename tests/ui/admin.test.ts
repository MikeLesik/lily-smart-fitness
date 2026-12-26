// Админка src/js/admin.js в браузерной среде (вид с 05.12.2026): сводка сверху, блок «Вопросы с сайта» (то, что передали Лиле
// из окна «Задать вопрос»), люди, третья галочка «Вопросы» у получателей в Telegram, раздел «Письма» (с 06.12.2026).
// Сервер подменён; сами маршруты проверяют tests/chat.test.ts, tests/admin-summary.test.ts и tests/admin-emails.test.ts.
import { describe, expect, it, vi } from 'vitest';
import { $, $$, click, doc, FakeServer, flush, read, setup, text, win } from './harness';

setup();

const SCRIPT = read('src/js/admin.js');
const PAGE = read('src/admin/index.html');

const CATALOG = { client: 21, categories: [{ slug: 'glutes', title: { ru: 'Круглые ягодицы', en: 'Round glutes' }, free: false }], bundles: [] };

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
    .on('GET /api/admin/emails', { body: EMAILS });
}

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
    expect($$('.adm-card').map((c) => c.id)).toEqual(['summary', 'analytics', 'questions', 'people', 'grant', 'telegram', 'emails', 'waitlist', 'export']);
    expect($$('.adm-nav a').map((a) => a.getAttribute('href'))).toEqual([
      '#summary',
      '#analytics',
      '#questions',
      '#people',
      '#grant',
      '#telegram',
      '#emails',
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
      ['Текст', 'Отправить мне пробное'],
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
