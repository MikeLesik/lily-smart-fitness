import { env } from 'cloudflare:workers';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { onRequestGet as complete } from '../functions/api/checkout/complete';
import { onRequestPost as checkout } from '../functions/api/checkout/index';
import { onRequestPost as webhook } from '../functions/api/stripe/webhook';
import { onRequestPost as verifyCode } from '../functions/api/auth/verify-code';
import { onRequestGet as playback } from '../functions/api/videos/[id]/playback';
import { onRequestGet as me } from '../functions/api/me';
import { onRequestGet as health } from '../functions/api/health';
import { onRequestGet as getCatalog } from '../functions/api/catalog';
import { onRequestGet as adminUsers } from '../functions/api/admin/users';
import { onRequestGet as telegramGet, onRequestPost as telegramPost } from '../functions/api/admin/telegram';
import { onRequest as apiMiddleware } from '../functions/api/_middleware';
import { onRequestPost as tgWebhook } from '../functions/api/telegram/webhook';
import { checkLoginCode, MAX_CODE_ATTEMPTS, saveLoginCode } from '../server/auth';
import { CABINET_CLIENT_VERSION, catalog, endOfDay, isComingSoon, SALE_CLOSE_SEC, setCatalogForTests, type Catalog } from '../server/catalog';
import { cleanRateLimits, hit } from '../server/ratelimit';
import { alert, saveChat, webhookSecret } from '../server/telegram';
import type { Env } from '../server/env';
import fixture from './fixtures/catalog.json';
import { call, freshEmail, grant, loginAs, sessionCookie, streamTestKey } from './helpers';
import { checkoutSession, stripeEvent, stripeSignature } from './stripe-mock';

// Проверки по итогам аудита 01.12.2026: вход после оплаты, предпросмотр, счётчик кодов, сбои внешних сервисов, Telegram.

const E = env as unknown as Env;
const TG = { TELEGRAM_BOT_TOKEN: '123:test-token' };

interface NetCall {
  host: string;
  path: string;
  method: string;
  json: any;
}

let restoreNet: (() => void) | null = null;
afterEach(() => {
  restoreNet?.();
  restoreNet = null;
  vi.useRealTimers();
  setCatalogForTests(fixture as unknown as Catalog);
});

/** Подменяет fetch для названных хостов; остальное идёт как было. */
function mockNet(handlers: Record<string, (call: NetCall) => { status?: number; body: unknown } | 'throw'>) {
  const calls: NetCall[] = [];
  const original = globalThis.fetch;
  const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input as RequestInfo, init);
    const url = new URL(req.url);
    const handler = handlers[url.hostname];
    if (!handler) return original(input as RequestInfo, init);
    const text = req.method === 'GET' ? '' : await req.text();
    let json: any = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = Object.fromEntries(new URLSearchParams(text));
    }
    const c: NetCall = { host: url.hostname, path: url.pathname, method: req.method, json };
    calls.push(c);
    const res = handler(c);
    if (res === 'throw') throw new TypeError('network down');
    return new Response(JSON.stringify(res.body), { status: res.status ?? 200, headers: { 'content-type': 'application/json' } });
  });
  restoreNet = () => spy.mockRestore();
  return calls;
}

const stripeWith = (session: Record<string, unknown>) => (c: NetCall) =>
  c.method === 'GET' && c.path === `/v1/checkout/sessions/${session.id}`
    ? { body: session }
    : { status: 404, body: { error: { code: 'resource_missing', message: 'No such resource' } } };

const telegramOk = (c: NetCall) => {
  if (c.path.endsWith('/getMe')) return { body: { ok: true, result: { username: 'lily_coach_bot', first_name: 'Lily coach' } } };
  if (c.path.endsWith('/getUpdates')) {
    return {
      body: {
        ok: true,
        result: [
          { update_id: 1, message: { chat: { id: 111, type: 'private', first_name: 'Лиля', last_name: 'Лесик', username: 'LilyLesik' } } },
          { update_id: 2, message: { chat: { id: 222, type: 'private', first_name: 'Михаил' } } },
          { update_id: 3, message: { chat: { id: 111, type: 'private', first_name: 'Лиля', last_name: 'Лесик', username: 'LilyLesik' } } },
        ],
      },
    };
  }
  return { body: { ok: true, result: { message_id: 1 } } };
};

