// Согласие на письма из профиля кабинета (этап B2 плана docs/PLAN-DEC-2026.md): POST /api/consent и поле
// user.marketingConsent в GET /api/me. Правила писем, которые от него зависят, сверяет tests/email-chains.test.ts.
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { onRequestPost as consent } from '../functions/api/consent';
import { onRequestGet as me } from '../functions/api/me';
import { call, loginAs } from './helpers';

interface Row {
  marketing_consent: number;
  consent_at: number | null;
  consent_source: string | null;
  unsubscribed_at: number | null;
}

async function row(id: string): Promise<Row> {
  const r = await env.DB.prepare('SELECT marketing_consent, consent_at, consent_source, unsubscribed_at FROM users WHERE id = ?')
    .bind(id)
    .first<Row>();
  if (!r) throw new Error('нет пользователя');
  return r;
}

async function set(id: string, fields: Partial<Row>): Promise<void> {
  const keys = Object.keys(fields) as (keyof Row)[];
  await env.DB.prepare(`UPDATE users SET ${keys.map((k, i) => `${k} = ?${i + 2}`).join(', ')} WHERE id = ?1`)
    .bind(id, ...keys.map((k) => fields[k] ?? null))
    .run();
}

async function marketingConsent(cookie: string): Promise<unknown> {
  const res = await call(me, { cookie });
  expect(res.status).toBe(200);
  const body = (await res.json()) as { user: { marketingConsent?: unknown } };
  return body.user.marketingConsent;
}

const now = () => Math.floor(Date.now() / 1000);

describe('POST /api/consent', () => {
  it('гость получает 401', async () => {
    const res = await call(consent, { body: { consent: true } });
    expect(res.status).toBe(401);
  });

  it('без consent true/false: 400, база не тронута', async () => {
    const { cookie, userId } = await loginAs();
    for (const body of [{}, { consent: 'yes' }, { consent: 1 }]) {
      const res = await call(consent, { cookie, body });
      expect(res.status).toBe(400);
    }
    expect((await row(userId)).marketing_consent).toBe(0);
  });

  it('включение: согласие, время, источник profile', async () => {
    const { cookie, userId } = await loginAs();
    const before = now();
    const res = await call(consent, { cookie, body: { consent: true } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, marketingConsent: true });
    const r = await row(userId);
    expect(r.marketing_consent).toBe(1);
    expect(r.consent_source).toBe('profile');
    expect(r.consent_at).toBeGreaterThanOrEqual(before);
    expect(r.consent_at).toBeLessThanOrEqual(now());
    expect(r.unsubscribed_at).toBeNull();
  });

  it('включение снимает отписку', async () => {
    const { cookie, userId } = await loginAs();
    await set(userId, { marketing_consent: 0, consent_at: 100, consent_source: 'free', unsubscribed_at: 200 });
    const res = await call(consent, { cookie, body: { consent: true } });
    expect(res.status).toBe(200);
    const r = await row(userId);
    expect(r.marketing_consent).toBe(1);
    expect(r.unsubscribed_at).toBeNull();
    expect(r.consent_source).toBe('profile');
    expect(r.consent_at).toBeGreaterThan(200);
  });

  it('повторное включение не сдвигает начало цепочки', async () => {
    const { cookie, userId } = await loginAs();
    await set(userId, { marketing_consent: 1, consent_at: 100, consent_source: 'free', unsubscribed_at: null });
    const res = await call(consent, { cookie, body: { consent: true } });
    expect(await res.json()).toEqual({ ok: true, marketingConsent: true });
    expect(await row(userId)).toEqual({ marketing_consent: 1, consent_at: 100, consent_source: 'free', unsubscribed_at: null });
  });

  it('выключение снимает только галочку: время, источник и отписка как были', async () => {
    const { cookie, userId } = await loginAs();
    await set(userId, { marketing_consent: 1, consent_at: 100, consent_source: 'free', unsubscribed_at: null });
    const res = await call(consent, { cookie, body: { consent: false } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, marketingConsent: false });
    expect(await row(userId)).toEqual({ marketing_consent: 0, consent_at: 100, consent_source: 'free', unsubscribed_at: null });
  });

  it('выключение у отписавшейся не трогает отписку', async () => {
    const { cookie, userId } = await loginAs();
    await set(userId, { marketing_consent: 0, consent_at: 100, consent_source: 'free', unsubscribed_at: 200 });
    await call(consent, { cookie, body: { consent: false } });
    expect(await row(userId)).toEqual({ marketing_consent: 0, consent_at: 100, consent_source: 'free', unsubscribed_at: 200 });
  });
});

describe('GET /api/me: user.marketingConsent', () => {
  it('без галочки false, после включения true, после выключения false', async () => {
    const { cookie } = await loginAs();
    expect(await marketingConsent(cookie)).toBe(false);
    await call(consent, { cookie, body: { consent: true } });
    expect(await marketingConsent(cookie)).toBe(true);
    await call(consent, { cookie, body: { consent: false } });
    expect(await marketingConsent(cookie)).toBe(false);
  });

  it('отписавшаяся по ссылке из письма видит галочку снятой, даже если потом отметила её на /free/', async () => {
    // /api/leads новую галочку ставит, а отписку не снимает: письма ей не идут, значит и в профиле галочки нет
    const { cookie, userId } = await loginAs();
    await set(userId, { marketing_consent: 1, consent_at: 300, consent_source: 'free', unsubscribed_at: 200 });
    expect(await marketingConsent(cookie)).toBe(false);
  });
});
