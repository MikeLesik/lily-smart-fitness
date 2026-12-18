// Согласие на письма из профиля кабинета (этап B2 плана docs/PLAN-DEC-2026.md): POST /api/consent и поле
// user.marketingConsent в GET /api/me. Правила писем, которые от него зависят, сверяет tests/email-chains.test.ts.
import { env } from 'cloudflare:workers';
import { describe, expect, it } from 'vitest';
import { onRequestPost as consent } from '../functions/api/consent';
import { onRequestGet as me } from '../functions/api/me';
import { onRequestPost as verifyCode } from '../functions/api/auth/verify-code';
import { onRequestPost as grant } from '../functions/api/admin/grant';
import { saveLoginCode } from '../server/auth';
import { fulfillCheckoutSession } from '../server/orders';
import type { CheckoutSession } from '../server/stripe';
import type { Env } from '../server/env';
import { call, freshEmail, loginAs, sessionCookie } from './helpers';
import { checkoutSession } from './stripe-mock';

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
    const before = await row(userId);
    for (const body of [{}, { consent: 'yes' }, { consent: 1 }]) {
      const res = await call(consent, { cookie, body });
      expect(res.status).toBe(400);
    }
    expect(await row(userId)).toEqual(before);
  });

  it('включение: согласие, время, источник profile', async () => {
    const { cookie, userId } = await loginAs();
    await set(userId, { marketing_consent: 0, consent_at: null, consent_source: null, unsubscribed_at: null });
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
  it('новая учётка true (галочка по умолчанию), после выключения false, после включения true', async () => {
    const { cookie } = await loginAs();
    expect(await marketingConsent(cookie)).toBe(true);
    await call(consent, { cookie, body: { consent: false } });
    expect(await marketingConsent(cookie)).toBe(false);
    await call(consent, { cookie, body: { consent: true } });
    expect(await marketingConsent(cookie)).toBe(true);
  });

  it('отписавшаяся по ссылке из письма видит галочку снятой, даже если потом отметила её на /free/', async () => {
    // /api/leads новую галочку ставит, а отписку не снимает: письма ей не идут, значит и в профиле галочки нет
    const { cookie, userId } = await loginAs();
    await set(userId, { marketing_consent: 1, consent_at: 300, consent_source: 'free', unsubscribed_at: 200 });
    expect(await marketingConsent(cookie)).toBe(false);
  });
});

// Галочка по умолчанию (Михаил 18.12.2026): новые учётки и разовая миграция 0012 для тех, кто её не трогал.
interface Full extends Row {
  created_at: number;
}

async function byEmail(email: string): Promise<Full> {
  const r = await env.DB.prepare('SELECT marketing_consent, consent_at, consent_source, unsubscribed_at, created_at FROM users WHERE email = ?')
    .bind(email)
    .first<Full>();
  if (!r) throw new Error('нет пользователя');
  return r;
}

function expectDefault(r: Full) {
  expect(r).toMatchObject({ marketing_consent: 1, consent_source: 'default', unsubscribed_at: null });
  expect(r.consent_at).toBe(r.created_at);
}

describe('новая учётка создаётся с галочкой', () => {
  it('вход по коду с новой почты: галочка default, consent_at = created_at, /api/me отдаёт true', async () => {
    const email = freshEmail('default-login');
    await saveLoginCode(env as unknown as Env, email, '123456');
    const res = await call(verifyCode, { body: { email, code: '123456' } });
    expect(res.status).toBe(200);
    expectDefault(await byEmail(email));
    expect(await marketingConsent(sessionCookie(res))).toBe(true);
  });

  it('оплата Stripe на новую почту', async () => {
    const email = freshEmail('default-paid');
    const result = await fulfillCheckoutSession(env as unknown as Env, checkoutSession({ email }) as unknown as CheckoutSession);
    expect(result.result).toBe('created');
    expectDefault(await byEmail(email));
  });

  it('ручная выдача доступа на новую почту', async () => {
    const { cookie } = await loginAs('boss@example.com');
    const email = freshEmail('default-manual');
    expect((await call(grant, { cookie, body: { email, scope: 'zaryadka' } })).status).toBe(200);
    expectDefault(await byEmail(email));
  });

  it('у существующей учётки вход галочку не меняет', async () => {
    const { userId, email } = await loginAs();
    await set(userId, { marketing_consent: 0, consent_at: 100, consent_source: 'profile', unsubscribed_at: null });
    await saveLoginCode(env as unknown as Env, email, '123456');
    expect((await call(verifyCode, { body: { email, code: '123456' } })).status).toBe(200);
    expect(await row(userId)).toEqual({ marketing_consent: 0, consent_at: 100, consent_source: 'profile', unsubscribed_at: null });
  });
});

describe('миграция 0012: галочка тем, кто её не ставил и не снимал', () => {
  const migration = () => {
    const m = (env as unknown as { TEST_MIGRATIONS: Array<{ name: string; queries: string[] }> }).TEST_MIGRATIONS.find(
      (x) => x.name === '0012_consent_default.sql',
    );
    if (!m) throw new Error('нет миграции 0012');
    return m.queries;
  };
  const apply = async () => {
    for (const q of migration()) await env.DB.prepare(q).run();
  };

  it('меняет только учётку без следа согласия; повторный запуск ничего не меняет', async () => {
    const cases: Record<string, Row> = {
      never: { marketing_consent: 0, consent_at: null, consent_source: null, unsubscribed_at: null },
      free: { marketing_consent: 1, consent_at: 1000, consent_source: 'free', unsubscribed_at: null },
      turnedOff: { marketing_consent: 0, consent_at: 1000, consent_source: 'profile', unsubscribed_at: null },
      unsubscribed: { marketing_consent: 0, consent_at: 1000, consent_source: 'free', unsubscribed_at: 2000 },
      profile: { marketing_consent: 1, consent_at: 1000, consent_source: 'profile', unsubscribed_at: null },
    };
    const ids: Record<string, string> = {};
    for (const [name, fields] of Object.entries(cases)) {
      const { userId } = await loginAs(freshEmail(`m0012-${name.toLowerCase()}`));
      await env.DB.prepare('UPDATE users SET created_at = 500 WHERE id = ?').bind(userId).run();
      await set(userId, fields);
      ids[name] = userId;
    }
    // Отписавшаяся без следа галочки (consent_at пуст) тоже не трогается
    const { userId: unsubNoConsent } = await loginAs(freshEmail('m0012-unsub-bare'));
    await set(unsubNoConsent, { marketing_consent: 0, consent_at: null, consent_source: null, unsubscribed_at: 3000 });

    await apply();
    expect(await row(ids.never)).toEqual({ marketing_consent: 1, consent_at: 500, consent_source: 'default', unsubscribed_at: null });
    for (const name of ['free', 'turnedOff', 'unsubscribed', 'profile']) expect(await row(ids[name])).toEqual(cases[name]);
    expect(await row(unsubNoConsent)).toEqual({ marketing_consent: 0, consent_at: null, consent_source: null, unsubscribed_at: 3000 });

    const snapshot = await env.DB.prepare('SELECT id, marketing_consent, consent_at, consent_source, unsubscribed_at FROM users ORDER BY id').all();
    await apply();
    expect((await env.DB.prepare('SELECT id, marketing_consent, consent_at, consent_source, unsubscribed_at FROM users ORDER BY id').all()).results).toEqual(
      snapshot.results,
    );
  });
});
