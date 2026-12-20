// Ревью задачи letters-consent-default (SPEC.md в .claude/pipeline/letters-consent-default/): галочка «Письма от Лили» по умолчанию.
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onRequestPost as verifyCode } from '../functions/api/auth/verify-code';
import { onRequestPost as grant } from '../functions/api/admin/grant';
import { onRequestPost as leads } from '../functions/api/leads';
import { onRequestPost as consentApi } from '../functions/api/consent';
import { onRequestGet as me } from '../functions/api/me';
import { saveLoginCode } from '../server/auth';
import { dueLetters } from '../server/email-chains';
import { fulfillCheckoutSession } from '../server/orders';
import type { CheckoutSession } from '../server/stripe';
import type { Env } from '../server/env';
import { call, freshEmail, loginAs, sessionCookie } from './helpers';
import { checkoutSession } from './stripe-mock';

const DAY = 86400;
const HOUR = 3600;
const ON = { APP_ENV: 'production', EMAIL_CHAINS: 'on', RESEND_API_KEY: 're_test' } as Partial<Env>;
const E = env as unknown as Env;

interface Consent {
  marketing_consent: number;
  consent_at: number | null;
  consent_source: string | null;
  unsubscribed_at: number | null;
}
interface Full extends Consent {
  id: string;
  created_at: number;
}

