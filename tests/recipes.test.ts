// Бесплатные рецепты Лили (05.12.2026): /recipes/ и /recipes/<slug>/ рисует сервер из content/recipes.json.
import { describe, expect, it } from 'vitest';
import { onRequest as indexRu } from '../functions/recipes/index';
import { onRequest as indexEn } from '../functions/en/recipes/index';
import { onRequest as recipeRu } from '../functions/recipes/[slug]';
import { onRequest as recipeEn } from '../functions/en/recipes/[slug]';
import { onRequestGet as sitemap } from '../functions/sitemap.xml';
import { recipeGroups, recipes } from '../server/recipes';
import { recipesFacts } from '../server/chat-facts';
import type { Env } from '../server/env';
import { call } from './helpers';

const assets = {
  async fetch(input: Request | string | URL): Promise<Response> {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.pathname === '/404.html') return new Response('<html lang="ru"><title>Страница не найдена · Lily</title></html>');
    if (url.pathname === '/en/404.html') return new Response('<html lang="en"><title>Page not found · Lily</title></html>');
    return new Response('not found', { status: 404 });
  },
};
const env = { ASSETS: assets } as unknown as Partial<Env>;

async function text(res: Response): Promise<string> {
  return (await res.text()).replace(/ /g, ' ');
}

/** Объект JSON-LD страницы. */
// 28.12.2026, Михаил: «нужно выложить рецепт конфет» (рилс Лили в Instagram) и «выложи рецепт сальсы к морепродуктам»
// (текст Лили и фото). Новые рецепты стоят последними в своих разделах: порядок писем с рецептами (recipeOrder) не сдвигается.
describe('рецепты от 28.12.2026: конфеты из рилса Instagram и сальса', () => {
  const candy = recipes.find((r) => r.slug === 'konfety-iz-finikov-i-keshyu')!;
  const salsa = recipes.find((r) => r.slug === 'salsa-k-moreproduktam')!;

  it('конфеты: десерт из рилса Instagram, состав по тексту Лили, последний в разделе', () => {
    expect(candy).toMatchObject({ group: 'desserts', origin: 'instagram', reel: 'DVgmcEQiK2d', date: '2026-03-05', video: true });
    expect(candy.yield?.ru).toBe('6 больших конфет');
    const items = candy.ingredients.flatMap((b) => b.items.ru).join(' | ');
    for (const part of ['чиа, 25 г', 'паста из кешью, 100 г', 'финики, 100 г', 'миндальная мука, 125 г', 'коллаген с какао, 2']) expect(items).toContain(part);
    expect(candy.steps.ru.join(' ')).toContain('на водяной бане');
    const desserts = recipes.filter((r) => r.group === 'desserts');
    expect(desserts[desserts.length - 1].slug).toBe(candy.slug);
  });

  it('страница конфет: ссылка на видео в Instagram Лили с датой рилса, ссылки на запись канала нет', async () => {
    const res = await call(recipeRu, { path: `/recipes/${candy.slug}/`, params: { slug: candy.slug }, env });
    expect(res.status).toBe(200);
    const html = await text(res);
    expect(html).toContain('<h1 class="prg-title rcp-title">Конфеты из фиников и кешью в шоколаде</h1>');
    expect(html).toContain('<p class="prg-meta rcp-meta">Десерты и выпечка · 6 больших конфет</p>');
    expect(html).toContain('<a href="https://www.instagram.com/reel/DVgmcEQiK2d/" target="_blank" rel="noopener">Видео в Instagram Лили</a>, 5 марта 2026');
    expect(html).not.toMatch(/https:\/\/t\.me\/Lily_Smart_Fitness\/\d+/);
    expect(html).toContain('/assets/images/recipes/konfety-iz-finikov-i-keshyu.webp?v=1');
    expect(ld(html)).toMatchObject({ '@type': 'Recipe', name: 'Конфеты из фиников и кешью в шоколаде', datePublished: '2026-03-05' });
  });

  it('EN: страница конфет со ссылкой на видео в Instagram, без русских букв в основной части', async () => {
    const html = await text(await call(recipeEn, { path: `/en/recipes/${candy.slug}/`, params: { slug: candy.slug }, env }));
    expect(html).toContain('<a href="https://www.instagram.com/reel/DVgmcEQiK2d/" target="_blank" rel="noopener">Video on Lily’s Instagram (in Russian)</a>, 5 March 2026');
    const main = html.slice(html.indexOf('<main'), html.indexOf('</main>'));
    expect(main).not.toMatch(/[а-яё]/i);
  });

  it('сальса: в закусках и соусах, последняя в разделе, состав и два шага по тексту Лили, без ссылки на источник', async () => {
    expect(salsa).toMatchObject({ group: 'snacks', origin: 'photo', video: false });
    const snacks = recipes.filter((r) => r.group === 'snacks');
    expect(snacks[snacks.length - 1].slug).toBe(salsa.slug);
    expect(salsa.ingredients.flatMap((b) => b.items.ru)).toEqual([
      '½ лайма',
      '1 киви или половина манго',
      'зелёный базилик',
      'кинза или петрушка',
      'мята, 2 листочка',
      'оливковое масло',
      'дижонская горчица, 1 чайная ложка',
      'соль по вкусу',
    ]);
    expect(salsa.steps.ru).toHaveLength(2);
    const html = await text(await call(recipeRu, { path: `/recipes/${salsa.slug}/`, params: { slug: salsa.slug }, env }));
    expect(html).toContain('<h1 class="prg-title rcp-title">Сальса к морепродуктам</h1>');
    expect(html).not.toContain('rcp-source');
    const en = await text(await call(recipeEn, { path: `/en/recipes/${salsa.slug}/`, params: { slug: salsa.slug }, env }));
    expect(en).toContain('<h1 class="prg-title rcp-title">Salsa for seafood</h1>');
  });

  it('оба рецепта есть в списке, в карте сайта и в знаниях помощника', async () => {
    const index = await text(await call(indexRu, { path: '/recipes/', env }));
    const map = await text(await call(sitemap, { path: '/sitemap.xml', env }));
    for (const r of [candy, salsa]) {
      expect(index).toContain(`href="/recipes/${r.slug}/"`);
      expect(map).toContain(`https://lily.coach/recipes/${r.slug}/`);
      expect(map).toContain(`https://lily.coach/en/recipes/${r.slug}/`);
      expect(recipesFacts()).toContain(r.title.ru);
    }
  });
});

