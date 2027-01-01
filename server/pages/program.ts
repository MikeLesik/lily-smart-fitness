import {
  accessTerm,
  availableBundles,
  bundleCategories,
  type CatalogBundle,
  type CatalogCategory,
  type CatalogVideo,
  coverSmall,
  freeWorkoutOf,
  hasEnglishSubtitles,
  freeLessonVideo,
  isBundleComingSoon,
  isComingSoon,
  isMainVideo,
  isVideoReady,
  nextRelease,
  previewOfVideo,
  priceRise,
} from '../catalog';
import { ICON_LOCK, ICON_PLAY, esc, picture, webpOf } from './html';
import {
  SITE,
  STRINGS,
  accessText,
  accessVars,
  dayMonth,
  duration,
  fmt,
  formatPrice,
  loc,
  locList,
  plural,
  previewPart,
  priceRiseNote,
  priceWasHtml,
  schemaPrice,
  telegramLink,
  type Lang,
} from './i18n';
import { pageUrl, renderDocument } from './layout';
import { PROGRAM_REVIEWS } from './reviews';

const SEP = ' · ';

/**
 * Основные видео программы. У программы, которая выходит частями (rolling), только уже готовые:
 * неготовые на страницах не показываются, о них говорит счёт «открыта 1 из 8» (upcomingCount).
 */
export function mainVideos(cat: CatalogCategory): CatalogVideo[] {
  const mains = cat.videos.filter(isMainVideo);
  return cat.rolling ? mains.filter(isVideoReady) : mains;
}

/**
 * Готовые видео программы помимо тренировок: сначала вступительные (intro, смотрят первым), потом разминки
 * (warmup, делают перед каждой тренировкой). В счёт тренировок не входят.
 */
export function warmupVideos(cat: CatalogCategory): CatalogVideo[] {
  const extra = cat.videos.filter((v) => (v.intro || v.warmup) && !v.preview && isVideoReady(v));
  return [...extra.filter((v) => v.intro), ...extra.filter((v) => !v.intro)];
}

/** Сколько тренировок программы, выходящей частями, ещё не вышло; у обычной программы 0. */
export function upcomingCount(cat: CatalogCategory): number {
  return cat.rolling ? cat.videos.filter((v) => isMainVideo(v) && !isVideoReady(v)).length : 0;
}

/**
 * Когда ждать новые тренировки. У программы с днями выхода (releaseDays): «Новые выходят по понедельникам и четвергам,
 * следующая 7 декабря.» (без даты, если ближайший день не назначен или прошёл). Без дней выхода: «Следующая выйдет 25 декабря.»,
 * если день назначен и не прошёл, иначе «Новые появляются в кабинете по мере выхода.»
 */
function rollingMore(cat: CatalogCategory, lang: Lang): string {
  const t = STRINGS[lang];
  const days = cat.releaseDays ? loc(cat.releaseDays, lang) : '';
  const next = nextRelease(cat);
  if (!days) return next ? fmt(t.rollingNext, { date: dayMonth(next, lang) }) : t.rollingMore;
  return next ? fmt(t.rollingDaysNext, { days, date: dayMonth(next, lang) }) : fmt(t.rollingDays, { days });
}

/** «Сейчас открыта 1 тренировка из 8. Новые выходят по понедельникам и четвергам, следующая 7 декабря.» или пусто. */
function rollingNote(cat: CatalogCategory, lang: Lang): string {
  const up = upcomingCount(cat);
  if (!up || isComingSoon(cat)) return '';
  const t = STRINGS[lang];
  const n = mainVideos(cat).length;
  return `<p class="prg-note">${esc(fmt(plural(n, t.rollingNoteForms, lang), { n, total: n + up }) + ' ' + rollingMore(cat, lang))}</p>`;
}

/** Пункт блока покупки про новые тренировки: с днями выхода, если они заданы. */
function buyPointRolling(cat: CatalogCategory, lang: Lang): string {
  const t = STRINGS[lang];
  const days = cat.releaseDays ? loc(cat.releaseDays, lang) : '';
  return days ? fmt(t.buyPointDays, { days }) : t.buyPointRolling;
}

type ReadyVideo = CatalogVideo & { durationSec: number };

/**
 * Превью для плеера, только если оно уже загружено. Превью у каждой тренировки (previewOf):
 * берём превью первой по порядку программы тренировки, у которой оно готово; порядок превью в массиве не важен.
 */
export function previewVideo(cat: CatalogCategory): ReadyVideo | null {
  for (const v of mainVideos(cat)) {
    const own = previewOfVideo(cat, v.id);
    if (own) return own as ReadyVideo;
  }
  return (cat.videos.find((v) => v.preview && isVideoReady(v)) as ReadyVideo | undefined) ?? null;
}

/** Превью программы с английскими субтитрами: атрибут для program.js (включает дорожку на английской странице). */
function captionedAttr(cat: CatalogCategory): string {
  const ids = cat.videos.filter((v) => v.previewOf && v.captions?.includes('en')).map((v) => v.id);
  return ids.length ? ` data-captioned="${esc(ids.join(' '))}"` : '';
}

/** Основное видео, к которому относится превью (previewOf), иначе null. */
function mainOf(cat: CatalogCategory, preview: CatalogVideo): CatalogVideo | null {
  return preview.previewOf ? (cat.videos.find((v) => v.id === preview.previewOf && isMainVideo(v)) ?? null) : null;
}

/**
 * Обложка тренировки: уменьшенная копия -480 и полная в srcset.
 * Вертикальная 9:16 (480×854 и 1080×1920) или, в программе с landscape, горизонтальная 16:9 (854×480 и 1920×1080).
 */
function coverImg(src: string, alt: string, className: string, sizes: string, wide = false, eager = false): string {
  const small = coverSmall(src);
  const [sw, sh, fw] = wide ? [854, 480, 1920] : [480, 854, 1080];
  return (
    `<img class="${esc(className)}" src="${esc(small)}" srcset="${esc(small)} ${sw}w, ${esc(src)} ${fw}w" sizes="${esc(sizes)}"` +
    ` alt="${esc(alt)}" width="${sw}" height="${sh}"${eager ? '' : ' loading="lazy"'} decoding="async">`
  );
}

/** Постер превью: обложка превью или его тренировки, иначе кадр программы (previewPoster) или её обложка. */
function previewPosterOf(cat: CatalogCategory, preview: CatalogVideo): { src: string; isCover: boolean } {
  const cover = preview.cover ?? mainOf(cat, preview)?.cover;
  if (cover) return { src: cover, isCover: true };
  return { src: cat.previewPoster ?? coverOf(cat), isCover: false };
}

