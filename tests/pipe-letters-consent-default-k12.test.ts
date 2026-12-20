// Ревью letters-consent-default, круг 3: дополнение SPEC.md от 20.12.2026, критерии К12–К15.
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

interface Row {
  id: string;
  email: string;
  marketing_consent: number;
  consent_at: number | null;
  consent_source: string | null;
  unsubscribed_at: number | null;
  verified_at: number | null;
  created_at: number;
  locale: string;
  utm_source: string | null;
}

beforeEach(async () => {
  for (const table of ['email_log', 'rate_limits', 'entitlements', 'gifts', 'orders', 'sessions', 'users']) {
    await env.DB.prepare(`DELETE FROM ${table}`).run();
  }
  vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

async function row(email: string): Promise<Row | null> {
  return env.DB.prepare(
    'SELECT id, email, marketing_consent, consent_at, consent_source, unsubscribed_at, verified_at, created_at, locale, utm_source FROM users WHERE email = ?',
  )
    .bind(email)
    .first<Row>();
}
async function must(email: string): Promise<Row> {
  const r = await row(email);
  if (!r) throw new Error(`нет пользователя ${email}`);
  return r;
}

async function login(email: string): Promise<string> {
  await saveLoginCode(E, email, '123456');
  const res = await call(verifyCode, { body: { email, code: '123456' } });
  expect(res.status).toBe(200);
  return sessionCookie(res);
}

async function meConsent(cookie: string): Promise<boolean> {
  const res = await call(me, { cookie });
  expect(res.status).toBe(200);
  return ((await res.json()) as { user: { marketingConsent: boolean } }).user.marketingConsent;
}

async function lead(email: string, consent: boolean) {
  const res = await call(leads, { body: { email, consent } });
  expect(res.status).toBe(200);
}

async function migrate() {
  const m = (env as unknown as { TEST_MIGRATIONS: Array<{ name: string; queries: string[] }> }).TEST_MIGRATIONS.find(
    (x) => x.name === '0012_consent_default.sql',
  );
  if (!m) throw new Error('нет миграции 0012_consent_default.sql');
  for (const q of m.queries) await env.DB.prepare(q).run();
}

async function insertUser(f: Partial<Row> = {}) {
  const id = crypto.randomUUID();
  const email = f.email ?? freshEmail('k12');
  await env.DB.prepare(
    `INSERT INTO users (id, email, locale, marketing_consent, consent_at, consent_source, unsubscribed_at, verified_at, created_at)
     VALUES (?1, ?2, 'ru', ?3, ?4, ?5, ?6, ?7, ?8)`,
  )
    .bind(id, email, f.marketing_consent ?? 0, f.consent_at ?? null, f.consent_source ?? null, f.unsubscribed_at ?? null, f.verified_at === undefined ? 1 : f.verified_at, f.created_at ?? 0)
    .run();
  return { id, email };
}

async function freeRight(userId: string, at: number) {
  await env.DB.prepare("INSERT INTO entitlements (id, user_id, scope, source, status, created_at) VALUES (?, ?, 'free', 'free', 'active', ?)")
    .bind(crypto.randomUUID(), userId, at)
    .run();
}

const lettersFor = async (email: string, now: number) =>
  (await dueLetters({ ...E, ...ON } as Env, now, 1000)).filter((d) => d.email === email).map((d) => d.logKey);

/** Поля согласия без привязки к конкретной учётке (consent_at относительно created_at). */
const shape = (r: Row) => ({
  m: r.marketing_consent,
  src: r.consent_source,
  un: r.unsubscribed_at,
  at: r.consent_at === null ? null : r.consent_at - r.created_at,
});

describe('К12: снятая галочка на /free/ снимает согласие default у существующей учётки', () => {
  it('К12: тот же набор полей, что снятие галочки в профиле', async () => {
    const viaForm = freshEmail('k12-form');
    const viaProfile = freshEmail('k12-profile');
    await login(viaForm);
    const cookie = await login(viaProfile);
    expect((await call(consentApi, { cookie, body: { consent: false } })).status).toBe(200);

    const before = await must(viaForm);
    await lead(viaForm, false);
    const after = await must(viaForm);
    expect(shape(after)).toEqual(shape(await must(viaProfile)));
    expect(after).toEqual({ ...before, marketing_consent: 0 });
  });

  it('К12: /api/me отдаёт галочку снятой', async () => {
    const email = freshEmail('k12-me');
    const cookie = await login(email);
    expect(await meConsent(cookie)).toBe(true);
    await lead(email, false);
    expect(await meConsent(cookie)).toBe(false);
  });

  it('К12: dueLetters не даёт ни одного lead-* (урок 2 дня назад, почта подтверждена), а без снятия дал бы', async () => {
    const NOW = Date.UTC(2027, 1, 1, 9) / 1000;
    const off = await insertUser({ marketing_consent: 1, consent_at: NOW - 2 * DAY, consent_source: 'default', created_at: NOW - 2 * DAY });
    const on = await insertUser({ marketing_consent: 1, consent_at: NOW - 2 * DAY, consent_source: 'default', created_at: NOW - 2 * DAY });
    await freeRight(off.id, NOW - 2 * DAY);
    await freeRight(on.id, NOW - 2 * DAY);
    await lead(off.email, false);
    expect(await lettersFor(on.email, NOW)).toEqual(['lead-1']);
    for (let h = 0; h <= 12 * 24; h += 3) expect(await lettersFor(off.email, NOW + h * HOUR)).toEqual([]);
  });

  it('К12: повторный UPDATE из миграции 0012 её не трогает', async () => {
    const email = freshEmail('k12-mig');
    await login(email);
    await lead(email, false);
    const before = await must(email);
    await migrate();
    expect(await must(email)).toEqual(before);
    expect(before.marketing_consent).toBe(0);
  });

  it('К12: после снятия согласие не возвращают вход по коду, оплата, ручная выдача, повторная заявка без галочки', async () => {
    const email = freshEmail('k12-keep');
    await login(email);
    await lead(email, false);
    const off = await must(email);

    const cookie = await login(email);
    expect(await must(email)).toEqual(off);

    const paid = await fulfillCheckoutSession(E, checkoutSession({ email }) as unknown as CheckoutSession);
    expect(paid.result).not.toBe('error');
    expect(shape(await must(email))).toEqual(shape(off));

    const { cookie: admin } = await loginAs('boss@example.com');
    expect((await call(grant, { cookie: admin, body: { email, scope: 'zaryadka' } })).status).toBe(200);
    expect(shape(await must(email))).toEqual(shape(off));

    await lead(email, false);
    expect(shape(await must(email))).toEqual(shape(off));
    expect(await meConsent(cookie)).toBe(false);
  });

  it('К12: после снятия повторная заявка с галочкой даёт явное согласие free от времени заявки', async () => {
    const email = freshEmail('k12-again');
    await login(email);
    await lead(email, false);
    const t = Math.floor(Date.now() / 1000);
    await lead(email, true);
    const r = await must(email);
    expect(r.marketing_consent).toBe(1);
    expect(r.consent_source).toBe('free');
    expect(r.consent_at).toBeGreaterThanOrEqual(t);
  });

  it('К12: учётка default, уже снявшая галочку в профиле, заявка без галочки ничего не меняет', async () => {
    const u = await insertUser({ marketing_consent: 0, consent_at: 500, consent_source: 'default', created_at: 500 });
    const before = await must(u.email);
    await lead(u.email, false);
    expect(await must(u.email)).toEqual(before);
  });

  it('К12: снятая галочка не трогает UTM и прочие поля, урок выдаётся', async () => {
    const email = freshEmail('k12-utm');
    await login(email);
    await call(leads, { body: { email, consent: false, utm: { utm_source: 'ig' } } });
    const r = await must(email);
    expect(r.utm_source).toBe('ig');
    const n = await env.DB.prepare("SELECT COUNT(*) AS n FROM entitlements WHERE user_id = ? AND source = 'free'").bind(r.id).first<{ n: number }>();
    expect(n!.n).toBe(1);
  });
});

describe('К13: явное согласие снятой галочкой на /free/ не снимается', () => {
  it('К13: free и profile, включённые и выключенные: все поля прежние, /api/me прежний', async () => {
    for (const src of ['free', 'profile']) {
      for (const m of [1, 0]) {
        const email = freshEmail(`k13-${src}-${m}`);
        const cookie = await login(email);
        await env.DB.prepare('UPDATE users SET marketing_consent = ?, consent_at = 4242, consent_source = ? WHERE email = ?').bind(m, src, email).run();
        const before = await must(email);
        await lead(email, false);
        expect(await must(email)).toEqual(before);
        expect(await meConsent(cookie)).toBe(m === 1);
      }
    }
  });

  it('К13: явное согласие с уроком 2 дня назад после заявки без галочки: lead-1 по-прежнему приходит', async () => {
    const NOW = Date.UTC(2027, 1, 1, 9) / 1000;
    const u = await insertUser({ marketing_consent: 1, consent_at: NOW - 2 * DAY, consent_source: 'free', created_at: NOW - 2 * DAY });
    await freeRight(u.id, NOW - 2 * DAY);
    await lead(u.email, false);
    expect(await lettersFor(u.email, NOW)).toEqual(['lead-1']);
  });
});

describe('К14: отписавшаяся остаётся отписанной при любой галочке', () => {
  it('К14: источник default, free, profile или пустой; галочка снята и отмечена', async () => {
    for (const src of ['default', 'free', 'profile', null]) {
      for (const consent of [false, true]) {
        const email = freshEmail('k14');
        const cookie = await login(email);
        await env.DB.prepare('UPDATE users SET marketing_consent = 0, consent_at = ?, consent_source = ?, unsubscribed_at = 9999 WHERE email = ?')
          .bind(src === null ? null : 100, src, email)
          .run();
        await lead(email, consent);
        const r = await must(email);
        expect(r.unsubscribed_at).toBe(9999);
        expect(await meConsent(cookie)).toBe(false);
      }
    }
  });

  it('К14: отписавшаяся default с уроком 2 дня назад после заявки с галочкой и без: писем нет', async () => {
    const NOW = Date.UTC(2027, 1, 1, 9) / 1000;
    for (const consent of [false, true]) {
      const u = await insertUser({ marketing_consent: 0, consent_at: NOW - 2 * DAY, consent_source: 'default', unsubscribed_at: NOW - DAY, created_at: NOW - 2 * DAY });
      await freeRight(u.id, NOW - 2 * DAY);
      await lead(u.email, consent);
      for (let h = 0; h <= 12 * 24; h += 6) expect(await lettersFor(u.email, NOW + h * HOUR)).toEqual([]);
    }
  });
});

describe('К15: новая учётка со снятой галочкой создаётся без согласия одним шагом', () => {
  /** База, которая после вставки в users отказывает на всём, что ещё пишет в users или entitlements. */
  function failingAfterUserInsert() {
    const real = E.DB;
    let inserted = false;
    const db = new Proxy(real, {
      get(target, prop) {
        if (prop === 'prepare') {
          return (sql: string) => {
            const s = sql.replace(/\s+/g, ' ');
            if (inserted && /(UPDATE users|INSERT INTO entitlements|INSERT INTO users)/i.test(s)) throw new Error('сбой базы');
            const stmt = real.prepare(sql);
            if (/INSERT (OR IGNORE )?INTO users/i.test(s)) {
              return new Proxy(stmt, {
                get(t, p) {
                  if (p === 'bind') {
                    return (...args: unknown[]) => {
                      const b = t.bind(...args);
                      return new Proxy(b, {
                        get(bt, bp) {
                          if (bp === 'run') return async () => {
                            const r = await bt.run();
                            inserted = true;
                            return r;
                          };
                          const v = Reflect.get(bt, bp);
                          return typeof v === 'function' ? v.bind(bt) : v;
                        },
                      });
                    };
                  }
                  const v = Reflect.get(t, p);
                  return typeof v === 'function' ? v.bind(t) : v;
                },
              });
            }
            return stmt;
          };
        }
        const v = Reflect.get(target, prop);
        return typeof v === 'function' ? v.bind(target) : v;
      },
    });
    return { db, wasInserted: () => inserted };
  }

  it('К15: сбой базы сразу после вставки учётки: учётка уже без согласия (не default)', async () => {
    const email = freshEmail('k15-fail');
    const { db, wasInserted } = failingAfterUserInsert();
    await call(leads, { body: { email, consent: false }, env: { DB: db } as Partial<Env> }).catch(() => null);
    expect(wasInserted()).toBe(true);
    const r = await must(email);
    expect({ m: r.marketing_consent, at: r.consent_at, src: r.consent_source }).toEqual({ m: 0, at: null, src: null });
  });

  it('К15: обычный путь: новая учётка со снятой галочкой без согласия, /api/me false после входа', async () => {
    const email = freshEmail('k15');
    await lead(email, false);
    const r = await must(email);
    expect({ m: r.marketing_consent, at: r.consent_at, src: r.consent_source, un: r.unsubscribed_at }).toEqual({ m: 0, at: null, src: null, un: null });
    const cookie = await login(email);
    expect(await meConsent(cookie)).toBe(false);
    expect((await must(email)).consent_source).toBeNull();
  });

  it('К15: сбой после вставки при отмеченной галочке: учётка сразу с согласием free', async () => {
    const email = freshEmail('k15-yes');
    const t = Math.floor(Date.now() / 1000);
    const { db } = failingAfterUserInsert();
    await call(leads, { body: { email, consent: true }, env: { DB: db } as Partial<Env> }).catch(() => null);
    const r = await must(email);
    expect(r.marketing_consent).toBe(1);
    expect(r.consent_source).toBe('free');
    expect(r.consent_at).toBeGreaterThanOrEqual(t);
  });
});

describe('Прежние пути создания учётки после правки getOrCreateUser', () => {
  it('вход по коду, оплата, ручная выдача на новую почту: default, consent_at = created_at', async () => {
    const a = freshEmail('old-login');
    await login(a);
    const b = freshEmail('old-paid');
    await fulfillCheckoutSession(E, checkoutSession({ email: b }) as unknown as CheckoutSession);
    const c = freshEmail('old-grant');
    const { cookie } = await loginAs('boss@example.com');
    expect((await call(grant, { cookie, body: { email: c, scope: 'zaryadka' } })).status).toBe(200);
    for (const e of [a, b, c]) {
      const r = await must(e);
      expect({ m: r.marketing_consent, src: r.consent_source, at: r.consent_at }).toEqual({ m: 1, src: 'default', at: r.created_at });
    }
  });
});
