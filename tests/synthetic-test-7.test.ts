// Правки по пятому прогону ролей (26.12.2026, Михаил: «Поправь помощника»): под ответом о подарке стояла кнопка
// «Купить» (человек оплатил бы доступ себе), а на вопрос «это правда Лиля писала?» о письме про начатую оплату
// помощник отвечал «письмо отправил сайт автоматически, а не лично Лиля».
import { afterEach, describe, expect, it } from 'vitest';
import realCatalog from '../content/catalog.json';
import { catalog, setCatalogForTests, type Catalog } from '../server/catalog';
import { resolveActions, systemPrompt, type ChatContext } from '../server/chat';
import { SITE_FACTS } from '../server/chat-facts';
import { giftablePrograms } from '../server/pages/gift';

const fixture: Catalog = structuredClone(catalog);
afterEach(() => setCatalogForTests(fixture));
const real = () => structuredClone(realCatalog) as unknown as Catalog;
const ctx = (over: Partial<ChatContext> = {}): ChatContext => ({ page: 'home', lang: 'ru', loggedIn: false, entitlements: [], program: null, ...over });

describe('помощник: кнопка «Подарить программу» (роль D2)', () => {
  it('gift:<программа> ведёт на страницу подарка с этой программой; на странице программы код можно не писать', () => {
    setCatalogForTests(real());
    expect(resolveActions('gift:glutes', ctx())).toEqual([{ kind: 'gift', slug: 'glutes' }]);
    const glutes = real().categories.find((c) => c.slug === 'glutes')!;
    expect(resolveActions('gift', ctx({ page: 'program', program: glutes }))).toEqual([{ kind: 'gift', slug: 'glutes' }]);
    // программа не названа: страница подарка, там выбирают сами
    expect(resolveActions('gift', ctx())).toEqual([{ kind: 'gift' }]);
  });

  it('дарить можно то же, что на странице подарка: закрытая программа даёт кнопку без программы, а когда дарить нечего, кнопки нет', () => {
    setCatalogForTests(real());
    const giftable = new Set(giftablePrograms().map((c) => c.slug));
    expect(giftable.has('glutes')).toBe(true);
    for (const c of real().categories.filter((x) => !x.free && x.published !== false)) {
      const expected = giftable.has(c.slug) ? [{ kind: 'gift', slug: c.slug }] : [{ kind: 'gift' }];
      expect(resolveActions(`gift:${c.slug}`, ctx()), c.slug).toEqual(expected);
    }
    const none = real();
    for (const c of none.categories) if (!c.free) c.salesPaused = true;
    setCatalogForTests(none);
    expect(resolveActions('gift:glutes', ctx())).toEqual([]);
    expect(resolveActions('gift', ctx())).toEqual([]);
  });

  it('программа уже куплена: подарить её всё равно можно', () => {
    setCatalogForTests(real());
    const owned = ctx({ loggedIn: true, entitlements: [{ scope: 'glutes', expires_at: null }] as ChatContext['entitlements'] });
    expect(resolveActions('gift:glutes', owned)).toEqual([{ kind: 'gift', slug: 'glutes' }]);
  });

  it('правила называют код и запрещают «Купить» в ответе о подарке', () => {
    const rules = systemPrompt();
    expect(rules).toContain('- gift:КОД_ПРОГРАММЫ: страница «Подарить программу»');
    expect(rules).toContain('Спрашивают, как подарить программу или купить её для другого человека: ставь gift, а не buy');
  });
});

describe('помощник: кто написал письмо о начатой оплате (роли C4, C5, E2)', () => {
  it('текст письма Лили, отправляет сайт; «автоматическим, не от Лили» письмо не называет', () => {
    expect(SITE_FACTS).toContain('Первое из них начинается словами «привет, это Лиля» и подписано «Лиля»: текст этого письма написала Лиля, отправляет его сайт, когда оплата не завершена');
    expect(SITE_FACTS).toContain('Спрашивают, правда ли это писала Лиля: отвечай так же (текст её, отправляет сайт, ответ на письмо прочитают)');
    expect(SITE_FACTS).toContain('не называй письмо «автоматическим» и не говори, что оно «не от Лили»');
    expect(SITE_FACTS).not.toContain('его тоже отправляет сайт, это не письмо после заявки');
  });
});
