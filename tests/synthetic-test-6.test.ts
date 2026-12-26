// Пятый круг правок по синтетическому тесту (26.12.2026). Михаил после четвёртого прогона: «Закрой мелочи» и решения:
// «пересмотреть периодичность рассылки», «надо вайт лист может сделать для них» (мамам после родов),
// «делай согласие по умолчанию, что бы их не смущало» (оферта и политика). Зачёркнутую цену не трогаем.
import { env } from 'cloudflare:workers';
import { afterEach, describe, expect, it } from 'vitest';
import { onRequestGet as me } from '../functions/api/me';
import { onRequest as programRu } from '../functions/programs/[slug]';
import { onRequest as programEn } from '../functions/en/programs/[slug]';
import realCatalog from '../content/catalog.json';
import freeRu from '../src/free/index.html?raw';
import freeEn from '../src/en/free/index.html?raw';
import trialRu from '../src/free/glutes/index.html?raw';
import trialEn from '../src/en/free/glutes/index.html?raw';
import termsRu from '../src/legal/terms/index.html?raw';
import privacyRu from '../src/legal/privacy/index.html?raw';
import { catalog, publicCatalog, setCatalogForTests, type Catalog } from '../server/catalog';
import { contextPrompt, resolveActions, type ChatContext } from '../server/chat';
import { recipesFacts, SITE_FACTS } from '../server/chat-facts';
import { recipeVars, renderLetter, sampleVars } from '../server/email-chains';
import { findRecipe, recipes } from '../server/recipes';
import { call, loginAs } from './helpers';

const fixture: Catalog = structuredClone(catalog);
afterEach(() => setCatalogForTests(fixture));

