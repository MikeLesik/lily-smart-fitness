// Четвёртый круг правок по синтетическому тесту (26.12.2026, Михаил: «Ещё круг правок»): находки третьего прогона,
// которые не требуют решений Михаила, Лили или юриста. В скобках роль, которая запнулась.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { onRequest as programsRu } from '../functions/programs/index';
import { onRequest as programsEn } from '../functions/en/programs/index';
import { onRequest as recipesRu } from '../functions/recipes/index';
import { onRequest as recipesEn } from '../functions/en/recipes/index';
import realCatalog from '../content/catalog.json';
import homeRu from '../src/index.html?raw';
import homeEn from '../src/en/index.html?raw';
import { catalog, setCatalogForTests, type Catalog } from '../server/catalog';
import { resolveActions, systemPrompt, type ChatContext } from '../server/chat';
import { catalogFacts, SITE_FACTS } from '../server/chat-facts';
import { renderLetter, sampleVars } from '../server/email-chains';
import { call } from './helpers';

const fixture: Catalog = structuredClone(catalog);
afterEach(() => {
  setCatalogForTests(fixture);
  vi.useRealTimers();
});

const real = () => structuredClone(realCatalog) as unknown as Catalog;
/** Настоящий каталог с повышением цены, которое Михаил отменил 31.12.2026 («Повышать цену не будем»): правила срока цены проверяются на копии. */
const realWithRise = () => {
  const next = real();
  next.categories.find((c) => c.slug === 'glutes')!.priceRise = { after: '2027-01-10', amount: 8900 };
  return next;
};
/** День, когда объявленное в копии повышение ещё впереди. */
const BEFORE_RISE = new Date('2026-12-26T10:00:00Z');
const plain = (s: string) => s.replace(/\u00a0/g, ' ').replace(/&nbsp;/g, ' ');
const ORIGIN = 'https://lily.coach';
const utm = (letter: string) => `utm_source=email&utm_medium=chain&utm_campaign=${letter}`;
const render = (id: Parameters<typeof sampleVars>[0], lang: 'ru' | 'en', extra: Record<string, string> = {}) => {
  const r = renderLetter(id, lang, { ...sampleVars(id, lang), ...extra }, ORIGIN, `${ORIGIN}/unsubscribe/?u=x&t=y`);
  return { text: plain(r.text), html: plain(r.html) };
};

const env404 = { ASSETS: { fetch: async () => new Response('<html></html>', { status: 404 }) } } as never;
const html = async (handler: unknown, path: string) => plain(await (await call(handler as never, { path, env: env404 })).text());

