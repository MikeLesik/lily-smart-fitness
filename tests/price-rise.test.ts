// Объявленное повышение цены (priceRise в каталоге): «€69 до 10 января, потом €89» (решение Михаила 25.12.2026).
// 31.12.2026 Михаил повышение отменил: в настоящем каталоге priceRise нет, механизм проверяется на копии каталога.
// До конца дня after по времени Мадрида действует прежняя цена, с полуночи новая: сама, без выкладки.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { onRequestGet as getCatalog } from '../functions/api/catalog';
import { onRequest as programRu } from '../functions/programs/[slug]';
import { onRequest as programEn } from '../functions/en/programs/[slug]';
import { onRequest as indexRu } from '../functions/programs/index';
import { onRequest as giftRu } from '../functions/gift/index';
import realCatalog from '../content/catalog.json';
import { catalog, findSellable, priceRise, publishedCategories, setCatalogForTests, type Catalog } from '../server/catalog';
import { catalogFacts } from '../server/chat-facts';
import { llmsText } from '../server/llms';
import { LETTERS, leadProgram, renderLetter, sampleVars } from '../server/email-chains';
import { priceWithRise } from '../server/pages/i18n';
import type { Env } from '../server/env';
import { call } from './helpers';

const fixture: Catalog = structuredClone(catalog);

afterEach(() => {
  setCatalogForTests(fixture);
  vi.useRealTimers();
});

/** Фикстура, где «Послеродовое восстановление» стоит €69 до 10 января 2027 включительно, потом €89. */
function withRise(): Catalog {
  const next = structuredClone(fixture);
  const c = next.categories.find((x) => x.slug === 'postpartum')!;
  c.price = { amount: 6900, currency: 'eur' };
  c.priceRise = { after: '2027-01-10', amount: 8900 };
  return next;
}

/** 10 января 23:59:59 по Мадриду (зимой UTC+1) и следующая секунда, полночь 11 января. */
const LAST_SECOND = new Date('2027-01-10T22:59:59Z');
const MIDNIGHT = new Date('2027-01-10T23:00:00Z');

function at(time: Date): void {
  vi.useFakeTimers({ toFake: ['Date'] });
  vi.setSystemTime(time);
}

const env404 = { ASSETS: { fetch: async () => new Response('<html><title>404</title></html>', { status: 404 }) } } as unknown as Partial<Env>;
const page = async (handler: typeof programRu, path: string) =>
  (await (await call(handler, { path, params: { slug: 'postpartum' }, env: env404 })).text()).replace(/\u00a0/g, ' ');
const program = () => publishedCategories().find((c) => c.slug === 'postpartum')!;