const completePath = (id: unknown) => `/api/checkout/complete?session_id=${id}`;

async function markVerified(email: string) {
  await env.DB.prepare('UPDATE users SET verified_at = created_at WHERE email = ?').bind(email).run();
}

async function deliver(event: unknown, extraEnv: Partial<Env> = {}) {
  const raw = JSON.stringify(event);
  return call(webhook, { rawBody: raw, headers: { 'stripe-signature': await stripeSignature(raw) }, env: extraEnv });
}

describe('вход после оплаты: без кода только в новую запись', () => {
  it('в существующий кабинет по ссылке возврата не пускает: только код из письма, который уходит сразу', async () => {
    const victim = await loginAs(freshEmail('victim'));
    await markVerified(victim.email);
    const s = checkoutSession({ email: victim.email });
    mockNet({ 'api.stripe.com': stripeWith(s) });

    const res = await call(complete, { path: completePath(s.id) });
    expect(res.status).toBe(302);
    expect(res.headers.get('location')).toBe(`/login/?next=${encodeURIComponent('/account/?paid=yagodicy#/c/yagodicy')}&paid=1`);
    const setCookie = res.headers.get('set-cookie') ?? '';
    expect(setCookie).not.toContain('lily_session=');
    expect(setCookie).toContain(`lily_login_hint=${encodeURIComponent(victim.email)}`);
    expect(setCookie).not.toMatch(/HttpOnly/i);
    // Право выдано (деньги заплачены), код входа ждёт на почте владелицы
    const rights = await env.DB.prepare('SELECT scope FROM entitlements WHERE user_id = ?').bind(victim.userId).all();
    expect(rights.results.map((r) => r.scope)).toEqual(['yagodicy']);
    expect(await env.DB.prepare('SELECT 1 FROM login_codes WHERE email = ?').bind(victim.email).first()).not.toBeNull();
  });

  it('почта админа: без кода не пускает, даже если записи ещё не было', async () => {
    const s = checkoutSession({ email: 'lily.admin@example.com' });
    mockNet({ 'api.stripe.com': stripeWith(s) });
    const res = await call(complete, { path: completePath(s.id) });
    expect(res.headers.get('location')).toMatch(/^\/login\/\?next=/);
    expect(res.headers.get('set-cookie') ?? '').not.toContain('lily_session=');
  });

  it('запись с доступом, выданным вручную, тоже только по коду', async () => {
    const email = freshEmail('granted');
    const { getOrCreateUser } = await import('../server/db');
    const user = await getOrCreateUser(E, email);
    await grant(user.id, 'zaryadka');
    const s = checkoutSession({ email });
    mockNet({ 'api.stripe.com': stripeWith(s) });
    const res = await call(complete, { path: completePath(s.id) });
    expect(res.headers.get('set-cookie') ?? '').not.toContain('lily_session=');
    expect(res.headers.get('location')).toContain('/login/?next=');
  });

  it('покупка из своего кабинета: сразу на программу, новой сессии не нужно', async () => {
    const buyer = await loginAs(freshEmail('own'));
    await markVerified(buyer.email);
    const s = checkoutSession({ email: buyer.email });
    mockNet({ 'api.stripe.com': stripeWith(s) });
    const res = await call(complete, { path: completePath(s.id), cookie: buyer.cookie });
    expect(res.headers.get('location')).toBe('/account/?paid=yagodicy#/c/yagodicy');
    expect(res.headers.get('set-cookie')).toBeNull();
  });

  it('первый вход по коду подтверждает почту и закрывает сессии, выданные без кода', async () => {
    const s = checkoutSession();
    mockNet({ 'api.stripe.com': stripeWith(s) });
    const paid = await call(complete, { path: completePath(s.id) });
    const payerCookie = sessionCookie(paid);
    expect(payerCookie).toMatch(/^lily_session=/);
    expect((await (await call(me, { cookie: payerCookie })).json<{ user: unknown }>()).user).not.toBeNull();

    // Владелица почты входит по коду
    await saveLoginCode(E, s.customer_email, '123456');
    const login = await call(verifyCode, { body: { email: s.customer_email, code: '123456' } });
    expect(login.status).toBe(200);
    const ownerCookie = sessionCookie(login);
    expect((await (await call(me, { cookie: payerCookie })).json<{ user: unknown }>()).user).toBeNull();
    expect((await (await call(me, { cookie: ownerCookie })).json<{ user: unknown }>()).user).not.toBeNull();
    const row = await env.DB.prepare('SELECT verified_at FROM users WHERE email = ?').bind(s.customer_email).first<{ verified_at: number | null }>();
    expect(row!.verified_at).toBeGreaterThan(0);

    // Второй вход по коду чужие сессии уже не трогает
    await saveLoginCode(E, s.customer_email, '654321');
    await call(verifyCode, { body: { email: s.customer_email, code: '654321' } });
    expect((await (await call(me, { cookie: ownerCookie })).json<{ user: unknown }>()).user).not.toBeNull();
  });
});

