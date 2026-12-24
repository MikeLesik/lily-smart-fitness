import { afterEach, describe, expect, it } from 'vitest';
import { onRequest as programRu } from '../functions/programs/[slug]';
import { onRequest as programEn } from '../functions/en/programs/[slug]';
import realCatalog from '../content/catalog.json';
import { catalog, isMainVideo, setCatalogForTests, type Catalog } from '../server/catalog';
import type { Env } from '../server/env';
import { call } from './helpers';

// Первый экран страницы программы с превью-плеером (24.12.2026, вариант 1 из двух макетов, выбрал Михаил).
// Реклама обещает превью, поэтому у программы с горизонтальным видео плеер стоит сразу под заголовком,
// а отдельного блока «Посмотри превью» нет. Вертикальная программа и «Скоро» остаются как были.
const fixture: Catalog = structuredClone(catalog);

afterEach(() => {
  setCatalogForTests(fixture);
});

type Patch = {
  landscape?: boolean;
  salesPaused?: boolean;
  heroText?: { ru: string; en?: string };
  heroPoster?: string;
};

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

const POSTER = '/assets/images/programs/postpartum/hero.jpg?v=3';

describe('первый экран с превью: программа с горизонтальным видео', () => {
  it('плеер превью стоит на первом экране, отдельного блока «Посмотри превью» нет', async () => {
    withProgram({ landscape: true });
    const html = await page();
    const h = hero(html);
    expect(h).toContain('class="prg-hero prg-hero--player"');
    expect(h).toMatch(/<div class="prg-hero-video" id="preview">/);
    expect(h).toMatch(/<div class="prg-player[^"]*prg-player--wide[^"]*" data-preview="postpartum-01-preview"/);
    expect(h).toContain('data-preview-msg');
    // плеер на странице один, и якорь #preview тоже один
    expect(count(html, 'data-preview="')).toBe(1);
    expect(count(html, 'id="preview"')).toBe(1);
    expect(html).not.toContain('prg-section prg-preview');
    expect(html).not.toContain('Посмотри превью');
  });

  it('на первом экране одна кнопка «Купить» с ценой, ссылки «Смотреть превью» нет', async () => {
    withProgram({ landscape: true });
    const h = hero(await page());
    expect(h).toMatch(/<div class="prg-actions" data-buy-main><a class="btn-primary" href="#buy" data-buy="postpartum"[^>]*>Купить · €59<\/a><\/div>/);
    expect(h).not.toContain('data-preview-play');
    expect(h).not.toContain('cab-secondary');
    // обложки 4:5, крупной цены и строки «7 тренировок · …» на таком экране нет
    expect(h).not.toContain('prg-hero-cover');
    expect(h).not.toContain('prg-price');
    expect(h).not.toContain('prg-meta');
  });

  it('под заголовком строка первого экрана из каталога, каждая строка поля с новой строки', async () => {
    withProgram({ landscape: true, heroText: { ru: '7 тренировок дома по 12 минут.\nНа коврике, без <инвентаря>.', en: 'x' } });
    const h = hero(await page());
    expect(h).toContain('<p class="prg-sub">7 тренировок дома по 12 минут.<br>На коврике, без &lt;инвентаря&gt;.</p>');
    expect(h).not.toContain('Живот, тазовое дно и осанка после родов');
  });

  it('без строки первого экрана под заголовком стоит подзаголовок программы', async () => {
    withProgram({ landscape: true });
    expect(hero(await page())).toContain('<p class="prg-sub">Живот, тазовое дно и осанка после родов</p>');
  });

  it('под плеером «Превью бесплатно, без регистрации», под кнопкой условия оплаты и срок доступа', async () => {
    withProgram({ landscape: true });
    const h = hero(await page());
    expect(h).toContain('<p class="prg-hero-note">Превью бесплатно, без регистрации</p>');
    expect(h).toContain('<p class="prg-hero-terms">Одна оплата, доступ 30 дней</p>');
    // порядок на телефоне: заголовок, плеер, пояснение, кнопка, условия, строка о Лиле
    const order = ['prg-title', 'prg-player', 'prg-hero-note', 'data-buy-main', 'prg-hero-terms', 'prg-hero-by'].map((k) => h.indexOf(k));
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
  });

  it('строка о Лиле: портрет из «Обо мне», имя и те же цифры, что в блоке «О Лиле»', async () => {
    withProgram({ landscape: true });
    const html = await page();
    const h = hero(html);
    const by = h.match(/<div class="prg-hero-by">.*?<\/div>/s)![0];
    // маленькая копия портрета (144×180): на первом экране она 48 px, большое фото тут лишний вес
    expect(by).toContain('<source type="image/webp" srcset="/assets/images/lily-about-144.webp?v=1">');
    expect(by).toMatch(/<img class="prg-hero-by-img" src="\/assets\/images\/lily-about-144\.jpg\?v=1" alt="" width="144" height="180"/);
    expect(by).toContain('<strong>Лиля Лесик</strong>, тренер и нутрициолог. 5+ лет практики, 360+ клиенток');
    // цифры в строке и в блоке «О Лиле» одни: поправили там, тест напомнит поправить здесь
    const about = html.match(/<p class="prg-about-text">(.*?)<\/p>/s)![1];
    for (const fact of ['5+ лет практики', '360+ клиенток']) expect(about).toContain(fact);
  });

  it('без кадра первого экрана в плеере обложка тренировки, как раньше, и картинка заранее не грузится', async () => {
    withProgram({ landscape: true });
    const html = await page();
    const h = hero(html);
    expect(h).toContain('data-poster="/assets/images/programs/postpartum/01.jpg"');
    expect(h).toMatch(/<img class="prg-player-poster" src="\/assets\/images\/programs\/postpartum\/01-480\.jpg"/);
    expect(html).not.toContain('rel="preload" as="image"');
  });

  it('кадр первого экрана (heroPoster) стоит в плеере, в data-poster и грузится заранее вместо обложки программы', async () => {
    withProgram({ landscape: true, heroPoster: POSTER });
    const html = await page();
    const h = hero(html);
    const small = '/assets/images/programs/postpartum/hero-480';
    const full = '/assets/images/programs/postpartum/hero';
    expect(h).toContain(`data-poster="${POSTER}"`);
    // кадр без вшитого названия: плеер не помечен как обложка-карточка
    expect(h).toMatch(/<div class="prg-player prg-player--wide" data-preview=/);
    expect(h).toContain(`<source type="image/webp" srcset="${small}.webp?v=3 854w, ${full}.webp?v=3 1280w" sizes="`);
    expect(h).toMatch(
      new RegExp(
        `<img class="prg-player-poster" src="${small}\\.jpg\\?v=3" srcset="${small}\\.jpg\\?v=3 854w, ${full}\\.jpg\\?v=3 1280w" sizes="[^"]+" alt="" width="1280" height="720" decoding="async" fetchpriority="high">`,
      ),
    );
    // обложки тренировки в плеере первого экрана нет, пока её не выберут в «Что внутри»
    expect(h).not.toContain('postpartum/01-480.jpg');
    const preload = html.match(/<link rel="preload" as="image"[^>]*>/g) ?? [];
    expect(preload).toHaveLength(1);
    expect(preload[0]).toContain(`imagesrcset="${small}.webp?v=3 854w, ${full}.webp?v=3 1280w"`);
    expect(preload[0]).toContain('imagesizes="');
    expect(preload[0]).toContain('type="image/webp"');
    expect(preload[0]).toContain('fetchpriority="high"');
    expect(preload[0]).not.toContain('free.webp');
  });

  it('английская страница: те же блоки по-английски', async () => {
    withProgram({ landscape: true, heroText: { ru: 'x', en: '7 home workouts, 12 minutes each.\nOn a mat.' } });
    const html = await page('en');
    const h = hero(html);
    expect(h).toContain('class="prg-hero prg-hero--player"');
    expect(h).toContain('<p class="prg-sub">7 home workouts, 12 minutes each.<br>On a mat.</p>');
    expect(h).toContain('<p class="prg-hero-note">Free preview, no sign-up</p>');
    expect(h).toContain('<p class="prg-hero-terms">One payment, 30 days of access</p>');
    expect(h).toContain('<strong>Lily Lesik</strong>, trainer and nutritionist. 5+ years of practice, 360+ clients');
    expect(h).toMatch(/data-buy="postpartum"[^>]*>Buy · €59<\/a>/);
    const about = html.match(/<p class="prg-about-text">(.*?)<\/p>/s)![1];
    for (const fact of ['5+ years of practice', '360+ clients']) expect(about).toContain(fact);
    expect(html).not.toContain('Watch a preview');
  });
});