describe('письма: куда зовём, туда и ведём', () => {
  it('письмо с рецептом зовёт в программу со ссылкой на неё (роли B2, B5, F3: «зовут в программу, а ссылки нет»)', () => {
    setCatalogForTests(real());
    const ru = render('lead-recipe', 'ru');
    expect(ru.text).toContain(`А если хочешь заниматься с Лилей дома, загляни в программу «Круглые ягодицы»: ${ORIGIN}/programs/glutes/?${utm('lead-recipe')}\n`);
    expect(ru.html).toContain(`загляни в программу «Круглые ягодицы»: <a class="lm-link" href="${ORIGIN}/programs/glutes/?${utm('lead-recipe').replace(/&/g, '&amp;')}"`);
    expect(ru.html).toContain('>смотреть программу</a>');
    expect(ru.text).not.toContain('€');
    const en = render('lead-recipe', 'en');
    expect(en.text).toContain(`And if you would like to train with Lily at home, have a look at “Round glutes”: ${ORIGIN}/en/programs/glutes/?${utm('lead-recipe')}\n`);
    expect(en.html).toContain('>see the program</a>');
  });

  it('не вошедшей по коду рецепт напоминает только о бесплатном видео: строки о программе в нём нет (роль F3: «две ссылки спорят»)', () => {
    setCatalogForTests(real());
    const ru = render('lead-recipe', 'ru', { unopened: '1', freeTitle: 'Тренировка для ягодиц', freeLength: '5 мин', freeVideoId: 'free-02' });
    expect(ru.text).toContain('Твоё бесплатное видео «Тренировка для ягодиц» (5 мин) ещё не открыто.');
    expect(ru.text).not.toContain('загляни в программу');
  });

  it('напоминание не вошедшей говорит, как войти (роль B3: «не сказано про вход по коду»)', () => {
    setCatalogForTests(real());
    // с пятого круга напоминание называет видео и ведёт прямо к нему: tests/synthetic-test-6.test.ts
    const vars = { unopened: '1', freeTitle: 'Тренировка для ягодиц', freeLength: '5 мин', freeVideoId: 'free-02' };
    const ru = render('lead-review', 'ru', vars);
    expect(ru.text).toContain('Войди по своей почте, на неё придёт код: ');
    const en = render('lead-review', 'en', vars);
    expect(en.text).toContain('Sign in with your email and we will send you a code: ');
  });

  it('письмо о программе ведёт маму после родов на лист ожидания её программы ссылкой (роли E3, E4: «ссылки нет»)', () => {
    setCatalogForTests(real());
    const ru = render('lead-3', 'ru');
    expect(ru.text).toContain(`Программа «Послеродовое восстановление» скоро откроется: ${ORIGIN}/programs/postpartum/?${utm('lead-3')}#wait\n`);
    expect(ru.html).toContain('>оставить почту</a>');
    expect(ru.text).not.toContain('на её странице на сайте');
    // оговорка о самой программе осталась абзацем
    expect(ru.text).toContain('Важно: это программа для ягодиц с гантелью и резинкой, не восстановительная.');
    const en = render('lead-3', 'en');
    expect(en.text).toContain(`“Postpartum recovery” opens soon: ${ORIGIN}/en/programs/postpartum/?${utm('lead-3')}#wait\n`);
    expect(en.html).toContain('>leave your email</a>');
  });
});

describe('страницы: бесплатная тренировка названа там, где раньше звали только на урок о животе (роли D1, D5)', () => {
  it('список программ: под «Можно начать бесплатно» две кнопки, тренировка и урок', async () => {
    setCatalogForTests(real());
    const ru = await html(programsRu, '/programs/');
    expect(ru).toContain('<a class="cab-secondary" href="/free/glutes/">Бесплатная тренировка: 5 мин</a>');
    expect(ru).toContain('<a class="cab-secondary" href="/free/">Бесплатный урок</a>');
    expect(ru).toContain('Попробуй бесплатную тренировку «Тренировка для ягодиц» или посмотри урок:');
    const en = await html(programsEn, '/en/programs/');
    expect(en).toContain('<a class="cab-secondary" href="/en/free/glutes/">Free workout: 5 min</a>');
    expect(en).toContain('Try the free “Glutes workout” or watch the lesson:');
  });

  it('список программ без бесплатной тренировки зовёт только на урок, как раньше', async () => {
    const c = real();
    delete c.categories.find((x) => x.slug === 'glutes')!.freeWorkout;
    setCatalogForTests(c);
    const ru = await html(programsRu, '/programs/');
    expect(ru).not.toContain('/free/glutes/');
    expect(ru).toContain('Посмотри бесплатный урок:');
  });

  it('список рецептов: рядом с каналом и программами кнопка бесплатной тренировки', async () => {
    setCatalogForTests(real());
    expect(await html(recipesRu, '/recipes/')).toContain('<a class="cab-secondary" href="/free/glutes/">Бесплатная тренировка: 5 мин</a>');
    expect(await html(recipesEn, '/en/recipes/')).toContain('<a class="cab-secondary" href="/en/free/glutes/">Free workout: 5 min</a>');
  });

  it('FAQ главной о родах начинается с того, что программа закрыта, и даёт бесплатный урок (роли D1, E3, E4: «Да», а купить нельзя)', () => {
    const answer = (page: string, id: string) => plain(page.split(`id="${id}"`)[1].split('</div>')[0]).replace(/<[^>]+>/g, '');
    const ru = answer(homeRu, 'faq-answer-4');
    expect(ru).not.toMatch(/^\s*Да,/);
    expect(ru).toContain('Сейчас она закрыта для покупки и скоро откроется: оставь почту, пришлём письмо о старте.');
    expect(ru).toContain('А пока посмотри бесплатный урок о диастазе');
    expect(ru).toContain('Начинать занятия можно, когда врач разрешил нагрузку.');
    expect(homeRu.split('id="faq-answer-4"')[1].split('</div>')[0]).toContain('<a href="/free/">бесплатный урок о&nbsp;диастазе</a>');
    const en = plain(homeEn).replace(/<[^>]+>/g, '');
    expect(en).not.toContain('Yes. Lily has a dedicated postpartum recovery program');
    expect(en).toContain('It is closed for purchase right now and opens soon: leave your email and we will write when it opens.');
    expect(en).toContain('Meanwhile, watch the free lesson on diastasis');
    expect(homeEn).toContain('<a href="/en/free/">free lesson on diastasis</a>');
  });
});