function ld(html: string): Record<string, unknown> {
  const m = html.match(/<script type="application\/ld\+json">(.+?)<\/script>/s);
  return JSON.parse(m![1]);
}

const omelette = recipes.find((r) => r.slug === 'omlet-pulyar')!;

describe('данные рецептов', () => {
  it('у каждого рецепта RU и EN совпадают по составу и шагам, группа известна, адреса и записи не повторяются', () => {
    expect(recipes.length).toBeGreaterThanOrEqual(27);
    const ids = new Set(recipeGroups.map((g) => g.id));
    expect(new Set(recipes.map((r) => r.slug)).size).toBe(recipes.length);
    const posts = recipes.filter((r) => r.post).map((r) => r.post);
    expect(new Set(posts).size).toBe(posts.length);
    for (const r of recipes) {
      // Запись канала всегда со ссылкой на запись, рецепт по фото из закрытой группы без неё
      // Рецепт из рилса Instagram: с кодом рилса, без номера записи канала
      if (r.origin === 'channel') expect(r.post, r.slug).toBeGreaterThan(0);
      else if (r.origin === 'instagram') expect(r.reel, r.slug).toMatch(/^[A-Za-z0-9_-]{6,}$/);
      else expect(r.origin, r.slug).toBe('photo');
      if (r.origin !== 'channel') expect(r.post, r.slug).toBeUndefined();
      if (r.origin !== 'instagram') expect(r.reel, r.slug).toBeUndefined();
      expect(ids.has(r.group), r.slug).toBe(true);
      expect(r.slug, r.slug).toMatch(/^[a-z0-9-]+$/);
      expect(r.date, r.slug).toMatch(/^20\d\d-\d\d-\d\d$/);
      expect(r.title.ru && r.title.en && r.intro.ru && r.intro.en, r.slug).toBeTruthy();
      expect(r.steps.ru.length, r.slug).toBe(r.steps.en.length);
      // Шагов нет только там, где процесс показан в видео
      if (!r.steps.ru.length) expect(r.video, r.slug).toBe(true);
      for (const b of r.ingredients) {
        expect(b.items.ru.length, r.slug).toBeGreaterThan(0);
        expect(b.items.ru.length, r.slug).toBe(b.items.en.length);
      }
      // Фото 4:5
      expect(r.photo.width * 5, r.slug).toBe(r.photo.height * 4);
      // Фото внутри рецепта: у существующего шага, с подписью на обоих языках
      if (r.stepPhoto) {
        expect(r.stepPhoto.step, r.slug).toBeGreaterThanOrEqual(1);
        expect(r.stepPhoto.step, r.slug).toBeLessThanOrEqual(r.steps.ru.length);
        expect(r.stepPhoto.name, r.slug).toMatch(/^[a-z0-9-]+$/);
        expect(r.stepPhoto.caption.ru && r.stepPhoto.caption.en, r.slug).toBeTruthy();
      }
    }
  });

  it('без длинных тире, английский без кириллицы', () => {
    for (const r of recipes) {
      const ru = [r.title.ru, r.intro.ru, r.yield?.ru, r.tip?.ru, ...r.steps.ru, ...r.ingredients.flatMap((b) => [b.title?.ru, ...b.items.ru])];
      const en = [r.title.en, r.intro.en, r.yield?.en, r.tip?.en, ...r.steps.en, ...r.ingredients.flatMap((b) => [b.title?.en, ...b.items.en])];
      for (const s of [...ru, ...en].filter(Boolean)) expect(s, r.slug).not.toContain('—');
      for (const s of en.filter(Boolean)) expect(s, r.slug).not.toMatch(/[а-яё]/i);
    }
  });
});

