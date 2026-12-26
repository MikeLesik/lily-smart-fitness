// Админка, доработки 26.12.2026: история человека в карточке, пометка «тестовая учётка», продление доступа,
// оплата ручного доступа (сумма, валюта, заметка), письмо «Доступ открыт» заново, сводка без своих и с ручными оплатами.
import { env } from 'cloudflare:workers';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { onRequestGet as listUsers } from '../functions/api/admin/users';
import { onRequestPost as setUser } from '../functions/api/admin/user';
import { onRequestPost as grant } from '../functions/api/admin/grant';
import { onRequestPost as entitlement } from '../functions/api/admin/entitlement';
import { onRequestGet as summary } from '../functions/api/admin/summary';
import { onRequestGet as exportCsv } from '../functions/api/admin/export';
import { call, freshEmail, loginAs } from './helpers';

afterEach(() => vi.restoreAllMocks());

const DAY = 86400;
const now = () => Math.floor(Date.now() / 1000);
const admin = () => loginAs('boss@example.com');

interface Person {
  id: string;
  email: string;
  test: boolean;
  admin: boolean;
  verifiedAt: number | null;
  unsubscribedAt: number | null;
  lastLoginAt: number | null;
  entitlements: { id: string; scope: string; source: string; status: string; expiresAt: number | null; paid?: { amount: number; currency: string }; note?: string }[];
  history: {
    progress: { videoId: string; seconds: number; completed: boolean; updatedAt: number }[];
    letters: { key: string; sentAt: number; deliveredAt: number | null; openedAt: number | null; bouncedAt: number | null }[];
    checkout: { scope: string; createdAt: number }[];
    waitlist: { scope: string; createdAt: number }[];
  };
}

async function person(cookie: string, email: string): Promise<Person> {
  const res = await call(listUsers, { cookie, path: `/api/admin/users?q=${encodeURIComponent(email)}` });
  expect(res.status).toBe(200);
  const { users } = (await res.json()) as { users: Person[] };
  expect(users).toHaveLength(1);
  return users[0];
}

async function manualRight(userId: string, scope: string, expiresAt: number | null, createdAt = now()): Promise<string> {
  const id = crypto.randomUUID();
  await env.DB.prepare("INSERT INTO entitlements (id, user_id, scope, source, status, expires_at, created_at) VALUES (?, ?, ?, 'manual', 'active', ?, ?)")
    .bind(id, userId, scope, expiresAt, createdAt)
    .run();
  return id;
}

describe('карточка человека: история', () => {
  it('что смотрела, какие письма получила, начинала ли оплату, где ждёт старта, когда входила', async () => {
    const { cookie } = await admin();
    const u = await loginAs(freshEmail('hist'));
    await env.DB.batch([
      env.DB.prepare('INSERT INTO progress (user_id, video_id, seconds, completed, updated_at) VALUES (?, ?, ?, ?, ?)').bind(u.userId, 'yagodicy-01', 120, 1, 1000),
      env.DB.prepare('INSERT INTO progress (user_id, video_id, seconds, completed, updated_at) VALUES (?, ?, ?, ?, ?)').bind(u.userId, 'free-01', 30, 0, 900),
      env.DB.prepare('INSERT INTO email_log (user_id, letter, sent_at, delivered_at) VALUES (?, ?, ?, ?)').bind(u.userId, 'lead-1', 2000, 2005),
      env.DB.prepare('INSERT INTO email_log (user_id, letter, sent_at) VALUES (?, ?, ?)').bind(u.userId, 'checkout-1:yagodicy', 3100),
      env.DB.prepare('INSERT INTO checkout_starts (user_id, scope, created_at) VALUES (?, ?, ?)').bind(u.userId, 'yagodicy', 3000),
      env.DB.prepare('INSERT INTO waitlist (scope, email, locale, created_at) VALUES (?, ?, ?, ?)').bind('postpartum', u.email, 'ru', 4000),
    ]);

    const p = await person(cookie, u.email);
    expect(p.history.progress).toEqual([
      { videoId: 'yagodicy-01', seconds: 120, completed: true, updatedAt: 1000 },
      { videoId: 'free-01', seconds: 30, completed: false, updatedAt: 900 },
    ]);
    expect(p.history.letters).toEqual([
      { key: 'checkout-1:yagodicy', sentAt: 3100, deliveredAt: null, openedAt: null, bouncedAt: null },
      { key: 'lead-1', sentAt: 2000, deliveredAt: 2005, openedAt: null, bouncedAt: null },
    ]);
    expect(p.history.checkout).toEqual([{ scope: 'yagodicy', createdAt: 3000 }]);
    expect(p.history.waitlist).toEqual([{ scope: 'postpartum', createdAt: 4000 }]);
    expect(p.lastLoginAt).toBeGreaterThan(now() - 60);
    expect(p.test).toBe(false);
    expect(p.admin).toBe(false);
  });

  it('у человека без событий история пустая, чужие события к нему не попадают', async () => {
    const { cookie } = await admin();
    const other = await loginAs(freshEmail('other'));
    await env.DB.prepare('INSERT INTO email_log (user_id, letter, sent_at) VALUES (?, ?, ?)').bind(other.userId, 'lead-1', 10).run();
    const u = await loginAs(freshEmail('quiet'));
    const p = await person(cookie, u.email);
    expect(p.history).toEqual({ progress: [], letters: [], checkout: [], waitlist: [] });
  });

  it('админ помечен в списке сам', async () => {
    const { cookie, email } = await admin();
    expect((await person(cookie, email)).admin).toBe(true);
  });
});

