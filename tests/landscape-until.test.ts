import { afterEach, describe, expect, it, vi } from 'vitest';
import { onRequestGet as getCatalog } from '../functions/api/catalog';
import { onRequestPost as adminGrant } from '../functions/api/admin/grant';
import { onRequest as programRu } from '../functions/programs/[slug]';
import { onRequest as programEn } from '../functions/en/programs/[slug]';
import { onRequest as indexRu } from '../functions/programs/index';
import { onRequestGet as playback } from '../functions/api/videos/[id]/playback';
import realCatalog from '../content/catalog.json';
import {
  accessExpiresAt,
  catalog,
  endOfDay,
  findSellable,
  findVideo,
  isComingSoon,
  isVideoReady,
  nextRelease,
  setCatalogForTests,
  upcomingRelease,
  type Catalog,
} from '../server/catalog';
import type { Env } from '../server/env';
import { call, freshEmail, grant, loginAs, streamTestKey } from './helpers';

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

  it('горизонтальное видео в вертикальной программе (landscape у видео): признак отдаётся у каждого видео', async () => {
    type Body = { categories: Array<{ slug: string; landscape: boolean; videos: Array<{ id: string; landscape: boolean }> }> };
    const next = structuredClone(fixture);
    const free = next.categories.find((c) => c.slug === 'free')!;
    const first = free.videos[0];
    free.videos.push({ ...first, id: 'free-wide', landscape: true });
    setCatalogForTests(next);
    let body = (await (await call(getCatalog)).json()) as Body;
    const cat = body.categories.find((c) => c.slug === 'free')!;
    // сама программа остаётся вертикальной, горизонтально только отмеченное видео
    expect(cat.landscape).toBe(false);
    expect(cat.videos.find((v) => v.id === first.id)!.landscape).toBe(false);
    expect(cat.videos.find((v) => v.id === 'free-wide')!.landscape).toBe(true);
    // в горизонтальной программе горизонтальны все видео
    setCatalogForTests(withProgram({ landscape: true }));
    body = (await (await call(getCatalog)).json()) as Body;
    const wide = body.categories.find((c) => c.slug === 'postpartum')!.videos;
    expect(wide.length).toBeGreaterThan(0);
    expect(wide.every((v) => v.landscape === true)).toBe(true);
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

  describe('дни выхода (releaseDays, releaseDate)', () => {
    /** У второй тренировки день выхода 7 декабря, у третьей 10 декабря, дни: понедельник и четверг. */
    function scheduled(): Catalog {
      const next = partly(true);
      const c = next.categories.find((x) => x.slug === 'postpartum')!;
      c.releaseDays = { ru: 'по понедельникам и четвергам', en: 'every Monday and Thursday' };
      const mains = c.videos.filter((v) => !v.preview);
      mains[1].releaseDate = '2026-12-07';
      mains[2].releaseDate = '2026-12-10';
      // у готовой тренировки дата ничего не значит
      mains[0].releaseDate = '2026-12-01';
      return next;
    }
    const at = (iso: string) => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(iso));
    };

    it('день выхода виден до конца этого дня по Мадриду, потом снова «Скоро»', () => {
      setCatalogForTests(scheduled());
      const c = catalog.categories.find((x) => x.slug === 'postpartum')!;
      const mains = c.videos.filter((v) => !v.preview);
      const sec = (iso: string) => Math.floor(new Date(iso).getTime() / 1000);
      expect(upcomingRelease(mains[0], sec('2026-12-05T10:00:00Z'))).toBeNull();
      expect(upcomingRelease(mains[1], sec('2026-12-05T10:00:00Z'))).toBe('2026-12-07');
      // 7 декабря 23:30 в Мадриде (22:30 UTC) день ещё идёт, в 23:30 UTC уже 8 декабря
      expect(upcomingRelease(mains[1], sec('2026-12-07T22:30:00Z'))).toBe('2026-12-07');
      expect(upcomingRelease(mains[1], sec('2026-12-07T23:30:00Z'))).toBeNull();
      expect(upcomingRelease(mains[3], sec('2026-12-05T10:00:00Z'))).toBeNull();
      expect(nextRelease(c, sec('2026-12-05T10:00:00Z'))).toBe('2026-12-07');
      expect(nextRelease(c, sec('2026-12-08T10:00:00Z'))).toBe('2026-12-10');
      expect(nextRelease(c, sec('2026-12-11T10:00:00Z'))).toBeNull();
    });

    it('страница: «Новые выходят по понедельникам и четвергам, следующая 7 декабря»', async () => {
      setCatalogForTests(scheduled());
      at('2026-12-05T10:00:00Z');
      const ru = await page(programRu, '/programs/postpartum/');
      expect(ru).toContain('Сейчас открыта 1 тренировка из 7. Новые выходят по понедельникам и четвергам, следующая 7 декабря.');
      expect(ru).toContain('Новые тренировки выходят по понедельникам и четвергам</li>');
      expect(ru).not.toContain('по мере выхода');
      const en = await page(programEn, '/en/programs/postpartum/');
      expect(en).toContain('New ones come out every Monday and Thursday, the next one on 7 December.');
      expect(en).toContain('New workouts come out every Monday and Thursday</li>');
    });

    it('страница: дней недели нет, а день выхода назначен: «Следующая выйдет 7 декабря»', async () => {
      const next = scheduled();
      delete next.categories.find((x) => x.slug === 'postpartum')!.releaseDays;
      setCatalogForTests(next);
      at('2026-12-05T10:00:00Z');
      const ru = await page(programRu, '/programs/postpartum/');
      expect(ru).toContain('Сейчас открыта 1 тренировка из 7. Следующая выйдет 7 декабря.');
      expect(ru).toContain('Новые тренировки появляются в кабинете по мере выхода</li>');
      expect(ru).not.toContain('понедельник');
      const en = await page(programEn, '/en/programs/postpartum/');
      expect(en).toContain('1 workout of 7 is open now. The next one comes out on 7 December.');
      expect(en).not.toContain('Monday');
      // день прошёл, а тренировки нет: даты не называем, остаётся «по мере выхода»
      at('2026-12-11T10:00:00Z');
      const later = await page(programRu, '/programs/postpartum/');
      expect(later).toContain('Сейчас открыта 1 тренировка из 7. Новые появляются в кабинете по мере выхода.');
      expect(later).not.toContain('Следующая выйдет');
    });

    it('страница: назначенные дни прошли, а тренировки ещё нет: дни остаются, даты нет', async () => {
      setCatalogForTests(scheduled());
      at('2026-12-11T10:00:00Z');
      const ru = await page(programRu, '/programs/postpartum/');
      expect(ru).toContain('Сейчас открыта 1 тренировка из 7. Новые выходят по понедельникам и четвергам.');
      expect(ru).not.toContain('следующая');
    });

    it('/api/catalog: день выхода только у будущей тренировки и только пока он не прошёл', async () => {
      setCatalogForTests(scheduled());
      at('2026-12-08T10:00:00Z');
      const api = (await (await call(getCatalog)).json()) as {
        categories: Array<{ slug: string; releaseDays: { ru: string } | null; videos: Array<{ id: string; preview: boolean; releaseDate: string | null }> }>;
      };
      const c = api.categories.find((x) => x.slug === 'postpartum')!;
      expect(c.releaseDays).toEqual({ ru: 'по понедельникам и четвергам', en: 'every Monday and Thursday' });
      expect(c.videos.filter((v) => !v.preview).map((v) => v.releaseDate).slice(0, 4)).toEqual([null, null, '2026-12-10', null]);
      // у программы без дней выхода поле пустое
      setCatalogForTests(partly(true));
      const plain = (await (await call(getCatalog)).json()) as { categories: Array<{ slug: string; releaseDays: unknown }> };
      expect(plain.categories.find((x) => x.slug === 'postpartum')!.releaseDays).toBeNull();
    });
  });
});

