// Отзывы на странице программы (04.12.2026): три карточки с главной перед блоком покупки, со строкой о том,
// что это отзывы о домашних тренировках с Лилей, а не об этой программе.
import { describe, expect, it } from 'vitest';
import { onRequest as programRu } from '../functions/programs/[slug]';
import { onRequest as programEn } from '../functions/en/programs/[slug]';
import { catalog } from '../server/catalog';
import { ASSET_VERSIONS } from '../server/pages/layout';
import { PROGRAM_REVIEWS } from '../server/pages/reviews';
import type { Env } from '../server/env';
import { env } from 'cloudflare:test';

const slug = catalog.categories.find((c) => c.published && !c.free)!.slug;

async function page(handler: typeof programRu, path: string): Promise<string> {
  const ctx = { request: new Request(`https://lily.coach${path}`), env: env as unknown as Env, params: { slug } };
  const res = await (handler as unknown as (c: typeof ctx) => Promise<Response>)(ctx);
  expect(res.status).toBe(200);
  return res.text();
}

describe('отзывы на странице программы', () => {
  it('RU: блок стоит после «О Лиле» и перед покупкой, три карточки с фото, честная строка под заголовком', async () => {
    const html = await page(programRu, `/programs/${slug}/`);
    const reviews = html.indexOf('class="prg-section prg-reviews"');
    expect(reviews).toBeGreaterThan(html.indexOf('prg-about'));
    expect(reviews).toBeLessThan(html.indexOf('prg-faq'));
    const block = html.slice(reviews, html.indexOf('</section>', reviews)).replace(/&nbsp;|\u00a0/g, ' ');
    expect(block).toContain('>Что говорят клиентки</h2>');
    expect(block).toContain('Отзывы о домашних тренировках с Лилей');
    expect(block.match(/<li class="testimonial-card">/g)).toHaveLength(3);
    for (const r of PROGRAM_REVIEWS) {
      expect(block).toContain(`/assets/images/reviews/${r.photo}.jpg?v=${r.photoVersion}`);
      expect(block).toContain(`/assets/images/reviews/${r.photo}.webp?v=${r.photoVersion}`);
    }
    expect(block).toContain('Карина, Краснодар');
    // кнопка «Читать полностью» до работы скрипта скрыта: без JS текст виден целиком
    expect(block.match(/<button type="button" class="testimonial-more"[^>]* hidden>Читать полностью<\/button>/g)).toHaveLength(3);
    expect(block).toContain('href="/#results"');
    expect(html).toContain(`<script src="/js/more.js?v=${ASSET_VERSIONS.moreJs}" defer></script>`);
    // у программы без поля photo в каталоге (как в тестовом каталоге) фото в блоке «Для кого» нет
    expect(html).toContain('class="prg-section prg-for"');
    expect(html).not.toContain('prg-for-photo');
  });

  it('EN: те же три отзыва по-английски, ссылка на английскую главную', async () => {
    const html = await page(programEn, `/en/programs/${slug}/`);
    const reviews = html.indexOf('class="prg-section prg-reviews"');
    const block = html.slice(reviews, html.indexOf('</section>', reviews)).replace(/&nbsp;|\u00a0/g, ' ');
    expect(block).toContain('>What clients say</h2>');
    expect(block).toContain('Reviews of home workouts with Lily');
    expect(block.match(/<li class="testimonial-card">/g)).toHaveLength(3);
    expect(block).toContain('Karina, Krasnodar');
    expect(block).toContain('href="/en/#results"');
    expect(block).not.toMatch(/[а-яё]/i);
  });
});
