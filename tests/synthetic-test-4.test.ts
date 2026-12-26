// Третий круг правок по синтетическому тесту (26.12.2026, повтор на тех же 30 ролях после второго круга).
// Каждая проверка закрывает место, где роль остановилась или запнулась во втором прогоне; роль названа в скобках.
import { afterEach, describe, expect, it } from 'vitest';
import { onRequest as giftRu } from '../functions/gift/index';
import { onRequest as giftEn } from '../functions/en/gift/index';
import realCatalog from '../content/catalog.json';
import { catalog, setCatalogForTests, type Catalog } from '../server/catalog';
import { catalogFacts, SITE_FACTS } from '../server/chat-facts';
import { renderLetter, sampleVars } from '../server/email-chains';
import { call } from './helpers';

const fixture: Catalog = structuredClone(catalog);
afterEach(() => setCatalogForTests(fixture));

const real = () => structuredClone(realCatalog) as unknown as Catalog;
const plain = (s: string) => s.replace(/\u00a0/g, ' ').replace(/&nbsp;/g, ' ');
const letter = (id: Parameters<typeof sampleVars>[0], lang: 'ru' | 'en') =>
  plain(renderLetter(id, lang, sampleVars(id, lang), 'https://lily.coach', 'https://lily.coach/unsubscribe/?u=x&t=y').text);

const env404 = { ASSETS: { fetch: async () => new Response('<html></html>', { status: 404 }) } } as never;
const html = async (handler: unknown, path: string) => plain(await (await call(handler as never, { path, env: env404 })).text());

describe('письма: меньше повторов и прямые ответы', () => {
  it('письмо через сутки после брошенной оплаты говорит, что деньги не списаны (роли C2, E2: «started paying» читалось как списание)', () => {
    setCatalogForTests(real());
    expect(letter('checkout-2', 'ru')).toContain('Недавно ты начала оплату программы «Круглые ягодицы», но не закончила: деньги не списаны.');
    expect(letter('checkout-2', 'en')).toContain('You started checking out “Round glutes” but did not finish, so nothing was charged.');
    expect(letter('checkout-2', 'en')).not.toContain('started paying');
  });

  it('письмо с отзывом Виктории не повторяет счёт тренировок и минуты из писем о программе (роли B4, B5)', () => {
    setCatalogForTests(real());
    const ru = letter('lead-review', 'ru');
    expect(ru).toContain('Тренировки программы «Круглые ягодицы» тоже домашние. Превью можно посмотреть бесплатно.');
    expect(ru).not.toContain('8 тренировок');
    expect(ru).not.toMatch(/\d+–\d+ мин/);
    const en = letter('lead-review', 'en');
    expect(en).toContain('The “Round glutes” program is home workouts too. You can watch the preview for free.');
    expect(en).not.toMatch(/\d+–\d+ min/);
  });

  it('письмо о конце доступа говорит, что отметки о пройденном сохранятся (роль F2)', () => {
    setCatalogForTests(real());
    expect(letter('access-ending', 'ru')).toContain('Отметки о пройденных тренировках сохранятся.');
    expect(letter('access-ending', 'en')).toContain('Your progress marks will stay.');
  });
});

describe('подарок: когда приходит код (роль D2)', () => {
  it('в первом абзаце страницы сказано, что сертификат приходит сразу после оплаты', async () => {
    setCatalogForTests(real());
    expect(await html(giftRu, '/gift/')).toContain('сертификат с кодом приходит тебе на почту сразу после оплаты');
    expect(await html(giftEn, '/en/gift/')).toContain('get a certificate with a code by email right after payment');
  });
});

describe('помощник: факты, которых не хватило ролям', () => {
  it('время с разминкой названо числами: на «хватит ли 20 минут» не отвечает «чуть больше» (роль A2)', () => {
    setCatalogForTests(real());
    // длительность в фактах стоит с неразрывным пробелом
    const facts = plain(catalogFacts());
    expect(facts).toMatch(/С разминкой \(5,5 мин\) одна тренировка занимает от 2\d до 3\d мин/);
    expect(SITE_FACTS).toContain('не пиши «чуть больше»');
  });

  it('превью без слов и без субтитров: субтитры советует смотреть в бесплатной тренировке (роль E1)', () => {
    expect(SITE_FACTS).toContain('Превью тренировок идут под музыку, без слов: субтитров в них нет');
    expect(SITE_FACTS).toContain('Не советуй проверять субтитры по превью');
  });

  it('отметки о пройденном не пропадают после конца доступа (роль F2)', () => {
    expect(SITE_FACTS).toContain('Отметки о пройденных тренировках не пропадают, когда доступ кончается');
  });

  it('у кого нет Telegram, тот пишет на почту; удалить свои данные можно по запросу (роли C2, C5)', () => {
    expect(SITE_FACTS).toContain('Если у человека нет Telegram, можно написать на hello@lily.coach');
    expect(SITE_FACTS).toContain('удалить или исправить свои данные можно по запросу');
  });
});
