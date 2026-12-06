// Раздел «Письма» в админке (этап B2 плана docs/PLAN-DEC-2026.md): functions/api/admin/emails.ts.
// Состояние цепочки и счётчики, текст письма для предпросмотра, пробное письмо на почту самого админа.
// Resend подменяется; правила самих цепочек сверяет tests/email-chains.test.ts.
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onRequestGet as list, onRequestPost as sendTest, TEST_PER_HOUR } from '../functions/api/admin/emails';
import { DAY_LIMIT, LETTERS, renderLetter, sampleVars, unsubscribeUrl } from '../server/email-chains';
import type { Env } from '../server/env';
import { call, freshEmail, loginAs } from './helpers';

const E = env as unknown as Env;
const SITE = 'https://cabinet.lily-smart-fitness.pages.dev';
const DAY = 86400;
const RESEND = { RESEND_API_KEY: 're_test' } as Partial<Env>;

interface Letter {
  key: string;
  kind: 'marketing' | 'service';
  subject: { ru: string; en: string };
  sent: number;
  lastSentAt: number | null;
}

interface Stats {
  state: 'on' | 'off';
  consent: number;
  unsubscribed: number;
  sentToday: number;
  dayLimit: number;
  letters: Letter[];
}

interface Sent {
  to: string[];
  subject: string;
  text: string;
  html: string;
  headers?: Record<string, string>;
}

let sent: Sent[] = [];
let resendStatus = 200;

beforeEach(async () => {
  await env.DB.prepare('DELETE FROM rate_limits').run();
  await env.DB.prepare('DELETE FROM email_log').run();
  sent = [];
  resendStatus = 200;
  const original = globalThis.fetch;
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input as RequestInfo, init);
    if (new URL(req.url).hostname !== 'api.resend.com') return original(input as RequestInfo, init);
    if (resendStatus !== 200) return new Response(JSON.stringify({ message: 'down' }), { status: resendStatus });
    sent.push(await req.json());
    return new Response(JSON.stringify({ id: 'mail' }), { status: 200 });
  });
});

afterEach(() => {
  vi.restoreAllMocks();
});

async function stats(cookie: string, extra: Partial<Env> = {}): Promise<Stats> {
  const res = await call(list, { cookie, path: '/api/admin/emails', env: extra });
  expect(res.status).toBe(200);
  return (await res.json()) as Stats;
}

async function user(fields: { consent?: number; unsubscribedAt?: number | null } = {}): Promise<string> {
  const id = crypto.randomUUID();
  await env.DB.prepare('INSERT INTO users (id, email, locale, marketing_consent, unsubscribed_at, created_at) VALUES (?, ?, ?, ?, ?, 0)')
    .bind(id, freshEmail('mail'), 'ru', fields.consent ?? 0, fields.unsubscribedAt ?? null)
    .run();
  return id;
}

async function logged(userId: string, letter: string, at: number): Promise<void> {
  await env.DB.prepare('INSERT INTO email_log (user_id, letter, sent_at) VALUES (?, ?, ?)').bind(userId, letter, at).run();
}

describe('доступ', () => {
  it('гостю 401, не админу 403: и список, и текст, и пробное письмо', async () => {
    expect((await call(list, { path: '/api/admin/emails' })).status).toBe(401);
    expect((await call(sendTest, { body: { letter: 'lead-1', lang: 'ru' } })).status).toBe(401);
    const { cookie } = await loginAs();
    expect((await call(list, { cookie, path: '/api/admin/emails' })).status).toBe(403);
    expect((await call(list, { cookie, path: '/api/admin/emails?letter=lead-1&lang=ru' })).status).toBe(403);
    expect((await call(sendTest, { cookie, body: { letter: 'lead-1', lang: 'ru' }, env: RESEND })).status).toBe(403);
    expect(sent).toHaveLength(0);
  });
});