const real = () => structuredClone(realCatalog) as unknown as Catalog;
const plain = (s: string) => s.replace(/\u00a0/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ');
const ORIGIN = 'https://lily.coach';
const UNSUB = `${ORIGIN}/unsubscribe/?u=x&t=y`;
const utm = (letter: string) => `utm_source=email&utm_medium=chain&utm_campaign=${letter}`;
const render = (id: Parameters<typeof sampleVars>[0], lang: 'ru' | 'en', extra: Record<string, string> = {}) => {
  const r = renderLetter(id, lang, { ...sampleVars(id, lang), ...extra }, ORIGIN, UNSUB);
  return { subject: plain(r.subject), text: r.text.replace(/\u00a0/g, ' '), html: r.html.replace(/\u00a0/g, ' ') };
};
const env404 = { ASSETS: { fetch: async () => new Response('<html></html>', { status: 404 }) } } as never;
const page = async (handler: unknown, slug: string, path: string) =>
  plain(await (await call(handler as never, { path, params: { slug }, env: env404 })).text());

describe('письма: мелочи четвёртого прогона', () => {
  it('рецепт без шагов на сайте не обещает шаги: Лиля показывает в видео (роль D5, подтверждено по коду)', () => {
    setCatalogForTests(real());
    const noSteps = recipes.filter((r) => r.steps.ru.length === 0);
    expect(noSteps.map((r) => r.slug)).toContain('bolonyeze');
    for (const r of noSteps) {
      const ru = renderLetter('lead-recipe', 'ru', recipeVars(r, null, 'ru'), ORIGIN, UNSUB).text;
      expect(ru).toContain('Как готовить, Лиля показывает в видео: ссылка на странице рецепта.');
      expect(ru).not.toContain('Шаги приготовления на сайте.');
      const en = renderLetter('lead-recipe', 'en', recipeVars(r, null, 'en'), ORIGIN, UNSUB).text;
      expect(en).toContain('Lily shows how to make it in a video: the link is on the recipe page.');
      expect(en).not.toContain('The steps are on the site.');
    }
    const withSteps = renderLetter('lead-recipe', 'ru', recipeVars(findRecipe('tost-s-syomgoy-i-yaytsom')!, null, 'ru'), ORIGIN, UNSUB);
    expect(withSteps.text).toContain('Шаги приготовления на сайте.');
    // скрытая строка рядом с темой шаги не обещает: она одна на все рецепты
    expect(withSteps.html).not.toContain('шаги на сайте');
  });

  it('напоминание не вошедшей по коду стоит первым, называет видео и ведёт прямо к нему (роль B3)', () => {
    setCatalogForTests(real());
    const vars = { unopened: '1', freeTitle: 'Тренировка для ягодиц', freeLength: '5 мин', freeVideoId: 'free-02' };
    const ru = render('lead-review', 'ru', vars);
    const line = `Твоё бесплатное видео «Тренировка для ягодиц» (5 мин) ещё не открыто. Войди по своей почте, на неё придёт код: ${ORIGIN}/account/?${utm('lead-review')}#/v/free-02\n\n`;
    expect(ru.text.startsWith(line)).toBe(true);
    expect(ru.html).toContain('>открыть видео</a>');
    expect(ru.html.indexOf('ещё не открыто')).toBeLessThan(ru.html.indexOf('Вот её отзыв'));
    const en = render('lead-review', 'en', { ...vars, freeTitle: 'Glutes workout', freeLength: '5 min' });
    expect(en.text.startsWith(`Your free video “Glutes workout” (5 min) is still waiting. Sign in with your email and we will send you a code: ${ORIGIN}/en/account/?${utm('lead-review')}#/v/free-02\n\n`)).toBe(true);
    expect(en.html).toContain('>open the video</a>');
  });

  it('письмо о начатой оплате: ждёт программа, а не карта (роль C1)', () => {
    setCatalogForTests(real());
    expect(render('checkout-1', 'ru').text).toContain('А если просто отвлеклась, программа ждёт тебя:');
    expect(render('checkout-1', 'ru').text).not.toContain('она ждёт тебя');
    expect(render('checkout-1', 'en').text).toContain('And if you just got distracted, the program is still waiting for you:');
  });

  it('«с чего начать» называет время первого захода и что для него понадобится (роль F1)', () => {
    setCatalogForTests(real());
    const ru = render('start-nudge', 'ru').text;
    // «Как дышать» 51 с, разминка 5,5 мин, первая тренировка 26 мин
    expect(ru).toContain('Вместе это около 33 мин. Понадобится: коврик, резинка и гантель.');
    expect(ru).toContain('У следующих тренировок инвентарь может быть другим: он стоит в строке «Что понадобится» под видео.');
    const en = render('start-nudge', 'en').text;
    expect(en).toContain('Together that is about 33 min. You will need: a mat, a resistance band and a dumbbell.');
  });

  it('тема письма о конце доступа говорит, что доступ заканчивается (роль F2)', () => {
    setCatalogForTests(real());
    expect(render('access-ending', 'ru').subject).toMatch(/^Доступ к программе «Круглые ягодицы» заканчивается \d/);
    expect(render('access-ending', 'en').subject).toMatch(/^Your access to “Round glutes” ends on \d/);
  });
});

describe('мамы после родов: лист ожидания их программы на виду', () => {
  it('пришедшей за уроком о диастазе лист ожидания называют все письма о программе, пришедшей за тренировкой нет', () => {
    setCatalogForTests(real());
    const line = (letter: string) =>
      `Программа «Послеродовое восстановление» скоро откроется: ${ORIGIN}/programs/postpartum/?${utm(letter)}#wait\n`;
    for (const letter of ['lead-3', 'lead-review', 'lead-faq', 'lead-4'] as const) {
      expect(render(letter, 'ru').text, letter).toContain(line(letter));
      expect(render(letter, 'en').text, letter).toContain(`“Postpartum recovery” opens soon: ${ORIGIN}/en/programs/postpartum/?${utm(letter)}#wait\n`);
    }
  });

  it('страница программы «Скоро»: на первом экране кнопка «Сообщить о старте» ведёт к форме (роль E3)', async () => {
    setCatalogForTests(real());
    const ru = await page(programRu, 'postpartum', '/programs/postpartum/');
    const hero = ru.slice(ru.indexOf('class="prg-hero"'), ru.indexOf('</section>', ru.indexOf('class="prg-hero"')));
    expect(hero).toContain('href="#wait"');
    expect(hero).toContain('>Сообщить о старте</a>');
    const en = await page(programEn, 'postpartum', '/en/programs/postpartum/');
    const heroEn = en.slice(en.indexOf('class="prg-hero"'), en.indexOf('</section>', en.indexOf('class="prg-hero"')));
    expect(heroEn).toContain('>Tell me when it opens</a>');
    // у программы, которая продаётся, такой кнопки нет
    const glutes = await page(programRu, 'glutes', '/programs/glutes/');
    expect(glutes.slice(glutes.indexOf('class="prg-hero"'), glutes.indexOf('</section>', glutes.indexOf('class="prg-hero"')))).not.toContain('href="#wait"');
  });

  it('страница урока о диастазе зовёт в лист ожидания послеродовой программы, пока та закрыта', () => {
    const paused = real().categories.find((c) => c.slug === 'postpartum')?.salesPaused === true;
    // Строка вписана в страницу вручную и верна, пока продажа закрыта (salesPaused): вернули продажу, строку убрать
    expect(plain(freeRu).includes('Программа «Послеродовое восстановление» скоро откроется: <a class="cab-inline-link" href="/programs/postpartum/#wait">сообщить о старте</a>.')).toBe(paused);
    expect(plain(freeEn).includes('“Postpartum recovery” opens soon: <a class="cab-inline-link" href="/en/programs/postpartum/#wait">tell me when it opens</a>.')).toBe(paused);
  });
});

describe('периодичность писем после заявки: через день', () => {
  it('формы бесплатных видео говорят «первые две недели через день»', () => {
    for (const html of [freeRu, trialRu]) {
      expect(plain(html)).toContain('Будем присылать письма от Лили: первые две недели через день, потом раз в неделю.');
      expect(plain(html)).not.toContain('первую неделю каждый день');
    }
    for (const html of [freeEn, trialEn]) {
      expect(plain(html)).toContain('emails from Lily: every other day for the first two weeks, then once a week.');
      expect(plain(html)).not.toContain('daily for the first week');
    }
  });

  it('помощник называет ту же периодичность', () => {
    expect(SITE_FACTS).toContain('первые две недели письмо через день (всего семь), дальше раз в неделю рецепт');
    expect(SITE_FACTS).not.toContain('первую неделю по письму в день');
  });
});

describe('оферта и политика: письма приходят по умолчанию', () => {
  it('оферта 8.2 не обещает рассылку «только с согласия»', () => {
    const t = plain(termsRu);
    expect(t).not.toContain('Рассылка приходит только с согласия Покупателя');
    expect(t).toContain('8.2. Оставляя email на сайте, Покупатель соглашается получать письма от Лили: советы, рецепты и новости программ.');
    expect(t).toContain('Отписаться можно в любой момент: по ссылке в любом письме или галочкой в профиле кабинета.');
    expect(t).toContain('напоминания о начатой оплате');
    // лист ожидания обещает одно письмо: оферта не должна записывать его в рассылку (роли E3, F5 пятого прогона)
    expect(t).toContain('На email из листа ожидания приходит только одно письмо: о старте программы.');
  });

  it('политика 2.4, 3.2 и 7.3 описывают согласие по умолчанию и оба способа отписки', () => {
    const p = plain(privacyRu);
    expect(p).not.toContain('согласие на рассылку, если пользователь его дал');
    expect(p).toContain('2.4. Язык сайта и отметка о согласии на рассылку. Согласие считается данным, когда пользователь оставляет email на сайте, и действует, пока он его не отозвал.');
    expect(p).toContain('Email из листа ожидания используется только для одного письма о старте программы.');
    expect(p).toContain('на него приходят напоминания (не больше двух писем)');
    expect(p).toContain('3.2. Согласие: отправлять рассылку (советы, рецепты, новости программ). Пользователь даёт его, когда оставляет email на сайте.');
    expect(p).toContain('7.3. Отписаться от рассылки можно по ссылке в любом письме, галочкой в профиле кабинета или сообщением в Telegram Лили.');
    expect(p).toContain('напоминать о начатой и не завершённой оплате');
  });
});

describe('помощник: мелочи четвёртого прогона', () => {
  const ctx = (over: Partial<ChatContext> = {}): ChatContext => ({ page: 'home', lang: 'ru', loggedIn: false, entitlements: [], program: null, ...over });

  it('знает, что рецепты в письмах кончаются, и не говорит «без конца» (роли F3, B4)', () => {
    const facts = plain(recipesFacts());
    expect(facts).toContain(`В письмах после заявки по одному рецепту в неделю, всего ${recipes.length}`);
    expect(facts).toContain('Потом письма с рецептами прекращаются сами: не говори, что письма идут без конца.');
  });

  it('знает рецепты, у которых шагов на сайте нет (роль D5)', () => {
    const facts = plain(recipesFacts());
    expect(facts).not.toContain('В каждом состав и шаги');
    expect(facts).toContain('шагов на сайте нет: как готовить, Лиля показывает в видео');
    expect(facts).toContain('«Болоньезе');
  });

  it('отзывы на сайте не о видеопрограмме (роль D1)', () => {
    expect(SITE_FACTS).toContain('Отзывы на сайте оставили клиентки Лили о занятиях с ней: о персональной работе и домашних тренировках.');
    expect(SITE_FACTS).toContain('Это не отзывы о видеопрограммах');
  });

  it('бесплатные видео остаются в кабинете после отписки (роль B4)', () => {
    expect(SITE_FACTS).toContain('Бесплатные видео тоже остаются в кабинете.');
  });

  it('по-английски кабинет называется account (роль E1)', () => {
    expect(SITE_FACTS).toContain('По-английски личный кабинет называй account (не cabinet)');
  });

  it('на странице бесплатной тренировки знает, где человек, и не ведёт его на эту же страницу (роль B1)', () => {
    setCatalogForTests(real());
    const glutes = catalog.categories.find((c) => c.slug === 'glutes')!;
    const here = ctx({ page: 'free', program: glutes });
    const text = contextPrompt(here);
    expect(text).toContain('на странице бесплатной тренировки программы «Круглые ягодицы» (код glutes)');
    expect(text).toContain('Форма с email стоит на этой же странице: кнопки free и free:glutes не ставь');
    expect(resolveActions('free:glutes', here)).toEqual([]);
    // с другой страницы кнопка по-прежнему ведёт на бесплатную тренировку
    expect(resolveActions('free:glutes', ctx())).toEqual([{ kind: 'free', path: '/free/glutes/' }]);
    expect(contextPrompt(ctx({ page: 'free' }))).toContain('на странице бесплатного урока');
  });
});

describe('кабинет: мелочи четвёртого прогона', () => {
  it('/api/me говорит, что человек отписан от всех писем (роль F4)', async () => {
    const { userId, cookie } = await loginAs();
    const unsubscribed = async () => ((await (await call(me, { cookie })).json()) as { user: { unsubscribed?: unknown } }).user.unsubscribed;
    expect(await unsubscribed()).toBe(false);
    await env.DB.prepare('UPDATE users SET marketing_consent = 0, unsubscribed_at = 1 WHERE id = ?').bind(userId).run();
    expect(await unsubscribed()).toBe(true);
  });

  it('/api/catalog отдаёт инвентарь программы для карточки «Хочешь заниматься дальше?» (роль B2)', () => {
    setCatalogForTests(real());
    const glutes = publicCatalog().categories.find((c) => c.slug === 'glutes')!;
    expect(glutes.equipment?.ru).toContain('резинка и гантель');
  });
});