describe('возврат из оплаты при сбоях', () => {
  it('Stripe не ответил: «оплата обрабатывается», а не «деньги не списаны»', async () => {
    mockNet({ 'api.stripe.com': () => ({ status: 500, body: { error: { message: 'boom' } } }) });
    const res = await call(complete, { path: completePath('cs_test_down') });
    expect(res.headers.get('location')).toBe('/checkout/success/?pending=1');
    restoreNet?.();
    mockNet({ 'api.stripe.com': () => 'throw' });
    const en = await call(complete, { path: completePath('cs_test_down2'), headers: { 'accept-language': 'en-GB,en;q=0.9' } });
    expect(en.headers.get('location')).toBe('/en/checkout/success/?pending=1');
  });

  it('сессии в Stripe нет: страница отмены', async () => {
    mockNet({ 'api.stripe.com': stripeWith({ id: 'cs_other' }) });
    expect((await call(complete, { path: completePath('cs_missing') })).headers.get('location')).toBe('/checkout/cancel/');
  });

  it('программу сняли с продажи во время оплаты: оплаченное всё равно засчитано', async () => {
    const c = structuredClone(fixture) as unknown as Catalog;
    c.categories.find((x) => x.slug === 'zaryadka')!.published = false;
    setCatalogForTests(c);
    const s = checkoutSession({ scope: 'zaryadka' });
    const res = await deliver(stripeEvent('checkout.session.completed', s));
    expect(res.status).toBe(200);
    const rights = await env.DB.prepare('SELECT e.scope FROM entitlements e JOIN users u ON u.id = e.user_id WHERE u.email = ?').bind(s.customer_email).all();
    expect(rights.results.map((r) => r.scope)).toEqual(['zaryadka']);
  });

  it('оплата за программу, которой нет в каталоге: заказ не создан, человеку уходит оповещение', async () => {
    await saveChat(E, '900', 'Дежурный', false, true);
    const calls = mockNet({ 'api.telegram.org': telegramOk });
    const s = checkoutSession({ scope: 'no-such-programme' });
    const res = await deliver(stripeEvent('checkout.session.completed', s), TG);
    expect(res.status).toBe(200);
    const sent = calls.filter((c) => c.path.endsWith('/sendMessage'));
    expect(sent).toHaveLength(1);
    expect(sent[0].json.chat_id).toBe('900');
    expect(sent[0].json.text).toContain('заказ не создан');
    expect(sent[0].json.text).toContain(s.id);
    await env.DB.prepare('DELETE FROM notify_chats').run();
  });
});