describe('GET /api/admin/emails: состояние и счётчики', () => {
  it('цепочка включена только на боевом сайте с EMAIL_CHAINS = on', async () => {
    const { cookie } = await loginAs('boss@example.com');
    expect((await stats(cookie)).state).toBe('off');
    expect((await stats(cookie, { APP_ENV: 'production', EMAIL_CHAINS: 'off' } as Partial<Env>)).state).toBe('off');
    expect((await stats(cookie, { APP_ENV: 'preview', EMAIL_CHAINS: 'on' } as Partial<Env>)).state).toBe('off');
    expect((await stats(cookie, { APP_ENV: 'production', EMAIL_CHAINS: 'on' } as Partial<Env>)).state).toBe('on');
  });

  it('считает согласия, отписки и письма за сегодня (сутки UTC, как дневной предел)', async () => {
    const { cookie } = await loginAs('boss@example.com');
    const before = await stats(cookie);
    expect(before.dayLimit).toBe(DAY_LIMIT);

    await user({ consent: 1 });
    await user({ consent: 1 });
    await user({ consent: 0, unsubscribedAt: 100 });
    // Галочка на /free/ после отписки: писем ей нет, в согласия не идёт, в отписавшихся остаётся
    await user({ consent: 1, unsubscribedAt: 100 });
    await user();

    const a = await user();
    const b = await user();
    const now = Math.floor(Date.now() / 1000);
    const today = now - (now % DAY);
    await logged(a, 'lead-1', today);
    await logged(a, 'start-nudge:glutes', today + 1);
    await logged(b, 'start-nudge:postpartum', today - 1); // вчера
    await logged(b, 'lead-1', today - 3 * DAY);

    const after = await stats(cookie);
    expect(after.consent - before.consent).toBe(2);
    expect(after.unsubscribed - before.unsubscribed).toBe(2);
    expect(after.sentToday).toBe(2);
  });

  it('семь писем по порядку: вид, тема на двух языках, сколько ушло и когда последнее', async () => {
    const { cookie } = await loginAs('boss@example.com');
    const a = await user();
    const b = await user();
    await logged(a, 'lead-1', 1000);
    await logged(b, 'lead-1', 2000);
    await logged(a, 'start-nudge:glutes', 3000);
    await logged(b, 'start-nudge:postpartum', 4000);
    await logged(a, 'access-ending:ent-1', 5000);

    const s = await stats(cookie);
    expect(s.letters.map((l) => l.key)).toEqual([...LETTERS]);
    const by = Object.fromEntries(s.letters.map((l) => [l.key, l]));
    expect(by['lead-1']).toMatchObject({ kind: 'marketing', sent: 2, lastSentAt: 2000 });
    expect(by['lead-4']).toMatchObject({ kind: 'marketing', sent: 0, lastSentAt: null });
    expect(by['start-nudge']).toMatchObject({ kind: 'service', sent: 2, lastSentAt: 4000 });
    expect(by['new-workout']).toMatchObject({ kind: 'service', sent: 0, lastSentAt: null });
    expect(by['access-ending']).toMatchObject({ kind: 'service', sent: 1, lastSentAt: 5000 });
    for (const l of s.letters) {
      // Тема как в пробном письме: подстановки заполнены
      expect(l.subject.ru).toBe(renderLetter(l.key as (typeof LETTERS)[number], 'ru', sampleVars(l.key as (typeof LETTERS)[number], 'ru'), SITE, '').subject);
      expect(l.subject.en).toBe(renderLetter(l.key as (typeof LETTERS)[number], 'en', sampleVars(l.key as (typeof LETTERS)[number], 'en'), SITE, '').subject);
      expect(`${l.subject.ru} ${l.subject.en}`).not.toMatch(/\{\w+\}/);
    }
  });
});

describe('GET /api/admin/emails?letter=&lang=: текст письма', () => {
  it('тема и текст на нужном языке, со ссылкой отписки самого админа', async () => {
    const { cookie, userId } = await loginAs('boss@example.com');
    for (const lang of ['ru', 'en'] as const) {
      const res = await call(list, { cookie, path: `/api/admin/emails?letter=lead-3&lang=${lang}` });
      expect(res.status).toBe(200);
      const body = (await res.json()) as { subject: string; text: string };
      const unsub = await unsubscribeUrl(E, SITE, { id: userId, locale: lang });
      const expected = renderLetter('lead-3', lang, sampleVars('lead-3', lang), SITE, unsub);
      expect(body).toEqual({ subject: expected.subject, text: expected.text });
    }
    // Языки не перепутаны
    const ru = (await (await call(list, { cookie, path: '/api/admin/emails?letter=lead-1&lang=ru' })).json()) as { text: string };
    const en = (await (await call(list, { cookie, path: '/api/admin/emails?letter=lead-1&lang=en' })).json()) as { text: string };
    expect(ru.text).toContain('Отписаться');
    expect(en.text).toContain('/en/unsubscribe/');
    expect(en.text).not.toMatch(/[А-Яа-яЁё]/);
  });

  it('неизвестное письмо или язык: 400', async () => {
    const { cookie } = await loginAs('boss@example.com');
    expect((await call(list, { cookie, path: '/api/admin/emails?letter=lead-9&lang=ru' })).status).toBe(400);
    expect((await call(list, { cookie, path: '/api/admin/emails?letter=lead-1&lang=de' })).status).toBe(400);
  });
});