beforeEach(async () => {
  for (const table of ['email_log', 'rate_limits', 'entitlements', 'gifts', 'orders', 'sessions', 'users']) {
    await env.DB.prepare(`DELETE FROM ${table}`).run();
  }
  vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

async function byEmail(email: string): Promise<Full> {
  const r = await env.DB.prepare('SELECT id, marketing_consent, consent_at, consent_source, unsubscribed_at, created_at FROM users WHERE email = ?')
    .bind(email)
    .first<Full>();
  if (!r) throw new Error(`нет пользователя ${email}`);
  return r;
}

async function consentById(id: string): Promise<Consent> {
  const r = await env.DB.prepare('SELECT marketing_consent, consent_at, consent_source, unsubscribed_at FROM users WHERE id = ?').bind(id).first<Consent>();
  if (!r) throw new Error('нет пользователя');
  return r;
}

async function meConsent(cookie: string): Promise<boolean> {
  const res = await call(me, { cookie });
  expect(res.status).toBe(200);
  return ((await res.json()) as { user: { marketingConsent: boolean } }).user.marketingConsent;
}

async function login(email: string): Promise<Response> {
  await saveLoginCode(E, email, '123456');
  const res = await call(verifyCode, { body: { email, code: '123456' } });
  expect(res.status).toBe(200);
  return res;
}

function expectDefault(r: Full) {
  expect(r.marketing_consent).toBe(1);
  expect(r.consent_source).toBe('default');
  expect(r.unsubscribed_at).toBeNull();
  expect(r.consent_at).toBe(r.created_at);
}

async function migrate() {
  const m = (env as unknown as { TEST_MIGRATIONS: Array<{ name: string; queries: string[] }> }).TEST_MIGRATIONS.find(
    (x) => x.name === '0012_consent_default.sql',
  );
  if (!m) throw new Error('нет миграции 0012_consent_default.sql');
  for (const q of m.queries) await env.DB.prepare(q).run();
}

async function insertUser(f: Partial<Consent> & { createdAt?: number; verified?: boolean; email?: string } = {}) {
  const id = crypto.randomUUID();
  const email = f.email ?? freshEmail('pipe');
  await env.DB.prepare(
    `INSERT INTO users (id, email, locale, marketing_consent, consent_at, consent_source, unsubscribed_at, verified_at, created_at)
     VALUES (?1, ?2, 'ru', ?3, ?4, ?5, ?6, ?7, ?8)`,
  )
    .bind(id, email, f.marketing_consent ?? 0, f.consent_at ?? null, f.consent_source ?? null, f.unsubscribed_at ?? null, f.verified === false ? null : 1, f.createdAt ?? 0)
    .run();
  return { id, email };
}

async function right(userId: string, scope: string, source: 'stripe' | 'manual' | 'free', createdAt: number, expiresAt: number | null = null) {
  await env.DB.prepare('INSERT INTO entitlements (id, user_id, scope, source, status, expires_at, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)')
    .bind(crypto.randomUUID(), userId, scope, source, 'active', expiresAt, createdAt)
    .run();
}

async function order(userId: string, email: string, at: number) {
  await env.DB.prepare(
    `INSERT INTO orders (id, user_id, email, stripe_session_id, amount, currency, items, status, created_at)
     VALUES (?, ?, ?, ?, 5900, 'eur', '[]', 'paid', ?)`,
  )
    .bind(crypto.randomUUID(), userId, email, `cs_${crypto.randomUUID()}`, at)
    .run();
}

const due = async (now: number) => (await dueLetters({ ...E, ...ON } as Env, now, 1000)).map((d) => `${d.email} ${d.logKey}`).sort();
const dueFor = async (email: string, now: number) => (await due(now)).filter((d) => d.startsWith(`${email} `));

describe('К1: вход по коду с новой почты', () => {
  it('К1: строка users с галочкой default, consent_at = created_at; /api/me marketingConsent true', async () => {
    const email = freshEmail('k1');
    const res = await login(email);
    expectDefault(await byEmail(email));
    expect(await meConsent(sessionCookie(res))).toBe(true);
  });

  it('К1: повторный вход существующей учётки без согласия галочку не ставит', async () => {
    const u = await insertUser({ marketing_consent: 0, consent_at: null, consent_source: null });
    await login(u.email);
    expect(await consentById(u.id)).toEqual({ marketing_consent: 0, consent_at: null, consent_source: null, unsubscribed_at: null });
  });

  it('К1: повторный вход отписавшейся отписку не снимает', async () => {
    const u = await insertUser({ marketing_consent: 0, consent_at: 10, consent_source: 'free', unsubscribed_at: 20 });
    const res = await login(u.email);
    expect(await consentById(u.id)).toEqual({ marketing_consent: 0, consent_at: 10, consent_source: 'free', unsubscribed_at: 20 });
    expect(await meConsent(sessionCookie(res))).toBe(false);
  });
});

describe('К2: оплата Stripe и ручная выдача на новую почту', () => {
  it('К2: учётка, созданная оплатой, с галочкой default', async () => {
    const email = freshEmail('k2-paid');
    const result = await fulfillCheckoutSession(E, checkoutSession({ email }) as unknown as CheckoutSession);
    expect(result.result).toBe('created');
    expectDefault(await byEmail(email));
  });

  it('К2: учётка, созданная ручной выдачей, с галочкой default', async () => {
    const { cookie } = await loginAs('boss@example.com');
    const email = freshEmail('k2-manual');
    const res = await call(grant, { cookie, body: { email, scope: 'zaryadka' } });
    expect(res.status).toBe(200);
    expectDefault(await byEmail(email));
  });

  it('К2: оплата на существующую почту без согласия его не ставит', async () => {
    const u = await insertUser({ email: freshEmail('k2-old') });
    await fulfillCheckoutSession(E, checkoutSession({ email: u.email }) as unknown as CheckoutSession);
    expect((await consentById(u.id)).marketing_consent).toBe(0);
  });
});

describe('К3, К4, К5: форма /free/', () => {
  it('К3: новая почта, consent true: free, consent_at не раньше запроса', async () => {
    const email = freshEmail('k3');
    const before = Math.floor(Date.now() / 1000);
    expect((await call(leads, { body: { email, consent: true } })).status).toBe(200);
    const r = await byEmail(email);
    expect(r.marketing_consent).toBe(1);
    expect(r.consent_source).toBe('free');
    expect(r.consent_at).toBeGreaterThanOrEqual(before);
    expect(r.unsubscribed_at).toBeNull();
  });

  it('К4: новая почта, consent false: согласия нет, поля пустые; урок выдан', async () => {
    const email = freshEmail('k4');
    expect((await call(leads, { body: { email, consent: false } })).status).toBe(200);
    const r = await byEmail(email);
    expect({ m: r.marketing_consent, at: r.consent_at, src: r.consent_source, un: r.unsubscribed_at }).toEqual({ m: 0, at: null, src: null, un: null });
    const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM entitlements WHERE user_id = ? AND source = 'free'").bind(r.id).first<{ n: number }>();
    expect(n!.n).toBe(1);
  });

  it('К4: поле consent не передано (или не true) у новой почты: тоже без согласия', async () => {
    for (const body of [{}, { consent: 'true' }, { consent: 1 }]) {
      const email = freshEmail('k4-miss');
      await call(leads, { body: { email, ...body } });
      expect((await byEmail(email)).marketing_consent).toBe(0);
    }
  });

  it('К4: сняла галочку на /free/, потом вошла по коду: согласие не появилось, /api/me false', async () => {
    const email = freshEmail('k4-login');
    await call(leads, { body: { email, consent: false } });
    const res = await login(email);
    const r = await byEmail(email);
    expect({ m: r.marketing_consent, at: r.consent_at, src: r.consent_source }).toEqual({ m: 0, at: null, src: null });
    expect(await meConsent(sessionCookie(res))).toBe(false);
  });

  // Круг 3: случай default переведён на К12 (дополнение SPEC от 20.12.2026), free и profile по К13 как раньше.
  it('К5, К12, К13: существующая учётка с согласием, consent false: free и profile все четыре поля прежние, default снято как в профиле', async () => {
    for (const src of ['free', 'profile']) {
      const u = await insertUser({ marketing_consent: 1, consent_at: 777, consent_source: src });
      await call(leads, { body: { email: u.email, consent: false } });
      expect(await consentById(u.id)).toEqual({ marketing_consent: 1, consent_at: 777, consent_source: src, unsubscribed_at: null });
    }
    const d = await insertUser({ marketing_consent: 1, consent_at: 777, consent_source: 'default' });
    await call(leads, { body: { email: d.email, consent: false } });
    expect(await consentById(d.id)).toEqual({ marketing_consent: 0, consent_at: 777, consent_source: 'default', unsubscribed_at: null });
  });

  it('К5: отписавшаяся, consent false и consent true: отписка остаётся', async () => {
    for (const consent of [false, true]) {
      const u = await insertUser({ marketing_consent: 0, consent_at: 100, consent_source: 'free', unsubscribed_at: 200 });
      await call(leads, { body: { email: u.email, consent } });
      expect((await consentById(u.id)).unsubscribed_at).toBe(200);
    }
  });

  // Круг 3: прежде ждал, что галочка default остаётся; К12 требует её снять.
  it('К12: учётка, созданная входом по коду (default), потом /free/ с consent false: согласие снято, остальное прежнее', async () => {
    const email = freshEmail('k5-login-first');
    const res = await login(email);
    const before = await byEmail(email);
    await call(leads, { body: { email, consent: false } });
    expect(await byEmail(email)).toEqual({ ...before, marketing_consent: 0 });
    expect(await meConsent(sessionCookie(res))).toBe(false);
  });

  it('К5: учётка, снявшая галочку в профиле, /free/ с consent true: согласие free заново (прежнее правило)', async () => {
    const u = await insertUser({ marketing_consent: 0, consent_at: 100, consent_source: 'profile' });
    const before = Math.floor(Date.now() / 1000);
    await call(leads, { body: { email: u.email, consent: true } });
    const r = await consentById(u.id);
    expect(r.marketing_consent).toBe(1);
    expect(r.consent_source).toBe('free');
    expect(r.consent_at).toBeGreaterThanOrEqual(before);
  });
});

describe('К6: миграция 0012', () => {
  it('К6: меняет только (а); (б)–(д) без изменений; повторный запуск ничего не меняет', async () => {
    const a = await insertUser({ createdAt: 1234 });
    const cases: Record<string, Partial<Consent>> = {
      b: { marketing_consent: 1, consent_at: 2000, consent_source: 'free' },
      c: { marketing_consent: 0, consent_at: 2000, consent_source: 'profile' },
      d: { marketing_consent: 0, consent_at: 2000, consent_source: 'free', unsubscribed_at: 3000 },
      e: { marketing_consent: 1, consent_at: 2000, consent_source: 'profile' },
      // отписалась, галочку раньше не ставила
      d2: { marketing_consent: 0, consent_at: null, consent_source: null, unsubscribed_at: 3000 },
    };
    const ids: Record<string, string> = {};
    const before: Record<string, Consent> = {};
    for (const [k, f] of Object.entries(cases)) {
      ids[k] = (await insertUser({ ...f, createdAt: 1234 })).id;
      before[k] = await consentById(ids[k]);
    }
    await migrate();
    expect(await consentById(a.id)).toEqual({ marketing_consent: 1, consent_at: 1234, consent_source: 'default', unsubscribed_at: null });
    for (const k of Object.keys(cases)) expect(await consentById(ids[k])).toEqual(before[k]);

    const snap = async () => (await env.DB.prepare('SELECT * FROM users ORDER BY id').all()).results;
    const s1 = await snap();
    await migrate();
    expect(await snap()).toEqual(s1);
  });

  it('К6: миграция не трогает другие поля (verified_at, created_at, utm, locale)', async () => {
    const u = await insertUser({ createdAt: 555, verified: false });
    await env.DB.prepare("UPDATE users SET utm_source = 'ig', locale = 'en' WHERE id = ?").bind(u.id).run();
    const row = async () =>
      env.DB.prepare('SELECT email, locale, utm_source, verified_at, created_at FROM users WHERE id = ?').bind(u.id).first();
    const before = await row();
    await migrate();
    expect(await row()).toEqual(before);
  });

  it('К6: порядок «миграция, потом новый код»: новая учётка со снятой галочкой на /free/ остаётся без согласия', async () => {
    await migrate();
    const email = freshEmail('k6-order');
    await call(leads, { body: { email, consent: false } });
    expect((await byEmail(email)).marketing_consent).toBe(0);
  });
});

describe('К7: цепочки после миграции', () => {
  const NOW = Date.UTC(2027, 1, 1, 9) / 1000;

  it('К7: (а) с уроком 20 дней назад: ни одного письма во все ближайшие 12 дней', async () => {
    const u = await insertUser({ createdAt: NOW - 20 * DAY });
    await right(u.id, 'free', 'free', NOW - 20 * DAY);
    await migrate();
    for (let h = 0; h <= 12 * 24; h += 3) expect(await dueFor(u.email, NOW + h * HOUR)).toEqual([]);
  });

  it('К7: учётка создана давно, урок 20 дней назад: писем нет', async () => {
    const u = await insertUser({ createdAt: NOW - 200 * DAY });
    await right(u.id, 'free', 'free', NOW - 20 * DAY);
    await migrate();
    for (let h = 0; h <= 12 * 24; h += 3) expect(await dueFor(u.email, NOW + h * HOUR)).toEqual([]);
  });

  it('К7: (а) с уроком 2 дня назад: lead-1 в его окне', async () => {
    const u = await insertUser({ createdAt: NOW - 2 * DAY });
    await right(u.id, 'free', 'free', NOW - 2 * DAY);
    expect(await dueFor(u.email, NOW)).toEqual([]); // до миграции без галочки писем нет
    await migrate();
    expect(await dueFor(u.email, NOW)).toEqual([`${u.email} lead-1`]);
  });

  it('К7: (а) с уроком 2 дня назад, но почта не подтверждена: писем нет', async () => {
    const u = await insertUser({ createdAt: NOW - 2 * DAY, verified: false });
    await right(u.id, 'free', 'free', NOW - 2 * DAY);
    await migrate();
    for (let h = 0; h <= 12 * 24; h += 6) expect(await dueFor(u.email, NOW + h * HOUR)).toEqual([]);
  });

  it('К7: снявшая галочку и отписавшаяся с уроком 2 дня назад: после миграции писем нет', async () => {
    const off = await insertUser({ createdAt: NOW - 2 * DAY, consent_at: NOW - DAY, consent_source: 'profile' });
    await right(off.id, 'free', 'free', NOW - 2 * DAY);
    const gone = await insertUser({ createdAt: NOW - 2 * DAY, unsubscribed_at: NOW - DAY });
    await right(gone.id, 'free', 'free', NOW - 2 * DAY);
    await migrate();
    for (let h = 0; h <= 12 * 24; h += 6) {
      expect(await dueFor(off.email, NOW + h * HOUR)).toEqual([]);
      expect(await dueFor(gone.email, NOW + h * HOUR)).toEqual([]);
    }
  });

  it('К7: новая учётка с /free/ со снятой галочкой, почта подтверждена: писем нет; с галочкой: lead-1', async () => {
    const no = freshEmail('k7-no');
    await call(leads, { body: { email: no, consent: false } });
    await login(no);
    const yes = freshEmail('k7-yes');
    await call(leads, { body: { email: yes, consent: true } });
    await login(yes);
    const t = Math.floor(Date.now() / 1000) + DAY + 60;
    expect(await dueFor(no, t)).toEqual([]);
    expect(await dueFor(yes, t)).toEqual([`${yes} lead-1`]);
  });
});

describe('К8: учётки с доступом', () => {
  it('К8: купившая и с ручным доступом: набор писем до и после миграции одинаковый, lead-* нет', async () => {
    const NOW = Date.UTC(2027, 1, 1, 9) / 1000;
    const paid = await insertUser({ createdAt: NOW });
    await order(paid.id, paid.email, NOW);
    await right(paid.id, 'postpartum', 'stripe', NOW, NOW + 60 * DAY);
    await right(paid.id, 'free', 'free', NOW);
    const manual = await insertUser({ createdAt: NOW });
    await right(manual.id, 'postpartum', 'manual', NOW, NOW + 30 * DAY);
    await right(manual.id, 'free', 'free', NOW);
    const times: number[] = [];
    for (let d = 0; d <= 30; d++) times.push(NOW + d * DAY + 60);
    const before: string[][] = [];
    for (const t of times) before.push(await due(t));
    await migrate();
    expect((await consentById(paid.id)).marketing_consent).toBe(1);
    expect((await consentById(manual.id)).marketing_consent).toBe(1);
    const after: string[][] = [];
    for (const t of times) after.push(await due(t));
    expect(after).toEqual(before);
    expect(after.flat().some((d) => d.includes(' lead-'))).toBe(false);
    expect(after.flat().length).toBeGreaterThan(0); // служебные письма есть и были
  });
});

describe('К9 (сервер): профиль', () => {
  it('К9: учётка из К1 снимает галочку в профиле: /api/me false, consent_at не меняется', async () => {
    const email = freshEmail('k9');
    const res = await login(email);
    const cookie = sessionCookie(res);
    const before = await byEmail(email);
    expect((await call(consentApi, { cookie, body: { consent: false } })).status).toBe(200);
    expect(await meConsent(cookie)).toBe(false);
    const after = await byEmail(email);
    expect(after.marketing_consent).toBe(0);
    expect(after.consent_at).toBe(before.consent_at);
  });
});