describe('код входа: попытки считаются до сравнения', () => {
  it('пачка одновременных неверных кодов тратит столько же попыток, сколько запросов', async () => {
    const email = freshEmail('race');
    await saveLoginCode(E, email, '111111');
    const results = await Promise.all(Array.from({ length: 12 }, (_, i) => checkLoginCode(E, email, String(200000 + i))));
    const invalid = results.filter((r) => !r.ok && r.error === 'invalid_code');
    expect(invalid.length).toBeLessThanOrEqual(MAX_CODE_ATTEMPTS - 1);
    expect(results.some((r) => r.ok)).toBe(false);
    // Код сгорел: верный уже не подходит
    expect(await checkLoginCode(E, email, '111111')).toEqual({ ok: false, error: 'code_expired' });
  });

  it('верный код срабатывает один раз, даже если его прислали дважды одновременно', async () => {
    const email = freshEmail('twice');
    await saveLoginCode(E, email, '222222');
    const results = await Promise.all([checkLoginCode(E, email, '222222'), checkLoginCode(E, email, '222222')]);
    expect(results.filter((r) => r.ok)).toHaveLength(1);
  });

  it('пятая неверная попытка сжигает код, как раньше', async () => {
    const email = freshEmail('five');
    await saveLoginCode(E, email, '333333');
    for (let i = 1; i < MAX_CODE_ATTEMPTS; i++) {
      expect(await checkLoginCode(E, email, '000000')).toEqual({ ok: false, error: 'invalid_code', attemptsLeft: MAX_CODE_ATTEMPTS - i });
    }
    expect(await checkLoginCode(E, email, '000000')).toEqual({ ok: false, error: 'too_many_attempts' });
    expect(await checkLoginCode(E, email, '333333')).toEqual({ ok: false, error: 'code_expired' });
  });

  it('проверок кода на одну почту не больше 25 в час, с любых адресов', async () => {
    const email = freshEmail('limit');
    let last = 0;
    for (let i = 0; i < 26; i++) last = (await call(verifyCode, { body: { email, code: '000000' } })).status;
    expect(last).toBe(429);
  });
});

describe('предпросмотр: платное видео только админам', () => {
  it('покупательница с правом на предпросмотре видео не получает, админ получает; превью открыто', async () => {
    const key = await streamTestKey();
    const preview = { ...key.env, APP_ENV: 'preview' };
    const buyer = await loginAs();
    await grant(buyer.userId, 'yagodicy');
    const denied = await call(playback, { cookie: buyer.cookie, params: { id: 'yagodicy-01' }, env: preview });
    expect(denied.status).toBe(403);
    expect(await denied.json()).toMatchObject({ error: 'forbidden' });

    const boss = await loginAs('boss@example.com');
    await grant(boss.userId, 'yagodicy');
    expect((await call(playback, { cookie: boss.cookie, params: { id: 'yagodicy-01' }, env: preview })).status).toBe(200);
    // Превью и бесплатный урок работают как обычно
    expect((await call(playback, { params: { id: 'yagodicy-preview' }, env: preview })).status).toBe(200);
    expect((await call(playback, { cookie: buyer.cookie, params: { id: 'free-01' }, env: preview })).status).toBe(200);
    // На боевом сайте правило не действует
    expect((await call(playback, { cookie: buyer.cookie, params: { id: 'yagodicy-01' }, env: { ...key.env, APP_ENV: 'production' } })).status).toBe(200);
  });
});

