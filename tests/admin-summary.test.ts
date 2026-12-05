// Сводка для верха админки: functions/api/admin/summary.ts (с 05.12.2026).
// Считает разницу до и после вставки, поэтому не зависит от того, что уже лежит в базе от других тестов.
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { onRequestGet as summary } from '../functions/api/admin/summary';
import { endOfDay } from '../server/catalog';
import { call, freshEmail, loginAs } from './helpers';

const DAY = 86400;
const now = () => Math.floor(Date.now() / 1000);

interface Summary {
  sales: Record<'today' | 'week' | 'month' | 'total', { count: number; sum: number }>;
  refunds: number;
  users: { total: number; week: number };
  leads: { total: number; week: number };
  questions: { waiting: number };
  recent: { email: string; items: string[]; amount: number; currency: string; status: string; createdAt: number }[];
}

async function read(cookie: string): Promise<Summary> {
  const res = await call(summary, { cookie });
  expect(res.status).toBe(200);
  return (await res.json()) as Summary;
}

async function order(userId: string, email: string, amount: number, status: 'paid' | 'refunded', ago: number) {
  await env.DB.prepare(
    `INSERT INTO orders (id, user_id, email, stripe_session_id, amount, currency, items, status, created_at)
     VALUES (?, ?, ?, ?, ?, 'eur', '["glutes"]', ?, ?)`,
  )
    .bind(crypto.randomUUID(), userId, email, 'cs_test_' + crypto.randomUUID(), amount, status, now() - ago)
    .run();
}

describe('GET /api/admin/summary', () => {
  it('гостю 401, не админу 403', async () => {
    expect((await call(summary)).status).toBe(401);
    const { cookie } = await loginAs();
    expect((await call(summary, { cookie })).status).toBe(403);
  });

  it('продажи по периодам без возвратов, возвраты отдельно, последние заказы сверху', async () => {
    const { cookie } = await loginAs('boss@example.com');
    const before = await read(cookie);
    const buyer = await loginAs(freshEmail('buyer'));

    await order(buyer.userId, buyer.email, 6900, 'paid', 60); // сегодня
    await order(buyer.userId, buyer.email, 6900, 'paid', 3 * DAY); // неделя
    await order(buyer.userId, buyer.email, 5900, 'paid', 20 * DAY); // месяц
    await order(buyer.userId, buyer.email, 5900, 'paid', 60 * DAY); // только «всего»
    await order(buyer.userId, buyer.email, 6900, 'refunded', 120); // не продажа

    const after = await read(cookie);
    const diff = (k: keyof Summary['sales']) => ({
      count: after.sales[k].count - before.sales[k].count,
      sum: after.sales[k].sum - before.sales[k].sum,
    });
    expect(diff('week')).toEqual({ count: 2, sum: 13800 });
    expect(diff('month')).toEqual({ count: 3, sum: 19700 });
    expect(diff('total')).toEqual({ count: 4, sum: 25600 });
    // «Сегодня» по Мадриду: заказ минуту назад попадает, если полночь в Мадриде была раньше; вчерашние нет
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
    const fresh = now() - 60 >= endOfDay(today) - 86399 ? 1 : 0;
    expect(diff('today')).toEqual({ count: fresh, sum: fresh * 6900 });
    expect(after.refunds - before.refunds).toBe(1);

    expect(after.recent.length).toBeLessThanOrEqual(6);
    expect(after.recent[0]).toMatchObject({ email: buyer.email, items: ['glutes'], amount: 6900, currency: 'eur', status: 'paid' });
    expect(after.recent[1]).toMatchObject({ status: 'refunded' });
  });

  it('новые люди, лиды урока и вопросы без ответа', async () => {
    const { cookie } = await loginAs('boss@example.com');
    const before = await read(cookie);

    const lead = await loginAs(freshEmail('lead'));
    await env.DB.prepare(
      `INSERT INTO entitlements (id, user_id, scope, source, status, created_at) VALUES (?, ?, 'free', 'free', 'active', ?)`,
    )
      .bind(crypto.randomUUID(), lead.userId, now())
      .run();
    for (const status of ['new', 'new', 'done']) {
      await env.DB.prepare(
        `INSERT INTO chat_leads (id, contact, contact_kind, message, page, status, created_at) VALUES (?, 'anna_fit', 'telegram', 'Вопрос', 'home', ?, ?)`,
      )
        .bind(crypto.randomUUID(), status, now())
        .run();
    }

    const after = await read(cookie);
    expect(after.users.total - before.users.total).toBe(1);
    expect(after.users.week - before.users.week).toBe(1);
    expect(after.leads.total - before.leads.total).toBe(1);
    expect(after.leads.week - before.leads.week).toBe(1);
    expect(after.questions.waiting - before.questions.waiting).toBe(2);
  });
});