describe('POST /api/admin/emails: пробное письмо', () => {
  it('уходит только на почту самого админа, с пометкой [проба] и заголовками отписки; в журнал не пишется', async () => {
    const { cookie } = await loginAs('boss@example.com');
    const res = await call(sendTest, {
      cookie,
      body: { letter: 'start-nudge', lang: 'ru', to: 'someone@example.com', email: 'someone@example.com' },
      env: RESEND,
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, to: 'boss@example.com' });
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toEqual(['boss@example.com']);
    const expected = renderLetter('start-nudge', 'ru', sampleVars('start-nudge', 'ru'), SITE, '').subject;
    expect(sent[0].subject).toBe(`[проба] ${expected}`);
    expect(sent[0].headers?.['List-Unsubscribe']).toMatch(/^<https:\/\/.+\/api\/unsubscribe\?u=.+&t=[0-9a-f]{32}>$/);
    expect(sent[0].headers?.['List-Unsubscribe-Post']).toBe('List-Unsubscribe=One-Click');
    expect(`${sent[0].subject}\n${sent[0].text}\n${sent[0].html}`).not.toMatch(/\{\w+\}/);
    const log = await env.DB.prepare('SELECT COUNT(*) AS n FROM email_log').first<{ n: number }>();
    expect(log?.n).toBe(0);
  });

  it('английское письмо по-английски', async () => {
    const { cookie } = await loginAs('lily.admin@example.com');
    const res = await call(sendTest, { cookie, body: { letter: 'access-ending', lang: 'en' }, env: RESEND });
    expect(res.status).toBe(200);
    expect(sent[0].to).toEqual(['lily.admin@example.com']);
    expect(sent[0].subject.startsWith('[проба] ')).toBe(true);
    expect(sent[0].text).not.toMatch(/[А-Яа-яЁё]/);
    expect(sent[0].text).toContain('/en/unsubscribe/');
  });

  it('работает при выключенной цепочке и на предпросмотре', async () => {
    const { cookie } = await loginAs('boss@example.com');
    for (const extra of [
      { APP_ENV: 'preview', EMAIL_CHAINS: 'off' },
      { APP_ENV: 'production', EMAIL_CHAINS: 'off' },
      { APP_ENV: 'preview', EMAIL_CHAINS: 'on' },
    ]) {
      const res = await call(sendTest, { cookie, body: { letter: 'lead-2', lang: 'ru' }, env: { ...RESEND, ...extra } as Partial<Env> });
      expect(res.status).toBe(200);
    }
    expect(sent).toHaveLength(3);
  });

  it('не больше 20 пробных писем в час на админа', async () => {
    expect(TEST_PER_HOUR).toBe(20);
    const { cookie } = await loginAs('boss@example.com');
    for (let i = 0; i < TEST_PER_HOUR; i += 1) {
      expect((await call(sendTest, { cookie, body: { letter: 'lead-1', lang: 'ru' }, env: RESEND })).status).toBe(200);
    }
    const res = await call(sendTest, { cookie, body: { letter: 'lead-1', lang: 'ru' }, env: RESEND });
    expect(res.status).toBe(429);
    expect(sent).toHaveLength(TEST_PER_HOUR);
  });

  it('неизвестное письмо или язык: 400, ничего не уходит и предел не тратится', async () => {
    const { cookie } = await loginAs('boss@example.com');
    for (const body of [{ letter: 'nope', lang: 'ru' }, { letter: 'lead-1', lang: 'de' }, { lang: 'ru' }]) {
      expect((await call(sendTest, { cookie, body, env: RESEND })).status).toBe(400);
    }
    expect(sent).toHaveLength(0);
  });

  it('Resend не принял: 502', async () => {
    const { cookie } = await loginAs('boss@example.com');
    resendStatus = 500;
    const res = await call(sendTest, { cookie, body: { letter: 'lead-1', lang: 'ru' }, env: RESEND });
    expect(res.status).toBe(502);
    expect(await res.json()).toEqual({ error: 'email_failed' });
  });
});