describe('уведомления в Telegram', () => {
  async function clearChats() {
    await env.DB.prepare('DELETE FROM notify_chats').run();
  }

  it('новая покупка: сообщение тем, кто подписан на покупки; сбои им не приходят', async () => {
    await clearChats();
    await saveChat(E, '111', 'Лиля', true, false);
    await saveChat(E, '222', 'Михаил', false, true);
    const calls = mockNet({ 'api.telegram.org': telegramOk });
    const s = checkoutSession({ scope: 'yagodicy', metadata: { brand: 'lily', scope: 'yagodicy', utm_source: 'instagram', utm_campaign: 'bio' } });
    await deliver(stripeEvent('checkout.session.completed', s), TG);

    const sent = calls.filter((c) => c.path.endsWith('/sendMessage'));
    expect(sent).toHaveLength(1);
    expect(sent[0].path).toBe('/bot123:test-token/sendMessage');
    expect(sent[0].json.chat_id).toBe('111');
    const text: string = sent[0].json.text;
    expect(text).toContain('Новая покупка');
    expect(text).toContain('39 €');
    expect(text).toContain(s.customer_email);
    expect(text).toContain('instagram / bio');
    expect(text).toMatch(/Заказ [0-9A-F]{4}-[0-9A-F]{4}/);
    // Среда не боевая: пометка, чтобы тестовую покупку не приняли за настоящую
    expect(text.startsWith('[test] ')).toBe(true);

    // Повтор того же события второго сообщения не даёт
    await deliver(stripeEvent('checkout.session.completed', s), TG);
    expect(calls.filter((c) => c.path.endsWith('/sendMessage'))).toHaveLength(1);
    await clearChats();
  });

  it('полный возврат: одно сообщение о закрытом доступе', async () => {
    await clearChats();
    await saveChat(E, '111', 'Лиля', true, false);
    const calls = mockNet({ 'api.telegram.org': telegramOk });
    const s = checkoutSession({ payment_intent: 'pi_refund_notify' });
    await deliver(stripeEvent('checkout.session.completed', s), TG);
    await deliver(stripeEvent('charge.refunded', { payment_intent: 'pi_refund_notify', refunded: true }), TG);
    await deliver(stripeEvent('charge.refunded', { payment_intent: 'pi_refund_notify', refunded: true }), TG);
    const texts = calls.filter((c) => c.path.endsWith('/sendMessage')).map((c) => c.json.text as string);
    expect(texts.filter((t) => t.includes('Возврат'))).toHaveLength(1);
    expect(texts.find((t) => t.includes('Возврат'))).toContain('Доступ закрыт');
    await clearChats();
  });

  it('без ключа бота и при сбое Telegram оплата засчитывается как обычно', async () => {
    await clearChats();
    await saveChat(E, '111', 'Лиля', true, false);
    const calls = mockNet({ 'api.telegram.org': () => 'throw' });
    const a = checkoutSession();
    expect((await deliver(stripeEvent('checkout.session.completed', a))).status).toBe(200);
    expect(calls).toHaveLength(0);
    const b = checkoutSession();
    expect((await deliver(stripeEvent('checkout.session.completed', b), TG)).status).toBe(200);
    expect(await env.DB.prepare('SELECT 1 FROM orders WHERE email = ?').bind(b.customer_email).first()).not.toBeNull();
    await clearChats();
  });

  it('один и тот же сбой шлётся не чаще раза в десять минут', async () => {
    await clearChats();
    await saveChat(E, '222', 'Михаил', false, true);
    const calls = mockNet({ 'api.telegram.org': telegramOk });
    const withBot = { ...E, ...TG } as Env;
    const key = `test-${Date.now()}`;
    await alert(withBot, key, 'первый');
    await alert(withBot, key, 'второй');
    const sent = calls.filter((c) => c.path.endsWith('/sendMessage'));
    expect(sent).toHaveLength(1);
    expect(sent[0].json.text).toContain('Сбой на lily.coach');
    await clearChats();
  });

  it('необработанная ошибка сервера: ответ 500 и оповещение', async () => {
    await clearChats();
    await saveChat(E, '222', 'Михаил', false, true);
    const calls = mockNet({ 'api.telegram.org': telegramOk });
    const background: Promise<unknown>[] = [];
    const res = await apiMiddleware({
      request: new Request(`https://lily.coach/api/boom-${Date.now()}`),
      env: { ...E, ...TG },
      waitUntil: (p: Promise<unknown>) => background.push(p),
      next: async () => {
        throw new Error('kaboom');
      },
    } as any);
    await Promise.allSettled(background);
    expect(res.status).toBe(500);
    const sent = calls.filter((c) => c.path.endsWith('/sendMessage'));
    expect(sent).toHaveLength(1);
    expect(sent[0].json.text).toContain('kaboom');
    await clearChats();
  });

  it('админка: список тех, кто написал боту, подключение, настройка, отключение', async () => {
    await clearChats();
    await env.DB.prepare('DELETE FROM telegram_seen').run();
    const calls = mockNet({ 'api.telegram.org': telegramOk });
    // С 05.12.2026 список «написали боту» приходит через вебхук: Лиля и Михаил нажали «Старт»
    const secret = await webhookSecret(E);
    const start = (chat: unknown) =>
      call(tgWebhook, { rawBody: JSON.stringify({ message: { chat, text: '/start' } }), headers: { 'x-telegram-bot-api-secret-token': secret }, env: TG });
    await start({ id: 111, type: 'private', first_name: 'Лиля', last_name: 'Лесик', username: 'LilyLesik' });
    await start({ id: 222, type: 'private', first_name: 'Михаил' });
    const boss = await loginAs('boss@example.com');
    const stranger = await loginAs();
    expect((await call(telegramGet, { cookie: stranger.cookie, env: TG })).status).toBe(403);
    expect((await call(telegramPost, { cookie: stranger.cookie, env: TG, body: { action: 'add', chatId: '111' } })).status).toBe(403);

    // Без ключа бота админка честно говорит, что бот не настроен
    expect(await (await call(telegramGet, { cookie: boss.cookie })).json()).toMatchObject({ configured: false, candidates: [] });

    const first = await (await call(telegramGet, { cookie: boss.cookie, env: TG })).json<any>();
    expect(first.bot).toEqual({ username: 'lily_coach_bot', name: 'Lily coach' });
    expect([...first.candidates].sort((a: any, b: any) => a.chatId.localeCompare(b.chatId))).toEqual([
      { chatId: '111', title: 'Лиля Лесик', username: 'LilyLesik' },
      { chatId: '222', title: 'Михаил', username: null },
    ]);

    // Подключить можно только того, кто сам написал боту
    expect((await call(telegramPost, { cookie: boss.cookie, env: TG, body: { action: 'add', chatId: '999' } })).status).toBe(400);
    expect((await call(telegramPost, { cookie: boss.cookie, env: TG, body: { action: 'add', chatId: '111' } })).status).toBe(200);
    const hello = calls.filter((c) => c.path.endsWith('/sendMessage'));
    expect(hello).toHaveLength(1);
    expect(hello[0].json.chat_id).toBe('111');

    const second = await (await call(telegramGet, { cookie: boss.cookie, env: TG })).json<any>();
    expect(second.chats).toEqual([{ chatId: '111', title: 'Лиля Лесик (@LilyLesik)', purchases: true, alerts: false, questions: true, chat: true }]);
    expect(second.candidates.map((c: any) => c.chatId)).toEqual(['222']);

    expect((await call(telegramPost, { cookie: boss.cookie, env: TG, body: { action: 'set', chatId: '111', purchases: true, alerts: true } })).status).toBe(200);
    expect((await (await call(telegramGet, { cookie: boss.cookie, env: TG })).json<any>()).chats[0]).toMatchObject({ purchases: true, alerts: true });
    expect((await call(telegramPost, { cookie: boss.cookie, env: TG, body: { action: 'test', chatId: '111' } })).status).toBe(200);
    expect((await call(telegramPost, { cookie: boss.cookie, env: TG, body: { action: 'remove', chatId: '111' } })).status).toBe(200);
    expect((await (await call(telegramGet, { cookie: boss.cookie, env: TG })).json<any>()).chats).toEqual([]);
  });

  it('ошибка Telegram в админке приходит текстом, ключ бота наружу не попадает', async () => {
    mockNet({ 'api.telegram.org': () => ({ status: 401, body: { ok: false, description: 'Unauthorized' } }) });
    const boss = await loginAs('boss@example.com');
    const body = await (await call(telegramGet, { cookie: boss.cookie, env: TG })).text();
    expect(body).toContain('Unauthorized');
    expect(body).not.toContain('test-token');
  });
});

