// Тексты главной после синтетического теста 04.12.2026: цифры и инвентарь не спорят со страницей программы,
// английская версия говорит по-английски и называет язык видео.
import { describe, expect, it } from 'vitest';
import { read } from './harness';

const plain = (html: string) => html.replace(/&nbsp;/g, ' ');

describe('главная: цифры не спорят со страницей программы', () => {
  it('RU: в заголовке 25 минут, в FAQ время с разминкой и тот же инвентарь, что у программы', () => {
    const ru = plain(read('src/index.html'));
    // 31.12.2026: на первом экране видео из зала, поэтому «без зала» из заголовка убрано (Михаил выбрал вариант «без диет»)
    // В тот же вечер Михаил: «мы опять пишем дома… Давай без дома!». На экране и в подписи для соцсетей слова «дома» нет;
    // заголовок вкладки (его видит поиск, видео там нет) остался с «дома»: по этому слову программы ищут.
    expect(ru).toContain('<title>Lily · 25 минут дома: сильное тело без диет</title>');
    expect(ru).toContain('<meta property="og:title" content="25 минут: сильное тело без диет">');
    expect(ru).toContain('id="hero-title">25 минут: сильное тело без диет</h1>');
    expect(ru).not.toContain('без зала и диет');
    expect(ru).not.toContain('20 минут в день');
    expect(ru).toContain('Около 25 минут на тренировку плюс короткая разминка. Достаточно трёх раз в неделю.');
    expect(ru).toContain('Коврик, резинка и гантель: вместо гантели подойдёт бутылка воды.');
    // страница программы и письма называют ещё стул и слайдер: FAQ главной говорит то же
    expect(ru).toContain('В части тренировок ещё стул и слайдер (подойдут носки на гладком полу).');
    expect(ru).not.toContain('пара гантелей');
  });

  it('EN: то же по-английски', () => {
    const en = plain(read('src/en/index.html'));
    expect(en).toContain('<title>Lily · 25 minutes at home: a strong body without diets</title>');
    expect(en).toContain('<meta property="og:title" content="25 minutes: a strong body without diets">');
    expect(en).toContain('id="hero-title">25 minutes: a strong body without diets</h1>');
    expect(en).not.toContain('without a gym or diets');
    expect(en).not.toContain('20 minutes a day');
    expect(en).toContain('About 25 minutes per workout plus a short warm-up.');
    expect(en).toContain('A mat, a resistance band and a dumbbell');
    expect(en).toContain('Some workouts also use a chair and a slider (socks on a smooth floor work).');
  });
});

describe('главная: заголовок первого экрана переносится по смыслу', () => {
  // Заголовок выравнивается по строкам (text-wrap: balance). Без неразрывных пробелов он рвался «25 минут / дома: сильное / тело без диет».
  // Склеенные пары дают три строки по смыслу на 360, 390, 768 и 1280 px: «25 минут: / сильное тело / без диет».
  it('RU', () => {
    expect(read('src/index.html')).toContain('id="hero-title">25&nbsp;минут: сильное&nbsp;тело без&nbsp;диет</h1>');
  });

  it('EN', () => {
    expect(read('src/en/index.html')).toContain('id="hero-title">25&nbsp;minutes: a&nbsp;strong&nbsp;body without&nbsp;diets</h1>');
  });
});

