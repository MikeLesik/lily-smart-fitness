// Блок «Что сделать сегодня» в админке (26.12.2026): functions/api/admin/today.ts.
// Кому стоит написать: начала оплату и не оплатила, доступ открыт, а к тренировкам не приступала, доступ кончается
// или недавно кончился, письмо не дошло. Свои учётки (тестовые и админские) сюда не попадают.
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { onRequestGet as today } from '../functions/api/admin/today';
import { onRequestGet as waitlistGet, onRequestPost as waitlistPost } from '../functions/api/admin/waitlist';
import { call, freshEmail, loginAs } from './helpers';

const DAY = 86400;
const now = () => Math.floor(Date.now() / 1000);
const admin = () => loginAs('boss@example.com');

interface Today {
  unpaid: { email: string; scope: string; startedAt: number; letters: string[] }[];
  notStarted: { email: string; scope: string; grantedAt: number; source: string }[];
  ending: { email: string; scope: string; expiresAt: number }[];
  bounced: { email: string; letter: string; bouncedAt: number }[];
  questions: number;
}

async function read(cookie: string): Promise<Today> {
  const res = await call(today, { cookie });
  expect(res.status).toBe(200);
  return (await res.json()) as Today;
}

async function right(userId: string, scope: string, source: 'manual' | 'stripe' | 'free', createdAt: number, expiresAt: number | null = null, status = 'active') {
  await env.DB.prepare('INSERT INTO entitlements (id, user_id, scope, source, status, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(crypto.randomUUID(), userId, scope, source, status, expiresAt, createdAt)
    .run();
}

const start = (userId: string, scope: string, at: number) =>
  env.DB.prepare('INSERT INTO checkout_starts (user_id, scope, created_at) VALUES (?, ?, ?)').bind(userId, scope, at).run();

describe('GET /api/admin/today', () => {
  it('гостю 401, не админу 403', async () => {
    expect((await call(today)).status).toBe(401);
    const { cookie } = await loginAs();
    expect((await call(today, { cookie })).status).toBe(403);
  });

  it('начала оплату и не оплатила: с письмами, которые ей уже ушли; оплатившая и давняя не показываются', async () => {
    const { cookie } = await admin();
    const a = await loginAs(freshEmail('unpaid'));
    await start(a.userId, 'yagodicy', now() - 2 * DAY);
    await env.DB.prepare('INSERT INTO email_log (user_id, letter, sent_at) VALUES (?, ?, ?)').bind(a.userId, 'checkout-1:yagodicy', now() - 2 * DAY + 3600).run();
    const paid = await loginAs(freshEmail('paid'));
    await start(paid.userId, 'yagodicy', now() - DAY);
    await right(paid.userId, 'yagodicy', 'stripe', now() - DAY + 600);
    const old = await loginAs(freshEmail('old'));
    await start(old.userId, 'yagodicy', now() - 20 * DAY);

    const t = await read(cookie);
    const row = t.unpaid.find((r) => r.email === a.email);
    expect(row).toMatchObject({ scope: 'yagodicy', letters: ['checkout-1'] });
    expect(row!.startedAt).toBeGreaterThan(now() - 3 * DAY);
    expect(t.unpaid.map((r) => r.email)).not.toContain(paid.email);
    expect(t.unpaid.map((r) => r.email)).not.toContain(old.email);
  });

  it('доступ открыт три дня и больше, а к тренировкам не приступала', async () => {
    const { cookie } = await admin();
    const idle = await loginAs(freshEmail('idle'));
    await right(idle.userId, 'yagodicy', 'manual', now() - 5 * DAY);
    const fresh = await loginAs(freshEmail('fresh'));
    await right(fresh.userId, 'yagodicy', 'stripe', now() - DAY);
    const busy = await loginAs(freshEmail('busy'));
    await right(busy.userId, 'yagodicy', 'stripe', now() - 5 * DAY);
    await env.DB.prepare('INSERT INTO progress (user_id, video_id, seconds, completed, updated_at) VALUES (?, ?, 40, 0, ?)').bind(busy.userId, 'yagodicy-01', now()).run();
    // Превью и бесплатный урок началом программы не считаются
    await env.DB.prepare('INSERT INTO progress (user_id, video_id, seconds, completed, updated_at) VALUES (?, ?, 40, 0, ?)').bind(idle.userId, 'yagodicy-preview', now()).run();
    const lead = await loginAs(freshEmail('lead'));
    await right(lead.userId, 'free', 'free', now() - 5 * DAY);

    const emails = (await read(cookie)).notStarted.map((r) => r.email);
    expect(emails).toContain(idle.email);
    expect(emails).not.toContain(fresh.email);
    expect(emails).not.toContain(busy.email);
    expect(emails).not.toContain(lead.email);
  });

  it('доступ кончается в ближайшие 14 дней или кончился не раньше 14 дней назад; продлённый не показывается', async () => {
    const { cookie } = await admin();
    const soon = await loginAs(freshEmail('soon'));
    await right(soon.userId, 'postpartum', 'stripe', now() - 20 * DAY, now() + 5 * DAY);
    const gone = await loginAs(freshEmail('gone'));
    await right(gone.userId, 'postpartum', 'manual', now() - 40 * DAY, now() - 3 * DAY);
    const far = await loginAs(freshEmail('far'));
    await right(far.userId, 'postpartum', 'stripe', now() - DAY, now() + 29 * DAY);
    const renewed = await loginAs(freshEmail('renewed'));
    await right(renewed.userId, 'postpartum', 'stripe', now() - 28 * DAY, now() + 2 * DAY);
    await right(renewed.userId, 'postpartum', 'stripe', now() - DAY, now() + 32 * DAY);

    const t = await read(cookie);
    const emails = t.ending.map((r) => r.email);
    expect(emails).toContain(soon.email);
    expect(emails).toContain(gone.email);
    expect(emails).not.toContain(far.email);
    expect(emails).not.toContain(renewed.email);
    const ours = t.ending.filter((r) => [soon.email, gone.email].includes(r.email));
    expect(ours.map((r) => r.email)).toEqual([gone.email, soon.email]);
  });

  it('письмо не дошло: адрес отклонён за последние 14 дней', async () => {
    const { cookie } = await admin();
    const u = await loginAs(freshEmail('bounce'));
    await env.DB.prepare('INSERT INTO email_log (user_id, letter, sent_at, bounced_at) VALUES (?, ?, ?, ?)').bind(u.userId, 'lead-1', now() - DAY, now() - DAY + 5).run();
    const row = (await read(cookie)).bounced.find((r) => r.email === u.email);
    expect(row).toMatchObject({ letter: 'lead-1' });
  });

  it('тестовая учётка и админ не показываются нигде', async () => {
    const boss = await admin();
    await start(boss.userId, 'zaryadka', now() - DAY);
    const mine = await loginAs(freshEmail('mine'));
    await env.DB.prepare('UPDATE users SET is_test = 1 WHERE id = ?').bind(mine.userId).run();
    await start(mine.userId, 'yagodicy', now() - DAY);
    await right(mine.userId, 'postpartum', 'manual', now() - 10 * DAY, now() + 3 * DAY);

    const t = await read(boss.cookie);
    const all = [...t.unpaid, ...t.notStarted, ...t.ending].map((r) => r.email);
    expect(all).not.toContain(mine.email);
    expect(all).not.toContain(boss.email);
  });

  it('вопросы без ответа числом', async () => {
    const { cookie } = await admin();
    const before = (await read(cookie)).questions;
    await env.DB.prepare(
      "INSERT INTO chat_leads (id, contact, contact_kind, message, page, locale, status, created_at) VALUES (?, 'x@example.com', 'email', 'вопрос', 'home', 'ru', 'new', ?)",
    )
      .bind(crypto.randomUUID(), now())
      .run();
    expect((await read(cookie)).questions).toBe(before + 1);
  });
});

describe('лист ожидания в админке: кто ждёт и удаление записи', () => {
  interface Program {
    scope: string;
    waiting: number;
    entries: { email: string; locale: string; createdAt: number; notifiedAt: number | null; utm: Record<string, string> | null }[];
  }
  const programs = async (cookie: string) => ((await (await call(waitlistGet, { cookie })).json()) as { programs: Program[] }).programs;
  const join = (scope: string, email: string, utm: string | null = null) =>
    env.DB.prepare('INSERT INTO waitlist (scope, email, locale, utm, created_at) VALUES (?, ?, ?, ?, ?)').bind(scope, email, 'ru', utm, now()).run();

  it('у программы список почт с датой и меткой источника', async () => {
    const { cookie } = await admin();
    const email = freshEmail('wait');
    await join('postpartum', email, JSON.stringify({ utm_source: 'instagram', utm_medium: 'bio', utm_campaign: null }));
    const p = (await programs(cookie)).find((x) => x.scope === 'postpartum')!;
    const e = p.entries.find((x) => x.email === email)!;
    expect(e).toMatchObject({ locale: 'ru', notifiedAt: null, utm: { utm_source: 'instagram', utm_medium: 'bio' } });
    expect(e.createdAt).toBeGreaterThan(now() - 60);
  });

  it('удаление одной записи: счётчик уменьшается, чужие записи на месте', async () => {
    const { cookie } = await admin();
    const mine = freshEmail('probe');
    const real = freshEmail('real');
    await join('zaryadka', mine);
    await join('zaryadka', real);
    const before = (await programs(cookie)).find((x) => x.scope === 'zaryadka')!.waiting;

    const res = await call(waitlistPost, { cookie, body: { action: 'delete', scope: 'zaryadka', email: mine } });
    expect(res.status).toBe(200);
    const p = (await programs(cookie)).find((x) => x.scope === 'zaryadka')!;
    expect(p.waiting).toBe(before - 1);
    expect(p.entries.map((e) => e.email)).toContain(real);
    expect(p.entries.map((e) => e.email)).not.toContain(mine);
    expect((await call(waitlistPost, { cookie, body: { action: 'delete', scope: 'zaryadka', email: mine } })).status).toBe(404);
  });

  it('удалять может только админ', async () => {
    const email = freshEmail('keep');
    await join('zaryadka', email);
    const { cookie } = await loginAs();
    expect((await call(waitlistPost, { cookie, body: { action: 'delete', scope: 'zaryadka', email } })).status).toBe(403);
    const row = await env.DB.prepare('SELECT COUNT(*) AS n FROM waitlist WHERE email = ?').bind(email).first<{ n: number }>();
    expect(row!.n).toBe(1);
  });
});
