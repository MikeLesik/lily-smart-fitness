// Админка src/js/admin.js в браузерной среде (вид с 05.12.2026): сводка сверху, блок «Вопросы с сайта» (то, что передали Лиле
// из окна «Задать вопрос»), люди, третья галочка «Вопросы» у получателей в Telegram. Сервер подменён; сами маршруты
// проверяют tests/chat.test.ts и tests/admin-summary.test.ts.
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
  chats: [{ chatId: '111', title: 'Лиля', purchases: true, alerts: false, questions: true }],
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

const NO_UTM = { utm_source: null, utm_medium: null, utm_campaign: null };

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
    .on('GET /api/catalog', { body: CATALOG })
    .on('GET /api/admin/telegram', { body: TELEGRAM })
    .on('POST /api/admin/telegram', { body: { ok: true } })
    .on('GET /api/admin/questions', { body: { questions } })
    .on('POST /api/admin/questions', { body: { ok: true } });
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
    expect($$('.adm-card').map((c) => c.id)).toEqual(['summary', 'questions', 'people', 'grant', 'telegram', 'export']);
    expect($$('.adm-nav a').map((a) => a.getAttribute('href'))).toEqual(['#summary', '#questions', '#people', '#grant', '#telegram', '#export']);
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

  it('получатели в Telegram: третья галочка «Вопросы» уходит на сервер вместе с остальными', async () => {
    const s = server();
    await boot(s);
    const boxes = $$('#tg [data-tg-flag]');
    expect(boxes.map((b) => b.getAttribute('data-tg-flag'))).toEqual(['purchases', 'questions', 'alerts']);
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
    });
  });
});
