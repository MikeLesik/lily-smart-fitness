import {
  CHANNEL,
  recipeGroups,
  recipePhoto,
  recipePostUrl,
  recipeStepPhoto,
  recipes,
  recipesInGroup,
  type Recipe,
} from '../recipes';
import { featuredFreeWorkout } from '../catalog';
import { esc, picture } from './html';
import { SITE, STRINGS, dayMonthYear, duration, fmt, loc, type Lang } from './i18n';
import { pageUrl, renderDocument } from './layout';

/**
 * Страницы бесплатных рецептов: /recipes/ (список по группам) и /recipes/<slug>/ (рецепт).
 * Данные: content/recipes.json. Тексты Лили из её Telegram-канала; всё черновик до согласования с Лилей.
 */

function recipeHref(r: Recipe, lang: Lang): string {
  return `${STRINGS[lang].prefix}/recipes/${r.slug}/`;
}

function groupTitle(r: Recipe, lang: Lang): string {
  return loc(recipeGroups.find((g) => g.id === r.group)?.title, lang);
}

function card(r: Recipe, lang: Lang, eager = false): string {
  return (
    `<li class="rcp-card">` +
    `<a class="rcp-card-link" href="${recipeHref(r, lang)}">` +
    picture({
      src: recipePhoto(r, true),
      alt: '',
      width: 400,
      height: 500,
      className: 'rcp-card-img',
      pictureClass: 'rcp-card-photo',
      eager,
    }) +
    `<span class="rcp-card-title">${esc(loc(r.title, lang))}</span>` +
    `</a>` +
    `</li>`
  );
}

function channelLink(text: string, cls = 'cab-secondary'): string {
  return `<a class="${cls}" href="${CHANNEL}" target="_blank" rel="noopener">${esc(text)}</a>`;
}

/** /recipes/ и /en/recipes/: рецепты по группам и приглашение в Telegram-канал. */
export function renderRecipesIndex(lang: Lang): string {
  const t = STRINGS[lang];
  let index = 0;
  const groups = recipeGroups
    .map((g) => {
      const list = recipesInGroup(g.id);
      if (!list.length) return '';
      const id = `rcp-g-${g.id}`;
      return (
        `<section class="prg-section rcp-group" aria-labelledby="${id}">` +
        `<h2 class="prg-h2" id="${id}">${esc(loc(g.title, lang))}</h2>` +
        `<ul class="rcp-list">${list.map((r) => card(r, lang, index++ < 2)).join('')}</ul>` +
        `</section>`
      );
    })
    .join('');

  // дорога к бесплатной тренировке есть и в списке рецептов, не только на странице рецепта
  const indexTrial = featuredFreeWorkout();
  const body =
    `<section class="prg-intro rcp-intro" aria-labelledby="rcp-title">` +
    `<h1 class="prg-title prg-title--index" id="rcp-title">${esc(t.recipesTitle)}</h1>` +
    `<p class="prg-lead">${esc(t.recipesLead)}</p>` +
    `</section>` +
    groups +
    `<section class="prg-section rcp-channel" aria-labelledby="rcp-channel-title">` +
    `<h2 class="prg-h2" id="rcp-channel-title">${esc(t.recipeChannelTitle)}</h2>` +
    `<p class="prg-lead">${esc(t.recipeChannelText)}</p>` +
    `<div class="prg-actions rcp-actions">` +
    channelLink(t.recipeChannelButton, 'btn-primary') +
    (indexTrial
      ? `<a class="cab-secondary" href="${t.prefix}${esc(indexTrial.page)}">${esc(fmt(t.heroFree, { length: duration(indexTrial.video.durationSec ?? 0, lang) }))}</a>`
      : '') +
    `<a class="cab-secondary" href="${t.prefix}/programs/">${esc(t.recipeCtaButton)}</a>` +
    `</div>` +
    `</section>`;

  return renderDocument({
    lang,
    title: t.recipesDocTitle,
    description: t.recipesDescription,
    path: '/recipes/',
    ogType: 'website',
    image: { url: `${SITE}/assets/images/og-image.jpg`, width: 1200, height: 630, alt: t.recipesTitle },
    structuredData: {
      '@context': 'https://schema.org',
      '@type': 'ItemList',
      name: t.recipesTitle,
      url: pageUrl(lang, '/recipes/'),
      itemListElement: recipes.map((r, i) => ({
        '@type': 'ListItem',
        position: i + 1,
        url: pageUrl(lang, `/recipes/${r.slug}/`),
        name: loc(r.title, lang),
      })),
    },
    current: 'recipes',
    body,
    telegramText: t.recipeTelegramText,
  });
}

