import { afterEach, describe, expect, it } from 'vitest';
import { onRequest as programRu } from '../functions/programs/[slug]';
import { onRequest as programEn } from '../functions/en/programs/[slug]';
import { catalog, setCatalogForTests, type Catalog } from '../server/catalog';
import type { Env } from '../server/env';
import { call } from './helpers';

// Живой первый экран страницы программы (27.12.2026, общее предложение с ChatGPT, Михаил: «Сделай на предпросмотре»).
// Из рекламы Instagram 85 из 100 уходили со страницы программы раньше 5 секунд, превью запускал один из 74:
// постер с кнопкой не держит. Теперь фоном идёт беззвучная петля настоящего упражнения (обычный video, как на
// главной), название стоит поверх, первая золотая кнопка «Попробовать с Лилей · 1 мин» включает минуту с голосом
// Лили, вторая контуром «Купить». Плеер превью тренировок (Cloudflare Stream) переезжает ниже, к ленте «Что внутри».
const fixture: Catalog = structuredClone(catalog);

afterEach(() => {
  setCatalogForTests(fixture);
});

const LIVE = {
  loop: '/assets/videos/postpartum/hero-loop.mp4?v=3',
  poster: '/assets/videos/postpartum/hero-loop.jpg?v=3',
  minute: '/assets/videos/postpartum/minute.mp4?v=3',
  minuteSec: 52,
  captions: '/assets/videos/postpartum/minute.en.vtt?v=3',
  hint: { ru: 'Вдох: таз назад. Выдох: толкаемся стопой.', en: 'Inhale: hips back. Exhale: push through the foot.' },
};

type Patch = Record<string, unknown>;

/** Фикстура, где postpartum меняется на время теста (в ней превью есть у тренировок 1 и 2). */
function withProgram(patch: Patch): void {
  const next = structuredClone(fixture);
  Object.assign(next.categories.find((x) => x.slug === 'postpartum')!, patch);
  setCatalogForTests(next);
}

const env404 = {
  ASSETS: { fetch: async () => new Response('<html><title>404</title></html>', { status: 404 }) },
} as unknown as Partial<Env>;

async function page(lang: 'ru' | 'en' = 'ru'): Promise<string> {
  const handler = lang === 'ru' ? programRu : programEn;
  const path = lang === 'ru' ? '/programs/postpartum/' : '/en/programs/postpartum/';
  const res = await call(handler, { path, params: { slug: 'postpartum' }, env: env404 });
  return (await res.text()).replace(/\u00a0/g, ' ');
}

/** Первый экран: секция .prg-hero целиком. */
function hero(html: string): string {
  return html.match(/<section class="prg-hero[^"]*".*?<\/section>/s)![0];
}

const count = (html: string, part: string) => html.split(part).length - 1;

