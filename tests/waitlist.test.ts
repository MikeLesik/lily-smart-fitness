// Лист ожидания программы «Скоро» (с 05.12.2026): functions/api/waitlist.ts, functions/api/admin/waitlist.ts, server/waitlist.ts.
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onRequestPost as join, WAITLIST_PER_IP_HOUR } from '../functions/api/waitlist';
import { onRequestGet as adminGet, onRequestPost as adminPost } from '../functions/api/admin/waitlist';
import { setCatalogForTests, type Catalog } from '../server/catalog';
import { saveChat } from '../server/telegram';
import type { Env } from '../server/env';
import fixture from './fixtures/catalog.json';
import { call, freshEmail, freshIp, loginAs } from './helpers';

const E = env as unknown as Env;
const TG = { TELEGRAM_BOT_TOKEN: '123:test-token' };

/** Каталог, где «Послеродовое восстановление» закрыто для покупки (salesPaused), как на lily.coach. */
function paused(on: boolean): Catalog {
  const c = structuredClone(fixture) as unknown as Catalog;
  const p = c.categories.find((x) => x.slug === 'postpartum')!;
  if (on) p.salesPaused = true;
  return c;
}

let telegram: string[] = [];
let restore: (() => void) | null = null;

beforeEach(async () => {
  setCatalogForTests(paused(true));
  await env.DB.prepare('DELETE FROM waitlist').run();
  await env.DB.prepare('DELETE FROM notify_chats').run();
  telegram = [];
  const original = globalThis.fetch;
  const spy = vi.spyOn(globalThis, 'fetch').mockImplementation(async (input: RequestInfo | URL, init?: RequestInit) => {
    const req = new Request(input as RequestInfo, init);
    if (new URL(req.url).hostname !== 'api.telegram.org') return original(input as RequestInfo, init);
    const body = (await req.json().catch(() => null)) as { text?: string } | null;
    if (body?.text) telegram.push(body.text);
    return new Response(JSON.stringify({ ok: true, result: { message_id: 1 } }), { headers: { 'content-type': 'application/json' } });
  });
  restore = () => spy.mockRestore();
});

afterEach(() => {
  restore?.();
  restore = null;
  setCatalogForTests(fixture as unknown as Catalog);
});

function post(body: Record<string, unknown>, ip = freshIp()) {
  return call(join, { path: '/api/waitlist', body, ip, env: TG });
}

async function rows() {
  const { results } = await env.DB.prepare('SELECT scope, email, locale, utm, notified_at FROM waitlist ORDER BY created_at').all<{
    scope: string;
    email: string;
    locale: string;
    utm: string | null;
    notified_at: number | null;
  }>();
  return results;
}

describe('POST /api/waitlist', () => {
  it('записывает почту, язык и метки; повтор не дублирует; в Telegram одно сообщение тем, кто получает покупки', async () => {
    await saveChat(E, '111', 'Михаил', true, false);
    await saveChat(E, '222', 'Без покупок', false, true);
    const email = freshEmail('wait');
    const first = await post({ scope: 'postpartum', email: email.toUpperCase(), locale: 'en', utm: { utm_source: 'instagram', junk: 'x' } });
    expect(first.status).toBe(200);
    expect(await first.json()).toEqual({ ok: true, added: true });
    const again = await post({ scope: 'postpartum', email, locale: 'ru' });
    expect(await again.json()).toEqual({ ok: true, added: false });

    const saved = await rows();
    expect(saved).toHaveLength(1);
    expect(saved[0]).toMatchObject({ scope: 'postpartum', email, locale: 'en', notified_at: null });
    expect(JSON.parse(saved[0].utm!)).toEqual({ utm_source: 'instagram', utm_medium: null, utm_campaign: null });

    expect(telegram).toHaveLength(1);
    expect(telegram[0]).toContain('Лист ожидания: «Послеродовое восстановление»');
    expect(telegram[0]).toContain(email);
    expect(telegram[0]).toContain('Ждут старта: 1');
  });

  it('ошибки: чужая программа, плохая почта, программа уже продаётся', async () => {
    expect((await post({ scope: 'nope', email: freshEmail() })).status).toBe(400);
    expect((await post({ scope: 'free', email: freshEmail() })).status).toBe(400);
    const bad = await post({ scope: 'postpartum', email: 'не почта' });
    expect(bad.status).toBe(400);
    expect(await bad.json()).toEqual({ error: 'invalid_email' });

    setCatalogForTests(paused(false));
    const open = await post({ scope: 'postpartum', email: freshEmail() });
    expect(open.status).toBe(409);
    expect(await open.json()).toEqual({ error: 'on_sale' });
    expect(await rows()).toHaveLength(0);
  });

  it(`с одного адреса не больше ${WAITLIST_PER_IP_HOUR} записей в час`, async () => {
    const ip = freshIp() + '9';
    for (let i = 0; i < WAITLIST_PER_IP_HOUR; i++) {
      expect((await post({ scope: 'postpartum', email: freshEmail() }, ip)).status).toBe(200);
    }
    const res = await post({ scope: 'postpartum', email: freshEmail() }, ip);
    expect(res.status).toBe(429);
    expect(await res.json()).toEqual({ error: 'limit' });
  });
});

describe('/api/admin/waitlist', () => {
  it('гостю 401, не админу 403', async () => {
    expect((await call(adminGet, { path: '/api/admin/waitlist' })).status).toBe(401);
    const { cookie } = await loginAs();
    expect((await call(adminGet, { cookie, path: '/api/admin/waitlist' })).status).toBe(403);
  });

  it('счёт по программе; пока «Скоро» письмо не уходит; когда открыта, каждой одно письмо и отметка', async () => {
    const a = freshEmail('wa');
    const b = freshEmail('wb');
    await post({ scope: 'postpartum', email: a, locale: 'ru' });
    await post({ scope: 'postpartum', email: b, locale: 'en' });
    const { cookie } = await loginAs('boss@example.com');

    const get = async () => (await (await call(adminGet, { cookie, path: '/api/admin/waitlist' })).json<any>()).programs;
    expect(await get()).toMatchObject([{ scope: 'postpartum', title: 'Послеродовое восстановление', waiting: 2, notified: 0, onSale: false }]);

    const early = await call(adminPost, { cookie, path: '/api/admin/waitlist', body: { scope: 'postpartum' } });
    expect(early.status).toBe(409);
    expect(await early.json()).toEqual({ error: 'not_on_sale' });

    setCatalogForTests(paused(false));
    const log = vi.spyOn(console, 'log');
    const sent = await call(adminPost, { cookie, path: '/api/admin/waitlist', body: { scope: 'postpartum' } });
    expect(await sent.json()).toEqual({ ok: true, sent: 2, failed: 0 });
    const letters = log.mock.calls.map((c) => String(c[0])).filter((t) => t.startsWith('[email]'));
    expect(letters.some((t) => t.includes(a) && t.includes('Программа «Послеродовое восстановление» открылась'))).toBe(true);
    expect(letters.some((t) => t.includes(b) && t.includes('is open') && t.includes('/en/programs/postpartum/'))).toBe(true);
    log.mockRestore();

    expect((await rows()).every((r) => r.notified_at !== null)).toBe(true);
    expect(await get()).toMatchObject([{ scope: 'postpartum', title: 'Послеродовое восстановление', waiting: 0, notified: 2, onSale: true }]);
    // Второй раз никому не пишем
    expect(await (await call(adminPost, { cookie, path: '/api/admin/waitlist', body: { scope: 'postpartum' } })).json()).toEqual({ ok: true, sent: 0, failed: 0 });
  });
});
