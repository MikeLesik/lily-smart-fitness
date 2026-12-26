// Бесплатная тренировка на главной и на странице программы (25.12.2026, Михаил: «это сделай»: «Бесплатная тренировка
// на главной и на странице программы. Сейчас она только по рекламной ссылке»). До этого на /free/glutes/ не вела
// ни одна ссылка сайта: из 69 пришедших с рекламы на страницу программы 57 ушли, не оставив почты.
import { afterEach, describe, expect, it } from 'vitest';
import { onRequest as programRu } from '../functions/programs/[slug]';
import { onRequest as programEn } from '../functions/en/programs/[slug]';
import realCatalog from '../content/catalog.json';
import homeRu from '../src/index.html?raw';
import homeEn from '../src/en/index.html?raw';
import trialRu from '../src/free/glutes/index.html?raw';
import trialEn from '../src/en/free/glutes/index.html?raw';
import { catalog, setCatalogForTests, type Catalog } from '../server/catalog';
import type { Env } from '../server/env';
import { call } from './helpers';

const fixture: Catalog = structuredClone(catalog);

afterEach(() => {
  setCatalogForTests(fixture);
});

const env404 = {
  ASSETS: { fetch: async () => new Response('<html><title>404</title></html>', { status: 404 }) },
} as unknown as Partial<Env>;

/** Фикстура, где у программы postpartum есть бесплатная тренировка-проба: видео free-01 и страница /free/glutes/. */
function withTrial(patch: (c: Catalog) => void = () => {}): void {
  const next = structuredClone(fixture);
  next.categories.find((x) => x.slug === 'postpartum')!.freeWorkout = { video: 'free-01', page: '/free/glutes/' };
  patch(next);
  setCatalogForTests(next);
}

async function hero(lang: 'ru' | 'en' = 'ru'): Promise<string> {
  const handler = lang === 'ru' ? programRu : programEn;
  const path = lang === 'ru' ? '/programs/postpartum/' : '/en/programs/postpartum/';
  const res = await call(handler, { path, params: { slug: 'postpartum' }, env: env404 });
  const html = (await res.text()).replace(/\u00a0/g, ' ');
  return html.match(/<section class="prg-hero[^"]*".*?<\/section>/s)![0];
}

describe('страница программы: ссылка на бесплатную тренировку на первом экране', () => {
  it('под кнопкой «Купить» стоит ссылка на страницу бесплатной тренировки с её длиной', async () => {
    withTrial();
    const h = await hero();
    expect(h).toMatch(/<p class="prg-hero-free"><a href="\/free\/glutes\/">Бесплатная тренировка: [^<]+<\/a><\/p>/);
    // Ссылка стоит после кнопки покупки, а не вместо неё
    expect(h.indexOf('prg-hero-free')).toBeGreaterThan(h.indexOf('data-buy="postpartum"'));
  });

  it('у первого экрана с плеером ссылка стоит под строкой условий', async () => {
    withTrial((c) => {
      c.categories.find((x) => x.slug === 'postpartum')!.landscape = true;
    });
    const h = await hero();
    expect(h).toContain('prg-hero--player');
    expect(h.indexOf('prg-hero-free')).toBeGreaterThan(h.indexOf('prg-hero-terms'));
    expect(h.indexOf('prg-hero-free')).toBeLessThan(h.indexOf('prg-hero-by'));
  });

  it('английская страница ведёт на английскую страницу тренировки', async () => {
    withTrial();
    expect(await hero('en')).toMatch(/<p class="prg-hero-free"><a href="\/en\/free\/glutes\/">Free workout: [^<]+<\/a><\/p>/);
  });

  it('без поля, с неготовым или чужим видео и у программы «Скоро» ссылки нет', async () => {
    expect(await hero()).not.toContain('prg-hero-free');
    withTrial((c) => {
      c.categories.find((x) => x.free)!.videos[0].providerVideoId = null;
    });
    expect(await hero()).not.toContain('prg-hero-free');
    withTrial((c) => {
      c.categories.find((x) => x.slug === 'postpartum')!.freeWorkout = { video: 'postpartum-01', page: '/free/glutes/' };
    });
    expect(await hero()).not.toContain('prg-hero-free');
    withTrial((c) => {
      c.categories.find((x) => x.slug === 'postpartum')!.salesPaused = true;
    });
    expect(await hero()).not.toContain('prg-hero-free');
  });
});

describe('настоящий каталог и главная', () => {
  it('у «Круглых ягодиц» проба: видео free-02 и страница /free/glutes/, обе страницы есть', () => {
    const glutes = (realCatalog as unknown as Catalog).categories.find((c) => c.slug === 'glutes')!;
    // of: тренировка программы, из которой собрана проба (её называют страница пробы и помощник)
    expect(glutes.freeWorkout).toEqual({ video: 'free-02', page: '/free/glutes/', of: 'glutes-01' });
    const free = (realCatalog as unknown as Catalog).categories.find((c) => c.free)!;
    expect(free.videos.some((v) => v.id === 'free-02')).toBe(true);
    for (const html of [trialRu, trialEn]) expect(html).toContain('data-lead-video="free-02"');
  });

  it('на первом экране главной ссылка под кнопкой ведёт на бесплатную тренировку, RU и EN', () => {
    const ru = homeRu.replace(/&nbsp;/g, ' ');
    const en = homeEn.replace(/&nbsp;/g, ' ');
    expect(ru).toContain('<a href="/free/glutes/" class="hero-link">Бесплатная тренировка: 5 минут</a>');
    expect(en).toContain('<a href="/en/free/glutes/" class="hero-link">Free workout: 5 minutes</a>');
  });
});
