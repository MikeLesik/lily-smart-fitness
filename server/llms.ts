import { hasEnglishSubtitles, isComingSoon, isMainVideo, isVideoReady, paidCategories, publishedCategories, type CatalogCategory } from './catalog';
import { recipeGroups, recipes, recipesInGroup, CHANNEL } from './recipes';
import { articles } from './articles';
import { formatPrice, loc, plural, priceWithRise, SITE } from './pages/i18n';
import { fullDate } from './chat-facts';

/**
 * /llms.txt: короткая справка о сайте для ИИ-помощников (ChatGPT, Claude, Perplexity), по стандарту llmstxt.org
 * (с 05.12.2026, Михаил: «надо, чтобы ИИ советовали»). Программы, цены, сроки и рецепты собираются из
 * content/catalog.json и content/recipes.json при каждом запросе, поэтому не расходятся с сайтом.
 * Факты о Лиле те же, что в «Обо мне» на главной. Цены тарифов сопровождения здесь не повторяются: их решает Лиля,
 * они на главной (#services).
 */

const INSTAGRAM = 'https://www.instagram.com/kpmvl';
const TELEGRAM_LILY = 'https://t.me/LilyLesik';
const YOUTUBE = 'https://www.youtube.com/@lilylesikcoach';

function accessText(cat: CatalogCategory): string {
  if (cat.accessUntil) return `доступ до ${fullDate(cat.accessUntil)} включительно`;
  if (cat.accessMonths) return `доступ ${cat.accessMonths} ${plural(cat.accessMonths, ['месяц', 'месяца', 'месяцев'], 'ru')} после оплаты`;
  if (cat.accessDays) return `доступ ${cat.accessDays} ${plural(cat.accessDays, ['день', 'дня', 'дней'], 'ru')} после оплаты`;
  return 'доступ без срока';
}

function programLine(cat: CatalogCategory): string {
  const url = `${SITE}/programs/${cat.slug}/`;
  const mains = cat.videos.filter(isMainVideo);
  const ready = mains.filter(isVideoReady);
  const subtitle = loc(cat.subtitle, 'ru').trim();
  const parts: string[] = [];
  if (subtitle) parts.push(subtitle + '.');
  if (isComingSoon(cat)) {
    parts.push(
      'Скоро: сейчас купить нельзя, на странице можно оставить email и получить письмо, когда программа откроется.' +
        (cat.price ? ` Цена ${formatPrice(cat.price, 'ru')}.` : ''),
    );
  } else {
    parts.push(`${priceWithRise(cat, 'ru')}, оплата один раз, ${accessText(cat)}.`);
  }
  if (cat.rolling && ready.length < mains.length) {
    const days = cat.releaseDays ? ` Новые выходят ${loc(cat.releaseDays, 'ru')}.` : '';
    parts.push(`Тренировок ${mains.length}, открыто ${ready.length}.${days}`);
  } else if (mains.length) {
    parts.push(`Тренировок ${mains.length}.`);
  }
  const equipment = loc(cat.equipment, 'ru').trim();
  if (equipment) parts.push(`Понадобится: ${equipment}.`);
  if (hasEnglishSubtitles(cat)) parts.push('Видео на русском, с английскими субтитрами.');
  return `- [${cat.title.ru}](${url}): ${parts.join(' ')}`;
}

/** Хвост английской строки о языке видео: с субтитрами у всех программ, у части программ или пусто. */
function videoLanguageEn(paid: CatalogCategory[]): string {
  const subtitled = paid.filter(hasEnglishSubtitles);
  if (!subtitled.length) return '';
  if (subtitled.length === paid.length) return ' with English subtitles';
  return `; English subtitles: ${subtitled.map((c) => c.title.en || c.title.ru).join(', ')}`;
}

export function llmsText(): string {
  const paid = paidCategories();
  const free = publishedCategories().find((c) => c.free);
  const freeReady = Boolean(free && !isComingSoon(free));
  const recipeLines = recipeGroups
    .map((g) => {
      const list = recipesInGroup(g.id).map((r) => `[${r.title.ru}](${SITE}/recipes/${r.slug}/)`);
      return list.length ? `- ${g.title.ru}: ${list.join(', ')}` : '';
    })
    .filter(Boolean);

  return [
    '# Lily: Лиля Лесик, нутрициолог и интегративный персональный тренер',
    '',
    '> Сайт Лили Лесик (Lily Lesik): видеопрограммы тренировок для дома с разовой оплатой, бесплатный урок о диастазе после родов, ' +
      'бесплатные рецепты и персональное онлайн-сопровождение по питанию и тренировкам. Сайт на русском и английском, видео на русском.',
    '',
    '## О Лиле',
    '- Сертифицированный нутрициолог (интегративный подход) и персональный тренер: Gray Institute USA, FPA.',
    '- 5+ лет практики, 360+ клиентов. Смотрит на тело как на единую систему, от стоп до грудной клетки, и начинает со слабых зон.',
    '- Сама прошла путь от боли до сильного тела: боли в спине, две операции, восстановление после родов. Её история в разделе «Обо мне» на главной.',
    `- Instagram: ${INSTAGRAM}`,
    `- Telegram-канал: ${CHANNEL}`,
    `- YouTube: ${YOUTUBE}`,
    `- Написать Лиле: ${TELEGRAM_LILY}`,
    '',
    '## Видеопрограммы',
    'Тренировки дома, около 25 минут плюс короткая разминка, подходят новичкам. Оплата картой, Apple Pay или Google Pay, в евро; видео открываются в личном кабинете.',
    ...paid.map(programLine),
    `- [Все программы](${SITE}/programs/)`,
    '',
    '## Бесплатно',
    freeReady
      ? `- [Бесплатный урок](${SITE}/free/): короткое видео Лили о диастазе после родов: три причины и что с этим делать. Откроется в кабинете после ввода email.`
      : `- [Бесплатный урок](${SITE}/free/): скоро.`,
    `- [Рецепты](${SITE}/recipes/): ${recipes.length} простых рецептов Лили с составом и шагами, без входа.`,
    ...recipeLines,
    '',
    '## Подарок',
    `- [Подарить программу](${SITE}/gift/): программу можно оплатить в подарок. Покупательнице приходит сертификат с кодом, получательница вводит код на этой странице и входит по своей почте; срок доступа начинается с активации, код действует год.`,
    '',
    '## Статьи Лили',
    ...articles.map((a) => `- [${a.title}](${SITE}/articles/${a.slug}/): ${a.description}`),
    '',
    '## Персональное сопровождение',
    `- Работа с Лилей лично, полностью онлайн: план питания, тренировки, поддержка в Telegram. Тарифы и цены: ${SITE}/#services. Чтобы начать, нужно написать Лиле в Telegram.`,
    '',
    '## English',
    `- [Home](${SITE}/en/), [Programs](${SITE}/en/programs/), [Free lesson](${SITE}/en/free/), [Gift a program](${SITE}/en/gift/), [Recipes](${SITE}/en/recipes/). The site is in Russian and English; the workout videos are in Russian${videoLanguageEn(paid.filter((c) => c.videos.some(isMainVideo)))}.`,
    '',
    '## Optional',
    `- [Оферта](${SITE}/legal/terms/)`,
    `- [Политика обработки персональных данных](${SITE}/legal/privacy/)`,
    '',
  ].join('\n');
}
