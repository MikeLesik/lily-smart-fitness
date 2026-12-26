// Раздел «Письма» в админке, доработки 26.12.2026: кому ушло письмо, очередь на ближайшие дни, доставка.
// Номер письма в Resend записывается при отправке (server/email-chains.ts), о доставке сообщает вебхук Resend
// (functions/api/resend/webhook.ts): дошло, открыто, адрес отклонён, жалоба на спам.
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onRequestGet as emailsGet } from '../functions/api/admin/emails';
import { onRequestPost as resendHook } from '../functions/api/resend/webhook';
import { runEmailChains, upcomingLetters } from '../server/email-chains';
import type { Env } from '../server/env';
import { call, loginAs } from './helpers';

const DAY = 86400;
const now = () => Math.floor(Date.now() / 1000);
const admin = () => loginAs('boss@example.com');
const ON = { APP_ENV: 'production', EMAIL_CHAINS: 'on', RESEND_API_KEY: 're_test' } as Partial<Env>;

let counter = 0;
let restore: (() => void) | null = null;

beforeEach(async () => {
  for (const table of ['email_log', 'known_videos', 'rate_limits', 'progress', 'checkout_starts', 'entitlements', 'gifts', 'orders', 'sessions', 'users']) {
    await env.DB.prepare(`DELETE FROM ${table}`).run();
  }
});

afterEach(() => {
  restore?.();
  restore = null;
});

async function user(consent = true, consentAt: number | null = null): Promise<{ id: string; email: string }> {
  counter += 1;
  const id = crypto.randomUUID();
  const email = `letters-${counter}@example.com`;
  await env.DB.prepare(
    `INSERT INTO users (id, email, locale, marketing_consent, consent_at, consent_source, verified_at, created_at)
     VALUES (?1, ?2, 'ru', ?3, ?4, ?5, 1, 0)`,
  )
    .bind(id, email, consent ? 1 : 0, consentAt, consent ? 'free' : null)
    .run();
  return { id, email };
}

/** Подписчица бесплатного урока с галочкой: право free и согласие в момент at. */
async function lead(at: number) {
  const u = await user(true, at);
  await env.DB.prepare("INSERT INTO entitlements (id, user_id, scope, source, status, created_at) VALUES (?, ?, 'free', 'free', 'active', ?)").bind(crypto.randomUUID(), u.id, at).run();
  return u;
}

const log = (userId: string, letter: string, sentAt: number, extra: Record<string, number | string | null> = {}) =>
  env.DB.prepare('INSERT INTO email_log (user_id, letter, sent_at, resend_id, delivered_at, opened_at, bounced_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(userId, letter, sentAt, extra.resend_id ?? null, extra.delivered_at ?? null, extra.opened_at ?? null, extra.bounced_at ?? null)
    .run();

function mockResend(id: string) {
  const original = globalThis.fetch;
  const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input as RequestInfo, init);
    if (new URL(req.url).hostname !== 'api.resend.com') return original(input as RequestInfo, init);
    return new Response(JSON.stringify({ id }), { status: 200 });
  });
  restore = () => spy.mockRestore();
}

describe('номер письма в Resend', () => {
  it('записывается в журнал при отправке письма цепочки', async () => {
    mockResend('re_abc123');
    const at = now();
    const u = await lead(at - DAY - 3600);
    const result = await runEmailChains({ ...(env as unknown as Env), ...ON } as Env, 'https://lily.coach', at);
    expect(result.sent).toBe(1);
    const row = await env.DB.prepare('SELECT letter, resend_id FROM email_log WHERE user_id = ?').bind(u.id).first();
    expect(row).toEqual({ letter: 'lead-1', resend_id: 're_abc123' });
  });
});