describe('первый экран без плеера: всё как было', () => {
  it('вертикальная программа: обложка, цена, две кнопки и блок «Посмотри превью» ниже', async () => {
    withProgram({ heroText: { ru: 'Не для вертикальной программы', en: 'x' }, heroPoster: POSTER });
    const html = await page();
    const h = hero(html);
    expect(h).toContain('class="prg-hero"');
    expect(h).not.toContain('prg-hero--player');
    expect(h).toContain('prg-hero-cover');
    expect(h).toContain('prg-price');
    expect(h).toContain('<a class="cab-secondary" href="#preview" data-preview-play>Смотреть превью</a>');
    expect(h).not.toContain('prg-player');
    expect(h).not.toContain('prg-hero-by');
    expect(h).not.toContain('Не для вертикальной программы');
    expect(html).toMatch(/<section class="prg-section prg-preview" id="preview"/);
    expect(html).toContain('Посмотри превью');
    expect(html).toContain('rel="preload" as="image" type="image/webp" href="/assets/images/programs/free.webp"');
  });

  it('программа «Скоро» с горизонтальным видео: плеера и строки о Лиле на первом экране нет', async () => {
    withProgram({ landscape: true, salesPaused: true, heroPoster: POSTER });
    const html = await page();
    const h = hero(html);
    expect(h).not.toContain('prg-hero--player');
    expect(h).toContain('prg-hero-cover');
    expect(h).not.toContain('prg-player');
    expect(h).not.toContain('prg-hero-by');
    expect(html).not.toContain('data-preview="');
  });
});

describe('настоящий каталог: первый экран «Круглых ягодиц»', () => {
  const glutes = (realCatalog as unknown as Catalog).categories.find((c) => c.slug === 'glutes')!;

  it('строка первого экрана есть на двух языках и называет столько тренировок, сколько в программе', () => {
    const total = glutes.videos.filter(isMainVideo).length;
    expect(glutes.landscape).toBe(true);
    expect(glutes.heroText?.ru.startsWith(`${total} тренировок `)).toBe(true);
    expect(glutes.heroText?.en?.startsWith(`${total} home workouts`)).toBe(true);
    // длинных тире в текстах сайта нет
    expect(`${glutes.heroText?.ru}${glutes.heroText?.en}`).not.toMatch(/[—–]/);
  });

  it('кадр первого экрана задан: jpg в папке программы с версией в адресе', () => {
    expect(glutes.heroPoster).toMatch(/^\/assets\/images\/programs\/glutes\/hero\.jpg\?v=\d+$/);
  });
});
