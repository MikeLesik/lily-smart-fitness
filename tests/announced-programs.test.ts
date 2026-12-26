// Объявленная программа (26.12.2026, Михаил: «отобрать новые курсы… добавить их как "скоро" и… вайт лист ожидания
// на каждом»): у программы ещё нет ни видео, ни цены. На сайте она стоит как «Скоро» с листом ожидания и без цены:
// цену решают Михаил и Лиля, сайт её не выдумывает.
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import realCatalog from '../content/catalog.json';
import { onRequestGet as getCatalog } from '../functions/api/catalog';
import { onRequestPost as checkout } from '../functions/api/checkout/index';
import { onRequestPost as join } from '../functions/api/waitlist';
import { onRequest as programRu } from '../functions/programs/[slug]';
import { onRequest as programEn } from '../functions/en/programs/[slug]';
import { onRequest as indexRu } from '../functions/programs/index';
import { onRequestGet as sitemap } from '../functions/sitemap.xml';
import {
  catalog,
  findSellable,
  isComingSoon,
  paidCategories,
  setCatalogForTests,
  type Catalog,
  type CatalogCategory,
} from '../server/catalog';
import { catalogFacts } from '../server/chat-facts';
import type { Env } from '../server/env';
import { llmsText } from '../server/llms';
import { call, freshEmail } from './helpers';

const fixture: Catalog = structuredClone(catalog);

const ANNOUNCED = {
  slug: 'posture',
  title: { ru: 'Осанка: спина и шея', en: 'Posture: back and neck' },
  subtitle: { ru: 'Для тех, кто много сидит', en: 'For those who sit a lot' },
  cover: '/assets/images/programs/posture.jpg',
  free: false,
  published: true,
  price: null,
  description: { ru: 'Тренировки для спины и шеи дома.', en: 'Back and neck workouts at home.' },
  forWhom: { ru: ['От сидячей работы устают спина и шея'], en: ['Your back and neck get tired from desk work'] },
  videos: [],
} as unknown as CatalogCategory;

function withAnnounced(over: Partial<CatalogCategory> = {}): void {
  const next = structuredClone(fixture);
  next.categories.push({ ...structuredClone(ANNOUNCED), ...over });
  setCatalogForTests(next);
}

const env404 = {
  ASSETS: { fetch: async () => new Response('<html><title>404</title></html>', { status: 404 }) },
} as unknown as Partial<Env>;

const page = (handler: typeof programRu, path: string) => call(handler, { path, params: { slug: 'posture' }, env: env404 });

/** Текст страницы с обычными пробелами: шаблон ставит неразрывные после коротких слов. */
async function body(res: Response | Promise<Response>): Promise<string> {
  return (await (await res).text()).replace(/&nbsp;|\u00a0/g, ' ');
}

/** Часть страницы от начала блока до конца его секции. */
function section(html: string, marker: string): string {
  const from = html.indexOf(marker);
  expect(from, `на странице нет ${marker}`).toBeGreaterThan(-1);
  return html.slice(from, html.indexOf('</section>', from));
}

beforeEach(async () => {
  withAnnounced();
  await env.DB.prepare('DELETE FROM waitlist').run();
});

afterEach(() => setCatalogForTests(fixture));

describe('объявленная программа: правило каталога', () => {
  it('без цены программа «Скоро», даже когда видео уже готовы', () => {
    const ready = structuredClone(fixture.categories.find((c) => c.slug === 'postpartum')!);
    expect(isComingSoon(ready)).toBe(false);
    expect(isComingSoon({ ...ready, price: null })).toBe(true);
    expect(isComingSoon(ANNOUNCED)).toBe(true);
  });

  it('она стоит среди платных программ сайта, а купить её нельзя', () => {
    expect(paidCategories().map((c) => c.slug)).toContain('posture');
    expect(findSellable('posture')).toBeNull();
  });

  it('/api/catalog отдаёт её как «Скоро» без цены', async () => {
    const data = (await (await call(getCatalog)).json()) as { categories: Array<{ slug: string; price: unknown; comingSoon: boolean }> };
    const cat = data.categories.find((c) => c.slug === 'posture');
    expect(cat).toMatchObject({ price: null, comingSoon: true });
  });

  it('оплату не открывает', async () => {
    const res = await call(checkout, { body: { scope: 'posture', email: freshEmail() } });
    expect(res.status).toBe(400);
    expect(await res.json()).toEqual({ error: 'invalid_scope' });
  });
});