describe('живой первый экран: программа с петлёй и минутой (heroLive)', () => {
  it('фоном стоит обычный video: сам, без звука, по кругу, в строке страницы, с кадром до загрузки', async () => {
    withProgram({ landscape: true, heroLive: LIVE });
    const h = hero(await page());
    expect(h).toContain('class="prg-hero prg-live"');
    const video = h.match(/<video[^>]*>/)![0];
    for (const attr of [' autoplay', ' muted', ' loop', ' playsinline', ' data-live-video']) expect(video).toContain(attr);
    expect(video).toContain(`poster="${LIVE.poster}"`);
    expect(video).toContain(`data-loop="${LIVE.loop}"`);
    expect(video).toContain(`data-minute="${LIVE.minute}"`);
    expect(h).toContain(`<source src="${LIVE.loop}" type="video/mp4">`);
    // Управления у петли нет: это фон
    expect(video).not.toContain(' controls');
  });

  it('плеера Stream и якоря #preview на первом экране нет', async () => {
    withProgram({ landscape: true, heroLive: LIVE });
    const h = hero(await page());
    expect(h).not.toContain('<iframe');
    expect(h).not.toContain('data-preview="');
    expect(h).not.toContain('id="preview"');
    expect(h).not.toContain('prg-hero--player');
  });

  it('первая кнопка золотая «Попробовать с Лилей · 1 мин», вторая контуром «Купить» с ценой', async () => {
    withProgram({ landscape: true, heroLive: LIVE });
    const h = hero(await page());
    const actions = h.match(/<div class="prg-actions" data-buy-main>.*?<\/div>/s)![0];
    const tryAt = actions.indexOf('data-live-try');
    const buyAt = actions.indexOf('data-buy="postpartum"');
    expect(tryAt).toBeGreaterThan(-1);
    expect(buyAt).toBeGreaterThan(tryAt);
    expect(actions).toMatch(/<button type="button" class="btn-primary prg-live-try" data-live-try>.*Попробовать с Лилей · 1 мин<\/button>/s);
    expect(actions).toMatch(/<a class="cab-secondary prg-live-buy" href="#buy" data-buy="postpartum"[^>]*>Купить · €59<\/a>/);
    // Купить на первом экране одна; вторая стоит в скрытом экране после минуты
    expect(count(actions, 'data-buy="postpartum"')).toBe(1);
  });

  it('длина минуты на кнопке считается из каталога', async () => {
    withProgram({ landscape: true, heroLive: { ...LIVE, minuteSec: 95 } });
    expect(hero(await page())).toContain('Попробовать с Лилей · 2 мин');
  });

  it('всё видео тоже кнопка: нажатие по Лиле включает минуту', async () => {
    withProgram({ landscape: true, heroLive: LIVE });
    const h = hero(await page());
    expect(h).toMatch(/<button type="button" class="prg-live-tap" data-live-try aria-label="[^"]*1 мин[^"]*"><\/button>/);
  });

  it('название и строка из рекламы стоят на первом экране, подсказка по технике из каталога', async () => {
    withProgram({ landscape: true, heroLive: LIVE, heroText: { ru: '7 тренировок дома.\nБез зала.', en: '7 home workouts.\nNo gym.' } });
    const h = hero(await page());
    expect(h).toMatch(/<h1 class="prg-title[^"]*" id="prg-title">Послеродовое восстановление<\/h1>/);
    expect(h).toContain('7 тренировок дома.');
    expect(h).toContain(`<p class="prg-live-hint">${LIVE.hint.ru}</p>`);
  });

  it('первая строка из рекламы стоит ещё и над кнопками: на телефоне она там, а не рядом с названием, где её закрывала бы Лиля', async () => {
    withProgram({ landscape: true, heroLive: LIVE, heroText: { ru: '7 тренировок дома.\nБез зала.', en: '7 home workouts.\nNo gym.' } });
    const h = hero(await page());
    const offer = h.match(/<div class="prg-hero-offer prg-live-offer">.*?<div class="prg-actions"/s)![0];
    expect(offer).toContain('<p class="prg-live-line">7 тренировок дома.</p>');
    expect(offer).not.toContain('Без зала.');
    // Рядом с названием строка остаётся целиком: для экранов, где текст стоит сбоку от видео
    expect(h).toMatch(/<p class="prg-sub">.*7 тренировок дома\..*Без зала\..*<\/p>/s);
  });

  it('без подсказки в каталоге строки подсказки нет', async () => {
    withProgram({ landscape: true, heroLive: { ...LIVE, hint: undefined } });
    expect(hero(await page())).not.toContain('prg-live-hint');
  });

  it('условия оплаты и срок доступа остаются под кнопками', async () => {
    withProgram({ landscape: true, heroLive: LIVE });
    const h = hero(await page());
    expect(h).toMatch(/<p class="prg-hero-terms">[^<]*доступ 30 дней<\/p>/);
  });

  it('после минуты скрытый до поры экран: «Купить» золотая, «Посмотреть ещё раз», кнопка закрытия', async () => {
    withProgram({ landscape: true, heroLive: LIVE });
    const h = hero(await page());
    const end = h.match(/<div class="prg-live-end" data-live-end hidden>.*?<\/div>/s)![0];
    expect(end).toMatch(/<a class="btn-primary" href="#buy" data-buy="postpartum"[^>]*>Купить · €59<\/a>/);
    expect(end).toContain('data-live-again');
    expect(end).toContain('Посмотреть ещё раз');
    expect(h).toMatch(/<button type="button" class="prg-live-close" data-live-close aria-label="Закрыть видео" hidden>/);
  });

  it('кадр петли грузится заранее, само видео заранее не грузится', async () => {
    withProgram({ landscape: true, heroLive: LIVE });
    const html = await page();
    expect(html).toContain(`<link rel="preload" as="image" href="${LIVE.poster}" fetchpriority="high">`);
    expect(html).not.toMatch(/rel="preload"[^>]*hero-loop\.mp4/);
    expect(html).not.toMatch(/rel="preload"[^>]*minute\.mp4/);
  });

  it('строка о Лиле и ссылка на бесплатную тренировку стоят сразу под первым экраном', async () => {
    withProgram({ landscape: true, heroLive: LIVE });
    const html = await page();
    const after = html.slice(html.indexOf('</section>', html.indexOf('class="prg-hero prg-live"')));
    const below = after.match(/<div class="prg-live-below">.*?<\/div>\s*<\/div>|<div class="prg-live-below">.*?<\/div>/s)![0];
    expect(below).toContain('prg-hero-by');
    expect(below).toContain('Лиля Лесик');
    expect(after.indexOf('prg-live-below')).toBeLessThan(after.indexOf('<section'));
  });

  it('плеер превью тренировок стоит ниже, после «Что внутри», и он на странице один', async () => {
    withProgram({ landscape: true, heroLive: LIVE });
    const html = await page();
    expect(count(html, 'data-preview="')).toBe(1);
    const inside = html.indexOf('prg-inside');
    const preview = html.indexOf('<section class="prg-section prg-preview" id="preview"');
    expect(inside).toBeGreaterThan(-1);
    expect(preview).toBeGreaterThan(inside);
  });

  it('английская страница: кнопки по-английски, английские субтитры минуты названы в разметке', async () => {
    withProgram({ landscape: true, heroLive: LIVE });
    const h = hero(await page('en'));
    expect(h).toContain('Try it with Lily · 1 min');
    expect(h).toContain(`<p class="prg-live-hint">${LIVE.hint.en}</p>`);
    expect(h).toContain(`data-captions="${LIVE.captions}"`);
    expect(h).toContain('In Russian');
    expect(h).toContain('Watch again');
  });

  it('русская страница субтитры не подключает', async () => {
    withProgram({ landscape: true, heroLive: LIVE });
    expect(hero(await page())).not.toContain('data-captions');
  });
});

describe('живого первого экрана нет', () => {
  it('без heroLive первый экран с плеером превью, как раньше', async () => {
    withProgram({ landscape: true });
    const h = hero(await page());
    expect(h).toContain('prg-hero--player');
    expect(h).not.toContain('prg-live');
    expect(h).not.toContain('<video');
  });

  it('программа «Скоро»: петли нет, даже если она задана', async () => {
    withProgram({ landscape: true, salesPaused: true, heroLive: LIVE });
    const html = await page();
    expect(html).not.toContain('prg-live');
    expect(html).not.toContain('<video');
  });
});
