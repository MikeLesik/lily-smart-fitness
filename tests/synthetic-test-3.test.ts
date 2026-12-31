// Второй круг правок по синтетическому тесту 25.12.2026 (Михаил 26.12.2026: «надо максимально улучшить доходимость
// в синтетическом тесте»). Каждая проверка здесь закрывает место, где роль остановилась: в скобках указана роль.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { onRequest as programRu } from '../functions/programs/[slug]';
import { onRequest as programEn } from '../functions/en/programs/[slug]';
import { onRequest as programsEn } from '../functions/en/programs/index';
import { onRequest as giftRu } from '../functions/gift/index';
import { onRequest as giftEn } from '../functions/en/gift/index';
import { onRequest as recipeRu } from '../functions/recipes/[slug]';
import { onRequest as recipeEn } from '../functions/en/recipes/[slug]';
import realCatalog from '../content/catalog.json';
import homeRu from '../src/index.html?raw';
import homeEn from '../src/en/index.html?raw';
import linksRu from '../src/links/index.html?raw';
import linksEn from '../src/en/links/index.html?raw';
import freeRu from '../src/free/index.html?raw';
import freeEn from '../src/en/free/index.html?raw';
import trialRu from '../src/free/glutes/index.html?raw';
import trialEn from '../src/en/free/glutes/index.html?raw';
import { catalog, setCatalogForTests, type Catalog } from '../server/catalog';
import { catalogFacts, SITE_FACTS } from '../server/chat-facts';
import { recipeOrder, renderLetter, sampleVars } from '../server/email-chains';
import { STRINGS } from '../server/pages/i18n';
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
const rendered = (id: Parameters<typeof sampleVars>[0], lang: 'ru' | 'en') =>
  renderLetter(id, lang, sampleVars(id, lang), 'https://lily.coach', 'https://lily.coach/unsubscribe/?u=x&t=y');
const letter = (id: Parameters<typeof sampleVars>[0], lang: 'ru' | 'en') => plain(rendered(id, lang).text);

const env404 = { ASSETS: { fetch: async () => new Response('<html></html>', { status: 404 }) } } as never;
const html = async (handler: unknown, path: string, params: Record<string, string> = {}) =>
  plain(await (await call(handler as never, { path, params, env: env404 })).text());
const glutes = () => real().categories.find((c) => c.slug === 'glutes')!;

describe('срок цены: рядом с зачёркнутой ценой везде сказано «потом €89»', () => {
  // A3, C3, D1, E1: на первом экране стояло «€89 €69 до 10 января» без слов о том, что €89 будет потом
  it('первый экран страницы программы (A3, C3, D1, E1)', async () => {
    setCatalogForTests(realWithRise());
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(BEFORE_RISE);
    const ru = await html(programRu, '/programs/glutes/', { slug: 'glutes' });
    expect(ru).toMatch(/<p class="prg-hero-terms"><s class="prg-price-was">.*?<\/s> €69 до 10 января, потом €89 · доступ 2 месяца<\/p>/);
    const en = await html(programEn, '/en/programs/glutes/', { slug: 'glutes' });
    expect(en).toMatch(/<p class="prg-hero-terms"><s class="prg-price-was">.*?<\/s> €69 until 10 January, then €89 · 2 months of access<\/p>/);
  });
});

