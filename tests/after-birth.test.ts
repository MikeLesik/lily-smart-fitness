// Блок «После родов» на странице «Круглых ягодиц» (01.01.2027): ответы на «а мне можно?» из комментариев.
// Буквы 1А, 2А, 3В, 4А, 5А прислал Михаил; тексты слово в слово те, из которых выбирали.
import { afterEach, describe, expect, it } from 'vitest';
import { onRequest as programRu } from '../functions/programs/[slug]';
import { onRequest as programEn } from '../functions/en/programs/[slug]';
import realCatalog from '../content/catalog.json';
import { catalog, setCatalogForTests, type Catalog } from '../server/catalog';
import { catalogFacts } from '../server/chat-facts';
import { call } from './helpers';

const REAL = realCatalog as unknown as Catalog;
const fixture: Catalog = structuredClone(catalog);
const page = async (slug: string, lang: 'ru' | 'en'): Promise<string> => {
  const path = `${lang === 'en' ? '/en' : ''}/programs/${slug}/`;
  const env = { ASSETS: { fetch: async () => new Response('<html></html>', { status: 404 }) } } as never;
  const res = await call((lang === 'en' ? programEn : programRu) as never, { path, params: { slug }, env });
  return (await res.text()).replace(/\u00a0|&nbsp;/g, ' ');
};
const block = (html: string): string => html.match(/<section class="prg-section prg-birth"[\s\S]*?<\/section>/)?.[0] ?? '';

afterEach(() => setCatalogForTests(fixture));

describe('блок «После родов» на странице программы', () => {
  it('четыре случая с ответами Лили слово в слово и строка, когда нужно разрешение врача', async () => {
    setCatalogForTests(REAL);
    const b = block(await page('glutes', 'ru'));
    expect(b).toContain('>После родов</h2>');
    expect(b).toContain('Если после родов прошло меньше 8 недель, было кесарево или осложнения, есть диастаз, боль, подтекание или тяжесть внизу живота');
    expect(b).toContain('Начинай, когда врач на осмотре разрешил нагрузку, обычно это 6–8 недель после родов.');
    expect(b).toContain('Не раньше 8–10 недель и только после того, как врач посмотрел шов и разрешил нагрузку. Первые две недели занимайся без веса.');
    expect(b).toContain('Напиши мне до покупки, скажу, подходит ли программа тебе сейчас.');
    expect(b).toContain('Сначала к врачу или специалисту по тазовому дну. Программу начни после.');
    expect(b.match(/<details /g)).toHaveLength(4);
  });

  it('открыт один случай за раз: блок остаётся в один экран', async () => {
    setCatalogForTests(REAL);
    const b = block(await page('glutes', 'ru'));
    expect(b.match(/<details [^>]*name="after-birth"/g)).toHaveLength(4);
  });

  it('при диастазе ссылка на Лилю в Telegram с готовым вопросом', async () => {
    setCatalogForTests(REAL);
    const b = block(await page('glutes', 'ru'));
    const diastasis = b.match(/<details [^>]*><summary>Диастаз<\/summary>[\s\S]*?<\/details>/)?.[0] ?? '';
    expect(diastasis).toContain('https://t.me/LilyLesik?text=');
    expect(decodeURIComponent(diastasis)).toContain('диастаз');
    expect(b.match(/t\.me\/LilyLesik/g)).toHaveLength(1);
  });

  it('стоит сразу после «Для кого», до состава и покупки', async () => {
    setCatalogForTests(REAL);
    const html = await page('glutes', 'ru');
    const at = (s: string) => html.indexOf(s);
    expect(at('id="prg-for-title"')).toBeGreaterThan(0);
    expect(at('id="prg-birth-title"')).toBeGreaterThan(at('id="prg-for-title"'));
    expect(at('id="prg-inside-title"')).toBeGreaterThan(at('id="prg-birth-title"'));
  });

  it('английская страница: те же четыре случая, без русского текста', async () => {
    setCatalogForTests(REAL);
    const b = block(await page('glutes', 'en'));
    expect(b).toContain('>After birth</h2>');
    expect(b.match(/<details /g)).toHaveLength(4);
    expect(b.replace(/https:\/\/t\.me[^"]*/g, '')).not.toMatch(/[а-яё]/i);
  });

  it('у программы без этого поля блока нет', async () => {
    setCatalogForTests(REAL);
    expect(block(await page('posture', 'ru'))).toBe('');
  });

  it('FAQ не спорит с блоком: те же сроки и отсылка к блоку', async () => {
    setCatalogForTests(REAL);
    const html = await page('glutes', 'ru');
    const faq = html.match(/<summary>Можно ли после родов, кесарева или при диастазе\?<\/summary><p>([\s\S]*?)<\/p>/)?.[1] ?? '';
    expect(faq).toContain('6–8 недель');
    expect(faq).toContain('не раньше 8–10');
    expect(faq).toContain('когда врач разрешил нагрузку');
    expect(faq).toContain('«После родов»');
  });

  it('помощник в чате знает ответы по каждому случаю', () => {
    setCatalogForTests(REAL);
    const facts = catalogFacts();
    expect(facts).toContain('После родов, ответы Лили');
    expect(facts).toContain('Кесарево: Не раньше 8–10 недель');
    expect(facts).toContain('Диастаз: Напиши мне до покупки');
  });
});
