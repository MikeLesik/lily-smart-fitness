// Бесплатный раздел с двумя видео (урок и короткая тренировка, с 25.12.2026). Раздел в кабинете называется
// «Бесплатные видео», а урок по-прежнему называют по его видео: в списке программ и в фактах помощника.
import { afterEach, describe, expect, it } from 'vitest';
import realCatalog from '../content/catalog.json';
import { setCatalogForTests, type Catalog } from '../server/catalog';
import { catalogFacts } from '../server/chat-facts';
import { renderProgramsIndex } from '../server/pages/programs-index';
import fixture from './fixtures/catalog.json';

afterEach(() => setCatalogForTests(fixture as unknown as Catalog));

/** Каталог, где бесплатный раздел уже переименован и в нём два видео, как в настоящем. */
function twoFreeVideos(): Catalog {
  const c = structuredClone(fixture) as unknown as Catalog;
  const free = c.categories.find((x) => x.free)!;
  free.title = { ru: 'Бесплатные видео', en: 'Free videos' };
  free.subtitle = { ru: 'Урок о диастазе и тренировка для ягодиц', en: 'A lesson on diastasis and a glutes workout' };
  free.videos.push({
    ...free.videos[0],
    id: 'free-02',
    title: { ru: 'Тренировка для ягодиц', en: 'Glutes workout' },
    description: { ru: 'Опора стопы и раскрытие таза у стены. Можно без веса.', en: 'Foot placement and a hip opener at the wall. No weight needed.' },
    durationSec: 301,
  });
  return c;
}

describe('бесплатный раздел с уроком и тренировкой', () => {
  it('в настоящем каталоге раздел называется «Бесплатные видео», в нём урок и тренировка', () => {
    const free = (realCatalog as unknown as Catalog).categories.find((c) => c.free)!;
    expect(free.title).toEqual({ ru: 'Бесплатные видео', en: 'Free videos' });
    expect(free.subtitle).toEqual({ ru: 'Урок о диастазе и тренировка для ягодиц', en: 'A lesson on diastasis and a glutes workout' });
    expect(free.videos.map((v) => v.id)).toEqual(['free-01', 'free-02']);
  });

  it('список программ зовёт на урок его темой, а не подзаголовком раздела', () => {
    setCatalogForTests(twoFreeVideos());
    // esc() ставит неразрывный пробел после коротких слов: сравниваем с обычными пробелами
    const plain = (html: string) => html.replace(/\u00a0/g, ' ');
    const ru = plain(renderProgramsIndex('ru'));
    expect(ru).toContain('Посмотри бесплатный урок: почему живот не уходит после родов и что с этим делать.');
    expect(ru).not.toContain('урок о диастазе и тренировка');
    expect(plain(renderProgramsIndex('en'))).toContain('Watch the free lesson: why the belly stays after giving birth and what to do about it.');
  });

  it('помощник знает оба бесплатных видео: название, длину и о чём', () => {
    setCatalogForTests(twoFreeVideos());
    const facts = catalogFacts();
    expect(facts).toContain('## Бесплатные видео');
    expect(facts).toContain('«Диастаз: 3 причины», 1\u00a0мин: Почему живот не уходит после родов и что с этим делать.');
    expect(facts).toContain('«Тренировка для ягодиц», 5\u00a0мин: Опора стопы и раскрытие таза у стены. Можно без веса.');
    expect(facts).toContain('Урок открывается за email на странице /free/ (кнопка free)');
    expect(facts).not.toContain('Урок о диастазе и тренировка для ягодиц');
  });

  it('видео в бесплатном разделе одно: помощник называет только его', () => {
    const facts = catalogFacts();
    expect(facts).toContain('«Диастаз: 3 причины», 1\u00a0мин');
    expect(facts).not.toContain('Тренировка для ягодиц');
  });
});