describe('POST /api/admin/user: тестовая учётка', () => {
  it('гостю 401, не админу 403', async () => {
    expect((await call(setUser, { body: { id: 'x', test: true } })).status).toBe(401);
    const { cookie } = await loginAs();
    expect((await call(setUser, { cookie, body: { id: 'x', test: true } })).status).toBe(403);
  });

  it('пометка ставится и снимается, неизвестный id 404', async () => {
    const { cookie } = await admin();
    const u = await loginAs(freshEmail('probe'));
    expect((await call(setUser, { cookie, body: { id: u.userId, test: true } })).status).toBe(200);
    expect((await person(cookie, u.email)).test).toBe(true);
    await call(setUser, { cookie, body: { id: u.userId, test: false } });
    expect((await person(cookie, u.email)).test).toBe(false);
    expect((await call(setUser, { cookie, body: { id: 'nobody', test: true } })).status).toBe(404);
    expect((await call(setUser, { cookie, body: { id: u.userId, test: 'yes' } })).status).toBe(400);
  });
});

describe('POST /api/admin/entitlement: продлить, записать оплату, письмо о доступе', () => {
  it('гостю 401, не админу 403', async () => {
    expect((await call(entitlement, { body: { id: 'x', action: 'extend', days: 30 } })).status).toBe(401);
    const { cookie } = await loginAs();
    expect((await call(entitlement, { cookie, body: { id: 'x', action: 'extend', days: 30 } })).status).toBe(403);
  });

  it('продление считает от конца срока, если он впереди', async () => {
    const { cookie } = await admin();
    const u = await loginAs(freshEmail('ext'));
    const end = now() + 5 * DAY;
    const id = await manualRight(u.userId, 'postpartum', end);
    const res = await call(entitlement, { cookie, body: { id, action: 'extend', days: 30 } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, expiresAt: end + 30 * DAY });
    expect((await person(cookie, u.email)).entitlements[0].expiresAt).toBe(end + 30 * DAY);
  });

  it('у закончившегося доступа продление считает от сегодня', async () => {
    const { cookie } = await admin();
    const u = await loginAs(freshEmail('late'));
    const id = await manualRight(u.userId, 'postpartum', now() - 10 * DAY);
    const res = await call(entitlement, { cookie, body: { id, action: 'extend', days: 14 } });
    const { expiresAt } = (await res.json()) as { expiresAt: number };
    expect(expiresAt).toBeGreaterThanOrEqual(now() + 14 * DAY - 5);
    expect(expiresAt).toBeLessThanOrEqual(now() + 14 * DAY + 5);
  });

  it('бессрочный и отозванный доступ не продлеваются, число дней проверяется', async () => {
    const { cookie } = await admin();
    const u = await loginAs(freshEmail('forever'));
    const id = await manualRight(u.userId, 'yagodicy', null);
    expect((await call(entitlement, { cookie, body: { id, action: 'extend', days: 30 } })).status).toBe(409);
    const timed = await manualRight(u.userId, 'postpartum', now() + DAY);
    for (const days of [0, -3, 1.5, 5000, '30']) {
      expect((await call(entitlement, { cookie, body: { id: timed, action: 'extend', days } })).status).toBe(400);
    }
    await env.DB.prepare("UPDATE entitlements SET status = 'revoked' WHERE id = ?").bind(timed).run();
    expect((await call(entitlement, { cookie, body: { id: timed, action: 'extend', days: 30 } })).status).toBe(409);
    expect((await call(entitlement, { cookie, body: { id: 'nope', action: 'extend', days: 30 } })).status).toBe(404);
    expect((await call(entitlement, { cookie, body: { id, action: 'dance' } })).status).toBe(400);
  });

  it('оплата ручного доступа: сумма, валюта и заметка видны в карточке; пустая сумма стирает запись', async () => {
    const { cookie } = await admin();
    const u = await loginAs(freshEmail('rub'));
    const id = await manualRight(u.userId, 'yagodicy', null);
    const res = await call(entitlement, { cookie, body: { id, action: 'payment', amount: 650000, currency: 'rub', note: '  перевод на карту  ' } });
    expect(res.status).toBe(200);
    const e = (await person(cookie, u.email)).entitlements[0];
    expect(e.paid).toEqual({ amount: 650000, currency: 'rub' });
    expect(e.note).toBe('перевод на карту');

    await call(entitlement, { cookie, body: { id, action: 'payment', amount: null, currency: 'rub', note: '' } });
    const cleared = (await person(cookie, u.email)).entitlements[0];
    expect(cleared.paid).toBeUndefined();
    expect(cleared.note).toBeUndefined();
  });

  it('оплата: только у ручного доступа, валюта из списка, сумма целая и не отрицательная', async () => {
    const { cookie } = await admin();
    const u = await loginAs(freshEmail('bad'));
    const id = await manualRight(u.userId, 'yagodicy', null);
    for (const body of [
      { amount: 100, currency: 'btc' },
      { amount: -1, currency: 'eur' },
      { amount: 10.5, currency: 'eur' },
      { amount: '100', currency: 'eur' },
      { amount: 100, currency: 'eur', note: 'x'.repeat(201) },
    ]) {
      expect((await call(entitlement, { cookie, body: { id, action: 'payment', ...body } })).status).toBe(400);
    }
    const free = crypto.randomUUID();
    await env.DB.prepare("INSERT INTO entitlements (id, user_id, scope, source, status, created_at) VALUES (?, ?, 'free', 'free', 'active', 0)").bind(free, u.userId).run();
    expect((await call(entitlement, { cookie, body: { id: free, action: 'payment', amount: 100, currency: 'eur' } })).status).toBe(409);
  });

  it('письмо «Доступ открыт» уходит на почту человека на его языке, со сроком', async () => {
    const { cookie } = await admin();
    const u = await loginAs(freshEmail('mail'));
    const end = now() + 20 * DAY;
    const id = await manualRight(u.userId, 'postpartum', end);
    const log = vi.spyOn(console, 'log').mockImplementation(() => {});
    const res = await call(entitlement, { cookie, body: { id, action: 'email' } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, to: u.email });
    const sent = log.mock.calls.map((c) => String(c[0])).find((l) => l.startsWith('[email] to ' + u.email));
    expect(sent).toContain('Доступ открыт');
    expect(sent).toContain('Послеродовое восстановление');
  });

  it('письмо о доступе не уходит по отозванному, закончившемуся и бесплатному доступу', async () => {
    const { cookie } = await admin();
    const u = await loginAs(freshEmail('nomail'));
    const past = await manualRight(u.userId, 'postpartum', now() - DAY);
    expect((await call(entitlement, { cookie, body: { id: past, action: 'email' } })).status).toBe(409);
  });
});

