import { afterEach, describe, expect, it, vi } from 'vitest';
import { onRequestGet as getCatalog } from '../functions/api/catalog';
import { onRequestPost as adminGrant } from '../functions/api/admin/grant';
import { onRequest as programRu } from '../functions/programs/[slug]';
import { onRequest as programEn } from '../functions/en/programs/[slug]';
import { onRequest as indexRu } from '../functions/programs/index';
import realCatalog from '../content/catalog.json';
import {
  accessExpiresAt,
  catalog,
  endOfDay,
  findSellable,
  findVideo,
  isComingSoon,
  isVideoReady,
  setCatalogForTests,
  type Catalog,
} from '../server/catalog';
import type { Env } from '../server/env';
import { call, freshEmail, loginAs } from './helpers';

// Программа с горизонтальным видео (landscape) и с датой конца доступа (accessUntil): «Круглые ягодицы», декабрь 2026.
const fixture: Catalog = structuredClone(catalog);

afterEach(() => {
  setCatalogForTests(fixture);
  vi.useRealTimers();
});

/** Фикстура, где у postpartum горизонтальные видео и/или дата конца доступа. */
function withProgram(patch: { landscape?: boolean; accessUntil?: string }): Catalog {
  const next = structuredClone(fixture);
  const c = next.categories.find((x) => x.slug === 'postpartum')!;
  Object.assign(c, patch);
  if (patch.accessUntil) delete c.accessDays;
  return next;
}

const env404 = { ASSETS: { fetch: async () => new Response('<html><title>404</title></html>', { status: 404 }) } } as unknown as Partial<Env>;
const page = async (handler: typeof programRu, path: string, slug = 'postpartum') =>
  (await (await call(handler, { path, params: { slug }, env: env404 })).text()).replace(/\u00a0/g, ' ');

describe('горизонтальная программа (landscape)', () => {
  it('/api/catalog отдаёт признак; без поля программа вертикальная', async () => {
    setCatalogForTests(withProgram({ landscape: true }));
    const body = (await (await call(getCatalog)).json()) as { categories: Array<{ slug: string; landscape: boolean }> };
    expect(body.categories.find((c) => c.slug === 'postpartum')!.landscape).toBe(true);
    expect(body.categories.find((c) => c.slug === 'free')!.landscape).toBe(false);
  });

  it('страница программы: плеер и обложки 16:9 с размерами 854×480 и полной копией 1920', async () => {
    setCatalogForTests(withProgram({ landscape: true }));
    const html = await page(programRu, '/programs/postpartum/');
    expect(html).toContain('prg-player--wide');
    expect(html).toContain('prg-eps--wide');
    expect(html).toMatch(/class="prg-ep-cover" src="[^"]+-480\.jpg" srcset="[^"]+-480\.jpg 854w, [^"]+\.jpg 1920w"[^>]* width="854" height="480"/);
    expect(html).not.toMatch(/class="prg-ep-cover"[^>]* width="480" height="854"/);
  });

  it('вертикальная программа не меняется: обложки 480×854, широких классов нет', async () => {
    const html = await page(programRu, '/programs/postpartum/');
    expect(html).not.toContain('prg-player--wide');
    expect(html).not.toContain('prg-eps--wide');
    expect(html).toMatch(/class="prg-ep-cover"[^>]* width="480" height="854"/);
  });
});

describe('доступ до даты (accessUntil)', () => {
  it('конец дня считается по Мадриду: зимой 22:59:59 UTC, летом 21:59:59 UTC', () => {
    expect(endOfDay('2027-01-31')).toBe(Date.UTC(2027, 0, 31, 22, 59, 59) / 1000);
    expect(endOfDay('2027-07-15')).toBe(Date.UTC(2027, 6, 15, 21, 59, 59) / 1000);
  });

  it('право любой покупки кончается в эту дату, а не через N дней', () => {
    setCatalogForTests(withProgram({ accessUntil: '2027-01-31' }));
    const end = endOfDay('2027-01-31');
    expect(accessExpiresAt('postpartum', Date.UTC(2026, 11, 1) / 1000)).toBe(end);
    expect(accessExpiresAt('postpartum', Date.UTC(2027, 0, 30) / 1000)).toBe(end);
    // программа со сроком в днях считает как раньше
    setCatalogForTests(fixture);
    expect(accessExpiresAt('postpartum', 1000)).toBe(1000 + 30 * 86400);
  });

  it('страницы пишут «доступ до 31 января» и не пишут срок в днях', async () => {
    setCatalogForTests(withProgram({ accessUntil: '2027-01-31' }));
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-10T10:00:00Z'));
    const ru = await page(programRu, '/programs/postpartum/');
    expect(ru).toContain('доступ до 31 января');
    expect(ru).toContain('Одна оплата, доступ до 31 января');
    expect(ru).toContain('Доступ открыт до 31 января включительно');
    expect(ru).not.toContain('доступ 30 дней');
    const en = await page(programEn, '/en/programs/postpartum/');
    expect(en).toContain('access until 31 January');
    expect(en).toContain('Pay once, access until 31 January');
    const index = (await (await call(indexRu, { path: '/programs/', env: env404 })).text()).replace(/\u00a0/g, ' ');
    expect(index).toContain('доступ до 31 января');
    const api = (await (await call(getCatalog)).json()) as { categories: Array<{ slug: string; accessUntil: string | null }> };
    expect(api.categories.find((c) => c.slug === 'postpartum')!.accessUntil).toBe('2027-01-31');
  });

  it('после даты программа снова «Скоро»: купить доступ, который уже кончился, нельзя', () => {
    setCatalogForTests(withProgram({ accessUntil: '2027-01-31' }));
    const c = catalog.categories.find((x) => x.slug === 'postpartum')!;
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2027-01-31T20:00:00Z'));
    expect(isComingSoon(c)).toBe(false);
    vi.setSystemTime(new Date('2027-02-01T00:00:00Z'));
    expect(isComingSoon(c)).toBe(true);
  });

  it('админка выдаёт право до той же даты', async () => {
    setCatalogForTests(withProgram({ accessUntil: '2099-01-31' }));
    const { cookie } = await loginAs('boss@example.com');
    const res = await call(adminGrant, { cookie, body: { email: freshEmail('until'), scope: 'postpartum' } });
    const body = await res.json<{ ok: boolean; expiresAt: number }>();
    expect(body.ok).toBe(true);
    expect(body.expiresAt).toBe(endOfDay('2099-01-31'));
  });
});