describe('GET /api/admin/emails: кому ушло и доставка', () => {
  it('?sent=<письмо>: получатели с датой и тем, что известно о доставке; ключ с двоеточием относится к своему письму', async () => {
    const { cookie } = await admin();
    const a = await user();
    const b = await user();
    await log(a.id, 'lead-1', 1000, { delivered_at: 1005, opened_at: 1100 });
    await log(b.id, 'lead-1', 2000, { bounced_at: 2003 });
    await log(b.id, 'start-nudge:yagodicy', 3000);

    const res = await call(emailsGet, { cookie, path: '/api/admin/emails?sent=lead-1' });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({
      recipients: [
        { email: b.email, key: 'lead-1', sentAt: 2000, deliveredAt: null, openedAt: null, bouncedAt: 2003 },
        { email: a.email, key: 'lead-1', sentAt: 1000, deliveredAt: 1005, openedAt: 1100, bouncedAt: null },
      ],
    });
    const nudge = (await (await call(emailsGet, { cookie, path: '/api/admin/emails?sent=start-nudge' })).json()) as { recipients: { key: string }[] };
    expect(nudge.recipients.map((r) => r.key)).toEqual(['start-nudge:yagodicy']);
    expect((await call(emailsGet, { cookie, path: '/api/admin/emails?sent=nope' })).status).toBe(400);
  });

  it('у письма в списке: сколько дошло, открыто и отклонено; подключена ли доставка', async () => {
    const { cookie } = await admin();
    const a = await user();
    const b = await user();
    await log(a.id, 'lead-1', 1000, { delivered_at: 1005, opened_at: 1100 });
    await log(b.id, 'lead-1', 2000, { bounced_at: 2003 });
    type List = { delivery: boolean; letters: { key: string; sent: number; delivered: number; opened: number; bounced: number }[] };
    const off = (await (await call(emailsGet, { cookie })).json()) as List;
    expect(off.delivery).toBe(false);
    expect(off.letters.find((l) => l.key === 'lead-1')).toMatchObject({ sent: 2, delivered: 1, opened: 1, bounced: 1 });
    expect(off.letters.find((l) => l.key === 'lead-3')).toMatchObject({ sent: 0, delivered: 0, opened: 0, bounced: 0 });
    const on = (await (await call(emailsGet, { cookie, env: { RESEND_WEBHOOK_SECRET: 'whsec_dGVzdA==' } })).json()) as List;
    expect(on.delivery).toBe(true);
  });
});

describe('очередь писем на ближайшие дни', () => {
  it('подписчице: письмо на сегодня и следующие по дням, каждое один раз; в базу ничего не пишется', async () => {
    const at = now();
    const u = await lead(at - DAY - 12 * 3600);
    const queue = await upcomingLetters(env as unknown as Env, at, 7);
    const mine = queue.filter((q) => q.email === u.email);
    expect(mine.map((q) => q.letter)).toEqual(['lead-1', 'lead-recipe', 'lead-3', 'lead-2']);
    expect(mine.map((q) => Math.round((q.at - at) / DAY))).toEqual([0, 2, 4, 6]);
    expect(new Set(mine.map((q) => q.key)).size).toBe(mine.length);
    // Тема такая, какой письмо уйдёт этой женщине, а не образец: у рецепта своё название, подстановок не осталось
    expect(mine[0].subject).toBe('Твой бесплатный урок ждёт в кабинете');
    expect(mine[1].subject).toMatch(/^Рецепт от Лили: .+/);
    for (const q of mine) expect(q.subject).not.toMatch(/\{\w+\}/);
    const rows = await env.DB.prepare('SELECT COUNT(*) AS n FROM email_log').first<{ n: number }>();
    expect(rows!.n).toBe(0);
  });

  it('уже ушедшее письмо в очередь не встаёт, отписавшаяся в очереди не стоит', async () => {
    const at = now();
    const u = await lead(at - DAY - 12 * 3600);
    await log(u.id, 'lead-1', at - 21 * 3600);
    const gone = await lead(at - DAY - 12 * 3600);
    await env.DB.prepare('UPDATE users SET unsubscribed_at = ?, marketing_consent = 0 WHERE id = ?').bind(at, gone.id).run();
    const queue = await upcomingLetters(env as unknown as Env, at, 7);
    expect(queue.filter((q) => q.email === u.email).map((q) => q.letter)).toEqual(['lead-recipe', 'lead-3', 'lead-2']);
    expect(queue.filter((q) => q.email === gone.email)).toEqual([]);
  });

  it('GET /api/admin/emails?queue=7 отдаёт очередь админу', async () => {
    const { cookie } = await admin();
    const u = await lead(now() - DAY - 12 * 3600);
    const res = await call(emailsGet, { cookie, path: '/api/admin/emails?queue=7' });
    expect(res.status).toBe(200);
    const { queue } = (await res.json()) as { queue: { email: string; letter: string; key: string; at: number; userId: string }[] };
    const first = queue.find((q) => q.email === u.email);
    expect(first).toMatchObject({ letter: 'lead-1', key: 'lead-1', userId: u.id });
    const guest = await loginAs();
    expect((await call(emailsGet, { cookie: guest.cookie, path: '/api/admin/emails?queue=7' })).status).toBe(403);
  });
});

