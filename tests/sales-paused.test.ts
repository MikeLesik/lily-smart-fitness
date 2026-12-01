import { env } from 'cloudflare:workers';
import { afterEach, describe, expect, it } from 'vitest';
import { onRequestPost as checkout } from '../functions/api/checkout/index';
import { onRequestPost as webhook } from '../functions/api/stripe/webhook';
import { onRequestGet as playback } from '../functions/api/videos/[id]/playback';
import { onRequestGet as getCatalog } from '../functions/api/catalog';
import { onRequest as programPage } from '../functions/programs/[slug]';
import { onRequest as programsIndex } from '../functions/programs/index';
import { catalog, findSellable, isComingSoon, setCatalogForTests, type Catalog } from '../server/catalog';
import realCatalog from '../content/catalog.json';
import fixture from './fixtures/catalog.json';
import { call, freshEmail, grant, loginAs, streamTestKey } from './helpers';
import { checkoutSession, stripeEvent, stripeSignature } from './stripe-mock';

// Продажа закрыта вручную (salesPaused): программа на сайте стоит как «Скоро», купить нельзя,
// а у кого доступ уже есть, смотрят как раньше. Решение Михаила 01.12.2026 для «Послеродового восстановления».

afterEach(() => setCatalogForTests(fixture as unknown as Catalog));

function paused(): Catalog {
  const c = structuredClone(fixture) as unknown as Catalog;
  c.categories.find((x) => x.slug === 'postpartum')!.salesPaused = true;
  return c;
}

describe('продажа закрыта (salesPaused)', () => {
  it('программа «Скоро»: в каталоге, на страницах и при попытке оплатить', async () => {
    setCatalogForTests(paused());
    expect(isComingSoon(catalog.categories.find((c) => c.slug === 'postpartum')!)).toBe(true);
    expect(findSellable('postpartum')!.comingSoon).toBe(true);

    const api = await (await call(getCatalog)).json<{ categories: Array<{ slug: string; comingSoon: boolean; videos: Array<{ ready: boolean; kind: string }> }> }>();
    const cat = api.categories.find((c) => c.slug === 'postpartum')!;
    expect(cat.comingSoon).toBe(true);
    // Видео при этом на месте и готовы: кабинет покажет их тем, у кого есть доступ
    expect(cat.videos.filter((v) => v.kind === 'workout' && v.ready).length).toBeGreaterThan(0);
    // Соседняя программа продаётся как раньше
    expect(api.categories.find((c) => c.slug === 'yagodicy')!.comingSoon).toBe(false);

    const res = await call(checkout, { body: { scope: 'postpartum', email: freshEmail() } });
    expect(res.status).toBe(409);
    expect(await res.json()).toEqual({ error: 'coming_soon' });

    const page = await (await call(programPage, { path: '/programs/postpartum/', params: { slug: 'postpartum' } })).text();
    expect(page).toContain('Программа скоро появится');
    expect(page).not.toContain('data-buy="postpartum"');
    const index = await (await call(programsIndex, { path: '/programs/' })).text();
    expect(index).toContain('Скоро');
    expect(index).not.toContain('data-buy="postpartum"');
  });

  it('у кого доступ есть, видео играет; у кого нет, по-прежнему закрыто', async () => {
    setCatalogForTests(paused());
    const key = await streamTestKey();
    const owner = await loginAs();
    await grant(owner.userId, 'postpartum');
    expect((await call(playback, { cookie: owner.cookie, params: { id: 'postpartum-01' }, env: key.env })).status).toBe(200);
    const stranger = await loginAs();
    expect((await call(playback, { cookie: stranger.cookie, params: { id: 'postpartum-01' }, env: key.env })).status).toBe(403);
  });

  it('оплата, начатая до закрытия продажи, засчитывается', async () => {
    setCatalogForTests(paused());
    const s = checkoutSession({ scope: 'postpartum' });
    const raw = JSON.stringify(stripeEvent('checkout.session.completed', s));
    const res = await call(webhook, { rawBody: raw, headers: { 'stripe-signature': await stripeSignature(raw) } });
    expect(res.status).toBe(200);
    const rights = await env.DB.prepare('SELECT e.scope FROM entitlements e JOIN users u ON u.id = e.user_id WHERE u.email = ?').bind(s.customer_email).all();
    expect(rights.results.map((r) => r.scope)).toEqual(['postpartum']);
  });

  it('настоящий каталог: «Послеродовое восстановление» закрыто для покупки, «Круглые ягодицы» продаются', () => {
    setCatalogForTests(realCatalog as unknown as Catalog);
    expect(findSellable('postpartum')!.comingSoon).toBe(true);
    expect(findSellable('glutes')!.comingSoon).toBe(false);
  });
});