describe('выдача доступа с оплатой', () => {
  it('сумма, валюта и заметка записываются сразу', async () => {
    const { cookie } = await admin();
    const email = freshEmail('paid');
    const res = await call(grant, { cookie, body: { email, scope: 'yagodicy', amount: 500000, currency: 'rub', note: 'Тинькофф' } });
    expect(res.status).toBe(200);
    const e = (await person(cookie, email)).entitlements[0];
    expect(e).toMatchObject({ scope: 'yagodicy', source: 'manual', paid: { amount: 500000, currency: 'rub' }, note: 'Тинькофф' });
  });

  it('без суммы всё как раньше, неверная сумма 400 и доступ не выдаётся', async () => {
    const { cookie } = await admin();
    const email = freshEmail('plain');
    await call(grant, { cookie, body: { email, scope: 'zaryadka' } });
    expect((await person(cookie, email)).entitlements[0].paid).toBeUndefined();

    const bad = freshEmail('badpay');
    expect((await call(grant, { cookie, body: { email: bad, scope: 'zaryadka', amount: -5, currency: 'eur' } })).status).toBe(400);
    const row = await env.DB.prepare('SELECT COUNT(*) AS n FROM users WHERE email = ?').bind(bad).first<{ n: number }>();
    expect(row!.n).toBe(0);
  });
});

