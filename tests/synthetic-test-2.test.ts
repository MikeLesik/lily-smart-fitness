// Правки по итогам синтетического теста 25.12.2026 (30 ролей, шесть групп: реклама и страница программы, бесплатная
// тренировка и письма, брошенная оплата и срок цены, тёплая аудитория, английская версия и мамы после родов,
// покупательница и правовые тексты). Здесь то, что проверяется на сервере: тексты писем и то, что знает помощник.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { onRequest as programRu } from '../functions/programs/[slug]';
import { onRequest as programEn } from '../functions/en/programs/[slug]';
import { onRequest as giftRu } from '../functions/gift/index';
import { onRequest as giftEn } from '../functions/en/gift/index';
import realCatalog from '../content/catalog.json';
import loginRu from '../src/login/index.html?raw';
import loginEn from '../src/en/login/index.html?raw';
import loginJs from '../src/js/login.js?raw';
import freeRu from '../src/free/index.html?raw';
import freeEn from '../src/en/free/index.html?raw';
import trialRu from '../src/free/glutes/index.html?raw';
import trialEn from '../src/en/free/glutes/index.html?raw';
import { catalog, setCatalogForTests, type Catalog } from '../server/catalog';
import { catalogFacts, SITE_FACTS } from '../server/chat-facts';
import { renderLetter, sampleVars } from '../server/email-chains';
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