describe('GET /recipes/', () => {
  it('RU: все рецепты по группам, ссылки на страницы рецептов, в поиск отдаётся', async () => {
    const res = await call(indexRu, { path: '/recipes/', env });
    expect(res.status).toBe(200);
    const html = await text(res);
    expect(html).toContain('<h1 class="prg-title prg-title--index" id="rcp-title">Рецепты</h1>');
    expect(html.match(/<li class="rcp-card">/g)).toHaveLength(recipes.length);
    for (const g of recipeGroups) expect(html).toContain(`>${g.title.ru}</h2>`);
    for (const r of recipes) {
      expect(html).toContain(`href="/recipes/${r.slug}/"`);
      expect(html).toContain(`/assets/images/recipes/${r.slug}-400.webp?v=${r.photo.v ?? 1}`);
    }
    expect(html).not.toContain('noindex');
    // в шапке «Рецепты», на странице раздела отмечены текущими
    expect(html).toContain('<a href="/recipes/" class="cab-nav-link prg-nav-wide" aria-current="page">Рецепты</a>');
    expect(html).toContain('<link rel="canonical" href="https://lily.coach/recipes/">');
    expect(html).toContain('href="https://t.me/Lily_Smart_Fitness"');
    expect(ld(html)).toMatchObject({ '@type': 'ItemList', name: 'Рецепты' });
    // Окно чата и кнопка в углу, как на других страницах
    expect(html).toMatch(/<script src="\/js\/chat\.js\?v=\d+" defer><\/script>/);
  });

  it('EN: те же рецепты, ссылки на английские страницы', async () => {
    const html = await text(await call(indexEn, { path: '/en/recipes/', env }));
    expect(html).toContain('>Recipes</h1>');
    for (const r of recipes) expect(html).toContain(`href="/en/recipes/${r.slug}/"`);
    const main = html.slice(html.indexOf('<main'), html.indexOf('</main>'));
    expect(main).not.toMatch(/[а-яё]/i);
  });

  it('без косой черты в конце: 301', async () => {
    const res = await call(indexRu, { path: '/recipes', env });
    expect(res.status).toBe(301);
    expect(res.headers.get('location')).toBe('/recipes/');
  });
});

