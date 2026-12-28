import { env } from 'cloudflare:workers';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { onRequestPost as leads } from '../functions/api/leads';
import { onRequestPost as requestCode } from '../functions/api/auth/request-code';
import { onRequestPost as verifyCode } from '../functions/api/auth/verify-code';
import { saveLoginCode } from '../server/auth';
import { onRequestGet as meRoute } from '../functions/api/me';
import { call, freshEmail, freshIp, loginAs } from './helpers';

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

  // С 25.12.2026 галочки на форме нет: заявка сама даёт согласие на письма (форма шлёт consent: true), отключают его в кабинете
  describe('согласие на письма по умолчанию', () => {
    const consentOf = (email: string) =>
      env.DB.prepare('SELECT marketing_consent, consent_at, consent_source, unsubscribed_at FROM users WHERE email = ?')
        .bind(email)
        .first<{ marketing_consent: number; consent_at: number | null; consent_source: string | null; unsubscribed_at: number | null }>();

    it('заявка записывает согласие: когда и что оно по умолчанию; повторная заявка их не трогает', async () => {
      const email = freshEmail('consent');
      captureLog();
      const before = Math.floor(Date.now() / 1000);
      await call(leads, { body: { email, consent: true } });
      const first = await consentOf(email);
      expect(first).toMatchObject({ marketing_consent: 1, consent_source: 'default', unsubscribed_at: null });
      expect(first!.consent_at).toBeGreaterThanOrEqual(before);

      await env.DB.prepare('UPDATE users SET consent_at = 100 WHERE email = ?').bind(email).run();
      await call(leads, { body: { email, consent: true } });
      await call(leads, { body: { email, consent: false } });
      expect(await consentOf(email)).toMatchObject({ marketing_consent: 1, consent_at: 100, consent_source: 'default' });
    });

    it('учётке, которая согласия ещё не давала, заявка его даёт', async () => {
      const email = freshEmail('consent');
      captureLog();
      await call(leads, { body: { email, consent: false } });
      expect(await consentOf(email)).toEqual({ marketing_consent: 0, consent_at: null, consent_source: null, unsubscribed_at: null });
      await call(leads, { body: { email, consent: true } });
      expect(await consentOf(email)).toMatchObject({ marketing_consent: 1, consent_source: 'default' });
    });

    it('сняла галочку в кабинете: новая заявка согласие не возвращает', async () => {
      const email = freshEmail('consent');
      captureLog();
      await call(leads, { body: { email, consent: true } });
      // Так галочку снимает профиль кабинета (functions/api/consent.ts): только marketing_consent
      await env.DB.prepare('UPDATE users SET marketing_consent = 0, consent_at = 100 WHERE email = ?').bind(email).run();
      await call(leads, { body: { email, consent: true } });
      expect(await consentOf(email)).toEqual({ marketing_consent: 0, consent_at: 100, consent_source: 'default', unsubscribed_at: null });
    });

    it('отписалась из письма: новая заявка согласие не возвращает и отписку не снимает', async () => {
      const email = freshEmail('consent');
      captureLog();
      await call(leads, { body: { email, consent: true } });
      await env.DB.prepare('UPDATE users SET marketing_consent = 0, consent_at = 100, unsubscribed_at = 200 WHERE email = ?').bind(email).run();
      await call(leads, { body: { email, consent: true } });
      expect(await consentOf(email)).toEqual({ marketing_consent: 0, consent_at: 100, consent_source: 'default', unsubscribed_at: 200 });
    });
  });

  it('заявка со страницы одной тренировки запоминает, за каким видео пришли (users.lead_video)', async () => {
    captureLog();
    const videoOf = (email: string) =>
      env.DB.prepare('SELECT lead_video FROM users WHERE email = ?').bind(email).first<{ lead_video: string | null }>();

    const plain = freshEmail('plain');
    await call(leads, { body: { email: plain, consent: true } });
    expect(await videoOf(plain)).toEqual({ lead_video: null });

    const email = freshEmail('workout');
    await call(leads, { body: { email, consent: true, video: 'free-01' } });
    expect(await videoOf(email)).toEqual({ lead_video: 'free-01' });
    // Повторная заявка с общей страницы, с чужим id или с мусором запись не стирает и не портит
    await call(leads, { body: { email, consent: true } });
    await call(leads, { body: { email, consent: true, video: 'postpartum-01' } });
    await call(leads, { body: { email, consent: true, video: 42 } });
    expect(await videoOf(email)).toEqual({ lead_video: 'free-01' });

    // Видео не из бесплатного раздела не записывается, заявка при этом принята
    const other = freshEmail('other');
    const res = await call(leads, { body: { email: other, consent: true, video: 'postpartum-01' } });
    expect(res.status).toBe(200);
    expect(await videoOf(other)).toEqual({ lead_video: null });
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

describe('GET /api/me: за каким бесплатным видео пришла (user.leadVideo, 28.12.2026)', () => {
  const leadVideoOf = async (cookie: string) => ((await (await call(meRoute, { path: '/api/me', cookie })).json()) as { user: { leadVideo?: unknown } }).user.leadVideo;

  it('заявка со страницы тренировки: кабинет получает id её видео', async () => {
    const email = freshEmail('lead-me');
    await call(leads, { body: { email, consent: true, video: 'free-01' } });
    expect(await leadVideoOf((await loginAs(email)).cookie)).toBe('free-01');
  });

  it('вошла без заявки на видео: null', async () => {
    expect(await leadVideoOf((await loginAs(freshEmail('plain-me'))).cookie)).toBeNull();
  });
});