describe('настоящий каталог: «Круглые ягодицы»', () => {
  const real = realCatalog as unknown as Catalog;

  it('8 тренировок, все готовы, продаётся, доступ 2 месяца, видео горизонтальные', async () => {
    setCatalogForTests(real);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(new Date('2026-12-26T10:00:00Z'));
    const c = catalog.categories.find((x) => x.slug === 'glutes')!;
    expect(c).toMatchObject({
      published: true,
      free: false,
      rolling: true,
      landscape: true,
      // доступ 2 месяца после оплаты (Лиля и Михаил 08.12.2026; с 04.12 было 60 дней, до этого у всех до 31 января)
      accessMonths: 2,
      price: { amount: 6900, currency: 'eur' },
    });
    // дни недели убраны с сайта 24.12.2026 (Михаил: «по понедельникам и четвергам - это тоже убери»): последняя выходит в пятницу
    expect(c.releaseDays).toBeUndefined();
    expect(JSON.stringify(c.description)).not.toMatch(/понедельник|четверг|Monday|Thursday/);
    expect(c.accessUntil).toBeUndefined();
    expect(c.accessDays).toBeUndefined();
    const mains = c.videos.filter((v) => !v.preview && !v.warmup && !v.intro);
    expect(mains).toHaveLength(8);
    // вступительное видео «Как дышать» в программе есть, тренировкой не считается
    expect(c.videos.filter((v) => v.intro).map((v) => v.id)).toEqual(['glutes-breathing']);
    // разминка в программе есть, тренировкой не считается
    expect(c.videos.filter((v) => v.warmup).map((v) => v.id)).toEqual(['glutes-warmup']);
    expect(isVideoReady(mains[0])).toBe(true);
    expect(mains[0].cover).toBe('/assets/images/programs/glutes/01.jpg');
    // вторая тренировка вышла 02.12.2026: готова, со своей обложкой и превью
    expect(isVideoReady(mains[1])).toBe(true);
    expect(mains[1].cover).toBe('/assets/images/programs/glutes/02.jpg');
    expect(c.videos.find((v) => v.previewOf === 'glutes-02')).toMatchObject({ id: 'glutes-02-preview', preview: true });
    // третья тренировка вышла 04.12.2026
    expect(isVideoReady(mains[2])).toBe(true);
    expect(mains[2].cover).toBe('/assets/images/programs/glutes/03.jpg');
    expect(c.videos.find((v) => v.previewOf === 'glutes-03')).toMatchObject({ id: 'glutes-03-preview', preview: true });
    // четвёртая тренировка (09.12.2026, к выходу 10 декабря; обложку выбрал Михаил, вариант 5)
    expect(isVideoReady(mains[3])).toBe(true);
    expect(mains[3].cover).toBe('/assets/images/programs/glutes/04.jpg');
    expect(mains[3].captions).toEqual(['en']);
    expect(c.videos.find((v) => v.previewOf === 'glutes-04')).toMatchObject({ id: 'glutes-04-preview', preview: true });
    // пятая тренировка (14.12.2026, в день выхода; обложку выбрал Михаил, вариант 2)
    expect(isVideoReady(mains[4])).toBe(true);
    expect(mains[4].cover).toBe('/assets/images/programs/glutes/05.jpg');
    expect(mains[4].captions).toEqual(['en']);
    expect(mains[4].releaseDate).toBeUndefined();
    expect(c.videos.find((v) => v.previewOf === 'glutes-05')).toMatchObject({ id: 'glutes-05-preview', preview: true });
    // шестая тренировка (17.12.2026, в день выхода; обложку выбрал Михаил, вариант 1)
    expect(isVideoReady(mains[5])).toBe(true);
    expect(mains[5].cover).toBe('/assets/images/programs/glutes/06.jpg');
    expect(mains[5].captions).toEqual(['en']);
    expect(mains[5].releaseDate).toBeUndefined();
    expect(c.videos.find((v) => v.previewOf === 'glutes-06')).toMatchObject({ id: 'glutes-06-preview', preview: true });
    // седьмая тренировка (21.12.2026, в день выхода; обложку выбрал Михаил, вариант 6)
    expect(isVideoReady(mains[6])).toBe(true);
    expect(mains[6].cover).toBe('/assets/images/programs/glutes/07.jpg');
    expect(mains[6].captions).toEqual(['en']);
    expect(mains[6].releaseDate).toBeUndefined();
    expect(c.videos.find((v) => v.previewOf === 'glutes-07')).toMatchObject({ id: 'glutes-07-preview', preview: true });
    // восьмая, последняя тренировка (снята и собрана 25.12.2026; обложку выбрал Михаил, вариант 1)
    expect(isVideoReady(mains[7])).toBe(true);
    expect(mains[7].cover).toBe('/assets/images/programs/glutes/08.jpg');
    expect(mains[7].captions).toEqual(['en']);
    expect(mains[7].releaseDate).toBeUndefined();
    expect(c.videos.find((v) => v.previewOf === 'glutes-08')).toMatchObject({ id: 'glutes-08-preview', preview: true });
    // мест под будущие тренировки не осталось: программа вышла целиком
    expect(mains.every((v) => isVideoReady(v))).toBe(true);
    expect(c.videos.some((v) => v.releaseDate)).toBe(false);
    expect(isComingSoon(c)).toBe(false);
    expect(findSellable('glutes')).toMatchObject({ comingSoon: false, accessDays: null, accessMonths: 2, accessEndsAt: null, price: { amount: 6900 } });
    const ru = await page(programRu, '/programs/glutes/', 'glutes');
    expect(ru).toContain('>Круглые ягодицы</h1>');
    expect(ru).toContain('доступ 2 месяца');
    expect(ru).toContain('Одна оплата, доступ на 2 месяца');
    expect(ru).toContain('Доступ открыт 2 месяца с момента оплаты');
    expect(ru).not.toContain('60 дней');
    expect(ru).not.toContain('31 января');
    // фото Лили в блоке «Для кого» (поле photo в каталоге, с 04.12.2026)
    expect(c.photo).toMatchObject({
      src: '/assets/images/programs/glutes/lily-stairs.jpg?v=1',
      phone: '/assets/images/programs/glutes/lily-stairs-phone.jpg?v=1',
    });
    expect(ru).toContain('class="prg-section prg-for prg-for--photo"');
    // на телефоне свой кадр 14:9: его источники стоят первыми, иначе браузер возьмёт общий webp
    expect(ru).toContain(
      '<picture class="prg-for-photo">' +
        '<source media="(max-width: 767px)" type="image/webp" srcset="/assets/images/programs/glutes/lily-stairs-phone.webp?v=1">' +
        '<source media="(max-width: 767px)" srcset="/assets/images/programs/glutes/lily-stairs-phone.jpg?v=1">' +
        '<source type="image/webp" srcset="/assets/images/programs/glutes/lily-stairs.webp?v=1">',
    );
    expect(ru).toContain('<source type="image/webp" srcset="/assets/images/programs/glutes/lily-stairs.webp?v=1">');
    expect(ru).toMatch(/<img class="prg-for-img" src="\/assets\/images\/programs\/glutes\/lily-stairs\.jpg\?v=1" alt="[^"]+" width="1000" height="800"/);
    expect(ru).toContain('prg-eps--wide');
    expect(ru).toContain('€69');
    // вышли все восемь: вместо «открыто 7» общая длина программы, строки «Сейчас открыто…» и пункта про новые тренировки нет
    expect(ru).toMatch(/8 тренировок · \d+ мин/);
    expect(ru).not.toContain('открыто');
    expect(ru).not.toContain('Следующая выйдет');
    expect(ru).not.toContain('по мере выхода');
    expect(ru).not.toMatch(/понедельник|четверг/);
    const en = await page(programEn, '/en/programs/glutes/', 'glutes');
    expect(en).toContain('>Round glutes</h1>');
    expect(en).toContain('2 months of access');
    expect(en).toContain('Access lasts 2 months from payment');
    expect(en).not.toContain('60 days');
    expect(en).toMatch(/8 workouts · \d+ min/);
    expect(en).not.toContain('are open now');
    expect(en).not.toContain('comes out');
    expect(en).not.toContain('as they come out');
    expect(en).not.toMatch(/Monday|Thursday/);
  });
});

