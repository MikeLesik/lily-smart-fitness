import { env } from 'cloudflare:workers';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { onRequestPost as leads } from '../functions/api/leads';
import { onRequestPost as requestCode } from '../functions/api/auth/request-code';
import { onRequestPost as verifyCode } from '../functions/api/auth/verify-code';
import { saveLoginCode } from '../server/auth';
import { call, freshEmail, freshIp } from './helpers';

afterEach(() => vi.restoreAllMocks());

function captureLog() {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  return () => log.mock.calls.map((a) => a.join(' ')).join('\n');
}

async function userRow(email: string) {
  return env.DB.prepare('SELECT id, locale, marketing_consent, utm_source, utm_medium, utm_campaign FROM users WHERE email = ?')
    .bind(email)
    .first<{ id: string; locale: string; marketing_consent: number; utm_source: string | null; utm_medium: string | null; utm_campaign: string | null }>();
}

async function freeRights(email: string) {
  const { results } = await env.DB.prepare(
    "SELECT e.scope, e.source, e.status FROM entitlements e JOIN users u ON u.id = e.user_id WHERE u.email = ?",
  )
    .bind(email)
    .all();
  return results;
}

describe('POST /api/leads', () => {
  it('создаёт пользователя с согласием, UTM и языком, выдаёт право free и шлёт код', async () => {
    const email = freshEmail('lead');
    const out = captureLog();
    const res = await call(leads, {
      body: { email, consent: true, locale: 'en', utm: { utm_source: 'instagram', utm_medium: 'bio', utm_campaign: 'nov' } },
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    expect(await userRow(email)).toMatchObject({
      locale: 'en',
      marketing_consent: 1,
      utm_source: 'instagram',
      utm_medium: 'bio',
      utm_campaign: 'nov',
    });
    expect(await freeRights(email)).toEqual([{ scope: 'free', source: 'free', status: 'active' }]);
    expect(out()).toMatch(new RegExp(`${email}[\\s\\S]*\\d{6}`));
  });

  it('повторная заявка не дублирует право, не снимает согласие и не перезаписывает первое касание', async () => {
    const email = freshEmail('lead');
    captureLog();
    await call(leads, { body: { email, consent: true, utm: { utm_source: 'instagram' } } });
    await call(leads, { body: { email, consent: false, utm: { utm_source: 'google' } } });
    expect(await freeRights(email)).toHaveLength(1);
    expect(await userRow(email)).toMatchObject({ marketing_consent: 1, utm_source: 'instagram' });
  });

  it('новое согласие записывает consent_at и consent_source; повтор и заявка без галочки их не трогают; отписку не снимает', async () => {
    const email = freshEmail('consent');
    captureLog();
    const consentOf = () =>
      env.DB.prepare('SELECT marketing_consent, consent_at, consent_source, unsubscribed_at FROM users WHERE email = ?')
        .bind(email)
        .first<{ marketing_consent: number; consent_at: number | null; consent_source: string | null; unsubscribed_at: number | null }>();

    await call(leads, { body: { email, consent: false } });
    expect(await consentOf()).toEqual({ marketing_consent: 0, consent_at: null, consent_source: null, unsubscribed_at: null });

    const before = Math.floor(Date.now() / 1000);
    await call(leads, { body: { email, consent: true } });
    const first = await consentOf();
    expect(first).toMatchObject({ marketing_consent: 1, consent_source: 'free' });
    expect(first!.consent_at).toBeGreaterThanOrEqual(before);

    await env.DB.prepare('UPDATE users SET consent_at = 100 WHERE email = ?').bind(email).run();
    await call(leads, { body: { email, consent: true } });
    await call(leads, { body: { email, consent: false } });
    expect(await consentOf()).toMatchObject({ marketing_consent: 1, consent_at: 100, consent_source: 'free' });

    // Отписалась, потом кто-то снова поставил галочку на /free/: согласие записано, отписка осталась
    await env.DB.prepare('UPDATE users SET marketing_consent = 0, unsubscribed_at = 200 WHERE email = ?').bind(email).run();
    await call(leads, { body: { email, consent: true } });
    const again = await consentOf();
    expect(again).toMatchObject({ marketing_consent: 1, consent_source: 'free', unsubscribed_at: 200 });
    expect(again!.consent_at).toBeGreaterThanOrEqual(before);
  });

  it('галочка по умолчанию: новая почта с галочкой получает free и сейчас, без галочки остаётся без согласия', async () => {
    captureLog();
    const consentOf = (email: string) =>
      env.DB.prepare('SELECT marketing_consent, consent_at, consent_source, unsubscribed_at FROM users WHERE email = ?')
        .bind(email)
        .first<{ marketing_consent: number; consent_at: number | null; consent_source: string | null; unsubscribed_at: number | null }>();

    const yes = freshEmail('default-yes');
    const before = Math.floor(Date.now() / 1000);
    expect((await call(leads, { body: { email: yes, consent: true } })).status).toBe(200);
    const y = await consentOf(yes);
    expect(y).toMatchObject({ marketing_consent: 1, consent_source: 'free', unsubscribed_at: null });
    expect(y!.consent_at).toBeGreaterThanOrEqual(before);

    const no = freshEmail('default-no');
    expect((await call(leads, { body: { email: no, consent: false } })).status).toBe(200);
    expect(await consentOf(no)).toEqual({ marketing_consent: 0, consent_at: null, consent_source: null, unsubscribed_at: null });
    expect(await freeRights(no)).toEqual([{ scope: 'free', source: 'free', status: 'active' }]);
  });

  it('у существующей учётки снятая галочка на /free/ снимает только согласие default (К12–К14), отписку не трогает', async () => {
    captureLog();
    const consentOf = (email: string) =>
      env.DB.prepare('SELECT marketing_consent, consent_at, consent_source, unsubscribed_at FROM users WHERE email = ?')
        .bind(email)
        .first<{ marketing_consent: number; consent_at: number | null; consent_source: string | null; unsubscribed_at: number | null }>();
    const insert = (email: string, consent: number, at: number | null, source: string | null, unsub: number | null) =>
      env.DB.prepare(
        'INSERT INTO users (id, email, created_at, marketing_consent, consent_at, consent_source, unsubscribed_at) VALUES (?, ?, 0, ?, ?, ?, ?)',
      )
        .bind(crypto.randomUUID(), email, consent, at, source, unsub)
        .run();

    const agreed = freshEmail('default-agreed');
    await insert(agreed, 1, 0, 'default', null);
    await call(leads, { body: { email: agreed, consent: false } });
    expect(await consentOf(agreed)).toEqual({ marketing_consent: 0, consent_at: 0, consent_source: 'default', unsubscribed_at: null });

    for (const src of ['free', 'profile']) {
      const explicit = freshEmail(`default-explicit-${src}`);
      await insert(explicit, 1, 50, src, null);
      await call(leads, { body: { email: explicit, consent: false } });
      expect(await consentOf(explicit)).toEqual({ marketing_consent: 1, consent_at: 50, consent_source: src, unsubscribed_at: null });
    }

    const gone = freshEmail('default-gone');
    await insert(gone, 0, 100, 'free', 200);
    await call(leads, { body: { email: gone, consent: false } });
    expect(await consentOf(gone)).toEqual({ marketing_consent: 0, consent_at: 100, consent_source: 'free', unsubscribed_at: 200 });
  });

  it('ответ одинаковый для нового и существующего пользователя', async () => {
    captureLog();
    const existing = freshEmail('old');
    await env.DB.prepare('INSERT INTO users (id, email, created_at) VALUES (?, ?, 0)').bind(crypto.randomUUID(), existing).run();
    const a = await call(leads, { body: { email: existing } });
    const b = await call(leads, { body: { email: freshEmail('new') } });
    expect(a.status).toBe(200);
    expect(b.status).toBe(a.status);
    expect(await b.json()).toEqual(await a.json());
  });

  it('некорректный email 400, без Turnstile при заданном секрете 400', async () => {
    expect((await call(leads, { body: { email: 'nope' } })).status).toBe(400);
    const res = await call(leads, { body: { email: freshEmail() }, env: { TURNSTILE_SECRET_KEY: 'x' } });
    expect(await res.json()).toEqual({ error: 'captcha_failed' });
  });

  it('лимит заявок с одного IP', async () => {
    captureLog();
    const ip = freshIp();
    let last = 0;
    for (let i = 0; i < 21; i++) last = (await call(leads, { ip, body: { email: freshEmail() } })).status;
    expect(last).toBe(429);
  });
});

describe('язык писем и пользователя', () => {
  it('request-code с locale en шлёт английское письмо', async () => {
    const out = captureLog();
    await call(requestCode, { body: { email: freshEmail(), locale: 'en' } });
    expect(out()).toContain('Your sign-in code');
  });

  it('по умолчанию письмо на русском', async () => {
    const out = captureLog();
    await call(requestCode, { body: { email: freshEmail() } });
    expect(out()).toContain('Код для входа');
  });

  it('verify-code с locale en создаёт пользователя с языком en', async () => {
    const email = freshEmail();
    await saveLoginCode(env, email, '123456');
    await call(verifyCode, { body: { email, code: '123456', locale: 'en' } });
    expect((await userRow(email))!.locale).toBe('en');
  });
});
