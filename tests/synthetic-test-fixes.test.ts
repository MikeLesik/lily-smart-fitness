// Правки по итогам синтетического теста 04.12.2026 (восемь персон читали сайт и спрашивали помощника):
// факты и правила помощника, язык видео в блоке покупки. Тексты главной сверяет tests/ui/home-texts.test.ts.
import { afterEach, describe, expect, it } from 'vitest';
import realCatalog from '../content/catalog.json';
import { catalog, setCatalogForTests, type Catalog } from '../server/catalog';
import { systemPrompt } from '../server/chat';
import { catalogFacts, SITE_FACTS } from '../server/chat-facts';
import { STRINGS } from '../server/pages/i18n';

const fixture: Catalog = structuredClone(catalog);
afterEach(() => setCatalogForTests(fixture));

describe('помощник: факты и правила', () => {
  it('знает, что внутри открытых тренировок, язык видео, продавца и порядок оплаты переводом', () => {
    setCatalogForTests(realCatalog as unknown as Catalog);
    const facts = catalogFacts();
    // описание третьей тренировки со страницы программы
    expect(facts).toContain('Что внутри: Стоя, со слайдером под стопой');
    // восьмая, последняя тренировка вышла 25.12.2026: помощник знает и её
    expect(facts).toMatch(/«Тренировка 8»[^\n]*Что внутри: Со слайдером и гантелью/);
    // тренировку, которая ещё не вышла, помощник не описывает (в настоящем каталоге таких мест больше нет, делаем одно)
    const withSlot = structuredClone(realCatalog) as unknown as Catalog;
    const slot = withSlot.categories.find((c) => c.slug === 'glutes')!.videos.find((v) => v.id === 'glutes-08')!;
    Object.assign(slot, { providerVideoId: null, durationSec: null });
    setCatalogForTests(withSlot);
    expect(catalogFacts()).toContain('всего тренировок 8, сейчас открыто 7');
    expect(catalogFacts()).not.toMatch(/«Тренировка 8»[^\n]*Что внутри/);
    setCatalogForTests(realCatalog as unknown as Catalog);
    expect(SITE_FACTS).toContain('все видео на русском языке. Есть ли у программы английские субтитры, сказано в фактах программы');
    expect(SITE_FACTS).toContain('Продавец по оферте: Михаил Лесик');
    expect(SITE_FACTS).toContain('за ними в оферту не отправляй');
    expect(SITE_FACTS).toContain('доступ открывается вручную после получения денег');
    expect(SITE_FACTS).not.toContain('20-25 минут');
  });

  it('правила: всегда на «ты», без служебных слов, не решает за человека, без слова «гарантии»', () => {
    const rules = systemPrompt();
    expect(rules).toContain('всегда обращайся на «ты», даже если человек пишет тебе на «вы»');
    expect(rules).toContain('Не говори «в моих данных», «в фактах», «в базе»');
    expect(rules).toContain('Не решай за человека, что программа ей «подходит» или «не подходит»');
    expect(rules).toContain('Слова «гарантии» и «риск» от себя не употребляй');
    expect(rules).toContain('Для видеопрограмм сроков сайт не называет');
  });
});

describe('страница программы на английском', () => {
  it('в блоке покупки сказано, что видео на русском; в русской версии такой строки нет', () => {
    expect(STRINGS.en.videoLanguage).toBe('The workout videos are in Russian, without English subtitles');
    expect(STRINGS.en.videoLanguageSubtitles).toBe('The workout videos are in Russian with English subtitles');
    expect(STRINGS.ru.buyPoints.join(' ')).not.toMatch(/на русском/);
    expect(STRINGS.ru.videoLanguage + STRINGS.ru.videoLanguageSubtitles).toBe('');
  });
});