describe('разминка программы (warmup)', () => {
  /** Фикстура, где у postpartum первой стоит разминка (готовое видео с обложкой). */
  function withWarmup(ready = true): Catalog {
    const next = structuredClone(fixture);
    const c = next.categories.find((x) => x.slug === 'postpartum')!;
    const first = c.videos.find((v) => !v.preview)!;
    c.videos.unshift({
      ...first,
      id: 'postpartum-warmup',
      title: { ru: 'Разминка', en: 'Warm-up' },
      warmup: true,
      ...(ready ? {} : { providerVideoId: null, durationSec: null }),
    });
    return next;
  }

  it('в счёт тренировок и в правило «Скоро» не входит, в /api/catalog помечена', async () => {
    const before = await page(programRu, '/programs/postpartum/');
    const count = before.match(/(\d+) тренировок/)![1];
    setCatalogForTests(withWarmup());
    const html = await page(programRu, '/programs/postpartum/');
    expect(html).toContain(`${count} тренировок`);
    // в ленте «Что внутри» разминка стоит первой, тренировок столько же
    expect(html.match(/<li class="prg-ep">/g)).toHaveLength(Number(count) + 1);
    expect(html.indexOf('Разминка')).toBeGreaterThan(-1);
    const api = (await (await call(getCatalog)).json()) as { categories: Array<{ slug: string; videos: Array<{ id: string; warmup: boolean }> }> };
    const videos = api.categories.find((c) => c.slug === 'postpartum')!.videos;
    expect(videos.filter((v) => v.warmup).map((v) => v.id)).toEqual(['postpartum-warmup']);
    // неготовая разминка не делает программу «Скоро»
    setCatalogForTests(withWarmup(false));
    expect(isComingSoon(catalog.categories.find((x) => x.slug === 'postpartum')!)).toBe(false);
  });

  it('смотреть разминку может только та, у кого открыта программа', async () => {
    setCatalogForTests(withWarmup());
    const key = await streamTestKey();
    expect((await call(playback, { params: { id: 'postpartum-warmup' }, env: key.env })).status).toBe(401);
    const stranger = await loginAs();
    expect((await call(playback, { cookie: stranger.cookie, params: { id: 'postpartum-warmup' }, env: key.env })).status).toBe(403);
    const owner = await loginAs();
    await grant(owner.userId, 'postpartum');
    expect((await call(playback, { cookie: owner.cookie, params: { id: 'postpartum-warmup' }, env: key.env })).status).toBe(200);
  });
});