describe('объявленная программа: страница', () => {
  it('открывается, на первом экране «Скоро» и кнопка к листу ожидания, цены нет', async () => {
    const res = await page(programRu, '/programs/posture/');
    expect(res.status).toBe(200);
    const html = await body(res);
    const hero = section(html, 'class="prg-hero"');
    expect(hero).toContain('Осанка: спина и шея');
    expect(hero).toContain('<p class="prg-meta">Скоро</p>');
    expect(hero).toContain('href="#wait"');
    expect(hero).not.toContain('prg-price');
    expect(hero).not.toContain('€');
    // срок доступа тоже ещё не решён: «бессрочный доступ» не обещаем
    expect(hero).not.toMatch(/доступ/i);
  });

  it('в блоке «Скоро» форма листа ожидания, цены нет', async () => {
    const html = await body(page(programRu, '/programs/posture/'));
    const soon = section(html, 'id="buy"');
    expect(soon).toContain('data-waitlist="posture"');
    expect(soon).toContain('id="wait"');
    expect(soon).not.toContain('prg-price');
    expect(soon).not.toContain('€');
  });

  it('в разметке страницы нет ни цены товара, ни товара: обычная страница', async () => {
    const html = await body(page(programRu, '/programs/posture/'));
    expect(html).not.toContain('product:price');
    expect(html).toContain('"@type":"WebPage"');
    expect(html).not.toContain('"@type":"Product"');
    expect(html).not.toContain('data-buy=');
  });

  it('общих вопросов об оплате и доступе у неё нет: купить её нельзя, срок доступа не решён', async () => {
    withAnnounced({
      faq: [{ q: { ru: 'Когда программа откроется?', en: 'When will it open?' }, a: { ru: 'Дату пока не называем.', en: 'There is no date yet.' } }],
    });
    const html = await body(page(programRu, '/programs/posture/'));
    expect(html).toContain('Когда программа откроется?');
    expect(html).not.toContain('Как я получу доступ');
    expect(html).not.toContain('навсегда');
    expect(html).not.toContain('Карта не проходит');
    // у программы «Скоро» с ценой общие вопросы остаются
    const paused = structuredClone(fixture);
    paused.categories.find((c) => c.slug === 'postpartum')!.salesPaused = true;
    setCatalogForTests(paused);
    const other = await body(call(programRu, { path: '/programs/postpartum/', params: { slug: 'postpartum' }, env: env404 }));
    expect(other).toContain('Как я получу доступ');
  });

  it('своих вопросов нет: пустого списка «Частые вопросы» на странице нет, строка «Задать вопрос» остаётся', async () => {
    const html = await body(page(programRu, '/programs/posture/'));
    expect(html).not.toContain('prg-faq-list');
    expect(html).toContain('class="ask-more"');
  });

  it('английская страница: «Coming soon», без цены', async () => {
    const res = await page(programEn, '/en/programs/posture/');
    expect(res.status).toBe(200);
    const html = await body(res);
    const hero = section(html, 'class="prg-hero"');
    expect(hero).toContain('Posture: back and neck');
    expect(hero).toContain('href="#wait"');
    expect(hero).not.toContain('€');
    expect(hero).not.toMatch(/access/i);
    expect(html).not.toContain('product:price');
  });

  it('в списке программ у неё «Скоро» и нет цены', async () => {
    const html = await body(call(indexRu, { path: '/programs/', env: env404 }));
    const from = html.indexOf('href="/programs/posture/"');
    expect(from).toBeGreaterThan(-1);
    const card = html.slice(html.lastIndexOf('<li class="prg-card">', from), html.indexOf('</li>', from));
    expect(card).toContain('Осанка: спина и шея');
    expect(card).toContain('data-wait="posture"');
    expect(card).not.toContain('prg-card-price');
    expect(card).not.toContain('€');
  });

  it('есть в карте сайта', async () => {
    const xml = await (await call(sitemap, { path: '/sitemap.xml' })).text();
    expect(xml).toContain('https://lily.coach/programs/posture/');
    expect(xml).toContain('https://lily.coach/en/programs/posture/');
  });
});

