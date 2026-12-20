// Круг 3 задачи letters-consent-default (SPEC.md, дополнение от 20.12.2026, К12–К15):
// снятая галочка на /free/ снимает согласие по умолчанию, явное не трогает; новая учётка создаётся сразу с итогом.
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onRequestPost as leads } from '../functions/api/leads';
import { onRequestPost as verifyCode } from '../functions/api/auth/verify-code';
import { onRequestGet as me } from '../functions/api/me';
import { saveLoginCode } from '../server/auth';
import { dueLetters } from '../server/email-chains';
import type { Env } from '../server/env';
import { call, freshEmail, sessionCookie } from './helpers';

const DAY = 86400;
const E = env as unknown as Env;
const ON = { APP_ENV: 'production', EMAIL_CHAINS: 'on', RESEND_API_KEY: 're_test' } as Partial<Env>;

beforeEach(() => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
});
afterEach(() => vi.restoreAllMocks());

type Row = { marketing_consent: number; consent_at: number | null; consent_source: string | null; unsubscribed_at: number | null };

async function row(email: string) {
  const r = await env.DB.prepare('SELECT id, marketing_consent, consent_at, consent_source, unsubscribed_at, created_at FROM users WHERE email = ?')
    .bind(email)
    .first<Row & { id: string; created_at: number }>();
  if (!r) throw new Error(`нет пользователя ${email}`);
  return r;
}

const fields = ({ marketing_consent, consent_at, consent_source, unsubscribed_at }: Row) => ({ marketing_consent, consent_at, consent_source, unsubscribed_at });

async function login(email: string) {
  await saveLoginCode(E, email, '123456');
  const res = await call(verifyCode, { body: { email, code: '123456' } });
  expect(res.status).toBe(200);
  return sessionCookie(res);
}

async function meConsent(cookie: string) {
  const res = await call(me, { cookie });
  return ((await res.json()) as { user: { marketingConsent: boolean } }).user.marketingConsent;
}

async function migrate() {
  const m = (env as unknown as { TEST_MIGRATIONS: Array<{ name: string; queries: string[] }> }).TEST_MIGRATIONS.find(
    (x) => x.name === '0012_consent_default.sql',
  );
  if (!m) throw new Error('нет миграции 0012');
  for (const q of m.queries) await env.DB.prepare(q).run();
}

describe('К12: согласие default снимается снятой галочкой на /free/', () => {
  it('учётка из входа по коду, потом /free/ без галочки: как снятие в профиле, /api/me false, писем lead-* нет, 0012 не трогает', async () => {
    const email = freshEmail('k12-login');
    const cookie = await login(email);
    const before = await row(email);
    expect(before.consent_source).toBe('default');
    // урок «сегодня», почта подтверждена входом: без К12 пришёл бы lead-1
    expect((await call(leads, { body: { email, consent: false } })).status).toBe(200);

    const after = await row(email);
    expect(fields(after)).toEqual({ marketing_consent: 0, consent_at: before.consent_at, consent_source: 'default', unsubscribed_at: null });
    expect(await meConsent(cookie)).toBe(false);

    const now = Math.floor(Date.now() / 1000);
    for (let d = 0; d <= 12; d++) {
      const due = await dueLetters({ ...E, ...ON } as Env, now + d * DAY, 1000);
      expect(due.filter((x) => x.email === email && x.logKey.startsWith('lead-'))).toEqual([]);
    }

    await migrate();
    expect(fields(await row(email))).toEqual(fields(after));
  });

  it('повторная заявка с галочкой возвращает согласие: free и сейчас', async () => {
    const email = freshEmail('k12-back');
    await login(email);
    await call(leads, { body: { email, consent: false } });
    const t = Math.floor(Date.now() / 1000);
    await call(leads, { body: { email, consent: true } });
    const r = await row(email);
    expect(r.marketing_consent).toBe(1);
    expect(r.consent_source).toBe('free');
    expect(r.consent_at).toBeGreaterThanOrEqual(t);
  });
});

describe('К13, К14: явное согласие и отписка', () => {
  it('К13: согласие free или profile снятая галочка не меняет', async () => {
    for (const src of ['free', 'profile']) {
      const email = freshEmail(`k13-${src}`);
      await login(email);
      await env.DB.prepare('UPDATE users SET consent_source = ?, consent_at = 42 WHERE email = ?').bind(src, email).run();
      const before = fields(await row(email));
      await call(leads, { body: { email, consent: false } });
      expect(fields(await row(email))).toEqual(before);
    }
  });

  it('К14: отписавшаяся (в том числе с источником default) остаётся отписанной при любой галочке', async () => {
    for (const consent of [false, true]) {
      const email = freshEmail(`k14-${consent}`);
      await login(email);
      await env.DB.prepare('UPDATE users SET marketing_consent = 0, unsubscribed_at = 900 WHERE email = ?').bind(email).run();
      await call(leads, { body: { email, consent } });
      expect((await row(email)).unsubscribed_at).toBe(900);
    }
  });
});

describe('К15: новая учётка со снятой галочкой одним шагом', () => {
  it('сбой базы после создания учётки: она уже без согласия, а не с default', async () => {
    const email = freshEmail('k15-fail');
    const db = env.DB;
    const failing = new Proxy(db, {
      get(target, prop) {
        if (prop === 'prepare') {
          return (sql: string) => {
            if (/^\s*UPDATE users/i.test(sql)) throw new Error('db down');
            return target.prepare(sql);
          };
        }
        const v = Reflect.get(target, prop);
        return typeof v === 'function' ? v.bind(target) : v;
      },
    });
    await call(leads, { body: { email, consent: false }, env: { DB: failing } as Partial<Env> }).catch(() => undefined);
    expect(fields(await row(email))).toEqual({ marketing_consent: 0, consent_at: null, consent_source: null, unsubscribed_at: null });
  });

  it('новая учётка с галочкой создаётся сразу с free, consent_at = created_at', async () => {
    const email = freshEmail('k15-yes');
    await call(leads, { body: { email, consent: true } });
    const r = await row(email);
    expect(fields(r)).toEqual({ marketing_consent: 1, consent_at: r.created_at, consent_source: 'free', unsubscribed_at: null });
  });
});