describe('повышение цены по дате (priceRise)', () => {
  it('до конца дня по Мадриду цена прежняя, с полуночи новая: и на сайте, и в оплате', () => {
    setCatalogForTests(withRise());
    at(LAST_SECOND);
    expect(program().price).toEqual({ amount: 6900, currency: 'eur' });
    expect(findSellable('postpartum')!.price.amount).toBe(6900);
    expect(priceRise(program())).toEqual({ until: '2027-01-10', price: { amount: 8900, currency: 'eur' } });

    at(MIDNIGHT);
    expect(program().price).toEqual({ amount: 8900, currency: 'eur' });
    expect(findSellable('postpartum')!.price.amount).toBe(8900);
    expect(priceRise(program())).toBeNull();
  });

  it('после подорожания программа остаётся одним и тем же объектом от вызова к вызову', () => {
    setCatalogForTests(withRise());
    at(MIDNIGHT);
    expect(program()).toBe(program());
    expect(program().title).toEqual(fixture.categories.find((c) => c.slug === 'postpartum')!.title);
  });

  it('программа без priceRise и программа без цены не меняются', () => {
    const before = fixture.categories.find((c) => c.slug === 'postpartum')!.price!.amount;
    at(MIDNIGHT);
    expect(program().price!.amount).toBe(before);
    expect(priceRise(program())).toBeNull();
    expect(priceRise(publishedCategories().find((c) => c.free)!)).toBeNull();
  });

  it('/api/catalog отдаёт цену на сейчас и объявленное повышение, пока оно впереди', async () => {
    type Body = { categories: Array<{ slug: string; price: { amount: number } | null; priceRise: { until: string; price: { amount: number; currency: string } } | null }> };
    setCatalogForTests(withRise());
    at(LAST_SECOND);
    let cat = ((await (await call(getCatalog)).json()) as Body).categories.find((c) => c.slug === 'postpartum')!;
    expect(cat.price!.amount).toBe(6900);
    expect(cat.priceRise).toEqual({ until: '2027-01-10', price: { amount: 8900, currency: 'eur' } });

    at(MIDNIGHT);
    cat = ((await (await call(getCatalog)).json()) as Body).categories.find((c) => c.slug === 'postpartum')!;
    expect(cat.price!.amount).toBe(8900);
    expect(cat.priceRise).toBeNull();
  });

  it('priceWithRise: «€69 до 10 января, потом €89», после даты просто цена', () => {
    setCatalogForTests(withRise());
    at(LAST_SECOND);
    expect(priceWithRise(program(), 'ru')).toBe('€69 до 10 января, потом €89');
    expect(priceWithRise(program(), 'en')).toBe('€69 until 10 January, then €89');
    at(MIDNIGHT);
    expect(priceWithRise(program(), 'ru')).toBe('€89');
  });

  it('страница программы: срок цены рядом с ценой, в разметке для поиска priceValidUntil; после даты только новая цена', async () => {
    setCatalogForTests(withRise());
    at(LAST_SECOND);
    const ru = await page(programRu, '/programs/postpartum/');
    // Рядом с ценой зачёркнута цена после срока (Михаил 25.12.2026: «зачёркивай»); строка под ней говорит, что это цена «потом»
    expect(ru).toContain('<span class="prg-price-value">€69 <s class="prg-price-was"><span class="visually-hidden">с 11 января </span>€89</s></span><span class="prg-price-note">до 10 января, потом €89</span>');
    expect(ru).toContain('"priceValidUntil":"2027-01-10"');
    expect(ru).toContain('"price":"69.00"');
    const en = await page(programEn, '/en/programs/postpartum/');
    expect(en).toContain('<span class="prg-price-value">€69 <s class="prg-price-was"><span class="visually-hidden">from 11 January </span>€89</s></span><span class="prg-price-note">until 10 January, then €89</span>');

    at(MIDNIGHT);
    const later = await page(programRu, '/programs/postpartum/');
    expect(later).toContain('<span class="prg-price-value">€89</span>');
    expect(later).not.toContain('€69');
    expect(later).not.toContain('10 января');
    expect(later).not.toContain('priceValidUntil');
    expect(later).not.toContain('prg-price-was');
    expect(later).toContain('"price":"89.00"');
  });

  it('список программ пишет срок цены рядом с ценой', async () => {
    setCatalogForTests(withRise());
    at(LAST_SECOND);
    const index = (await (await call(indexRu, { path: '/programs/', env: env404 })).text()).replace(/\u00a0/g, ' ');
    expect(index).toContain('<span class="prg-card-price">€69 <s class="prg-price-was"><span class="visually-hidden">с 11 января </span>€89</s></span><span>до 10 января, потом €89</span>');
    at(MIDNIGHT);
    const later = (await (await call(indexRu, { path: '/programs/', env: env404 })).text()).replace(/\u00a0/g, ' ');
    expect(later).not.toContain('10 января');
    expect(later).not.toContain('prg-price-was');
  });

  it('первый экран с плеером: в строке условий зачёркнутая цена после срока, цена сейчас и срок', async () => {
    const next = withRise();
    next.categories.find((c) => c.slug === 'postpartum')!.landscape = true;
    setCatalogForTests(next);
    at(LAST_SECOND);
    const ru = await page(programRu, '/programs/postpartum/');
    expect(ru).toContain('<p class="prg-hero-terms"><s class="prg-price-was"><span class="visually-hidden">с 11 января </span>€89</s> €69 до 10 января, потом €89 · доступ 30 дней</p>');
    at(MIDNIGHT);
    const later = await page(programRu, '/programs/postpartum/');
    expect(later).toContain('<p class="prg-hero-terms">Одна оплата, доступ 30 дней</p>');
  });

  it('помощник в чате и llms.txt знают о сроке цены, после даты называют только новую', () => {
    setCatalogForTests(withRise());
    at(LAST_SECOND);
    expect(catalogFacts()).toContain('Цена: €69 до 10 января включительно, с 11 января €89, оплата один раз.');
    expect(llmsText()).toContain('€69 до 10 января, потом €89');
    at(MIDNIGHT);
    expect(catalogFacts()).toContain('Цена: €89, оплата один раз.');
    expect(catalogFacts()).not.toContain('10 января');
    expect(llmsText()).not.toContain('€69 до');
  });

  it('письмо с ценой (lead-4) называет цену со сроком, после даты только новую', () => {
    // Письмо берёт первую программу, которую можно купить: повышение ставим ей
    const next = structuredClone(fixture);
    const c = next.categories.find((x) => x.slug === leadProgram()!.slug)!;
    c.price = { amount: 6900, currency: 'eur' };
    c.priceRise = { after: '2027-01-10', amount: 8900 };
    setCatalogForTests(next);
    at(LAST_SECOND);
    expect(sampleVars('lead-4', 'ru').price).toBe('€69 до 10 января, потом €89');
    expect(sampleVars('lead-4', 'en').price).toBe('€69 until 10 January, then €89');
    at(MIDNIGHT);
    expect(sampleVars('lead-4', 'ru').price).toBe('€89');
  });

  // Михаил 31.12.2026: «Убери зачёркнутое 89 евро. Повышать цену не будем, останется та, что есть сейчас».
  // Сам механизм priceRise остаётся в коде (тесты выше идут на копии каталога), в настоящем каталоге его нет.
  it('в настоящем каталоге повышения цены нет: «Круглые ягодицы» стоят €69 без срока', () => {
    const real = realCatalog as unknown as Catalog;
    const glutes = real.categories.find((c) => c.slug === 'glutes')!;
    expect(glutes.price).toEqual({ amount: 6900, currency: 'eur' });
    for (const c of real.categories) expect(c.priceRise, c.slug).toBeUndefined();
  });

  it('с настоящим каталогом €89 и срока цены нет нигде: страницы, подарок, помощник, справка для ИИ, письма', async () => {
    setCatalogForTests(structuredClone(realCatalog) as unknown as Catalog);
    const env = { ASSETS: { fetch: async () => new Response('<html></html>', { status: 404 }) } } as unknown as Env;
    const page = async (handler: unknown, path: string, params: Record<string, string> = {}) =>
      (await (await call(handler as never, { path, params, env })).text()).replace(/&nbsp;|\u00a0/g, ' ');
    const texts: Record<string, string> = {
      'страница программы': await page(programRu, '/programs/glutes/', { slug: 'glutes' }),
      'страница программы EN': await page(programEn, '/en/programs/glutes/', { slug: 'glutes' }),
      'список программ': await page(indexRu, '/programs/'),
      'подарок': await page(giftRu, '/gift/'),
      'помощник': catalogFacts(),
      'справка для ИИ': llmsText(),
    };
    for (const id of LETTERS) {
      for (const lang of ['ru', 'en'] as const) {
        const r = renderLetter(id, lang, sampleVars(id, lang), 'https://lily.coach', 'https://lily.coach/unsubscribe/?u=x&t=y');
        // письмо о повышении цены без объявленного повышения никому не уходит (dueLetters его не выдаёт): его текст не сверяем
        if (id !== 'price-rise') texts[`письмо ${id} ${lang}`] = `${r.subject}\n${r.text}`.replace(/\u00a0/g, ' ');
      }
    }
    for (const [name, text] of Object.entries(texts)) {
      expect(text, name).not.toContain('€89');
      expect(text, name).not.toContain('10 января');
      expect(text, name).not.toContain('10 January');
      expect(text, name).not.toContain('prg-price-was');
      expect(text, name).not.toContain('gift-program-term');
    }
    expect(texts['страница программы']).toContain('€69');
  });
});