describe('POST /api/resend/webhook: что Resend сообщил о письме', () => {
  const SECRET = 'whsec_' + btoa('resend-test-secret-key');
  const withSecret = { RESEND_WEBHOOK_SECRET: SECRET } as Partial<Env>;

  async function sign(id: string, ts: number, body: string, secret = SECRET): Promise<string> {
    const raw = Uint8Array.from(atob(secret.replace(/^whsec_/, '')), (c) => c.charCodeAt(0));
    const key = await crypto.subtle.importKey('raw', raw, { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
    const mac = await crypto.subtle.sign('HMAC', key, new TextEncoder().encode(`${id}.${ts}.${body}`));
    return 'v1,' + btoa(String.fromCharCode(...new Uint8Array(mac)));
  }

  async function hook(type: string, emailId: string, opts: { at?: string; ts?: number; signature?: string; env?: Partial<Env> } = {}) {
    const body = JSON.stringify({ type, created_at: opts.at ?? new Date().toISOString(), data: { email_id: emailId, to: ['x@example.com'] } });
    const ts = opts.ts ?? now();
    const id = 'msg_' + crypto.randomUUID();
    return call(resendHook, {
      rawBody: body,
      env: opts.env ?? withSecret,
      headers: { 'svix-id': id, 'svix-timestamp': String(ts), 'svix-signature': opts.signature ?? (await sign(id, ts, body)) },
    });
  }

  const row = (userId: string) =>
    env.DB.prepare('SELECT delivered_at, opened_at, bounced_at FROM email_log WHERE user_id = ?').bind(userId).first<Record<string, number | null>>();

  it('без ключа уведомлений ничего не принимает', async () => {
    const res = await hook('email.delivered', 're_1', { env: {} });
    expect(res.status).toBe(503);
  });

  it('неверная подпись и старое время: 401, запись не меняется', async () => {
    const u = await user();
    await log(u.id, 'lead-1', 1000, { resend_id: 're_sig' });
    expect((await hook('email.delivered', 're_sig', { signature: 'v1,AAAA' })).status).toBe(401);
    expect((await hook('email.delivered', 're_sig', { signature: await sign('other', now(), '{}') })).status).toBe(401);
    expect((await hook('email.delivered', 're_sig', { ts: now() - 3600 })).status).toBe(401);
    expect(await row(u.id)).toEqual({ delivered_at: null, opened_at: null, bounced_at: null });
  });

  it('дошло, открыто, отклонено: время события записывается, повтор первое время не меняет', async () => {
    const u = await user();
    await log(u.id, 'lead-1', 1000, { resend_id: 're_ok' });
    const at = Math.floor(Date.UTC(2026, 11, 26, 10, 0, 0) / 1000);
    expect((await hook('email.delivered', 're_ok', { at: '2026-12-26T10:00:00.000Z' })).status).toBe(200);
    expect((await hook('email.opened', 're_ok', { at: '2026-12-26T10:05:00.000Z' })).status).toBe(200);
    expect((await hook('email.opened', 're_ok', { at: '2026-12-26T12:00:00.000Z' })).status).toBe(200);
    expect(await row(u.id)).toEqual({ delivered_at: at, opened_at: at + 300, bounced_at: null });

    const b = await user();
    await log(b.id, 'lead-1', 1000, { resend_id: 're_bad' });
    await hook('email.bounced', 're_bad', { at: '2026-12-26T10:00:00.000Z' });
    expect(await row(b.id)).toEqual({ delivered_at: null, opened_at: null, bounced_at: at });
  });

  it('среди нескольких подписей в заголовке достаточно одной верной', async () => {
    const u = await user();
    await log(u.id, 'lead-1', 1000, { resend_id: 're_multi' });
    const body = JSON.stringify({ type: 'email.delivered', created_at: new Date().toISOString(), data: { email_id: 're_multi' } });
    const ts = now();
    const good = await sign('msg_multi', ts, body);
    const res = await call(resendHook, { rawBody: body, env: withSecret, headers: { 'svix-id': 'msg_multi', 'svix-timestamp': String(ts), 'svix-signature': `v1,AAAA ${good}` } });
    expect(res.status).toBe(200);
    expect((await row(u.id))!.delivered_at).toBeGreaterThan(0);
  });

  it('жалоба на спам отписывает от писем', async () => {
    const u = await user();
    await log(u.id, 'lead-1', 1000, { resend_id: 're_spam' });
    expect((await hook('email.complained', 're_spam')).status).toBe(200);
    const after = await env.DB.prepare('SELECT marketing_consent, unsubscribed_at FROM users WHERE id = ?').bind(u.id).first<{ marketing_consent: number; unsubscribed_at: number | null }>();
    expect(after!.marketing_consent).toBe(0);
    expect(after!.unsubscribed_at).toBeGreaterThan(now() - 60);
  });

  it('письмо не из цепочки (код входа) и незнакомое событие: 200, ничего не меняется', async () => {
    const u = await user();
    await log(u.id, 'lead-1', 1000, { resend_id: 're_known' });
    expect((await hook('email.delivered', 're_unknown')).status).toBe(200);
    expect((await hook('email.clicked', 're_known')).status).toBe(200);
    expect(await row(u.id)).toEqual({ delivered_at: null, opened_at: null, bounced_at: null });
  });
});