/** Заголовок iframe превью: «Превью: Тренировка для стоп» у превью тренировки, иначе название программы. */
function previewFrameTitle(cat: CatalogCategory, preview: CatalogVideo, lang: Lang): string {
  const main = mainOf(cat, preview);
  return fmt(STRINGS[lang].previewFrameTitle, { title: loc(main ? main.title : cat.title, lang) });
}

/** У основных видео есть обложки: «Что внутри» показывается лентой карточек. «Скоро»: ленты нет. */
export function hasWorkoutCovers(cat: CatalogCategory): boolean {
  return !isComingSoon(cat) && mainVideos(cat).some((v) => Boolean(v.cover));
}

/** «Что понадобится: коврик» под названием видео; пусто, если поле не заполнено. */
function videoEquipment(v: CatalogVideo, lang: Lang, className: string): string {
  const eq = loc(v.equipment, lang).trim();
  return eq ? `<span class="${className}">${esc(fmt(STRINGS[lang].videoEquipment, { list: eq }))}</span>` : '';
}

/** «1 тренировка · 22 мин» по основным видео (превью не считается). Видео ещё нет: «Скоро». */
export function countMeta(cat: CatalogCategory, lang: Lang): string {
  const t = STRINGS[lang];
  if (isComingSoon(cat)) return t.soon;
  const mains = mainVideos(cat);
  const up = upcomingCount(cat);
  // Выходит частями: «8 тренировок · открыта 1» (минуты всей программы ещё неизвестны)
  if (up > 0) {
    const all = mains.length + up;
    return `${all} ${plural(all, t.workoutForms, lang)}${SEP}${fmt(plural(mains.length, t.openForms, lang), { n: mains.length })}`;
  }
  const total = mains.reduce((s, v) => s + (v.durationSec ?? 0), 0);
  return `${mains.length} ${plural(mains.length, t.workoutForms, lang)}${SEP}${duration(total, lang)}`;
}

export function coverOf(cat: { slug: string; cover?: string }): string {
  return cat.cover ?? `/assets/images/programs/${cat.slug}.jpg`;
}

/** Кнопка покупки: data-buy подхватывает /js/buy.js (гость вводит email, вошедшая сразу в Stripe). */
export function buyButton(
  scope: string,
  title: string,
  priceText: string,
  label: string,
  className = 'btn-primary',
): string {
  return (
    `<a class="${className}" href="#buy" data-buy="${esc(scope)}" data-buy-title="${esc(title)}" data-buy-price="${esc(priceText)}">` +
    `${esc(label)}</a>`
  );
}

/**
 * Вход в чат-помощник: js/chat.js открывает окно «Задать вопрос» по любому [data-ask].
 * Без скрипта это обычная ссылка на Telegram Лили с вопросом про программу.
 */
export function askLink(lang: Lang, title: string, className: string): string {
  const t = STRINGS[lang];
  return (
    `<a class="${className}" href="${esc(telegramLink(fmt(t.telegramQuestion, { title })))}" target="_blank" rel="noopener"` +
    ` data-ask data-ask-title="${esc(title)}">${esc(t.askQuestion)}</a>`
  );
}

/** Набор «все программы», если в нём больше одной платной программы и он дешевле суммы. soon: видео нет ни в одной. */
export function bundleDeal(
  lang: Lang,
): { bundle: CatalogBundle; count: number; price: string; sum: string | null; soon: boolean } | null {
  const bundles = availableBundles();
  const bundle = bundles.find((b) => b.slug === 'all') ?? bundles[0];
  if (!bundle) return null;
  const cats = bundleCategories(bundle);
  if (cats.length < 2) return null;
  const sum = cats.reduce((s, c) => (c.price && c.price.currency === bundle.price.currency ? s + c.price.amount : s), 0);
  return {
    bundle,
    soon: isBundleComingSoon(bundle),
    count: cats.length,
    price: formatPrice(bundle.price, lang),
    sum: sum > bundle.price.amount ? formatPrice({ amount: sum, currency: bundle.price.currency }, lang) : null,
  };
}

/** Длина самого длинного слова: «Послеродовое восстановление» не влезает в узкую колонку без переносов. */
function longestWord(text: string): number {
  return Math.max(0, ...text.split(/\s+/).map((w) => w.length));
}

/**
 * Первый экран с плеером: программа с горизонтальным видео и готовым превью (не «Скоро»).
 * Вертикальный плеер 9:16 вместе с заголовком и кнопкой в один экран телефона не помещается.
 */
function heroHasPlayer(cat: CatalogCategory, preview: ReadyVideo | null): preview is ReadyVideo {
  return Boolean(preview && cat.landscape);
}