/** До трёх других рецептов: сначала из той же группы, потом остальные по порядку. */
function moreRecipes(r: Recipe): Recipe[] {
  const same = recipes.filter((x) => x.group === r.group && x.slug !== r.slug);
  const rest = recipes.filter((x) => x.group !== r.group);
  return [...same, ...rest].slice(0, 3);
}

/** /recipes/<slug>/ и /en/recipes/<slug>/: фото, состав, шаги, совет Лили, ссылка на запись в канале. */
export function renderRecipePage(r: Recipe, lang: Lang): string {
  const t = STRINGS[lang];
  const trial = featuredFreeWorkout();
  const title = loc(r.title, lang);
  const intro = loc(r.intro, lang);
  const yieldText = loc(r.yield, lang);
  const steps = lang === 'en' ? r.steps.en : r.steps.ru;
  const meta = [groupTitle(r, lang), yieldText].filter(Boolean).join(' · ');

  const ingredients = r.ingredients
    .map((block) => {
      const items = lang === 'en' ? block.items.en : block.items.ru;
      return (
        (block.title ? `<h3 class="rcp-h3">${esc(loc(block.title, lang))}</h3>` : '') +
        `<ul class="prg-list rcp-ingredients">${items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>`
      );
    })
    .join('');

  // Фото внутри рецепта стоит под текстом своего шага
  const stepPhoto = recipeStepPhoto(r);
  const stepCaption = r.stepPhoto ? loc(r.stepPhoto.caption, lang) : '';
  const stepFigure =
    stepPhoto && r.stepPhoto
      ? `<figure class="rcp-step-figure">` +
        picture({
          src: stepPhoto,
          alt: stepCaption,
          width: r.stepPhoto.width,
          height: r.stepPhoto.height,
          className: 'rcp-step-img',
          pictureClass: 'rcp-step-photo',
        }) +
        `<figcaption class="rcp-step-caption">${esc(stepCaption)}</figcaption>` +
        `</figure>`
      : '';
  const method = steps.length
    ? `<ol class="rcp-steps">${steps
        .map((s, i) => `<li>${esc(s)}${r.stepPhoto?.step === i + 1 ? stepFigure : ''}</li>`)
        .join('')}</ol>`
    : r.video
      ? `<p class="prg-lead rcp-steps-video">${esc(t.recipeStepsVideo)}</p>`
      : '';

  // Ссылка на запись в канале или на рилс в Instagram с датой; у рецептов по фото из закрытой группы строки нет
  const postUrl = recipePostUrl(r);
  const sourceLabel = r.origin === 'instagram' ? t.recipeSourceInstagram : r.video ? t.recipeSourceVideo : t.recipeSource;
  const source = postUrl
    ? `<p class="prg-note rcp-source">` +
      `<a href="${postUrl}" target="_blank" rel="noopener">${esc(sourceLabel)}</a>, ` +
      `${esc(dayMonthYear(r.date, lang))}` +
      `</p>`
    : '';

  const body =
    `<article class="rcp">` +
    `<p class="rcp-crumbs"><a class="cab-link" href="${t.prefix}/recipes/">${esc(t.recipeAll)}</a></p>` +
    `<header class="rcp-hero">` +
    picture({
      src: recipePhoto(r),
      alt: title,
      width: r.photo.width,
      height: r.photo.height,
      className: 'rcp-img',
      pictureClass: 'rcp-photo',
      eager: true,
    }) +
    `<div class="rcp-head">` +
    `<p class="prg-meta rcp-meta">${esc(meta)}</p>` +
    `<h1 class="prg-title rcp-title">${esc(title)}</h1>` +
    `<p class="rcp-intro">${esc(intro)}</p>` +
    `</div>` +
    `</header>` +
    `<section class="prg-section rcp-section" aria-labelledby="rcp-ing-title">` +
    `<h2 class="prg-h2" id="rcp-ing-title">${esc(t.recipeIngredients)}</h2>` +
    ingredients +
    `</section>` +
    `<section class="prg-section rcp-section" aria-labelledby="rcp-steps-title">` +
    `<h2 class="prg-h2" id="rcp-steps-title">${esc(t.recipeSteps)}</h2>` +
    method +
    (r.tip ? `<p class="rcp-tip"><span class="rcp-tip-label">${esc(t.recipeTip)}</span> ${esc(loc(r.tip, lang))}</p>` : '') +
    source +
    `</section>` +
    `<section class="prg-section rcp-more" aria-labelledby="rcp-more-title">` +
    `<h2 class="prg-h2" id="rcp-more-title">${esc(t.recipeMore)}</h2>` +
    `<ul class="rcp-list rcp-list--more">${moreRecipes(r).map((x) => card(x, lang)).join('')}</ul>` +
    `<p class="prg-note"><a href="${t.prefix}/recipes/">${esc(t.recipeAll)}</a></p>` +
    `</section>` +
    `<section class="prg-section rcp-cta" aria-labelledby="rcp-cta-title">` +
    `<h2 class="prg-h2" id="rcp-cta-title">${esc(t.recipeCtaTitle)}</h2>` +
    `<p class="prg-lead">${esc(t.recipeCtaText)}</p>` +
    `<div class="prg-actions rcp-actions">` +
    `<a class="btn-primary" href="${t.prefix}/programs/">${esc(t.recipeCtaButton)}</a>` +
    // дорога к бесплатной тренировке: пришедшей за рецептом платить рано, а почту она оставит
    (trial
      ? `<a class="cab-secondary" href="${t.prefix}${esc(trial.page)}">${esc(fmt(t.heroFree, { length: duration(trial.video.durationSec ?? 0, lang) }))}</a>`
      : '') +
    channelLink(t.recipeChannel) +
    `</div>` +
    `</section>` +
    `</article>`;

  const photo = recipePhoto(r);
  const ingredientList = r.ingredients.flatMap((b) => (lang === 'en' ? b.items.en : b.items.ru));
  return renderDocument({
    lang,
    title: fmt(t.recipeDocTitle, { title }),
    description: intro,
    path: `/recipes/${r.slug}/`,
    ogType: 'article',
    image: { url: `${SITE}${photo}`, width: r.photo.width, height: r.photo.height, alt: title },
    head: `<link rel="preload" as="image" type="image/webp" href="${esc(photo.replace(/\.jpg(\?|$)/, '.webp$1'))}" fetchpriority="high">`,
    structuredData: {
      '@context': 'https://schema.org',
      '@type': 'Recipe',
      name: title,
      description: intro,
      image: [`${SITE}${photo}`],
      // Тот же человек, что в разметке главной (@id): поиск и ИИ связывают рецепты с Лилей
      author: { '@type': 'Person', '@id': `${SITE}/#lily`, name: t.recipeAuthor, url: `${SITE}/` },
      datePublished: r.date,
      inLanguage: lang,
      url: pageUrl(lang, `/recipes/${r.slug}/`),
      recipeCategory: groupTitle(r, lang),
      ...(yieldText ? { recipeYield: yieldText } : {}),
      recipeIngredient: ingredientList,
      ...(steps.length
        ? {
            recipeInstructions: steps.map((s, i) => ({
              '@type': 'HowToStep',
              text: s,
              ...(stepPhoto && r.stepPhoto?.step === i + 1 ? { image: `${SITE}${stepPhoto}` } : {}),
            })),
          }
        : {}),
    },
    current: 'recipes',
    body,
    telegramText: t.recipeTelegramText,
  });
}
