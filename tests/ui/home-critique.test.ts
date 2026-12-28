// Правки главной по разбору 28.12.2026 (глазами мамы после родов): выход на бесплатный урок из «Тебе сюда»,
// «сообщить о старте» ведёт к форме, порядок вопросов, первый экран на узком телефоне, мелочи вёрстки.
import { describe, expect, it } from 'vitest';
import { read } from './harness';

const RU = read('src/index.html');
const EN = read('src/en/index.html');
const rule = (css: string, selector: string) =>
  css.match(new RegExp(`(?:^|\\n)${selector.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')} \\{([^}]*)\\}`))?.[1] ?? '';
const block = (html: string, id: string) => html.match(new RegExp(`<section id="${id}"[\\s\\S]*?</section>`))?.[0] ?? '';
const plain = (html: string) => html.replace(/<[^>]+>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim();

describe('«Тебе сюда, если»: у мамы после родов есть честный выход', () => {
  it('RU: под списком две ссылки: к программам и на бесплатный урок', () => {
    const links = Array.from(block(RU, 'for-you').matchAll(/<a href="([^"]+)" class="text-link line-list-link[^"]*">([\s\S]*?)<\/a>/g)).map((m) => [m[1], plain(m[2])]);
    expect(links).toEqual([
      ['#programs', 'Выбрать программу →'],
      ['/free/', 'После родов: бесплатный урок →'],
    ]);
  });

  it('EN: то же по-английски, ссылка на английский урок', () => {
    const links = Array.from(block(EN, 'for-you').matchAll(/<a href="([^"]+)" class="text-link line-list-link[^"]*">([\s\S]*?)<\/a>/g)).map((m) => [m[1], plain(m[2])]);
    expect(links).toEqual([
      ['#programs', 'Choose a program →'],
      ['/en/free/', 'After giving birth: a free lesson →'],
    ]);
  });
});

describe('карточка «Скоро»: «сообщить о старте» ведёт к форме, а не на верх страницы', () => {
  it('ссылка лежит над накладкой карточки, как кнопка «Купить»', () => {
    const css = read('src/css/workouts.css');
    expect(rule(css, '.program-card-link::after')).toMatch(/z-index: 1/);
    expect(rule(css, '.program-card-wait')).toMatch(/position: relative/);
    expect(rule(css, '.program-card-wait')).toMatch(/z-index: 2/);
  });
});

describe('частые вопросы: сначала то, по чему решают', () => {
  const questions = (html: string) =>
    Array.from(block(html, 'faq').matchAll(/<button class="faq-question"[^>]*aria-controls="(faq-answer-\d)">\s*<span>([^<]+)<\/span>/g)).map((m) => m[2]);

  it('RU: после родов, новичку, время, инвентарь, потом оплата, в конце сопровождение', () => {
    expect(questions(RU)).toEqual([
      'Можно ли заниматься после родов, кесарева или при диастазе?',
      'Подойдёт ли новичку?',
      'Сколько времени нужно?',
      'Нужен ли инвентарь?',
      'Как открыть программу после оплаты?',
      'Как оплатить из России?',
      'Как проходит сопровождение: онлайн или офлайн?',
      'Сколько длится сопровождение и когда будет результат?',
    ]);
  });

  it('EN: тот же порядок', () => {
    expect(questions(EN)).toEqual([
      'Can I train after giving birth, a C-section or with diastasis?',
      'Is it suitable for beginners?',
      'How much time do I need?',
      'Do I need equipment?',
      'How do I open a program after paying?',
      'Can I pay with a Russian card?',
      'How does coaching work: online or in person?',
      'How long is coaching and when will I see results?',
    ]);
  });

  it('каждый вопрос по-прежнему открывает свой ответ', () => {
    for (const html of [RU, EN]) {
      const faq = block(html, 'faq');
      const controls = Array.from(faq.matchAll(/aria-controls="(faq-answer-\d)"/g)).map((m) => m[1]);
      const answers = Array.from(faq.matchAll(/<div class="faq-answer" id="(faq-answer-\d)"/g)).map((m) => m[1]);
      expect(controls).toEqual(answers);
      expect(new Set(answers).size).toBe(8);
    }
  });
});

describe('первый экран на телефоне', () => {
  const hero = read('src/css/hero.css');

  it('ссылка «Бесплатная тренировка» стоит от левого края: кнопка чата в углу её не закрывает', () => {
    expect(hero).toMatch(/@media \(max-width: 767\.98px\) \{\s*\.hero--home \.hero-link \{[^}]*align-self: flex-start/);
  });

  it('надзаголовок переносится после точки: «тренер» не остаётся один на второй строке', () => {
    expect(RU).toMatch(/<p class="hero-eyebrow[^"]*">Нутрициолог · персональный&nbsp;тренер<\/p>/);
    expect(EN).toMatch(/<p class="hero-eyebrow[^"]*">Nutritionist · personal&nbsp;trainer<\/p>/);
  });

  it('на телефоне подзаголовок идёт полным белым: на светлом окне в кадре он читается; на десктопе как был', () => {
    expect(hero).toMatch(/@media \(max-width: 767\.98px\) \{[\s\S]*?\.hero--home \.hero-subtitle \{\s*color: var\(--white\);/);
    expect(rule(hero, '.hero--home .hero-subtitle')).not.toMatch(/color:/);
  });
});

describe('программы ещё грузятся', () => {
  it('на медленной связи вместо пустого прямоугольника строка «Загружаем программы…»', () => {
    expect(RU).toMatch(/<div class="programs-list horizontal-scroll" data-programs data-locale="ru" data-loading="Загружаем программы…"/);
    expect(EN).toMatch(/<div class="programs-list horizontal-scroll" data-programs data-locale="en" data-loading="Loading programs…"/);
    const css = read('src/css/workouts.css');
    expect(rule(css, '.programs-list:empty::before')).toMatch(/content: attr\(data-loading\)/);
    // при обычной загрузке строка не мелькает: появляется, только если ждать дольше секунды
    expect(rule(css, '.programs-list:empty::before')).toMatch(/animation: programs-wait [\d.]+s 1s both/);
  });
});

describe('мелочи вёрстки', () => {
  it('строка об авторских правах в подвале не мельче прописных надписей сайта', () => {
    const css = read('src/css/components.css');
    expect(css).toMatch(/\.footer-disclaimer,\s*\.footer-copyright \{[^}]*font-size: var\(--text-caps\)/);
  });

  it('вопрос в две строки набран не теснее 1,3', () => {
    expect(rule(read('src/css/components.css'), '.faq-question')).toMatch(/line-height: 1\.3;/);
  });

  it('последнее слово строки не остаётся одно: связано неразрывным пробелом', () => {
    expect(RU).toContain('хочется&nbsp;регулярно');
    expect(RU).toContain('пару&nbsp;недель');
    expect(RU).toContain('твоём&nbsp;кабинете.');
  });
});