describe('английская главная', () => {
  it('кнопки Telegram открывают чат с английским текстом', () => {
    const en = read('src/en/index.html');
    const texts = [...en.matchAll(/https:\/\/t\.me\/LilyLesik\?text=([^"]+)/g)].map((m) => decodeURIComponent(m[1]));
    expect(texts.length).toBeGreaterThanOrEqual(9);
    for (const t of texts) expect(t, t).not.toMatch(/[а-яё]/i);
  });

  it('под программами сказано, что видео на русском с английскими субтитрами', () => {
    expect(plain(read('src/en/index.html'))).toContain('The videos are in Russian with English subtitles.');
  });
});

// «Обо мне» на главной (05.12.2026, просьба Михаила): портрет в шляпе и рядом вторым фото корт.
// Телефон берёт кадры 480, с 768 px кадры 720; у каждого фото есть webp.
describe('главная: два фото в «Обо мне»', () => {
  for (const [file, prefix] of [
    ['src/index.html', ''],
    ['src/en/index.html', '../'],
  ] as const) {
    it(file, () => {
      const html = read(file);
      const start = html.indexOf('<div class="about-photos reveal">');
      expect(start).toBeGreaterThan(-1);
      const block = html.slice(start, html.indexOf('</div>', start));
      expect(block.match(/<picture class="about-photo/g)).toHaveLength(2);
      for (const name of ['lily-about', 'lily-about-480', 'lily-court', 'lily-court-480']) {
        const v = name.startsWith('lily-about') ? 4 : 1;
        expect(block).toContain(`${prefix}assets/images/${name}.jpg?v=${v}`);
        expect(block).toContain(`${prefix}assets/images/${name}.webp?v=${v}`);
      }
      expect(block.indexOf('lily-about')).toBeLessThan(block.indexOf('lily-court'));
    });
  }
});

// 05.12.2026, решение Михаила: в «Обо мне» приветствие ушло в надзаголовок, заголовок про её путь; «Рецепты» в меню
describe('главная: заголовок «Обо мне» и «Рецепты» в меню', () => {
  it('RU', () => {
    const ru = read('src/index.html');
    expect(ru).toContain('<p class="section-eyebrow">Привет, я&nbsp;Лиля</p>');
    expect(ru).toContain('<h2 class="section-title">Я&nbsp;сама прошла путь от&nbsp;боли до&nbsp;сильного тела</h2>');
    expect(ru).toContain('<a href="/recipes/" class="nav-link">Рецепты</a>');
    expect(ru).toContain('<a href="/recipes/" class="mobile-nav-link">Рецепты</a>');
    // «Статьи» (05.12.2026, Михаил не нашёл раздел ни в меню, ни в шапке): только по-русски
    expect(ru).toContain('<a href="/articles/" class="nav-link">Статьи</a>');
    expect(ru).toContain('<a href="/articles/" class="mobile-nav-link">Статьи</a>');
    // «Подарить программу» (05.12.2026, Михаил не нашёл подарок на сайте): меню телефона и строка под лентой программ
    expect(ru).toContain('<a href="/gift/" class="mobile-nav-link">Подарить программу</a>');
    expect(ru).toContain('<a href="/gift/" class="text-link programs-gift">Подарить программу</a>');
  });

  it('EN', () => {
    const en = read('src/en/index.html');
    expect(en).toContain("<p class=\"section-eyebrow\">Hi, I'm&nbsp;Lily</p>");
    expect(en).toContain('<h2 class="section-title">I went from pain to&nbsp;a&nbsp;strong body myself</h2>');
    expect(en).toContain('<a href="/en/recipes/" class="nav-link">Recipes</a>');
    expect(en).toContain('<a href="/en/recipes/" class="mobile-nav-link">Recipes</a>');
    expect(en).not.toContain('/articles/');
    expect(en).toContain('<a href="/en/gift/" class="mobile-nav-link">Gift a program</a>');
    expect(en).toContain('<a href="/en/gift/" class="text-link programs-gift">Gift a program</a>');
  });
});

// 26.12.2026: цена живёт только в каталоге. В описании для поиска и в превью ссылки она была вписана текстом
// («от €69»), а 11 января 2027 цена меняется: в выдаче и в мессенджерах осталась бы старая.
describe('главная: описание для поиска и соцсетей', () => {
  const meta = (html: string, attr: string) => html.match(new RegExp(`<meta ${attr} content="([^"]*)"`))?.[1] ?? '';

  it('в description и og:description нет цены, длина description от 25 до 160 знаков', () => {
    for (const file of ['src/index.html', 'src/en/index.html']) {
      const html = read(file);
      const description = meta(html, 'name="description"');
      const og = meta(html, 'property="og:description"');
      expect(description.length, file).toBeGreaterThanOrEqual(25);
      expect(description.length, file).toBeLessThanOrEqual(160);
      expect(og.length, file).toBeGreaterThan(0);
      for (const text of [description, og]) expect(text, file).not.toMatch(/[€$₽]|\d\s?(евро|eur)/i);
    }
  });

  it('RU называет программу для ягодиц, бесплатную тренировку и урок; EN называет язык видео', () => {
    const ru = meta(read('src/index.html'), 'name="description"');
    expect(ru).toContain('Программа для ягодиц, бесплатная тренировка и урок о диастазе.');
    const en = meta(read('src/en/index.html'), 'name="description"');
    expect(en).toContain('In Russian with English subtitles.');
  });
});

// В канале 982 подписчика (26.12.2026), на главной стояло «1,1K+». Число на двух языках одно.
describe('главная: подписчики Telegram в «Обо мне»', () => {
  const stat = (html: string) =>
    plain(html).match(/<li><span class="about-stat-num">(.*?)<\/span><span class="about-stat-label">(?:подписчиков в Telegram|Telegram subscribers)<\/span><\/li>/)?.[1];

  it('RU и EN показывают «950+», без «1,1K+»', () => {
    for (const file of ['src/index.html', 'src/en/index.html']) {
      const value = (stat(read(file)) ?? '').replace(/<[^>]+>/g, '');
      expect(value, file).toBe('950+');
      expect(read(file), file).not.toMatch(/1[,.]1K\+/);
    }
  });
});