describe('программа выходит частями (rolling)', () => {
  /** Фикстура, где у postpartum готова только первая тренировка. */
  function partly(rolling: boolean): Catalog {
    const next = structuredClone(fixture);
    const c = next.categories.find((x) => x.slug === 'postpartum')!;
    if (rolling) c.rolling = true;
    c.videos
      .filter((v) => !v.preview)
      .slice(1)
      .forEach((v) => Object.assign(v, { providerVideoId: null, durationSec: null }));
    return next;
  }

  it('обычная программа с неготовыми тренировками «Скоро», а выходящая частями продаётся', () => {
    setCatalogForTests(partly(false));
    expect(isComingSoon(catalog.categories.find((x) => x.slug === 'postpartum')!)).toBe(true);
    setCatalogForTests(partly(true));
    expect(isComingSoon(catalog.categories.find((x) => x.slug === 'postpartum')!)).toBe(false);
    expect(findSellable('postpartum')).toMatchObject({ comingSoon: false });
    // готовую тренировку можно открыть, неготовой как будто нет
    expect(findVideo('postpartum-01')).not.toBeNull();
    expect(findVideo('postpartum-02')).toBeNull();
  });

  it('пока не готова ни одна тренировка, и она «Скоро»', () => {
    const next = partly(true);
    next.categories.find((x) => x.slug === 'postpartum')!.videos.forEach((v) => Object.assign(v, { providerVideoId: null, durationSec: null }));
    setCatalogForTests(next);
    expect(isComingSoon(catalog.categories.find((x) => x.slug === 'postpartum')!)).toBe(true);
  });

  it('страница: «7 тренировок · открыта 1», строка про новые, в ленте только готовая тренировка', async () => {
    setCatalogForTests(partly(true));
    const html = await page(programRu, '/programs/postpartum/');
    expect(html).toContain('7 тренировок · открыта 1');
    expect(html).toContain('Сейчас открыта 1 тренировка из 7. Новые появляются в кабинете по мере выхода.');
    expect(html).toContain('Новые тренировки появляются в кабинете по мере выхода');
    expect(html.match(/<li class="prg-ep">/g)).toHaveLength(1);
    const api = (await (await call(getCatalog)).json()) as { categories: Array<{ slug: string; rolling: boolean; comingSoon: boolean }> };
    expect(api.categories.find((c) => c.slug === 'postpartum')).toMatchObject({ rolling: true, comingSoon: false });
  });
});

describe('настоящий каталог: «Круглые ягодицы»', () => {
  const real = realCatalog as unknown as Catalog;

  it('8 тренировок, первая готова, продаётся, доступ до 31 января, видео горизонтальные', async () => {
    setCatalogForTests(real);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-10T10:00:00Z'));
    const c = catalog.categories.find((x) => x.slug === 'glutes')!;
    expect(c).toMatchObject({
      published: true,
      free: false,
      rolling: true,
      landscape: true,
      accessUntil: '2027-01-31',
      price: { amount: 6900, currency: 'eur' },
    });
    const mains = c.videos.filter((v) => !v.preview);
    expect(mains).toHaveLength(8);
    expect(isVideoReady(mains[0])).toBe(true);
    expect(mains[0].cover).toBe('/assets/images/programs/glutes/01.jpg');
    expect(isComingSoon(c)).toBe(false);
    expect(findSellable('glutes')).toMatchObject({ comingSoon: false, price: { amount: 6900 } });
    const ru = await page(programRu, '/programs/glutes/', 'glutes');
    expect(ru).toContain('>Круглые ягодицы</h1>');
    expect(ru).toContain('доступ до 31 января');
    expect(ru).toContain('prg-eps--wide');
    expect(ru).toContain('€69');
    const en = await page(programEn, '/en/programs/glutes/', 'glutes');
    expect(en).toContain('>Round glutes</h1>');
    expect(en).toContain('access until 31 January');
  });
});