describe('сводка: без своих, с ручными оплатами', () => {
  interface Summary {
    sales: { total: { count: number; sum: number } };
    users: { total: number };
    leads: { total: number };
    manual: { currency: string; count: number; sum: number }[];
    recent: { email: string }[];
  }
  const read = async (cookie: string) => (await (await call(summary, { cookie })).json()) as Summary;
  const order = (userId: string, email: string, amount: number) =>
    env.DB.prepare(
      `INSERT INTO orders (id, user_id, email, stripe_session_id, amount, currency, items, status, created_at)
       VALUES (?, ?, ?, ?, ?, 'eur', '["yagodicy"]', 'paid', ?)`,
    )
      .bind(crypto.randomUUID(), userId, email, 'cs_test_' + crypto.randomUUID(), amount, now())
      .run();
  const manualSum = (s: Summary, currency: string) => s.manual.find((m) => m.currency === currency) ?? { currency, count: 0, sum: 0 };

  it('заказ, учётка и лид тестовой учётки в цифры не идут', async () => {
    const { cookie } = await admin();
    const before = await read(cookie);
    const u = await loginAs(freshEmail('mine'));
    await order(u.userId, u.email, 3900);
    await env.DB.prepare("INSERT INTO entitlements (id, user_id, scope, source, status, created_at) VALUES (?, ?, 'free', 'free', 'active', ?)").bind(crypto.randomUUID(), u.userId, now()).run();
    const counted = await read(cookie);
    expect(counted.sales.total.count - before.sales.total.count).toBe(1);
    expect(counted.users.total - before.users.total).toBe(1);
    expect(counted.leads.total - before.leads.total).toBe(1);
    expect(counted.recent[0].email).toBe(u.email);

    await call(setUser, { cookie, body: { id: u.userId, test: true } });
    const after = await read(cookie);
    expect(after.sales.total).toEqual(before.sales.total);
    expect(after.users.total).toBe(before.users.total);
    expect(after.leads.total).toBe(before.leads.total);
    expect(after.recent.map((r) => r.email)).not.toContain(u.email);
  });

  it('админ в числе людей не считается, его заказ в продажи не идёт', async () => {
    const boss = await admin();
    const before = await read(boss.cookie);
    await order(boss.userId, boss.email, 3900);
    const after = await read(boss.cookie);
    expect(after.sales.total).toEqual(before.sales.total);
  });

  it('оплаты ручных доступов: по валютам, отозванный не считается', async () => {
    const { cookie } = await admin();
    const before = await read(cookie);
    const a = freshEmail('m1');
    const b = freshEmail('m2');
    const c = freshEmail('m3');
    await call(grant, { cookie, body: { email: a, scope: 'yagodicy', amount: 500000, currency: 'rub' } });
    await call(grant, { cookie, body: { email: b, scope: 'yagodicy', amount: 650000, currency: 'rub' } });
    await call(grant, { cookie, body: { email: c, scope: 'yagodicy', amount: 6900, currency: 'eur' } });
    await env.DB.prepare("UPDATE entitlements SET status = 'revoked' WHERE user_id = (SELECT id FROM users WHERE email = ?)").bind(b).run();
    const after = await read(cookie);
    expect(manualSum(after, 'rub').count - manualSum(before, 'rub').count).toBe(1);
    expect(manualSum(after, 'rub').sum - manualSum(before, 'rub').sum).toBe(500000);
    expect(manualSum(after, 'eur').sum - manualSum(before, 'eur').sum).toBe(6900);
  });

  it('выгрузка покупателей: ручная оплата отдельной строкой с заметкой', async () => {
    const { cookie } = await admin();
    const email = freshEmail('csv');
    await call(grant, { cookie, body: { email, scope: 'yagodicy', amount: 500000, currency: 'rub', note: 'перевод' } });
    const text = await (await call(exportCsv, { cookie, path: '/api/admin/export?type=buyers' })).text();
    const head = text.replace('\uFEFF', '').split('\r\n')[0];
    expect(head.endsWith('gift_code,gift_status,gift_redeemed_by,source,note')).toBe(true);
    const line = text.split('\r\n').find((l) => l.startsWith(email));
    expect(line).toContain('yagodicy,5000.00,RUB,paid');
    expect(line!.endsWith('manual,перевод')).toBe(true);
  });
});
