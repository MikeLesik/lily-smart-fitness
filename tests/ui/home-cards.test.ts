// Карточки программ на главной (src/js/main.js, блок [data-programs]): срок цены рядом с ценой, пока повышение впереди.
import { describe, expect, it, vi } from 'vitest';
import { $$, doc, FakeServer, flush, read, setup, text } from './harness';
import { catalog, GUEST } from './fixtures';

setup();

const SCRIPT = read('src/js/main.js');

async function home(cat: unknown, lang: 'ru' | 'en' = 'ru'): Promise<void> {
  doc.documentElement.setAttribute('lang', lang);
  doc.body.innerHTML = '<span data-min-price>€69</span><div data-programs></div><a class="programs-all" href="/programs/">Все программы</a>';
  vi.stubGlobal('fetch', FakeServer.with(GUEST, cat).fetch);
  new Function(SCRIPT)();
  await flush();
}

/** Каталог, где «Круглые ягодицы» стоят €69 до 10 января, потом €89 (так отдаёт /api/catalog, пока повышение впереди). */
function withRise(): unknown {
  const cat = catalog() as unknown as { categories: Array<Record<string, unknown>> };
  cat.categories.find((c) => c.slug === 'glutes')!.priceRise = { until: '2027-01-10', price: { amount: 8900, currency: 'eur' } };
  return cat;
}

const prices = () => $$('.program-card-price').map((el) => text(el));

describe('карточка программы на главной: объявленное повышение цены', () => {
  it('рядом с ценой стоит «до 10 января», у программы без повышения только цена', async () => {
    await home(withRise());
    expect(prices()).toEqual(['€69', '€69 до 10 января']);
  });

  it('английская главная: «until 10 January»', async () => {
    await home(withRise(), 'en');
    expect(prices()).toEqual(['€69', '€69 until 10 January']);
  });

  it('повышения нет (или сервер его не отдаёт): только цена', async () => {
    await home(catalog());
    expect(prices()).toEqual(['€69', '€69']);
  });
});

describe('цена «от» на первом экране главной', () => {
  const minPrice = () => text(doc.querySelector('[data-min-price]')!);

  it('считается по программам, которые можно купить: программа «Скоро» с ценой ниже в счёт не идёт', async () => {
    const cat = catalog() as unknown as { categories: Array<Record<string, unknown>> };
    const [soon, sold] = cat.categories;
    soon.comingSoon = true;
    soon.price = { amount: 6900, currency: 'eur' };
    sold.price = { amount: 8900, currency: 'eur' };
    await home(cat);
    expect(minPrice()).toBe('€89');
  });

  it('купить нечего: самая низкая цена из всех', async () => {
    const cat = catalog() as unknown as { categories: Array<Record<string, unknown>> };
    cat.categories.forEach((c) => {
      if (!c.free) c.comingSoon = true;
    });
    (cat.categories[1] as { price: { amount: number } }).price.amount = 4900;
    await home(cat);
    expect(minPrice()).toBe('€49');
  });
});