describe('страница программы отвечает на вопросы, на которых роли останавливались', () => {
  it('минуты названы как на странице бесплатной тренировки: «примерно по 25 минут» (A2, B5, E1)', () => {
    expect(glutes().heroText?.ru).toContain('8 тренировок дома примерно по 25 минут.');
    expect(glutes().heroText?.en).toContain('8 home workouts, about 25 minutes each.');
  });

  it('как заниматься и хватит ли двух месяцев (A2, A4)', async () => {
    setCatalogForTests(real());
    const ru = await html(programRu, '/programs/glutes/', { slug: 'glutes' });
    expect(ru).toContain('Как заниматься и хватит ли двух месяцев?');
    expect(ru).toContain('Тренировки идут по порядку, с первой по восьмую, три раза в неделю');
    expect(ru).toContain('за два месяца доступа её можно пройти несколько раз');
    const en = await html(programEn, '/en/programs/glutes/', { slug: 'glutes' });
    expect(en).toContain('How do I train, and are two months enough?');
  });

  it('после родов, кесарева и при диастазе: не восстановительная, сначала врач и Лиля (E4, E3)', async () => {
    setCatalogForTests(real());
    const ru = await html(programRu, '/programs/glutes/', { slug: 'glutes' });
    expect(ru).toContain('Можно ли после родов, кесарева или при диастазе?');
    expect(ru).toContain('не восстановительная');
    expect(ru).toContain('когда врач разрешил нагрузку');
    expect(ru).toContain('сначала напиши Лиле');
    const en = await html(programEn, '/en/programs/glutes/', { slug: 'glutes' });
    expect(en).toContain('Can I do it after giving birth, a C-section or with diastasis?');
    expect(en).toContain('once your doctor has cleared you for exercise');
  });

  it('карта не проходит: другая карта, кошелёк, Telegram, не только про Россию (C2)', async () => {
    setCatalogForTests(real());
    const ru = await html(programRu, '/programs/glutes/', { slug: 'glutes' });
    expect(ru).toContain('Карта не проходит. Что делать?');
    expect(ru).toMatch(/Попробуй другую карту, Apple Pay или Google Pay\. Не получается: напиши Лиле в Telegram, она поможет\. <a href="https:\/\/t\.me\/LilyLesik/);
    const en = await html(programEn, '/en/programs/glutes/', { slug: 'glutes' });
    expect(en).toContain('My card is declined. What do I do?');
  });

  it('программа «Скоро» предлагает бесплатный урок, пока ждёшь (E3)', async () => {
    setCatalogForTests(real());
    const ru = await html(programRu, '/programs/postpartum/', { slug: 'postpartum' });
    // урок назван и сказано, сколько он длится (роль E3: «что это за урок, не сказано»)
    expect(ru).toContain('<p class="prg-note prg-soon-free">А пока посмотри <a href="/free/">бесплатный урок Лили</a>: «Диастаз: 3 причины», 1 мин.</p>');
    const en = await html(programEn, '/en/programs/postpartum/', { slug: 'postpartum' });
    expect(en).toContain('<p class="prg-note prg-soon-free">Meanwhile, watch <a href="/en/free/">Lily’s free lesson</a>: “Diastasis: 3 causes”, 1 min.</p>');
    // у программы в продаже этой строки нет
    expect(await html(programRu, '/programs/glutes/', { slug: 'glutes' })).not.toContain('prg-soon-free');
  });
});

describe('английская версия говорит о языке видео там, где решают (E1, E5)', () => {
  it('список программ', async () => {
    setCatalogForTests(real());
    expect(await html(programsEn, '/en/programs/')).toContain('The videos are in Russian with English subtitles.');
  });

  it('страница подарка: язык видео и ссылка на страницу программы с превью', async () => {
    setCatalogForTests(real());
    const en = await html(giftEn, '/en/gift/');
    expect(en).toContain('<span class="gift-program-term">In Russian with English subtitles</span>');
    expect(en).toContain('<a class="gift-program-link" href="/en/programs/glutes/">About the program</a>');
    const ru = await html(giftRu, '/gift/');
    expect(ru).toContain('<a class="gift-program-link" href="/programs/glutes/">О программе</a>');
    expect(ru).not.toContain('субтитр');
  });
});

describe('бесплатная тренировка на виду у тёплой аудитории (D1, D5)', () => {
  it('страница для шапки Instagram ведёт и на бесплатную тренировку', () => {
    expect(plain(linksRu)).toContain('<a class="links-btn" href="/free/glutes/" data-utm>Бесплатная тренировка: 5 минут</a>');
    expect(plain(linksEn)).toContain('<a class="links-btn" href="/en/free/glutes/" data-utm>Free workout: 5 minutes</a>');
  });

  it('под рецептом рядом с программами стоит бесплатная тренировка', async () => {
    setCatalogForTests(real());
    const slug = recipeOrder()[0].slug;
    expect(await html(recipeRu, `/recipes/${slug}/`, { slug })).toContain('<a class="cab-secondary" href="/free/glutes/">Бесплатная тренировка: 5 мин</a>');
    expect(await html(recipeEn, `/en/recipes/${slug}/`, { slug })).toContain('<a class="cab-secondary" href="/en/free/glutes/">Free workout: 5 min</a>');
  });

  it('страница тренировки говорит, откуда она: из первой тренировки программы (B5, D1)', () => {
    expect(plain(trialRu)).toContain('Эта тренировка собрана из первой тренировки программы «Круглые ягодицы»');
    expect(plain(trialEn)).toContain('This workout is cut from the first workout of the Round glutes program');
    setCatalogForTests(real());
    expect(catalogFacts()).toMatch(/Бесплатная проба программы: «Тренировка для ягодиц»[^\n]*собрана из тренировки 1 программы/);
  });
});

describe('формы бесплатных видео называют частоту писем (A1, B1, B4, E2, F3)', () => {
  it('под формой: первые две недели через день, потом раз в неделю', () => {
    for (const page of [freeRu, trialRu]) {
      expect(plain(page)).toContain('Будем присылать письма от Лили: первые две недели через день, потом раз в неделю. Отписаться можно в любом письме или в кабинете.');
    }
    for (const page of [freeEn, trialEn]) {
      expect(plain(page)).toContain("We'll also send you emails from Lily: every other day for the first two weeks, then once a week. You can unsubscribe in any email or in your account.");
    }
  });
});

describe('главная не обещает того, чего сейчас нет (D3, E3, E4)', () => {
  it('оплата из России: «подскажет, как оплатить», как на странице программы', () => {
    expect(plain(homeRu)).toContain('</a>, она подскажет, как оплатить, и откроет доступ.</p>');
    expect(plain(homeRu)).not.toContain('она откроет доступ вручную');
    expect(plain(homeEn)).toContain('</a> and she will tell you how to pay and open access for you.</p>');
  });

  it('программа после родов закрыта для покупки: FAQ главной говорит об этом и ведёт на её страницу', () => {
    const paused = real().categories.find((c) => c.slug === 'postpartum')?.salesPaused === true;
    const ru = plain(homeRu);
    const en = plain(homeEn);
    // Пока продажа закрыта (salesPaused в каталоге), строка обязана стоять; вернули продажу: её нужно убрать
    expect(ru.includes('Сейчас она закрыта для покупки и скоро откроется: <a href="/programs/postpartum/#wait">оставь почту</a>, пришлём письмо о старте.')).toBe(paused);
    expect(en.includes('It is closed for purchase right now and opens soon: <a href="/en/programs/postpartum/#wait">leave your email</a> and we will write when it opens.')).toBe(paused);
  });
});

describe('письма первой недели', () => {
  it('письмо с рецептом несёт состав и не повторяет цену программы (B4, E2, F3)', () => {
    setCatalogForTests(real());
    const first = recipeOrder()[0];
    const ru = letter('lead-recipe', 'ru');
    expect(ru).toContain(`Понадобится: ${first.ingredients[0].items.ru[0]}`);
    expect(ru).toContain('Шаги приготовления на сайте.');
    expect(ru).not.toContain('€');
    // с четвёртого круга фраза о программе стоит строкой со ссылкой (tests/synthetic-test-5.test.ts)
    expect(ru).toContain('А если хочешь заниматься с Лилей дома, загляни в программу «Круглые ягодицы»: https://lily.coach/programs/glutes/');
    const en = letter('lead-recipe', 'en');
    expect(en).toContain(`You will need: ${first.ingredients[0].items.en[0]}`);
    expect(en).not.toContain('€');
  });

  it('письмо с вопросами предупреждает тех, кто после родов (E4)', () => {
    setCatalogForTests(real());
    // строка стоит в ответе на вопрос о новичке (вопросов в письме по-прежнему три) и говорит то же, что страница программы
    expect(letter('lead-faq', 'ru')).toContain('чёткими инструкциями. После родов и кесарева начинай, когда врач разрешил нагрузку; при диастазе сначала напиши Лиле.');
    expect(letter('lead-faq', 'en')).toContain('clear instructions. After giving birth or a C-section, start once your doctor has cleared you for exercise; with diastasis, message Lily first.');
    expect(letter('lead-faq', 'ru')).not.toMatch(/\n\nПосле родов/);
  });

  it('письмо с историей Лили возвращает к бесплатному видео ту, кто его не открыла (B3)', () => {
    setCatalogForTests(real());
    for (const id of ['lead-2', 'lead-2-workout'] as const) {
      const r = rendered(id, 'ru');
      expect(plain(r.text)).toMatch(/Бесплатное видео по-прежнему ждёт тебя в кабинете: https:\/\/lily\.coach\/account\/\?utm_source=email&utm_medium=chain&utm_campaign=lead-2(-workout)?\n/);
      expect(plain(r.html)).toMatch(/Бесплатное видео по-прежнему ждёт тебя в кабинете: <a [^>]*href="https:\/\/lily\.coach\/account\/[^"]*"[^>]*>открыть<\/a>/);
    }
    expect(letter('lead-2', 'en')).toContain('Your free video is still waiting in your account: https://lily.coach/en/account/');
    // статья в письме для пришедших за уроком: её могли уже читать
    expect(letter('lead-2', 'ru')).toContain('Если ещё не читала:');
  });
});

describe('страница отписки и помощник', () => {
  it('страница отписки объясняет письмо той, кто почту не оставляла (C5)', () => {
    expect(STRINGS.ru.unsubNotYou).toBe('Не оставляла эту почту на lily.coach? Значит, её ввели по ошибке: нажми «Отписаться», и писем больше не будет.');
    expect(STRINGS.en.unsubNotYou).toBe('Did not leave this email on lily.coach? Someone entered it by mistake: press “Unsubscribe” and the emails will stop.');
  });

  it('помощник: после родов сначала врач и Лиля, у программы «Скоро» есть форма, срок ответа как в оферте (E3, E4, D3)', () => {
    setCatalogForTests(real());
    expect(SITE_FACTS).toContain('«Круглые ягодицы» не восстановительная программа');
    expect(SITE_FACTS).toContain('начни ответ с того, что нужно разрешение врача');
    expect(SITE_FACTS).toContain('По оферте на обращения отвечают в течение трёх рабочих дней');
    expect(catalogFacts()).toContain('форма «Сообщить о старте»');
  });
});