describe('письма о брошенной оплате', () => {
  // Михаил 25.12.2026 о письме-образце: «оно читается как будто пишет основательница и в конце отправлено с айфон.
  // в этом сок этого письма и именно на это я просил сделать акцент».
  it('личное письмо написано голосом Лили и кончается подписью «Отправлено с iPhone»', () => {
    setCatalogForTests(real());
    const ru = letter('checkout-1', 'ru');
    expect(ru).toContain('Это Лиля. Увидела, что ты дошла до оплаты программы «Круглые ягодицы»');
    expect(ru).toContain('решила написать сама');
    expect(ru).toContain('https://t.me/LilyLesik');
    // подпись и строка телефона идут в конце письма, после ссылки, перед мелкой «Отписаться»
    expect(ru).toMatch(/Хорошо, возвращаюсь > \S+\n\nЛиля\n\nОтправлено с iPhone\n\n\nОтписаться: /);
    const html = plain(rendered('checkout-1', 'ru').html);
    expect(html).toMatch(/>Лиля<\/p><p[^>]*>Отправлено с iPhone<\/p>/);
    // письмо по-прежнему простое: без знака, таблиц, кнопки и своих цветов
    expect(html).not.toMatch(/<img|<table|#C4A265|#F5F0EB|Cormorant/);

    const en = letter('checkout-1', 'en');
    expect(en).toContain('It’s Lily. I noticed you made it all the way to checkout');
    expect(en).toMatch(/\n\nLily\n\nSent from my iPhone\n\n\nUnsubscribe: /);
  });

  it('остальные письма строки про iPhone не получают', () => {
    setCatalogForTests(real());
    for (const id of ['checkout-2', 'lead-3', 'price-rise'] as const) expect(letter(id, 'ru')).not.toContain('iPhone');
  });

  it('второе письмо подсказывает другую карту и кошелёк, а не только перевод из России', () => {
    setCatalogForTests(real());
    expect(letter('checkout-2', 'ru')).toContain('попробуй другую карту, Apple Pay или Google Pay');
    expect(letter('checkout-2', 'en')).toContain('try another card, Apple Pay or Google Pay');
    // «откроет доступ вручную» без слова об оплате читалось как бесплатный доступ
    expect(letter('checkout-2', 'ru')).toContain('она подскажет, как оплатить переводом, и откроет доступ');
    expect(letter('lead-faq', 'ru')).toContain('она подскажет, как оплатить переводом, и откроет доступ');
  });
});

describe('письмо о программе (lead-3)', () => {
  it('не говорит «после урока»: его получают и те, кто пришёл за тренировкой', () => {
    setCatalogForTests(real());
    expect(letter('lead-3', 'ru')).not.toContain('после урока');
    expect(letter('lead-3', 'ru')).toContain('Если захочется заниматься дальше');
    expect(letter('lead-3', 'en')).not.toContain('after the lesson');
  });

  it('открыты все тренировки: «В программе 8 тренировок.» без «сейчас открыто 8»; открыты не все: счёт открытых остаётся', () => {
    setCatalogForTests(real());
    expect(letter('lead-3', 'ru')).toContain('В программе 8 тренировок. Одна тренировка занимает');
    expect(letter('lead-3', 'ru')).not.toContain('сейчас открыто');
    expect(letter('lead-3', 'en')).toMatch(/It has 8 workouts\. One workout takes/);

    const partial = real();
    const slot = partial.categories.find((c) => c.slug === 'glutes')!.videos.find((v) => v.id === 'glutes-08')!;
    Object.assign(slot, { providerVideoId: null, durationSec: null });
    setCatalogForTests(partial);
    expect(letter('lead-3', 'ru')).toContain('В программе 8 тренировок, сейчас открыто 7. Одна тренировка занимает');
  });
});

describe('письмо о конце доступа', () => {
  it('называет цену повторной покупки на день письма', () => {
    setCatalogForTests(real());
    expect(letter('access-ending', 'ru')).toMatch(/После срока программу можно купить снова в кабинете: €\d+[^\n]*, доступ 2 месяца\./);
    expect(letter('access-ending', 'en')).toMatch(/you can buy the program again in your account: €\d+[^\n]*, 2 months of access\./);
  });
});

describe('помощник знает о письмах, о зачёркнутой цене и о бесплатной тренировке', () => {
  it('письма: когда приходят и два способа их отключить; на письмо можно ответить, быстрее в Telegram', () => {
    expect(SITE_FACTS).toContain('первые две недели письмо через день (всего семь), дальше раз в неделю рецепт');
    expect(SITE_FACTS).toContain('ссылка «Отписаться» внизу каждого письма');
    expect(SITE_FACTS).toContain('галочка «Письма от Лили» в профиле кабинета');
    // с 26.12.2026 письма на hello@lily.coach пересылаются (Cloudflare Email Routing): ответ на письмо сайта доходит
    expect(SITE_FACTS).toContain('На письмо сайта можно ответить обычным ответом: он дойдёт');
    expect(SITE_FACTS).toContain('Быстрее всего Лиля отвечает в Telegram');
    expect(SITE_FACTS).not.toContain('никто не читает');
    // письмо-напоминание о начатой оплате: откуда оно и что почту ввели в окне покупки
    expect(SITE_FACTS).toContain('письмо-напоминание о начатой оплате');
    // на вопрос «кто видит мои вопросы» помощник отвечал «это описано в политике», а там о нём ничего нет
    expect(SITE_FACTS).toContain('В политике обработки данных о помощнике ничего не сказано: не ссылайся на неё');
    expect(SITE_FACTS).toContain('По-английски её имя пишется Lily');
  });

  it('зачёркнутая цена это цена после срока, дороже программа раньше не стоила', () => {
    setCatalogForTests(realWithRise());
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(BEFORE_RISE);
    const facts = catalogFacts();
    expect(facts).toContain('Цена: €69 до 10 января включительно, с 11 января €89');
    expect(facts).toContain('Зачёркнутая на сайте €89 это цена, которая будет с 11 января: дороже €69 программа раньше не стоила');
  });

  it('бесплатная тренировка программы: помощник знает, что она из программы и где её взять', () => {
    setCatalogForTests(real());
    expect(catalogFacts()).toMatch(/Бесплатная проба программы: «Тренировка для ягодиц»[^\n]*собрана из тренировки 1 программы[^\n]*https:\/\/lily\.coach\/free\/glutes\//);
  });
});

describe('вход и формы бесплатных видео', () => {
  it('страница входа зовёт не только покупательниц: почту могли оставить ради бесплатного видео', () => {
    for (const src of [loginRu, loginJs]) {
      expect(plain(src)).toContain('Введи email, который оставляла на сайте: при покупке или ради бесплатного видео.');
      expect(plain(src)).not.toContain('Введи email, который указывала при покупке.');
    }
    for (const src of [loginEn, loginJs]) {
      expect(plain(src)).toContain('Enter the email you left on the site: at checkout or for a free video.');
    }
  });

  it('под формой сказано, что отписаться можно ссылкой в любом письме, а не только в кабинете', () => {
    for (const src of [freeRu, trialRu]) {
      expect(plain(src)).toContain('Отписаться можно в любом письме или в кабинете.');
    }
    for (const src of [freeEn, trialEn]) {
      expect(plain(src)).toContain('You can unsubscribe in any email or in your account');
    }
  });
});

describe('страница программы, подарок и отписка', () => {
  const env404 = { ASSETS: { fetch: async () => new Response('<html></html>', { status: 404 }) } } as never;
  const html = async (handler: (ctx: never) => Response | Promise<Response>, path: string, params: Record<string, string> = {}) =>
    plain(await (await call(handler as never, { path, params, env: env404 })).text());

  it('FAQ программы отвечает новичку и про время: пришедшая с рекламы главную не видит', async () => {
    setCatalogForTests(real());
    const ru = await html(programRu as never, '/programs/glutes/', { slug: 'glutes' });
    expect(ru).toContain('Подойдёт ли новичку?');
    expect(ru).toContain('подойдут даже тем, кто никогда не брал в руки гантели');
    expect(ru).toContain('Сколько времени нужно?');
    expect(ru).toContain('Достаточно трёх раз в неделю');
    const en = await html(programEn as never, '/en/programs/glutes/', { slug: 'glutes' });
    expect(en).toContain('Is it suitable for beginners?');
    expect(en).toContain('Three times a week is enough');
  });

  it('инвентарь программы называет стул и слайдер: они нужны в части тренировок', () => {
    const glutes = real().categories.find((c) => c.slug === 'glutes')!;
    expect(glutes.equipment?.ru).toContain('стул');
    expect(glutes.equipment?.ru).toContain('слайдер (подойдут носки');
    expect(glutes.equipment?.en).toContain('chair');
    expect(glutes.equipment?.en).toContain('slider');
  });

  it('английская страница программы говорит о языке видео уже на первом экране', async () => {
    setCatalogForTests(real());
    const en = await html(programEn as never, '/en/programs/glutes/', { slug: 'glutes' });
    const hero = en.match(/<section class="prg-hero[^"]*".*?<\/section>/s)![0];
    expect(hero).toContain('<p class="prg-hero-lang">In Russian with English subtitles</p>');
    const ru = await html(programRu as never, '/programs/glutes/', { slug: 'glutes' });
    expect(ru).not.toContain('prg-hero-lang');
  });

  it('страница подарка пишет срок цены у программы, после срока строки нет', async () => {
    setCatalogForTests(realWithRise());
    vi.useFakeTimers({ toFake: ['Date'] });
    try {
      vi.setSystemTime(new Date('2026-12-26T10:00:00Z'));
      expect(await html(giftRu as never, '/gift/')).toContain('<span class="gift-program-term">до 10 января, потом €89</span>');
      expect(await html(giftEn as never, '/en/gift/')).toContain('<span class="gift-program-term">until 10 January, then €89</span>');
      vi.setSystemTime(new Date('2027-01-11T10:00:00Z'));
      expect(await html(giftRu as never, '/gift/')).not.toContain('gift-program-term');
    } finally {
      vi.useRealTimers();
    }
  });

  it('страница отписки говорит, какие письма перестанут приходить и как их вернуть', () => {
    expect(STRINGS.ru.unsubText).toContain('и письма о твоей программе');
    expect(STRINGS.ru.unsubText).toContain('Вернуть письма можно галочкой в профиле кабинета');
    expect(STRINGS.en.unsubText).toContain('emails about your program');
    expect(STRINGS.en.unsubText).toContain('the checkbox in your account profile');
  });
});