describe('письмо о покупке повторяется, если не ушло', () => {
  it('сбой почты: отметки нет, при открытии кабинета письмо уходит', async () => {
    const mail = { RESEND_API_KEY: 're_test' };
    let fail = true;
    const calls = mockNet({ 'api.resend.com': () => (fail ? { status: 500, body: { message: 'down' } } : { body: { id: 'ok' } }) });
    const s = checkoutSession();
    expect((await deliver(stripeEvent('checkout.session.completed', s), mail)).status).toBe(200);
    const order = () => env.DB.prepare('SELECT id, purchase_email_at FROM orders WHERE email = ?').bind(s.customer_email).first<{ id: string; purchase_email_at: number | null }>();
    expect((await order())!.purchase_email_at).toBeNull();
    expect(calls).toHaveLength(1);

    // Почта ожила. Заказ старше двух минут, покупательница открыла кабинет
    fail = false;
    await env.DB.prepare('UPDATE orders SET created_at = created_at - 600 WHERE email = ?').bind(s.customer_email).run();
    const buyer = await loginAs(s.customer_email);
    await call(me, { cookie: buyer.cookie, env: mail });
    expect((await order())!.purchase_email_at).toBeGreaterThan(0);
    expect(calls).toHaveLength(2);
    expect(calls[1].json.to).toEqual([s.customer_email]);

    // Третьего письма нет
    await call(me, { cookie: buyer.cookie, env: mail });
    expect(calls).toHaveLength(2);
  });
});