describe('объявленная программа: лист ожидания', () => {
  it('принимает почту', async () => {
    const email = freshEmail();
    const res = await call(join, { body: { scope: 'posture', email, locale: 'ru' } });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ ok: true, added: true });
    const row = await env.DB.prepare('SELECT scope FROM waitlist WHERE email = ?').bind(email).first<{ scope: string }>();
    expect(row?.scope).toBe('posture');
  });
});

describe('объявленная программа: что знают помощник и ИИ', () => {
  it('помощник: программа «Скоро», цена ещё не объявлена', () => {
    const facts = catalogFacts();
    const own = facts.slice(facts.indexOf('### Программа «Осанка: спина и шея»'));
    const block = own.slice(0, own.indexOf('\n### ', 5) === -1 ? undefined : own.indexOf('\n### ', 5));
    expect(block).toContain('Статус: СКОРО');
    expect(block).toContain('Цена: ещё не объявлена');
    expect(block).not.toContain('Цена: ,');
    expect(block).toContain('Состав: ещё не объявлен');
    expect(block).toContain('Доступ: срок ещё не объявлен');
    expect(block).not.toContain('Субтитры');
  });

  it('помощник: программы с ценой называют её как раньше', () => {
    expect(catalogFacts()).toMatch(/Цена: €\d+/);
  });

  it('llms.txt: «Скоро», лист ожидания, без цены и без «Тренировок 0»', () => {
    const line = llmsText().split('\n').find((l) => l.includes('/programs/posture/'))!;
    expect(line).toContain('Скоро');
    expect(line).toContain('оставить email');
    expect(line).not.toContain('€');
    expect(line).not.toContain('Цена');
    expect(line).not.toContain('Тренировок 0');
  });
});

describe('новые курсы в настоящем каталоге (черновик до Лили)', () => {
  const real = realCatalog as unknown as Catalog;
  const NEW = ['postpartum-core', 'posture', 'glutes-2'];

  it('три объявленные программы: опубликованы, без цены, без видео', () => {
    for (const slug of NEW) {
      const cat = real.categories.find((c) => c.slug === slug);
      expect(cat, slug).toBeTruthy();
      expect(cat).toMatchObject({ published: true, free: false, price: null, videos: [] });
    }
  });

  it('стоят после программ, у которых есть видео: первой на сайте остаётся та, что продаётся', () => {
    const order = real.categories.filter((c) => c.published && !c.free).map((c) => c.slug);
    expect(order).toEqual(['glutes', 'postpartum', ...NEW]);
  });

  it('тексты на двух языках, «Для кого» поровну, без длинных тире', () => {
    for (const slug of NEW) {
      const cat = real.categories.find((c) => c.slug === slug)!;
      for (const field of ['title', 'subtitle', 'description'] as const) {
        expect(cat[field]?.ru, `${slug}.${field}.ru`).toBeTruthy();
        expect(cat[field]?.en, `${slug}.${field}.en`).toBeTruthy();
      }
      expect(cat.forWhom?.ru.length, slug).toBeGreaterThanOrEqual(3);
      expect(cat.forWhom?.en?.length, slug).toBe(cat.forWhom?.ru.length);
      expect(JSON.stringify(cat), slug).not.toContain('—');
      // срок доступа и инвентарь ещё не решены: на сайте их нет
      expect(cat.accessDays ?? cat.accessMonths ?? cat.accessUntil ?? null, slug).toBeNull();
    }
  });

  it('обещаний лечения нет: о диастазе и боли только то, что это не лечение', () => {
    for (const slug of NEW) {
      const text = JSON.stringify(real.categories.find((c) => c.slug === slug)).toLowerCase();
      expect(text, slug).not.toMatch(/вылеч|излеч|уберёт диастаз|избав/);
    }
    const core = JSON.stringify(real.categories.find((c) => c.slug === 'postpartum-core'));
    expect(core).toContain('врач');
  });

  it('письма о программе по-прежнему зовут в лист ожидания программы, у которой видео уже есть', async () => {
    setCatalogForTests(structuredClone(real));
    const { renderLetter, sampleVars } = await import('../server/email-chains');
    const letter = renderLetter('lead-3', 'ru', sampleVars('lead-3', 'ru'), 'https://lily.coach', 'https://lily.coach/unsubscribe/?u=x&t=y');
    expect(letter.text).toContain('Послеродовое восстановление');
    for (const slug of NEW) expect(letter.text).not.toContain(`/programs/${slug}/`);
  });
});
