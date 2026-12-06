// Английские субтитры в плеере (этап C плана docs/PLAN-DEC-2026.md): поле captions в каталоге,
// атрибут data-captioned у плеера превью на странице программы.
import { afterEach, describe, expect, it } from 'vitest';
import { onRequestGet as getCatalog } from '../functions/api/catalog';
import { onRequest as programRu } from '../functions/programs/[slug]';
import { onRequest as programEn } from '../functions/en/programs/[slug]';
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