describe('помощник: кнопка бесплатной тренировки и точные факты', () => {
  const ctx = (over: Partial<ChatContext> = {}): ChatContext =>
    ({ page: 'program', lang: 'ru', loggedIn: false, entitlements: [], program: null, ...over }) as ChatContext;

  it('код free:КОД_ПРОГРАММЫ даёт кнопку на страницу бесплатной тренировки, free без кода ведёт на урок (роль D1)', () => {
    setCatalogForTests(real());
    expect(resolveActions('free:glutes', ctx())).toEqual([{ kind: 'free', path: '/free/glutes/' }]);
    expect(resolveActions('free', ctx())).toEqual([{ kind: 'free' }]);
    // у программы без бесплатной тренировки код с названием программы ведёт на урок
    expect(resolveActions('free:postpartum', ctx())).toEqual([{ kind: 'free' }]);
    expect(systemPrompt()).toContain('- free:КОД_ПРОГРАММЫ: бесплатная тренировка этой программы');
  });

  it('о бесплатной тренировке сказано, на какой странице она открывается', () => {
    setCatalogForTests(real());
    const facts = plain(catalogFacts());
    expect(facts).toContain('открывается за email на странице /free/glutes/ (кнопка free:glutes)');
    expect(facts).toContain('Урок открывается за email на странице /free/ (кнопка free)');
  });

  it('о цене после срока ничего не обещает и знает, по какому времени кончается срок (роли A2, A3, C3)', () => {
    setCatalogForTests(realWithRise());
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(BEFORE_RISE);
    const facts = plain(catalogFacts());
    expect(facts).toContain('Что будет с ценой позже, на сайте не сказано: не обещай, что она не изменится.');
    expect(facts).toContain('Срок считается по времени Мадрида: €69 действует до конца дня 10 января.');
    expect(facts).not.toContain('срока у неё нет');
  });

  it('знает письмо «привет, это Лиля», не путает его с письмами после заявки (роль C4)', () => {
    expect(SITE_FACTS).toContain('Первое из них начинается словами «привет, это Лиля»');
  });

  it('отписка и галочка доступ не закрывают; пока доступ открыт, купить программу снова нельзя (роли B4, F2)', () => {
    expect(SITE_FACTS).toContain('Отписка и галочка на доступ к программе не влияют');
    expect(SITE_FACTS).toContain('Пока доступ к программе открыт, купить её снова нельзя');
  });

  it('не обобщает инвентарь и опору на «большинство тренировок» (роль A1)', () => {
    expect(SITE_FACTS).toContain('Не обобщай инвентарь и опору');
  });
});
