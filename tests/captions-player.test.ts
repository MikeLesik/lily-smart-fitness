// Английские субтитры в плеере (этап C плана docs/PLAN-DEC-2026.md): поле captions в каталоге,
// атрибут data-captioned у плеера превью на странице программы.
import { afterEach, describe, expect, it } from 'vitest';
import { onRequestGet as getCatalog } from '../functions/api/catalog';
import { onRequest as programRu } from '../functions/programs/[slug]';
import { onRequest as programEn } from '../functions/en/programs/[slug]';
import { catalog, hasEnglishSubtitles, setCatalogForTests, type Catalog } from '../server/catalog';
import { catalogFacts } from '../server/chat-facts';
import { llmsText } from '../server/llms';
import type { Env } from '../server/env';
import { call } from './helpers';

const fixture: Catalog = structuredClone(catalog);

afterEach(() => {
  setCatalogForTests(fixture);
});

const env404 = {
  ASSETS: { fetch: async () => new Response('<html><title>404</title></html>', { status: 404 }) },
} as unknown as Partial<Env>;

/** Каталог, где у перечисленных видео есть английские субтитры. */
function withCaptions(...ids: string[]): void {
  const next = structuredClone(fixture);
  for (const v of next.categories.flatMap((c) => c.videos)) if (ids.includes(v.id)) v.captions = ['en'];
  setCatalogForTests(next);
}

async function player(handler: typeof programRu, path: string): Promise<string> {
  const html = await (await call(handler, { path, params: { slug: 'postpartum' }, env: env404 })).text();
  return html.match(/<div class="prg-player[^"]*"[^>]*>/)![0];
}

describe('субтитры: каталог и страница программы', () => {
  it('/api/catalog отдаёт captions у каждого видео: языки или пустой список', async () => {
    withCaptions('postpartum-01');
    const body = await (await call(getCatalog)).json<{ categories: Array<{ slug: string; videos: Array<{ id: string; captions: string[] }> }> }>();
    const videos = body.categories.find((c) => c.slug === 'postpartum')!.videos;
    expect(videos.find((v) => v.id === 'postpartum-01')!.captions).toEqual(['en']);
    expect(videos.find((v) => v.id === 'postpartum-02')!.captions).toEqual([]);
  });

  it('плеер превью несёт id превью с английскими субтитрами, на обоих языках', async () => {
    withCaptions('postpartum-01-preview', 'postpartum-02-preview', 'postpartum-01');
    for (const [handler, path] of [
      [programRu, '/programs/postpartum/'],
      [programEn, '/en/programs/postpartum/'],
    ] as const) {
      const tag = await player(handler, path);
      // Только превью: у основного видео субтитры есть, но на странице программы оно не играет
      // Порядок как в каталоге (в фикстуре превью второй тренировки стоит первым)
      expect(tag).toContain('data-captioned="postpartum-02-preview postpartum-01-preview"');
    }
  });

  it('без субтитров у превью атрибута нет', async () => {
    withCaptions('postpartum-01');
    expect(await player(programEn, '/en/programs/postpartum/')).not.toContain('data-captioned');
  });
});

describe('субтитры: язык видео в текстах', () => {
  /** Все готовые видео программы, кроме превью, с английскими субтитрами. */
  function allSpoken(slug: string): string[] {
    return fixture.categories.find((c) => c.slug === slug)!.videos.filter((v) => !v.preview && v.providerVideoId).map((v) => v.id);
  }

  async function buyBlock(handler: typeof programRu, path: string): Promise<string> {
    const html = await (await call(handler, { path, params: { slug: 'postpartum' }, env: env404 })).text();
    // Страница ставит неразрывные пробелы после коротких слов: для сравнения текста они обычные
    return html.match(/<section class="prg-section prg-buy".*?<\/section>/s)![0].replace(/\u00a0/g, ' ');
  }

  it('правило: субтитры у программы, только когда они есть у всех готовых видео, кроме превью', () => {
    const cat = fixture.categories.find((c) => c.slug === 'postpartum')!;
    expect(hasEnglishSubtitles(cat)).toBe(false);
    const ids = allSpoken('postpartum');
    const all = structuredClone(cat);
    for (const v of all.videos) if (ids.includes(v.id)) v.captions = ['en'];
    expect(hasEnglishSubtitles(all)).toBe(true);
    // Одно видео без субтитров: уже нет
    all.videos.find((v) => v.id === ids[0])!.captions = [];
    expect(hasEnglishSubtitles(all)).toBe(false);
  });

  it('английский блок покупки: «without English subtitles», пока субтитры не у всех; «with English subtitles», когда у всех', async () => {
    withCaptions('postpartum-01');
    expect(await buyBlock(programEn, '/en/programs/postpartum/')).toContain('The workout videos are in Russian, without English subtitles');
    withCaptions(...allSpoken('postpartum'));
    const en = await buyBlock(programEn, '/en/programs/postpartum/');
    expect(en).toContain('The workout videos are in Russian with English subtitles');
    expect(en).not.toContain('without');
    // Русский блок о языке молчит
    expect(await buyBlock(programRu, '/programs/postpartum/')).not.toMatch(/на русском|субтитр/);
  });

  it('помощник и llms.txt говорят о субтитрах по тому же правилу', () => {
    withCaptions(...allSpoken('postpartum'));
    const facts = catalogFacts();
    const block = facts.slice(facts.indexOf('код postpartum'));
    expect(block).toContain('Субтитры: у всех видео программы есть английские субтитры');
    expect(llmsText()).toContain('Видео на русском, с английскими субтитрами.');
    setCatalogForTests(fixture);
    expect(catalogFacts()).toContain('Субтитры: английских субтитров у видео этой программы нет.');
    expect(llmsText()).not.toContain('с английскими субтитрами');
  });
});
