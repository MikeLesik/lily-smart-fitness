// Админка src/js/admin.js в браузерной среде: блок «Вопросы с сайта» (то, что передали Лиле из окна «Задать вопрос»)
// и третья галочка «Вопросы» у получателей в Telegram. Сервер подменён; сами маршруты проверяет tests/chat.test.ts.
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

function server(questions: unknown[] = QUESTIONS): FakeServer {
  return new FakeServer()
    .on('GET /api/admin/users?limit=200', { body: { users: [] } })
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

describe('админка: вопросы с сайта', () => {
  it('список: контакт ссылкой, откуда спросили, текст как текст, сколько ждут ответа', async () => {
    await boot(server());
    const rows = $$('#questions .adm-q');
    expect(rows).toHaveLength(2);
    expect(text($('#questions .cab-text'))).toContain('Ждут ответа: 1.');

    expect(rows[0].querySelector('.adm-user-email a')?.getAttribute('href')).toBe('https://t.me/anna_fit');
    expect(text(rows[0].querySelector('.adm-user-email'))).toBe('@anna_fit');
    expect(text(rows[0].querySelector('.adm-user-meta'))).toContain('программа «Круглые ягодицы»');
    expect(rows[0].querySelector('.adm-q-text')?.textContent).toBe('Хочу сопровождение.\nЦель: спина.');
    expect(text(rows[0].querySelector('[data-q]'))).toBe('Отвечено');

    // Отвеченный: приглушён, почта ссылкой, пометки «английская версия» и «в Telegram не ушло»; разметка в тексте не исполняется
    expect(rows[1].className).toContain('adm-q--done');
    expect(rows[1].querySelector('.adm-user-email a')?.getAttribute('href')).toBe('mailto:kate@example.com');
    expect(text(rows[1].querySelector('.adm-user-meta'))).toMatch(/кабинет · английская версия · в Telegram не ушло$/);
    expect(rows[1].querySelector('.adm-q-text b')).toBeNull();
    expect(rows[1].querySelector('.adm-q-text')?.textContent).toBe('<b>Не приходит код</b>');
    expect(text(rows[1].querySelector('[data-q]'))).toBe('Вернуть');
  });

  it('«Отвечено» отправляет отметку и перечитывает список', async () => {
    const s = server();
    await boot(s);
    await click($('#questions [data-q="q1"]'));
    expect(s.calls.find((c) => c.method === 'POST' && c.path === '/api/admin/questions')?.body).toEqual({ id: 'q1', status: 'done' });
    expect(s.count('GET /api/admin/questions')).toBe(2);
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