describe('GET /recipes/<slug>/', () => {
  it('RU: фото, состав, шаги по порядку, ссылка на запись в канале, разметка Recipe', async () => {
    const res = await call(recipeRu, { path: '/recipes/omlet-pulyar/', params: { slug: 'omlet-pulyar' }, env });
    expect(res.status).toBe(200);
    const html = await text(res);
    expect(html).toContain('<title>Омлет Пуляр · рецепт Лили Лесик</title>');
    expect(html).toContain('<h1 class="prg-title rcp-title">Омлет Пуляр</h1>');
    expect(html).toContain('<p class="prg-meta rcp-meta">Завтраки · 2 порции</p>');
    expect(html).toContain('/assets/images/recipes/omlet-pulyar.webp?v=1');
    expect(html).toContain('<ul class="prg-list rcp-ingredients"><li>4 яйца</li></ul>');
    expect(html.match(/<ol class="rcp-steps">(.*?)<\/ol>/s)![1].match(/<li>/g)).toHaveLength(omelette.steps.ru.length);
    expect(html).toContain(`href="https://t.me/Lily_Smart_Fitness/${omelette.post}"`);
    expect(html).toContain('Запись в Telegram-канале Лили</a>, 31 октября 2024');
    expect(html.match(/<ul class="rcp-list rcp-list--more">(.*?)<\/ul>/s)![1].match(/<li class="rcp-card">/g)).toHaveLength(3);
    expect(html).not.toContain('href="/recipes/omlet-pulyar/"');
    expect(ld(html)).toMatchObject({
      '@type': 'Recipe',
      name: 'Омлет Пуляр',
      author: { '@type': 'Person', name: 'Лиля Лесик' },
      datePublished: '2024-10-31',
      recipeYield: '2 порции',
      recipeIngredient: ['4 яйца'],
      image: ['https://lily.coach/assets/images/recipes/omlet-pulyar.jpg?v=1'],
    });
    expect((ld(html).recipeInstructions as unknown[]).length).toBe(omelette.steps.ru.length);
  });

  it('рецепт без шагов (процесс на видео): строка про видео и ссылка на видео в канале', async () => {
    const r = recipes.find((x) => !x.steps.ru.length)!;
    const html = await text(await call(recipeRu, { path: `/recipes/${r.slug}/`, params: { slug: r.slug }, env }));
    expect(html).not.toContain('<ol class="rcp-steps">');
    expect(html).toContain('Как готовить, Лиля показывает в видео.');
    expect(html).toContain('Видео приготовления в Telegram-канале Лили</a>');
    expect(ld(html)).not.toHaveProperty('recipeInstructions');
  });

  it('рецепт по фото из закрытой группы: без ссылки на канал и без даты записи', async () => {
    const r = recipes.find((x) => x.origin === 'photo')!;
    const html = await text(await call(recipeRu, { path: `/recipes/${r.slug}/`, params: { slug: r.slug }, env }));
    expect(html).toContain(`<h1 class="prg-title rcp-title">${r.title.ru}</h1>`);
    expect(html).not.toContain('rcp-source');
    expect(html).not.toMatch(/https:\/\/t\.me\/Lily_Smart_Fitness\/\d+/);
  });

  it('рецепт с несколькими блоками состава: подзаголовки блоков', async () => {
    const r = recipes.find((x) => x.ingredients.length > 1)!;
    const html = await text(await call(recipeRu, { path: `/recipes/${r.slug}/`, params: { slug: r.slug }, env }));
    for (const b of r.ingredients) expect(html).toContain(`<h3 class="rcp-h3">${b.title!.ru}</h3>`);
  });

  it('фото внутри рецепта: под текстом своего шага, с подписью, в разметке у этого шага (бульон, 17.12.2026)', async () => {
    const r = recipes.find((x) => x.slug === 'bulon-na-kostyah')!;
    expect(r.stepPhoto).toMatchObject({ step: 4, name: 'formy', width: 720, height: 540 });
    const html = await text(await call(recipeRu, { path: `/recipes/${r.slug}/`, params: { slug: r.slug }, env }));
    const items = html.match(/<ol class="rcp-steps">(.*?)<\/ol>/s)![1].split('<li>').slice(1);
    expect(items).toHaveLength(r.steps.ru.length);
    items.forEach((li, i) => expect(li.includes('rcp-step-figure'), `шаг ${i + 1}`).toBe(i === 3));
    expect(items[3]).toContain('<source type="image/webp" srcset="/assets/images/recipes/bulon-na-kostyah-formy.webp?v=1">');
    expect(items[3]).toContain('alt="Бульон после холодильника: жир поднялся наверх" width="720" height="540" loading="lazy"');
    expect(items[3]).toContain('<figcaption class="rcp-step-caption">Бульон после холодильника: жир поднялся наверх</figcaption>');
    const steps = ld(html).recipeInstructions as { image?: string }[];
    expect(steps[3].image).toBe('https://lily.coach/assets/images/recipes/bulon-na-kostyah-formy.jpg?v=1');
    expect(steps.filter((s) => s.image)).toHaveLength(1);
    const en = await text(await call(recipeEn, { path: `/en/recipes/${r.slug}/`, params: { slug: r.slug }, env }));
    expect(en).toContain('<figcaption class="rcp-step-caption">The broth after the fridge: the fat has risen to the top</figcaption>');
    // у рецепта без такого фото фигуры нет
    const plain = await text(await call(recipeRu, { path: '/recipes/omlet-pulyar/', params: { slug: 'omlet-pulyar' }, env }));
    expect(plain).not.toContain('rcp-step-figure');
  });

  it('EN: всё по-английски, ссылки на английские страницы', async () => {
    for (const r of recipes) {
      const res = await call(recipeEn, { path: `/en/recipes/${r.slug}/`, params: { slug: r.slug }, env });
      expect(res.status, r.slug).toBe(200);
      const html = await text(res);
      const main = html.slice(html.indexOf('<main'), html.indexOf('</main>'));
      expect(main, r.slug).not.toMatch(/[а-яё]/i);
      expect(main, r.slug).toContain('href="/en/recipes/"');
      expect(html, r.slug).toContain(`<link rel="canonical" href="https://lily.coach/en/recipes/${r.slug}/">`);
    }
  });

  it('неизвестный рецепт: 404 сайта; адрес без косой черты: 301', async () => {
    const res = await call(recipeRu, { path: '/recipes/net-takogo/', params: { slug: 'net-takogo' }, env });
    expect(res.status).toBe(404);
    expect(await res.text()).toContain('Страница не найдена');
    const moved = await call(recipeRu, { path: '/recipes/omlet-pulyar', params: { slug: 'omlet-pulyar' }, env });
    expect(moved.status).toBe(301);
    expect(moved.headers.get('location')).toBe('/recipes/omlet-pulyar/');
  });
});

describe('рецепты вокруг страниц', () => {
  it('sitemap: раздел и каждый рецепт на двух языках', async () => {
    const xml = await (await call(sitemap)).text();
    expect(xml).toContain('<loc>https://lily.coach/recipes/</loc>');
    expect(xml).toContain('<loc>https://lily.coach/en/recipes/</loc>');
    for (const r of recipes) {
      expect(xml).toContain(`<loc>https://lily.coach/recipes/${r.slug}/</loc>`);
      expect(xml).toContain(`<loc>https://lily.coach/en/recipes/${r.slug}/</loc>`);
    }
  });

  it('чат-помощник знает раздел и каждый рецепт', () => {
    const facts = recipesFacts();
    expect(facts).toContain('https://lily.coach/recipes/');
    expect(facts).not.toContain('пока пустой');
    for (const r of recipes) expect(facts).toContain(`${r.title.ru} (https://lily.coach/recipes/${r.slug}/)`);
  });
});
