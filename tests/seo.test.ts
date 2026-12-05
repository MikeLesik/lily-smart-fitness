// Поиск и ИИ-помощники (05.12.2026, Михаил: «надо, чтобы ИИ советовали»): служебный адрес pages.dev перенаправляет
// на lily.coach, /llms.txt собирается из каталога и рецептов.
import { describe, expect, it } from 'vitest';
import { onRequest as rootMiddleware } from '../functions/_middleware';
import { onRequestGet as llms } from '../functions/llms.txt';
import { isComingSoon, paidCategories } from '../server/catalog';
import { recipes } from '../server/recipes';
import { formatPrice } from '../server/pages/i18n';
import { call } from './helpers';

async function through(url: string, method = 'GET'): Promise<Response> {
  return rootMiddleware({
    request: new Request(url, { method }),
    next: async () => new Response('next'),
  } as unknown as Parameters<typeof rootMiddleware>[0]) as Promise<Response>;
}

describe('служебный адрес pages.dev', () => {
  it('боевой lily-smart-fitness.pages.dev навсегда ведёт на lily.coach с тем же путём и меткой', async () => {
    const res = await through('https://lily-smart-fitness.pages.dev/en/programs/glutes/?utm_source=x');
    expect(res.status).toBe(301);
    expect(res.headers.get('location')).toBe('https://lily.coach/en/programs/glutes/?utm_source=x');
    expect((await through('https://lily-smart-fitness.pages.dev/', 'POST')).status).toBe(301);
  });

  it('lily.coach, предпросмотры веток и адреса выкладок не трогаются', async () => {
    for (const url of [
      'https://lily.coach/programs/',
      'https://cabinet.lily-smart-fitness.pages.dev/programs/',
      'https://3f2a91c4.lily-smart-fitness.pages.dev/',
      'http://localhost:8788/',
    ]) {
      const res = await through(url);
      expect(await res.text(), url).toBe('next');
    }
  });
});

describe('/llms.txt', () => {
  it('текст для ИИ: о Лиле, программы с ценой и статусом из каталога, все рецепты, без длинных тире', async () => {
    const res = await call(llms as never, { path: '/llms.txt' });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toContain('text/plain');
    const text = await res.text();
    expect(text.startsWith('# Lily: Лиля Лесик')).toBe(true);
    expect(text).toContain('Gray Institute USA, FPA');
    for (const cat of paidCategories()) {
      expect(text).toContain(`[${cat.title.ru}](https://lily.coach/programs/${cat.slug}/)`);
      const line = text.split('\n').find((l) => l.includes(`/programs/${cat.slug}/`)) ?? '';
      expect(line.includes('Скоро'), cat.slug).toBe(isComingSoon(cat));
      expect(line).toContain(formatPrice(cat.price, 'ru'));
    }
    for (const r of recipes) expect(text).toContain(`https://lily.coach/recipes/${r.slug}/`);
    expect(text).toContain(`${recipes.length} простых рецептов`);
    expect(text).not.toContain('—');
    // Цены сопровождения решает Лиля: здесь только ссылка на главную
    expect(text).not.toMatch(/€(229|439|559)/);
  });
});