/** Кадр первого экрана и его уменьшенная копия (hero.jpg?v=2 → hero-480.jpg?v=2): наборы srcset в jpg и в webp. */
function heroFrame(src: string): { small: string; jpg: string; webp: string } {
  const small = src.replace(/(\.[a-z0-9]+)(\?[^#]*)?$/i, '-480$1$2');
  const set = (a: string, b: string) => `${a} 854w, ${b} 1280w`;
  return { small, jpg: set(small, src), webp: set(webpOf(small) ?? small, webpOf(src) ?? src) };
}

/**
 * Первый экран с плеером (24.12.2026, вариант 1 из двух макетов, выбрал Михаил): реклама обещает превью, поэтому
 * плеер стоит сразу под заголовком, а не экраном ниже. Порядок на телефоне: заголовок и строка из рекламы, плеер,
 * «Превью бесплатно», «Купить», условия, строка о Лиле. Отдельного блока «Посмотри превью» у такой страницы нет:
 * якорь #preview стоит здесь. Крупной цены нет, она на кнопке.
 */
function heroPlayerSection(cat: CatalogCategory, lang: Lang, preview: ReadyVideo): string {
  const t = STRINGS[lang];
  const title = loc(cat.title, lang);
  const price = formatPrice(cat.price, lang);
  const text = loc(cat.heroText, lang) || loc(cat.subtitle, lang);
  const rise = priceRise(cat);
  return (
    `<section class="prg-hero prg-hero--player" aria-labelledby="prg-title">` +
    `<div class="prg-hero-head">` +
    `<h1 class="prg-title${longestWord(title) >= 12 ? ' prg-title--long' : ''}" id="prg-title">${esc(title)}</h1>` +
    (text ? `<p class="prg-sub">${text.split('\n').map((line) => esc(line.trim())).join('<br>')}</p>` : '') +
    `</div>` +
    `<div class="prg-hero-video" id="preview">` +
    playerBox(cat, lang, preview, true) +
    `<p class="prg-hero-note">${esc(t.heroNote)}</p>` +
    `</div>` +
    `<div class="prg-hero-offer">` +
    `<div class="prg-actions" data-buy-main>${buyButton(cat.slug, title, price, fmt(t.buy, { price }))}</div>` +
    // Объявленное повышение цены: зачёркнутая цена после срока, цена сейчас и срок: «€89 €69 до 10 января · доступ 2 месяца»
    `<p class="prg-hero-terms">${
      rise
        ? `${priceWasHtml(cat, lang)} ${esc(fmt(t.heroTermsRise, { price, date: dayMonth(rise.until, lang), next: formatPrice(rise.price, lang), access: accessText(cat, lang) }))}`
        : esc(fmt(t.heroTerms, { access: accessText(cat, lang) }))
    }</p>` +
    languageLine(cat, lang) +
    freeLine(cat, lang) +
    `</div>` +
    heroBy(lang) +
    `</section>`
  );
}

/** Живой первый экран: у программы задана петля с минутой и её можно купить. */
function heroLiveOf(cat: CatalogCategory): NonNullable<CatalogCategory['heroLive']> | null {
  return cat.heroLive && !isComingSoon(cat) ? cat.heroLive : null;
}

/** Строка о Лиле под первым экраном: портрет из «Обо мне» маленькой копией (на экране он 48 px), имя и цифры. */
function heroBy(lang: Lang): string {
  const t = STRINGS[lang];
  return (
    `<div class="prg-hero-by">` +
    picture({ src: '/assets/images/lily-about-144.jpg?v=1', alt: '', width: 144, height: 180, className: 'prg-hero-by-img' }) +
    `<p><strong>${esc(t.heroByName)}</strong>${esc(t.heroByText)}</p>` +
    `</div>`
  );
}

/**
 * Живой первый экран (27.12.2026, общее предложение с ChatGPT; Михаил: «Сделай на предпросмотре»). С рекламы
 * Instagram 85 из 100 уходили со страницы раньше 5 секунд, постер с кнопкой нажимал один из 74. Теперь фоном идёт
 * беззвучная петля настоящего упражнения (обычный video, как на главной), название стоит поверх, первая золотая
 * кнопка включает минуту с голосом Лили в том же video, «Купить» вторая, контуром. Нажатие по самому видео делает
 * то же, что золотая кнопка. После минуты поверх последнего кадра экран с «Купить». Браузер не запустил петлю
 * (режим энергосбережения iPhone): остаётся кадр, всё остальное работает. Плеер превью тренировок (Stream)
 * переезжает ниже, к ленте «Что внутри». Скрипт: js/program.js, раздел «Живой первый экран».
 */
function heroLiveSection(cat: CatalogCategory, lang: Lang, live: NonNullable<CatalogCategory['heroLive']>): string {
  const t = STRINGS[lang];
  const title = loc(cat.title, lang);
  const price = formatPrice(cat.price, lang);
  const text = loc(cat.heroText, lang) || loc(cat.subtitle, lang);
  const rise = priceRise(cat);
  const d = fmt(t.liveMin, { n: Math.max(1, Math.round(live.minuteSec / 60)) });
  const hint = loc(live.hint, lang);
  const firstLine = text.split('\n')[0].trim();
  // Английские субтитры минуты: только английской странице (видео на русском)
  const captions = lang === 'en' && live.captions ? ` data-captions="${esc(live.captions)}"` : '';
  const trial = freeLine(cat, lang);
  return (
    `<section class="prg-hero prg-live" data-live="${esc(cat.slug)}-minute" aria-labelledby="prg-title">` +
    `<div class="prg-live-scene">` +
    `<video class="prg-live-video" data-live-video autoplay muted loop playsinline preload="auto" poster="${esc(live.poster)}"` +
    ` data-loop="${esc(live.loop)}" data-minute="${esc(live.minute)}"${captions} aria-label="${esc(t.liveVideoLabel)}">` +
    `<source src="${esc(live.loop)}" type="video/mp4">` +
    `</video>` +
    `<button type="button" class="prg-live-tap" data-live-try aria-label="${esc(fmt(t.liveTryAria, { d }))}"></button>` +
    // Строка о программе или подсказка, кнопки и условия лежат поверх нижней части видео, на любом экране.
    // На телефоне над кнопками первая строка рекламного текста (рядом с названием её закрывала бы Лиля,
    // когда стоит прямо), с 768 px там подсказка по технике, а текст стоит сбоку от видео: programs.css
    `<div class="prg-hero-offer prg-live-offer">` +
    (firstLine ? `<p class="prg-live-line">${esc(firstLine)}</p>` : '') +
    (hint ? `<p class="prg-live-hint">${esc(hint)}</p>` : '') +
    `<div class="prg-actions" data-buy-main>` +
    `<button type="button" class="btn-primary prg-live-try" data-live-try>${ICON_PLAY}${esc(fmt(t.liveTry, { d }))}</button>` +
    buyButton(cat.slug, title, price, fmt(t.buy, { price }), 'cab-secondary prg-live-buy') +
    `</div>` +
    `<p class="prg-hero-terms">${
      rise
        ? `${priceWasHtml(cat, lang)} ${esc(fmt(t.heroTermsRise, { price, date: dayMonth(rise.until, lang), next: formatPrice(rise.price, lang), access: accessText(cat, lang) }))}`
        : esc(fmt(t.heroTerms, { access: accessText(cat, lang) }))
    }</p>` +
    languageLine(cat, lang) +
    `</div>` +
    `<button type="button" class="prg-live-close" data-live-close aria-label="${esc(t.liveClose)}" hidden><span aria-hidden="true">×</span></button>` +
    `<div class="prg-live-end" data-live-end hidden>` +
    `<p class="prg-live-end-title">${esc(t.liveEndTitle)}</p>` +
    buyButton(cat.slug, title, price, fmt(t.buy, { price })) +
    `<button type="button" class="prg-live-again" data-live-again>${esc(t.liveAgain)}</button>` +
    `</div>` +
    `</div>` +
    `<div class="prg-hero-head prg-live-head">` +
    `<h1 class="prg-title${longestWord(title) >= 12 ? ' prg-title--long' : ''}" id="prg-title">${esc(title)}</h1>` +
    // Первая строка видна и на телефоне, остальные только там, где текст стоит рядом с видео, а не поверх него
    (text
      ? `<p class="prg-sub">${text
          .split('\n')
          .map((line, i) => (i ? `<span class="prg-live-more">${esc(line.trim())}</span>` : `<span>${esc(line.trim())}</span>`))
          .join(' ')}</p>`
      : '') +
    `</div>` +
    `</section>` +
    // Строка о Лиле и ссылка на бесплатную тренировку: сразу под первым экраном, отдельной полосой
    `<div class="prg-live-below">` +
    trial +
    heroBy(lang) +
    `</div>`
  );
}

/**
 * Ссылка на бесплатную тренировку-пробу под кнопкой «Купить» (25.12.2026): вторая дорога для той, кто платить ещё
 * не готова, но почту оставит. У программы «Скоро» и без готовой пробы ссылки нет.
 */
function freeLine(cat: CatalogCategory, lang: Lang): string {
  const trial = isComingSoon(cat) ? null : freeWorkoutOf(cat);
  if (!trial) return '';
  const t = STRINGS[lang];
  const text = fmt(t.heroFree, { length: duration(trial.video.durationSec ?? 0, lang) });
  return `<p class="prg-hero-free"><a href="${t.prefix}${esc(trial.page)}">${esc(text)}</a></p>`;
}

/**
 * Язык видео на первом экране английской страницы (синтетический тест 25.12.2026: англоязычная узнавала о русской
 * речи только внизу страницы, в блоке покупки). В русской версии и у программы «Скоро» строки нет.
 */
function languageLine(cat: CatalogCategory, lang: Lang): string {
  const t = STRINGS[lang];
  const text = hasEnglishSubtitles(cat) ? t.heroLanguageSubtitles : t.heroLanguage;
  return text && !isComingSoon(cat) ? `<p class="prg-hero-lang">${esc(text)}</p>` : '';
}

function heroSection(cat: CatalogCategory, lang: Lang, preview: CatalogVideo | null): string {
  const t = STRINGS[lang];
  const title = loc(cat.title, lang);
  const price = formatPrice(cat.price, lang);
  // «Скоро»: цена остаётся, кнопок покупки и превью нет (мета уже говорит «Скоро»). Вместо них кнопка к форме листа
  // ожидания внизу страницы (26.12.2026: мамы после родов не доходили до формы, она стоит после отзывов).
  const actions = isComingSoon(cat)
    ? `<div class="prg-actions"><a class="btn-primary" href="#wait">${esc(t.waitButton)}</a></div>`
    : `<div class="prg-actions" data-buy-main>` +
      buyButton(cat.slug, title, price, fmt(t.buy, { price })) +
      (preview ? `<a class="cab-secondary" href="#preview" data-preview-play>${esc(t.watchPreview)}</a>` : '') +
      `</div>`;
  return (
    `<section class="prg-hero" aria-labelledby="prg-title">` +
    `<div class="prg-hero-head">` +
    `<h1 class="prg-title${longestWord(title) >= 12 ? ' prg-title--long' : ''}" id="prg-title">${esc(title)}</h1>` +
    (cat.subtitle ? `<p class="prg-sub">${esc(loc(cat.subtitle, lang))}</p>` : '') +
    `</div>` +
    picture({
      src: coverOf(cat),
      alt: fmt(t.imageAlt, { title }),
      width: 480,
      height: 600,
      className: 'prg-cover',
      pictureClass: 'prg-hero-cover',
      eager: true,
    }) +
    `<div class="prg-hero-offer">` +
    // Объявленная программа (цены ещё нет): только «Скоро». Срок доступа у неё тоже не решён, «бессрочный» не обещаем
    (cat.price
      ? `<p class="prg-meta">${esc(countMeta(cat, lang) + SEP + accessText(cat, lang))}</p>` +
        `<p class="prg-price"><span class="prg-price-value">${esc(price)}${priceWasHtml(cat, lang) ? ' ' + priceWasHtml(cat, lang) : ''}</span><span class="prg-price-note">${esc(priceRiseNote(cat, lang) || t.oneTime)}</span></p>`
      : `<p class="prg-meta">${esc(t.soon)}</p>`) +
    actions +
    languageLine(cat, lang) +
    freeLine(cat, lang) +
    `</div>` +
    `</section>`
  );
}

/** Размер постера в плеере: на телефоне до 17,5rem, с 768 px до 20rem. */
const PLAYER_SIZES = '(min-width: 768px) 20rem, 17.5rem';
/** Горизонтальный плеер: на телефоне во всю ширину, с 768 px до 34rem. */
const PLAYER_SIZES_WIDE = '(min-width: 768px) 34rem, 100vw';

/**
 * Плеер превью с постером, кнопкой запуска и строкой для сообщений (js/program.js).
 * hero: плеер первого экрана. Постер грузится сразу, а если у программы задан кадр первого экрана (heroPoster),
 * он стоит вместо обложки тренировки.
 */
function playerBox(cat: CatalogCategory, lang: Lang, preview: ReadyVideo, hero = false): string {
  const t = STRINGS[lang];
  const d = duration(preview.durationSec, lang);
  const frame = hero ? cat.heroPoster : undefined;
  const poster = frame ? { src: frame, isCover: false } : previewPosterOf(cat, preview);
  const isTall = poster.isCover || Boolean(cat.previewPoster);
  let img: string;
  if (frame) {
    const set = heroFrame(frame);
    img =
      `<picture><source type="image/webp" srcset="${esc(set.webp)}" sizes="${esc(PLAYER_SIZES_WIDE)}">` +
      `<img class="prg-player-poster" src="${esc(set.small)}" srcset="${esc(set.jpg)}" sizes="${esc(PLAYER_SIZES_WIDE)}"` +
      ` alt="" width="1280" height="720" decoding="async" fetchpriority="high"></picture>`;
  } else if (poster.isCover) {
    img = coverImg(poster.src, '', 'prg-player-poster', cat.landscape ? PLAYER_SIZES_WIDE : PLAYER_SIZES, Boolean(cat.landscape), hero);
  } else {
    img = picture({ src: poster.src, alt: '', width: isTall ? 540 : 480, height: isTall ? 960 : 600, className: 'prg-player-poster' });
  }
  return (
    `<div class="prg-player${poster.isCover ? ' prg-player--card' : ''}${cat.landscape ? ' prg-player--wide' : ''}" data-preview="${esc(preview.id)}" data-poster="${esc(poster.src)}"` +
    ` data-frame-title="${esc(previewFrameTitle(cat, preview, lang))}"` +
    captionedAttr(cat) +
    ` data-msg-loading="${esc(t.previewLoading)}" data-msg-unavailable="${esc(t.previewUnavailable)}" data-msg-network="${esc(t.previewNetwork)}">` +
    img +
    `<button type="button" class="prg-play" aria-label="${esc(fmt(t.playPreview, { d }))}">` +
    `<span class="prg-play-chip" aria-hidden="true">${ICON_PLAY}<span class="prg-play-label">${esc(fmt(t.playChip, { d }))}</span></span>` +
    `</button>` +
    `</div>` +
    `<p class="prg-player-msg" role="status" data-preview-msg hidden></p>`
  );
}

function previewSection(cat: CatalogCategory, lang: Lang, preview: ReadyVideo): string {
  const t = STRINGS[lang];
  // Превью тренировки (previewOf) не обязательно начало: другой заголовок
  const each = Boolean(preview.previewOf);
  return (
    `<section class="prg-section prg-preview" id="preview" aria-labelledby="prg-preview-title">` +
    `<div class="prg-preview-text">` +
    `<h2 class="prg-h2" id="prg-preview-title">${esc(each ? t.previewTitleEach : t.previewTitle)}</h2>` +
    `<p class="prg-lead">${esc(each ? t.previewTextEach : fmt(t.previewText, { part: previewPart(preview.durationSec, lang) }))}</p>` +
    `</div>` +
    playerBox(cat, lang, preview) +
    `</section>`
  );
}

function forWhomSection(cat: CatalogCategory, lang: Lang): string {
  const items = locList(cat.forWhom, lang);
  if (!items.length) return '';
  const t = STRINGS[lang];
  // Фото программы (поле photo в каталоге): на телефоне над списком, кадр 14:9 (photo.phone), чтобы блок
  // помещался в один экран; с 768 px справа от списка, кадр 5:4 (photo.src, 1000×800)
  const photo = cat.photo
    ? picture({
        src: cat.photo.src,
        phoneSrc: cat.photo.phone,
        alt: loc(cat.photo.alt, lang),
        width: 1000,
        height: 800,
        className: 'prg-for-img',
        pictureClass: 'prg-for-photo',
      })
    : '';
  return (
    `<section class="prg-section prg-for${photo ? ' prg-for--photo' : ''}" aria-labelledby="prg-for-title">` +
    photo +
    `<div class="prg-for-body">` +
    `<h2 class="prg-h2" id="prg-for-title">${esc(t.forWhomTitle)}</h2>` +
    `<ul class="prg-list">${items.map((i) => `<li>${esc(i)}</li>`).join('')}</ul>` +
    `</div>` +
    `</section>`
  );
}

/**
 * «После родов» (afterBirth в каталоге): первый вопрос мамы «а мне можно?». Когда нужен врач, видно сразу; случаи
 * раскрываются по одному (общий name у details), поэтому блок остаётся в один экран телефона.
 */
function afterBirthSection(cat: CatalogCategory, lang: Lang): string {
  const info = cat.afterBirth;
  if (!info) return '';
  const t = STRINGS[lang];
  const cases = info.cases
    .map((c) => {
      const ask = c.ask
        ? ` <a href="${esc(telegramLink(loc(c.ask, lang)))}" target="_blank" rel="noopener">${esc(t.birthAsk)}</a>`
        : '';
      return `<details class="prg-faq-item" name="after-birth"><summary>${esc(loc(c.label, lang))}</summary><p>${esc(loc(c.text, lang))}${ask}</p></details>`;
    })
    .join('');
  return (
    `<section class="prg-section prg-birth" aria-labelledby="prg-birth-title">` +
    `<h2 class="prg-h2" id="prg-birth-title">${esc(t.birthTitle)}</h2>` +
    `<p class="prg-meta">${esc(t.birthMeta)}</p>` +
    `<div class="prg-faq-list">${cases}</div>` +
    `<p class="prg-note"><strong>${esc(t.birthClearance)}</strong> ${esc(loc(info.clearance, lang))}</p>` +
    `</section>`
  );
}

function insideSection(cat: CatalogCategory, lang: Lang, preview: (CatalogVideo & { durationSec: number }) | null): string {
  const t = STRINGS[lang];
  const equipment = loc(cat.equipment, lang);
  const equipmentNote = equipment ? `<p class="prg-note">${esc(fmt(t.equipment, { list: equipment }))}</p>` : '';
  const mains = mainVideos(cat);
  // «Скоро», но список тренировок уже есть: названия и «что понадобится», без длительности и замков
  if (isComingSoon(cat) && mains.length) {
    const items = mains
      .map(
        (v) =>
          `<li><div class="prg-item prg-item--soon">` +
          `<span class="prg-item-body"><span class="prg-item-title">${esc(loc(v.title, lang))}</span>` +
          videoEquipment(v, lang, 'prg-item-equip') +
          `</span></div></li>`,
      )
      .join('');
    return (
      `<section class="prg-section prg-inside" aria-labelledby="prg-inside-title">` +
      `<h2 class="prg-h2" id="prg-inside-title">${esc(t.insideTitle)}</h2>` +
      `<p class="prg-meta">${esc(`${mains.length} ${plural(mains.length, t.workoutForms, lang)}${SEP}${t.soon}`)}</p>` +
      `<ul class="prg-items prg-items--compact">${items}</ul>` +
      equipmentNote +
      `</section>`
    );
  }
  if (isComingSoon(cat)) {
    return (
      `<section class="prg-section prg-inside" aria-labelledby="prg-inside-title">` +
      `<h2 class="prg-h2" id="prg-inside-title">${esc(t.insideTitle)}</h2>` +
      `<p class="prg-meta prg-inside-soon">${esc(t.soonInside)}</p>` +
      equipmentNote +
      `</section>`
    );
  }
  if (hasWorkoutCovers(cat)) return insideLane(cat, lang, equipmentNote);
  const rows: string[] = [];
  if (preview) {
    rows.push(
      `<li><a class="prg-item prg-item--free" href="#preview" data-preview-play>` +
        `<span class="prg-item-body"><span class="prg-item-title">${esc(loc(preview.title, lang))}</span>` +
        `<span class="prg-item-meta">${esc(duration(preview.durationSec, lang) + SEP + t.freeMark)}</span></span>` +
        `<span class="prg-item-state prg-item-state--play">${ICON_PLAY}<span class="visually-hidden">${esc(t.watchPreview)}</span></span>` +
        `</a></li>`,
    );
  }
  for (const v of mains) {
    const descText = loc(v.description, lang).trim();
    const desc = descText ? `<span class="prg-item-desc">${esc(descText)}</span>` : '';
    rows.push(
      `<li><div class="prg-item prg-item--locked">` +
        `<span class="prg-item-body"><span class="prg-item-title">${esc(loc(v.title, lang))}</span>` +
        videoEquipment(v, lang, 'prg-item-equip') +
        `<span class="prg-item-meta">${esc(duration(v.durationSec ?? 0, lang))}</span>${desc}</span>` +
        `<span class="prg-item-state">${ICON_LOCK}<span class="visually-hidden">${esc(t.lockedLabel)}</span></span>` +
        `</div></li>`,
    );
  }
  return (
    `<section class="prg-section prg-inside" aria-labelledby="prg-inside-title">` +
    `<h2 class="prg-h2" id="prg-inside-title">${esc(t.insideTitle)}</h2>` +
    `<p class="prg-meta">${esc(countMeta(cat, lang))}</p>` +
    `<ul class="prg-items${mains.length > 4 ? ' prg-items--compact' : ''}">${rows.join('')}</ul>` +
    rollingNote(cat, lang) +
    equipmentNote +
    `</section>`
  );
}

/** Размер карточки ленты: на телефоне около половины ширины, с 768 px колонка сетки. */
const EP_SIZES = '(min-width: 768px) 11rem, 48vw';
/** Горизонтальная обложка в ленте: на телефоне почти во всю ширину, с 768 px колонка сетки. */
const EP_SIZES_WIDE = '(min-width: 768px) 20rem, 82vw';

/**
 * «Что внутри» лентой карточек: обложка 9:16, краткое описание, кнопка своего превью.
 * RU: название и длительность вшиты в обложку, текстом не дублируем. EN и тренировка без обложки:
 * название и длительность текстом под картинкой (на обложке русский текст). «Что понадобится» у обложки в alt.
 */
function insideLane(cat: CatalogCategory, lang: Lang, equipmentNote: string): string {
  const t = STRINGS[lang];
  // Вступительное видео и разминка стоят в ленте первыми
  const mains = [...warmupVideos(cat), ...mainVideos(cat)];
  const cards = mains
    .map((v) => {
      const title = loc(v.title, lang);
      const d = duration(v.durationSec ?? 0, lang);
      const eq = loc(v.equipment, lang).trim();
      const showText = lang !== 'ru' || !v.cover;
      const image = v.cover
        ? coverImg(
            v.cover,
            fmt(t.epAlt, { title, d }) + (eq ? `. ${fmt(t.videoEquipment, { list: eq })}` : ''),
            'prg-ep-cover',
            cat.landscape ? EP_SIZES_WIDE : EP_SIZES,
            Boolean(cat.landscape),
          )
        : picture({ src: coverOf(cat), alt: '', width: 480, height: 600, className: 'prg-ep-cover', pictureClass: 'prg-ep-picture' });
      const text = showText
        ? `<p class="prg-ep-title">${esc(title)}</p>` +
          `<p class="prg-ep-meta">${esc(d)}</p>` +
          // «Что понадобится» строкой только без обложки; у обложки он в alt (иначе EN-лента выше экрана)
          (eq && !v.cover ? `<p class="prg-ep-equip">${esc(fmt(t.videoEquipment, { list: eq }))}</p>` : '')
        : '';
      const descText = loc(v.description, lang).trim();
      const desc = descText ? `<p class="prg-ep-desc">${esc(descText)}</p>` : '';
      const preview = previewOfVideo(cat, v.id) as ReadyVideo | null;
      let action = '';
      if (preview) {
        const pd = duration(preview.durationSec, lang);
        const poster = previewPosterOf(cat, preview);
        action =
          `<div class="prg-ep-actions">` +
          `<a class="cab-secondary prg-ep-play" href="#preview" data-preview-play data-preview-pick="${esc(preview.id)}"` +
          ` data-poster="${esc(poster.src)}" data-poster-small="${esc(poster.isCover ? coverSmall(poster.src) : '')}"` +
          ` data-frame-title="${esc(previewFrameTitle(cat, preview, lang))}"` +
          ` data-play-chip="${esc(fmt(t.playChip, { d: pd }))}" data-play-aria="${esc(fmt(t.playPreview, { d: pd }))}"` +
          ` aria-label="${esc(fmt(t.epPreviewAria, { title, d: pd }))}">${esc(fmt(t.epPreview, { d: pd }))}</a>` +
          `</div>`;
      }
      return `<li class="prg-ep">${image}${text}${desc}${action}</li>`;
    })
    .join('');
  return (
    `<section class="prg-section prg-inside prg-inside--eps" aria-labelledby="prg-inside-title">` +
    `<h2 class="prg-h2" id="prg-inside-title">${esc(t.insideTitle)}</h2>` +
    `<p class="prg-meta">${esc(countMeta(cat, lang))}</p>` +
    `<ul class="prg-eps${lang !== 'ru' ? ' prg-eps--text' : ''}${cat.landscape ? ' prg-eps--wide' : ''}">${cards}</ul>` +
    rollingNote(cat, lang) +
    equipmentNote +
    `</section>`
  );
}

function aboutSection(lang: Lang): string {
  const t = STRINGS[lang];
  return (
    `<section class="prg-section prg-about" aria-labelledby="prg-about-title">` +
    `<div class="prg-about-box">` +
    picture({
      src: '/assets/images/lily-court-480.jpg?v=1',
      alt: t.aboutAlt,
      width: 480,
      height: 600,
      className: 'prg-about-img',
      pictureClass: 'prg-about-photo',
    }) +
    `<div class="prg-about-body">` +
    `<h2 class="prg-h2" id="prg-about-title">${esc(t.aboutTitle)}</h2>` +
    `<p class="prg-about-text">${esc(t.aboutText)}</p>` +
    `<a class="cab-link" href="${t.prefix}/#about">${esc(t.aboutLink)}</a>` +
    `</div>` +
    `</div>` +
    `</section>`
  );
}

/**
 * Отзывы перед блоком покупки: три карточки с главной про домашние тренировки (server/pages/reviews.ts).
 * Добавлены 04.12.2026 после синтетического теста (на странице программы не было ни одного отзыва) и слова Михаила
 * «добавь отзывы на страницу программы». Это отзывы о занятиях с Лилей, а не об этой программе: так и сказано строкой
 * под заголовком. Вид карточки тот же, что на главной (components.css); длинный текст сворачивает js/more.js.
 */
function reviewsSection(lang: Lang): string {
  const t = STRINGS[lang];
  const cards = PROGRAM_REVIEWS.map((r, i) => {
    const id = `prg-review-${i + 1}`;
    return (
      `<li class="testimonial-card">` +
      picture({
        src: `/assets/images/reviews/${r.photo}.jpg?v=${r.photoVersion}`,
        alt: loc(r.alt, lang),
        width: 720,
        height: 576,
        className: 'prg-review-img',
        pictureClass: 'testimonial-photo',
      }) +
      `<p class="testimonial-text" id="${id}">${esc(loc(r.text, lang))}</p>` +
      `<button type="button" class="testimonial-more" aria-controls="${id}" aria-expanded="false" data-more="${esc(t.reviewsMore)}" data-less="${esc(t.reviewsLess)}" hidden>${esc(t.reviewsMore)}</button>` +
      `<p class="testimonial-author">${esc(loc(r.author, lang))}</p>` +
      `</li>`
    );
  }).join('');
  return (
    `<section class="prg-section prg-reviews" aria-labelledby="prg-reviews-title">` +
    `<h2 class="prg-h2" id="prg-reviews-title">${esc(t.reviewsTitle)}</h2>` +
    `<p class="prg-meta">${esc(t.reviewsMeta)}</p>` +
    `<ul class="prg-reviews-list">${cards}</ul>` +
    `<a class="cab-link prg-reviews-all" href="${t.prefix}/#results">${esc(t.reviewsAll)}</a>` +
    `</section>`
  );
}

/** «Скоро» вместо блока покупки: цена, «Программа скоро появится» и вопрос Лиле в Telegram. */
function soonSection(cat: CatalogCategory, lang: Lang): string {
  const t = STRINGS[lang];
  const title = loc(cat.title, lang);
  const price = formatPrice(cat.price, lang);
  const lesson = freeLessonVideo();
  return (
    `<section class="prg-section prg-buy prg-buy--soon" id="buy" aria-labelledby="prg-buy-title">` +
    `<div class="prg-buy-box">` +
    `<h2 class="prg-h2" id="prg-buy-title">${esc(t.soonTitle)}</h2>` +
    (cat.price
      ? `<p class="prg-price prg-price--big"><span class="prg-price-value">${esc(price)}</span><span class="prg-price-note">${esc(fmt(t.buyFor, { title }))}</span></p>`
      : '') +
    // Лист ожидания: почта для одного письма «программа открылась» (js/waitlist.js → /api/waitlist)
    `<form class="prg-wait" id="wait" data-waitlist="${esc(cat.slug)}" novalidate>` +
    `<p class="prg-wait-text" id="wait-text">${esc(t.waitText)}</p>` +
    `<label class="visually-hidden" for="wait-email">${esc(t.waitEmail)}</label>` +
    `<input class="cab-input prg-wait-input" type="email" id="wait-email" name="email" autocomplete="email" inputmode="email" required placeholder="${esc(t.waitEmail)}" aria-describedby="wait-text">` +
    `<button type="submit" class="btn-primary prg-wait-btn">${esc(t.waitButton)}</button>` +
    `<p class="prg-wait-msg" role="status" aria-live="polite" hidden></p>` +
    `</form>` +
    // Пока программа закрыта, есть чем заняться сейчас: бесплатный урок (роль теста ушла с этой страницы ни с чем)
    (lesson
      ? `<p class="prg-note prg-soon-free">${esc(
          t.soonFree.replace('{title}', loc(lesson.title, lang)).replace('{length}', duration(lesson.durationSec ?? 0, lang)),
        ).replace('{link}', `<a href="${t.prefix}/free/">${esc(t.soonFreeLink)}</a>`)}</p>`
      : '') +
    `<div class="prg-actions">` +
    `<a class="cab-secondary" href="${esc(telegramLink(fmt(t.telegramQuestion, { title })))}" target="_blank" rel="noopener" data-soon-write>${esc(t.soonWrite)}</a>` +
    askLink(lang, title, 'cab-secondary') +
    `</div>` +
    `</div>` +
    `</section>`
  );
}

function buySection(cat: CatalogCategory, lang: Lang): string {
  const t = STRINGS[lang];
  const title = loc(cat.title, lang);
  const price = formatPrice(cat.price, lang);
  const deal = bundleDeal(lang);
  // Оплата из России: ссылка в строке под кнопками. Вторая кнопка под «Купить» теперь «Задать вопрос»,
  // третья кнопка в один экран телефона не помещается.
  const russia =
    `<p class="prg-pay-note"><a href="${esc(telegramLink(fmt(t.telegramRussia, { title })))}" target="_blank" rel="noopener" data-russia-pay>` +
    `${esc(t.russiaPay)}</a>${esc(t.russiaPayTail)}</p>`;
  // Подарочный сертификат: страница /gift/ с этой программой
  const gift =
    `<p class="prg-pay-note"><a href="${t.prefix}/gift/?program=${encodeURIComponent(cat.slug)}" data-gift-link>${esc(t.giftLink)}</a>${esc(t.giftTail)}</p>`;
  const bundleTitle = deal ? loc(deal.bundle.title, lang) || t.bundleTitle : '';
  // Язык видео: строка только на английской странице, с субтитрами или без
  const language = hasEnglishSubtitles(cat) ? t.videoLanguageSubtitles : t.videoLanguage;
  return (
    `<section class="prg-section prg-buy" id="buy" aria-labelledby="prg-buy-title">` +
    `<div class="prg-buy-box">` +
    `<h2 class="prg-h2" id="prg-buy-title">${esc(
      cat.accessUntil
        ? fmt(t.buyTitleUntil, { date: dayMonth(cat.accessUntil, lang) })
        : accessTerm(cat)
          ? fmt(t.buyTitleTerm, accessVars(accessTerm(cat)!, lang))
          : t.buyTitle,
    )}</h2>` +
    // Объявленное повышение цены стоит на месте подписи «программа «…»»: новой строки нет, блок остаётся в один экран
    `<p class="prg-price prg-price--big"><span class="prg-price-value">${esc(price)}${priceWasHtml(cat, lang) ? ' ' + priceWasHtml(cat, lang) : ''}</span><span class="prg-price-note">${esc(priceRiseNote(cat, lang) || fmt(t.buyFor, { title }))}</span></p>` +
    `<ul class="prg-list prg-list--compact">${[
      ...t.buyPoints,
      ...(language ? [language] : []),
      ...(upcomingCount(cat) ? [buyPointRolling(cat, lang)] : []),
    ]
      .map((p) => `<li>${esc(p)}</li>`)
      .join('')}</ul>` +
    `<div class="prg-actions" data-buy-main>${buyButton(cat.slug, title, price, fmt(t.buy, { price }))}${askLink(lang, title, 'cab-secondary')}</div>` +
    gift +
    russia +
    (deal && deal.sum && !deal.soon
      ? `<p class="prg-bundle-offer">${buyButton(deal.bundle.slug, bundleTitle, deal.price, fmt(t.bundleOffer, { price: deal.price, sum: deal.sum }), 'cab-link')}</p>`
      : '') +
    `</div>` +
    `</section>`
  );
}

/** Липкая полоса покупки на телефоне: program.js показывает её, когда обе главные кнопки «Купить» вне экрана. */
function stickyBuy(cat: CatalogCategory, lang: Lang): string {
  const t = STRINGS[lang];
  const title = loc(cat.title, lang);
  const price = formatPrice(cat.price, lang);
  return (
    `<div class="prg-sticky" data-sticky-buy role="region" aria-label="${esc(t.stickyLabel)}">` +
    `<p class="prg-sticky-price"><span class="prg-sticky-title">${esc(title)}</span><span class="prg-price-value">${esc(price)}</span></p>` +
    buyButton(cat.slug, title, price, t.buyShort) +
    `</div>`
  );
}

function faqSection(cat: CatalogCategory, lang: Lang): string {
  const t = STRINGS[lang];
  const title = loc(cat.title, lang);
  const own = (cat.faq ?? []).map((f) => ({ q: loc(f.q, lang), a: esc(loc(f.a, lang)) }));
  // Общие вопросы про оплату и доступ: только у программы с ценой. Объявленную программу купить нельзя,
  // а срок её доступа ещё не решён: «видео остаётся навсегда» было бы обещанием, которого никто не давал.
  const general = (cat.price ? t.faq : []).map((f) => {
    let a = esc(
      cat.accessUntil && f.aUntil
        ? fmt(f.aUntil, { date: dayMonth(cat.accessUntil, lang) })
        : accessTerm(cat) && f.aTerm
          ? fmt(f.aTerm, accessVars(accessTerm(cat)!, lang))
          : f.a,
    );
    if (f.link === 'telegram-russia' || f.link === 'telegram-question') {
      const hello = f.link === 'telegram-russia' ? t.telegramRussia : t.telegramQuestion;
      a += ` <a href="${esc(telegramLink(fmt(hello, { title })))}" target="_blank" rel="noopener">${esc(t.faqTelegramLink)}</a>`;
    }
    return { q: f.q, a };
  });
  const items = [...own, ...general]
    .map((f) => `<details class="prg-faq-item"><summary>${esc(f.q)}</summary><p>${f.a}</p></details>`)
    .join('');
  return (
    `<section class="prg-section prg-faq" aria-labelledby="prg-faq-title">` +
    (items
      ? `<h2 class="prg-h2" id="prg-faq-title">${esc(t.faqTitle)}</h2>` + `<div class="prg-faq-list">${items}</div>`
      : `<h2 class="visually-hidden" id="prg-faq-title">${esc(t.faqTitle)}</h2>`) +
    `<p class="ask-more">${esc(t.askMore)} ${askLink(lang, title, '')}</p>` +
    `</section>`
  );
}

/** Продающая страница платной программы /programs/<slug>/ (EN /en/programs/<slug>/). */
export function renderProgramPage(cat: CatalogCategory, lang: Lang): string {
  const t = STRINGS[lang];
  const title = loc(cat.title, lang);
  const path = `/programs/${cat.slug}/`;
  const url = pageUrl(lang, path);
  const soon = isComingSoon(cat);
  // «Скоро»: превью не показываем, даже если оно есть, покупки и липкой полосы нет
  const preview = soon ? null : previewVideo(cat);
  const cover = coverOf(cat);
  const description =
    loc(cat.description, lang) ||
    `${title}: ${loc(cat.subtitle, lang)}. ${countMeta(cat, lang).replace(/ /g, ' ')}, ${accessText(cat, lang)}.`;
  // Цены нет только у объявленной программы: она всегда «Скоро», в разметке обычная страница без цены
  const price = cat.price;
  const image = `${SITE}${cover}`;

  // Живой первый экран (heroLive): петля и минута наверху, плеер превью тренировок ниже, после «Что внутри».
  // Иначе у горизонтальной программы с превью плеер стоит на первом экране, отдельного блока превью нет
  const live = heroLiveOf(cat);
  const playerFirst = !live && heroHasPlayer(cat, preview);
  const body =
    (live
      ? heroLiveSection(cat, lang, live)
      : playerFirst
        ? heroPlayerSection(cat, lang, preview)
        : heroSection(cat, lang, preview) + (preview ? previewSection(cat, lang, preview) : '')) +
    // Лента карточек идёт на всю ширину, «Для кого» тогда без пары
    (hasWorkoutCovers(cat)
      ? forWhomSection(cat, lang) + afterBirthSection(cat, lang) + insideSection(cat, lang, preview)
      : `<div class="prg-pair">` + forWhomSection(cat, lang) + insideSection(cat, lang, preview) + `</div>` + afterBirthSection(cat, lang)) +
    (live && preview ? previewSection(cat, lang, preview) : '') +
    aboutSection(lang) +
    reviewsSection(lang) +
    (soon ? soonSection(cat, lang) : buySection(cat, lang)) +
    faqSection(cat, lang) +
    (soon || cat.free || !cat.price ? '' : stickyBuy(cat, lang));

  return renderDocument({
    lang,
    title: fmt(t.programDocTitle, { title }),
    description,
    path,
    ogType: price ? 'product' : 'website',
    image: { url: image, width: 480, height: 600, alt: fmt(t.imageAlt, { title }) },
    head:
      (price
        ? `<meta property="product:price:amount" content="${schemaPrice(price)}">\n` +
          `<meta property="product:price:currency" content="${esc(price.currency.toUpperCase())}">\n`
        : '') +
      // Заранее грузится картинка первого экрана: обложка программы или, у страницы с плеером, его кадр
      // (обложка тренировки лежит только в jpg и заранее не грузится)
      (live
        ? `<link rel="preload" as="image" href="${esc(live.poster)}" fetchpriority="high">`
        : playerFirst
        ? cat.heroPoster
          ? `<link rel="preload" as="image" type="image/webp" imagesrcset="${esc(heroFrame(cat.heroPoster).webp)}" imagesizes="${esc(PLAYER_SIZES_WIDE)}" fetchpriority="high">`
          : ''
        : `<link rel="preload" as="image" type="image/webp" href="${esc(cover.replace(/\.jpe?g$/i, '.webp'))}" fetchpriority="high">`),
    // Google принимает Product только с offers, review или aggregateRating (Search Console 12.12.2026, «Описания товара»).
    // «Скоро»: купить нельзя (PreOrder обещал бы заказ, которого нет), отзывов о самой программе нет,
    // поэтому такая страница в разметке обычная страница. Продажа открылась: разметка товара с ценой возвращается сама.
    structuredData: soon || !price
      ? {
          '@context': 'https://schema.org',
          '@type': 'WebPage',
          name: title,
          description,
          url,
          inLanguage: lang,
          primaryImageOfPage: { '@type': 'ImageObject', url: image },
        }
      : {
          '@context': 'https://schema.org',
          '@type': 'Product',
          name: title,
          description,
          image,
          url,
          brand: { '@type': 'Brand', name: 'Lily' },
          offers: {
            '@type': 'Offer',
            url,
            price: schemaPrice(price),
            priceCurrency: price.currency.toUpperCase(),
            // Цена действует до этого дня включительно: дальше объявленное повышение (priceRise в каталоге)
            ...(priceRise(cat) ? { priceValidUntil: priceRise(cat)!.until } : {}),
            availability: 'https://schema.org/InStock',
          },
        },
    current: 'program',
    body,
    withPlayer: !soon,
    withWaitlist: soon,
    telegramText: fmt(t.telegramQuestion, { title }),
  });
}
