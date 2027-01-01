// «Можно ли после родов?» на странице «Круглых ягодиц» (01.01.2027): один ответ в FAQ со сроками.
// Отдельный блок «После родов» собран и в тот же день снят: программа не послеродовая (Михаил: «Да, убери»).
import { afterEach, describe, expect, it } from 'vitest';
import { onRequest as programRu } from '../functions/programs/[slug]';
import { onRequest as programEn } from '../functions/en/programs/[slug]';
import realCatalog from '../content/catalog.json';
import { catalog, setCatalogForTests, type Catalog } from '../server/catalog';
import { catalogFacts } from '../server/chat-facts';
import { call } from './helpers';

const REAL = realCatalog as unknown as Catalog;
const fixture: Catalog = structuredClone(catalog);
const page = async (lang: 'ru' | 'en'): Promise<string> => {
  const path = `${lang === 'en' ? '/en' : ''}/programs/glutes/`;
  const env = { ASSETS: { fetch: async () => new Response('<html></html>', { status: 404 }) } } as never;
  const res = await call((lang === 'en' ? programEn : programRu) as never, { path, params: { slug: 'glutes' }, env });
  return (await res.text()).replace(/\u00a0|&nbsp;/g, ' ');
};
const answer = (html: string, q: string): string =>
  html.split(`<summary>${q}</summary><p>`)[1]?.split('</p>')[0] ?? '';

const RU =
  'Начинай, только когда врач разрешил нагрузку. После родов это обычно 6–8 недель, после кесарева не раньше 8–10.';

afterEach(() => setCatalogForTests(fixture));

describe('«Круглые ягодицы»: можно ли после родов', () => {
  it('ответ в FAQ: сроки, разрешение врача, при диастазе сначала Лиле; на блок не ссылается', async () => {
    setCatalogForTests(REAL);
    const html = await page('ru');
    const a = answer(html, 'Можно ли после родов, кесарева или при диастазе?');
    expect(a).toContain(RU);
    expect(a).toContain('При диастазе, болях или сомнениях сначала напиши Лиле в Telegram');
    expect(a).not.toContain('блок');
    expect(html).not.toContain('prg-birth');
  });

  it('английский ответ с теми же сроками', async () => {
    setCatalogForTests(REAL);
    const a = answer(await page('en'), 'Can I do it after giving birth, a C-section or with diastasis?');
    expect(a).toContain('Start only once your doctor has cleared you for exercise.');
    expect(a).toContain('usually 6–8 weeks after birth and not before 8–10 weeks after a C-section');
    expect(a).not.toContain('block');
  });

  it('помощник в чате знает те же сроки', () => {
    setCatalogForTests(REAL);
    const facts = catalogFacts();
    expect(facts).toContain(RU);
    expect(facts).not.toContain('После родов, ответы Лили');
  });
});