describe('прочее из аудита', () => {
  it('/api/health: 200, пока база отвечает', async () => {
    const res = await call(health);
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true });
    const bad = await call(health, { env: { APP_ENV: 'production', RESEND_API_KEY: undefined } });
    expect(bad.status).toBe(503);
    expect((await bad.json<{ failed: string[] }>()).failed).toContain('email');
  });

  it('админка показывает больше ста пользователей', async () => {
    const now = Math.floor(Date.now() / 1000);
    const tag = `bulk${Date.now()}`;
    const rows = Array.from({ length: 130 }, (_, i) =>
      env.DB.prepare('INSERT INTO users (id, email, created_at) VALUES (?, ?, ?)').bind(crypto.randomUUID(), `${tag}-${i}@example.com`, now),
    );
    await env.DB.batch(rows);
    const boss = await loginAs('boss@example.com');
    const res = await call(adminUsers, { cookie: boss.cookie, path: `/api/admin/users?q=${tag}&limit=500` });
    expect(res.status).toBe(200);
    expect((await res.json<{ users: unknown[] }>()).users).toHaveLength(130);
  });

  it('таблица лимитов не хранит адреса и чистится', async () => {
    const ip = '198.51.100.77';
    await hit(E, `checkout:ip:${ip}`, 5, 3600);
    const rows = await env.DB.prepare('SELECT key FROM rate_limits').all<{ key: string }>();
    expect(rows.results.some((r) => r.key.includes(ip))).toBe(false);
    expect(rows.results.every((r) => /^[0-9a-f]{64}$/.test(r.key))).toBe(true);

    await env.DB.prepare("INSERT OR REPLACE INTO rate_limits (key, window_start, count) VALUES ('old-key', 1000, 3)").run();
    await cleanRateLimits(E);
    expect(await env.DB.prepare("SELECT 1 FROM rate_limits WHERE key = 'old-key'").first()).toBeNull();
  });

  it('каталог называет версию кабинета и вид каждого видео', async () => {
    const body = await (await call(getCatalog)).json<{ client: number; categories: Array<{ slug: string; videos: Array<{ id: string; kind: string }> }> }>();
    expect(body.client).toBe(CABINET_CLIENT_VERSION);
    const videos = body.categories.find((c) => c.slug === 'yagodicy')!.videos;
    expect(videos.find((v) => v.id === 'yagodicy-preview')!.kind).toBe('preview');
    expect(videos.find((v) => v.id === 'yagodicy-01')!.kind).toBe('workout');
  });

  it('доступ до даты: продажа закрывается за час до конца, страница оплаты не живёт дольше доступа', async () => {
    const c = structuredClone(fixture) as unknown as Catalog;
    const program = c.categories.find((x) => x.slug === 'postpartum')!;
    delete program.accessDays;
    program.accessUntil = '2027-01-31';
    setCatalogForTests(c);
    const end = endOfDay('2027-01-31');
    const live = catalog.categories.find((x) => x.slug === 'postpartum')!;

    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date((end - SALE_CLOSE_SEC - 60) * 1000));
    expect(isComingSoon(live)).toBe(false);
    vi.setSystemTime(new Date((end - SALE_CLOSE_SEC + 60) * 1000));
    expect(isComingSoon(live)).toBe(true);

    // За пять часов до конца страница оплаты закрывается вместе с доступом, а не через сутки
    vi.setSystemTime(new Date((end - 5 * 3600) * 1000));
    const calls = mockNet({
      'api.stripe.com': (call) =>
        call.path === '/v1/prices' ? { body: { data: [{ id: 'price_x' }] } } : { body: { id: 'cs_test_until', url: 'https://checkout.stripe.com/c/pay/cs_test_until' } },
    });
    const res = await call(checkout, { body: { scope: 'postpartum', email: freshEmail() } });
    expect(res.status).toBe(200);
    const created = calls.find((x) => x.path === '/v1/checkout/sessions')!.json;
    expect(Number(created.expires_at)).toBe(end);
    expect(created.allow_promotion_codes).toBeUndefined();
  });
});