describe('вступительное видео программы (intro)', () => {
  /** Фикстура, где у postpartum есть вступительное видео и разминка (в каталоге разминка записана раньше). */
  function withIntro(): Catalog {
    const next = structuredClone(fixture);
    const c = next.categories.find((x) => x.slug === 'postpartum')!;
    const first = c.videos.find((v) => !v.preview)!;
    c.videos.unshift(
      { ...first, id: 'postpartum-warmup', title: { ru: 'Разминка', en: 'Warm-up' }, warmup: true },
      { ...first, id: 'postpartum-intro', title: { ru: 'Как дышать', en: 'How to breathe' }, intro: true },
    );
    return next;
  }

  it('тренировкой не считается, в ленте стоит первым, перед разминкой', async () => {
    const before = await page(programRu, '/programs/postpartum/');
    const count = before.match(/(\d+) тренировок/)![1];
    setCatalogForTests(withIntro());
    const html = await page(programEn, '/en/programs/postpartum/');
    const ru = await page(programRu, '/programs/postpartum/');
    expect(ru).toContain(`${count} тренировок`);
    expect(ru.match(/<li class="prg-ep">/g)).toHaveLength(Number(count) + 2);
    // EN-лента подписывает карточки текстом: порядок виден по названиям
    expect(html.indexOf('How to breathe')).toBeGreaterThan(-1);
    expect(html.indexOf('How to breathe')).toBeLessThan(html.indexOf('Warm-up'));
    const api = (await (await call(getCatalog)).json()) as { categories: Array<{ slug: string; videos: Array<{ id: string; intro: boolean }> }> };
    expect(api.categories.find((c) => c.slug === 'postpartum')!.videos.filter((v) => v.intro).map((v) => v.id)).toEqual(['postpartum-intro']);
    expect(isComingSoon(catalog.categories.find((x) => x.slug === 'postpartum')!)).toBe(false);
  });

  it('смотреть его может только та, у кого открыта программа', async () => {
    setCatalogForTests(withIntro());
    const key = await streamTestKey();
    expect((await call(playback, { params: { id: 'postpartum-intro' }, env: key.env })).status).toBe(401);
    const owner = await loginAs();
    await grant(owner.userId, 'postpartum');
    expect((await call(playback, { cookie: owner.cookie, params: { id: 'postpartum-intro' }, env: key.env })).status).toBe(200);
  });
});
