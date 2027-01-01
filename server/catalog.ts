import raw from '../content/catalog.json';

export interface Localized {
  ru: string;
  en?: string;
}

export interface Price {
  amount: number;
  currency: string;
}

export interface CatalogVideo {
  id: string;
  title: Localized;
  description?: Localized;
  /** null, пока видео не загружено: такое видео не готово. */
  durationSec: number | null;
  /**
   * День выхода «ГГГГ-ММ-ДД» у места под будущую тренировку программы, которая выходит частями. Только для показа
   * («Выйдет 7 декабря»): само видео открывается, когда в каталог вписан его UID. Прошедшая дата не показывается.
   */
  releaseDate?: string;
  preview: boolean;
  provider: string;
  /** UID в Cloudflare Stream; null = видео ещё не загружено (не готово, проиграть нельзя). */
  providerVideoId: string | null;
  /** «Что понадобится для тренировки», строчными: «коврик и полотенце». */
  equipment?: Localized;
  /** Обложка 9:16, путь от корня сайта: /assets/images/programs/<slug>/01.jpg (1080×1920).
   *  Рядом всегда лежит уменьшенная копия 480×853 с суффиксом -480: 01-480.jpg.
   *  В программе с landscape обложка 16:9: 1920×1080 и копия 854×480. */
  cover?: string;
  /** Только у превью: id основного видео, к которому оно относится. */
  previewOf?: string;
  /**
   * Разминка программы: её делают перед каждой тренировкой. Это не тренировка: в счёт «8 тренировок», в прогресс и в правило
   * «Скоро» не входит. Доступ как у тренировок (право на программу). В кабинете стоит первой и есть ссылка с каждой тренировки.
   */
  warmup?: boolean;
  /**
   * Вступительное видео программы: его смотрят первым, до тренировок (в `glutes` это «Как дышать»).
   * Как и разминка, это не тренировка: в счёт, прогресс и правило «Скоро» не входит; доступ как у тренировок.
   * В кабинете стоит над кнопкой «Начать».
   */
  intro?: boolean;
  /**
   * Языки субтитров, загруженных в Stream к этому видео (["en"]). Ставит scripts/captions.mjs вручную после загрузки.
   * На английских страницах плеер включает английскую дорожку сам (defaultTextTrack=en). Нет поля = субтитров нет.
   */
  captions?: string[];
  /**
   * Это видео горизонтальное 16:9, хотя программа вертикальная (с 25.12.2026: короткая тренировка в бесплатном разделе
   * рядом с вертикальным уроком). Обложка тогда 1920×1080 и копия 854×480. Нет поля = как у программы (её landscape).
   * В /api/catalog признак отдаётся у каждого видео уже посчитанным.
   */
  landscape?: boolean;
  /**
   * Подсказки к бесплатной тренировке для письма о ней (lead-workout-tips, server/email-chains.ts): на что Лиля просит
   * обращать внимание в этом видео, по её словам в кадре. До четырёх коротких абзацев на каждом языке, поровну.
   * Есть подсказки: пришедшей за этой тренировкой на третий день уходит письмо о ней, а не рецепт. В /api/catalog не идут.
   */
  tips?: { ru: string[]; en: string[] };
  /** Где это упражнение в программе, одной фразой: строка письма о тренировке перед ссылкой на программу. */
  inProgram?: Localized;
}

export interface LocalizedList {
  ru: string[];
  en?: string[];
}

export interface CatalogFaqItem {
  q: Localized;
  a: Localized;
}

export interface CatalogCategory {
  slug: string;
  title: Localized;
  subtitle?: Localized;
  /** Обложка 4:5 из кадра видео, путь от корня сайта (/assets/images/programs/<slug>.jpg). */
  cover?: string;
  /**
   * Фото для страницы программы, стоит в блоке «Для кого»: 5:4, 1000×800, рядом лежит .webp
   * (/assets/images/programs/<slug>/<имя>.jpg?v=1). Нет поля = блок без фото.
   * phone: кадр для телефона (до 768 px), 14:9, 980×630, тоже с .webp рядом. На телефоне блок с фото
   * обязан помещаться в один экран, поэтому кадр там шире и ближе. Без phone телефон обрежет src по центру.
   */
  photo?: { src: string; phone?: string; alt: Localized };
  free: boolean;
  published: boolean;
  /** Продажа закрыта вручную: на сайте программа стоит как «Скоро», купить нельзя. У кого доступ уже есть, смотрят как раньше. */
  salesPaused?: boolean;
  price: Price | null;
  /**
   * Объявленное повышение цены: до конца дня after («2027-01-10», время Мадрида) действует price, с полуночи amount
   * в той же валюте. Цена меняется сама, без выкладки: publishedCategories() отдаёт программу уже с новой ценой,
   * поэтому сайт, письма и оплата не расходятся. Пока дата впереди, сайт пишет «€69 до 10 января, потом €89».
   * Срок настоящий: писать его можно только тогда, когда цена действительно вырастет.
   */
  priceRise?: { after: string; amount: number };
  /**
   * Бесплатная тренировка-проба этой программы: video это id видео бесплатного раздела, page это страница, где её
   * получают за email (/free/glutes/, без /en). На первом экране страницы программы под кнопкой «Купить» стоит ссылка
   * «Попробовать бесплатно». Видео не готово или его нет в бесплатном разделе: ссылки нет.
   */
  /** of: id тренировки программы, из которой собрана бесплатная проба (необязательно). */
  freeWorkout?: { video: string; page: string; of?: string };
  /**
   * Оговорка программы: кому с ней нужно быть осторожной. Стоит в письме о программе у тех, кто пришёл за уроком
   * о диастазе, а не за тренировкой для ягодиц (server/email-chains.ts, lead-3).
   */
  caution?: Localized;
  /**
   * Блок «После родов» на странице программы: ответы Лили на «а мне можно?». clearance: когда нужно разрешение врача
   * (видно всегда), cases: случаи строками, ask: готовый вопрос Лиле в Telegram у случая, который решает она.
   * Тексты от её лица: менять только её словами. Помощник в чате берёт их отсюда же (programFacts).
   */
  afterBirth?: { clearance: Localized; cases: { label: Localized; text: Localized; ask?: Localized }[] };
  /** Продающая страница /programs/<slug>/: meta description и описание товара (до ~160 символов). */
  description?: Localized;
  /** Кадр 9:16 для превью-плеера (/assets/images/programs/<slug>-preview.jpg), иначе обложка. */
  previewPoster?: string;
  /**
   * Строка под заголовком на первом экране с плеером (программа с landscape и готовым превью), вместо subtitle:
   * что это и сколько, словами рекламы. Перевод строки в поле = новая строка на странице. Нет поля = subtitle.
   */
  heroText?: Localized;
  /**
   * Кадр 16:9 для плеера на первом экране: живой кадр из превью вместо обложки тренировки с текстом
   * (/assets/images/programs/<slug>/hero.jpg?v=1, 1280×720; рядом hero-480.jpg 854×480 и .webp обоих).
   * При замене кадра под прежним именем увеличь ?v=. Нет поля = обложка тренировки, как в блоке превью.
   */
  heroPoster?: string;
  /**
   * Живой первый экран (27.12.2026): фоном беззвучная петля настоящего упражнения, по нажатию минута с голосом Лили.
   * Файлы лежат на сайте (/assets/videos/<slug>/), не в Stream: обычный video на странице включает звук с первого
   * нажатия и в браузерах Apple, а плееру во фрейме нужно второе. loop: mp4 без звука, 6–8 секунд, шов склеен;
   * poster: jpg, первый кадр петли; minute: mp4 со звуком; minuteSec: её длина; captions: английские субтитры минуты
   * (WebVTT, включаются только на английской странице); hint: строка-подсказка по технике поверх петли.
   * При замене файла под прежним именем увеличь ?v=. У программы «Скоро» не показывается.
   */
  heroLive?: {
    loop: string;
    poster: string;
    minute: string;
    minuteSec: number;
    captions?: string;
    hint?: Localized;
  };
  /** «Что понадобится», строчными: «гантели и устойчивая ступенька». */
  equipment?: Localized;
  /** «Для кого»: 3–4 коротких пункта. */
  forWhom?: LocalizedList;
  /** Вопросы этой программы, идут перед общими. */
  faq?: CatalogFaqItem[];
  /** Срок доступа после покупки в днях. Нет поля (и нет accessMonths) = доступ бессрочный. */
  accessDays?: number;
  /**
   * Срок доступа в календарных месяцах, сильнее accessDays: купила 8 декабря, доступ до 8 февраля
   * (решение Лили и Михаила 08.12.2026 для «Круглых ягодиц»: «доступ два месяца»).
   */
  accessMonths?: number;
  /**
   * Доступ до даты включительно, «2027-01-31» (челлендж с общим концом). Сильнее accessDays: право любой покупки
   * кончается в конце этого дня по времени Мадрида. После даты программа снова «Скоро»: купить её нельзя.
   */
  accessUntil?: string;
  /**
   * Видео программы горизонтальные 16:9 (сняты камерой, не телефоном). Тогда обложки тренировок тоже 16:9:
   * 01.jpg 1920×1080 и 01-480.jpg 854×480; плеер и миниатюры на сайте становятся горизонтальными. Нет поля = вертикальные 9:16.
   */
  landscape?: boolean;
  /**
   * Программа выходит частями (челлендж): продаётся, как только готова первая тренировка. Неготовые тренировки
   * (без providerVideoId) это места под будущие: на страницах о них говорит счёт «открыта 1 из 8», в кабинете они «скоро».
   * Нет поля = обычное правило: продажа открывается, когда готовы все тренировки.
   */
  rolling?: boolean;
  /**
   * По каким дням выходят новые тренировки программы, которая выходит частями: «по понедельникам и четвергам»
   * (EN «every Monday and Thursday»). Подставляется в «Новые выходят …». Нет поля = «по мере выхода».
   */
  releaseDays?: Localized;
  videos: CatalogVideo[];
}

export interface CatalogBundle {
  slug: string;
  title: Localized;
  /** false = набор снят с сайта. Нет поля = опубликован. */
  published?: boolean;
  cover?: string;
  categories: '*' | string[];
  price: Price;
}

export interface Catalog {
  categories: CatalogCategory[];
  bundles: CatalogBundle[];
}

/** Источник правды: content/catalog.json (в бандл функций, не в публичные файлы). Копия, чтобы подмена в тестах не трогала сам JSON. */
export const catalog: Catalog = { ...(raw as unknown as Catalog) };

/**
 * Только для тестов: подменить каталог (tests/setup-catalog.ts ставит фикстуру с видео).
 * Объект catalog остаётся тем же, меняется содержимое, поэтому импортёры видят новый каталог.
 */
export function setCatalogForTests(next: Catalog): void {
  const copy = structuredClone(next);
  catalog.categories = copy.categories;
  catalog.bundles = copy.bundles;
}

/** Название программы или набора по области заказа. Ищет и среди снятых с сайта: чек должен называть покупку. */
export function scopeTitle(scope: string): Localized | null {
  return catalog.categories.find((c) => c.slug === scope)?.title ?? catalog.bundles.find((b) => b.slug === scope)?.title ?? null;
}

/** Копии программ с ценой после повышения: одна на программу, чтобы объект от вызова к вызову был тем же. */
const risen = new WeakMap<CatalogCategory, CatalogCategory>();
const dayEnds = new Map<string, number>();

function dayEnd(date: string): number {
  let end = dayEnds.get(date);
  if (end === undefined) {
    end = endOfDay(date);
    dayEnds.set(date, end);
  }
  return end;
}

/** Программа на сейчас: день priceRise.after прошёл, значит цена уже новая, а самого повышения в ней больше нет. */
function atNow(c: CatalogCategory, now: number): CatalogCategory {
  if (!c.priceRise || !c.price || now <= dayEnd(c.priceRise.after)) return c;
  let copy = risen.get(c);
  if (!copy) {
    copy = { ...c, price: { ...c.price, amount: c.priceRise.amount } };
    delete copy.priceRise;
    risen.set(c, copy);
  }
  return copy;
}

export function publishedCategories(now: number = Math.floor(Date.now() / 1000)): CatalogCategory[] {
  return catalog.categories.filter((c) => c.published).map((c) => atNow(c, now));
}

/** Следующий день: «2027-01-10» → «2027-01-11» (переход через месяц и год считает Date). */
export function nextDay(date: string): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + 1)).toISOString().slice(0, 10);
}

/** Бесплатная тренировка-проба программы (freeWorkout): страница и готовое видео бесплатного раздела; иначе null. */
export function freeWorkoutOf(cat: CatalogCategory): { page: string; video: CatalogVideo; of: number | null } | null {
  const trial = cat.freeWorkout;
  if (!trial) return null;
  // of: номер тренировки программы (с единицы), из которой собрана проба; нет поля или такой тренировки: null
  const index = trial.of ? cat.videos.filter(isMainVideo).findIndex((v) => v.id === trial.of) : -1;
  for (const free of publishedCategories().filter((c) => c.free)) {
    const video = free.videos.find((v) => v.id === trial.video && !v.preview && isVideoReady(v));
    if (video) return { page: trial.page, video, of: index >= 0 ? index + 1 : null };
  }
  return null;
}

/** Бесплатная проба первой программы, которую сейчас можно купить: ссылка под рецептами и на странице для Instagram. */
export function featuredFreeWorkout(): { page: string; video: CatalogVideo } | null {
  for (const cat of paidCategories()) {
    const trial = isComingSoon(cat) ? null : freeWorkoutOf(cat);
    if (trial) return trial;
  }
  return null;
}

/** Бесплатный урок страницы /free/: первое готовое видео бесплатного раздела, которое не проба какой-то программы. */
export function freeLessonVideo(): CatalogVideo | null {
  const trials = new Set(publishedCategories().map((c) => c.freeWorkout?.video));
  const free = publishedCategories().find((c) => c.free);
  return free?.videos.find((v) => !v.preview && isVideoReady(v) && !trials.has(v.id)) ?? null;
}

/** Объявленное повышение цены, пока оно впереди: до какого дня включительно цена прежняя и какой станет. */
export function priceRise(cat: CatalogCategory, now: number = Math.floor(Date.now() / 1000)): { until: string; price: Price } | null {
  if (!cat.priceRise || !cat.price || now > dayEnd(cat.priceRise.after)) return null;
  return { until: cat.priceRise.after, price: { ...cat.price, amount: cat.priceRise.amount } };
}

/** Платные опубликованные категории с ценой: то, что продают страницы /programs/. */
export function paidCategories(): CatalogCategory[] {
  return publishedCategories().filter((c) => !c.free);
}

/**
 * Программы, у которых цена уже есть. Объявленная программа (26.12.2026) стоит на сайте без цены: её решают Михаил
 * и Лиля, сайт её не выдумывает. Такая программа всегда «Скоро» (isComingSoon), у неё лист ожидания, а в набор
 * и в оплату она не попадает.
 */
export function pricedCategories(): CatalogCategory[] {
  return paidCategories().filter((c) => c.price !== null);
}

/** Тренировка программы: не превью, не разминка и не вступительное видео. */
export function isMainVideo(video: CatalogVideo): boolean {
  return !video.preview && !video.warmup && !video.intro;
}

/**
 * У программы английские субтитры: они есть у всех готовых видео, кроме превью (превью идут под музыку, без речи).
 * По этому правилу английская страница пишет «with English subtitles», а помощник и llms.txt говорят о субтитрах.
 * Нет ни одного готового видео: false.
 */
export function hasEnglishSubtitles(category: CatalogCategory): boolean {
  const spoken = category.videos.filter((v) => !v.preview && isVideoReady(v));
  return spoken.length > 0 && spoken.every((v) => v.captions?.includes('en') ?? false);
}

/** Видео готово: загружено в Stream (есть providerVideoId) и известна длительность. */
export function isVideoReady(video: CatalogVideo): boolean {
  return Boolean(video.providerVideoId) && typeof video.durationSec === 'number' && video.durationSec > 0;
}

/**
 * «Скоро»: в категории нет основных видео (превью не в счёт) или хотя бы одно основное ещё не готово.
 * Правило одно на весь сайт: купить нельзя, бесплатный урок без формы. Когда все основные видео готовы, продажа открывается сама.
 * Программа, которая выходит частями (rolling): «Скоро», только пока не готово ни одно основное видео.
 */
export function isComingSoon(category: CatalogCategory): boolean {
  if (category.salesPaused) return true;
  // Объявленная программа: цены ещё нет, продавать нечего, даже если видео уже загружены
  if (!category.free && !category.price) return true;
  const mains = category.videos.filter(isMainVideo);
  if (mains.length === 0) return true;
  if (category.rolling ? !mains.some(isVideoReady) : !mains.every(isVideoReady)) return true;
  // Программа с датой конца доступа (accessUntil): после этой даты продавать нечего
  // Продажа закрывается за час до конца доступа: страница оплаты живёт не меньше получаса, платить за минуты доступа незачем.
  return Boolean(category.accessUntil) && Math.floor(Date.now() / 1000) > endOfDay(category.accessUntil as string) - SALE_CLOSE_SEC;
}

/** За сколько до конца доступа (accessUntil) программа перестаёт продаваться. */
export const SALE_CLOSE_SEC = 60 * 60;

/**
 * Версия account.js, которую ждёт сервер (число из account.js?v=N и VERSION в самом файле; сверяет тест tests/ui).
 * Кабинет, открытый до выкладки, видит число больше своего и обновляет страницу, а не рисует новый каталог старым кодом.
 */
export const CABINET_CLIENT_VERSION = 36;

export type VideoKind = 'workout' | 'preview' | 'warmup' | 'intro';

/** Вид видео одним словом. Кабинет пропускает виды, которых не знает. */
export function videoKind(video: CatalogVideo): VideoKind {
  return video.preview ? 'preview' : video.intro ? 'intro' : video.warmup ? 'warmup' : 'workout';
}

/** Конец дня «ГГГГ-ММ-ДД» по времени Мадрида, секунды Unix (23:59:59 местного времени, зимой это 22:59:59 UTC). */
export function endOfDay(date: string): number {
  const [y, m, d] = date.split('-').map(Number);
  const utc = Date.UTC(y, m - 1, d, 23, 59, 59);
  const parts = new Intl.DateTimeFormat('en-GB', {
    timeZone: 'Europe/Madrid',
    hourCycle: 'h23',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).formatToParts(new Date(utc));
  const get = (type: string) => Number(parts.find((x) => x.type === type)?.value ?? 0);
  const shown = Date.UTC(get('year'), get('month') - 1, get('day'), get('hour'), get('minute'), get('second'));
  return Math.floor((utc - (shown - utc)) / 1000);
}

/** Срок доступа от выдачи: столько-то месяцев или дней; null у программы без срока и у программы с датой конца. */
export type AccessTerm = { n: number; unit: 'month' | 'day' };

export function accessTerm(
  cat: { accessMonths?: number | null; accessDays?: number | null; accessUntil?: string | null } | undefined,
): AccessTerm | null {
  if (!cat || cat.accessUntil) return null;
  if (typeof cat.accessMonths === 'number' && cat.accessMonths > 0) return { n: cat.accessMonths, unit: 'month' };
  if (typeof cat.accessDays === 'number' && cat.accessDays > 0) return { n: cat.accessDays, unit: 'day' };
  return null;
}

/**
 * Тот же момент через n календарных месяцев (по UTC): 8 декабря 12:07 → 8 февраля 12:07.
 * Если такого числа в месяце нет, последний день месяца: 31 декабря + 2 месяца = 28 февраля.
 */
export function addMonths(sec: number, n: number): number {
  const d = new Date(sec * 1000);
  const day = d.getUTCDate();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() + n);
  const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
  d.setUTCDate(Math.min(day, last));
  return Math.floor(d.getTime() / 1000);
}

/** Когда закончится право, выданное сейчас (секунды Unix); null = бессрочно. */
export function accessExpiresAt(scope: string, now: number): number | null {
  const category = catalog.categories.find((c) => c.slug === scope);
  if (category?.accessUntil) return endOfDay(category.accessUntil);
  const term = accessTerm(category);
  if (!term) return null;
  return term.unit === 'month' ? addMonths(now, term.n) : now + Math.round(term.n * 86400);
}

/** Платные опубликованные категории, которые входят в набор. */
export function bundleCategories(bundle: CatalogBundle): CatalogCategory[] {
  return pricedCategories().filter((c) => bundle.categories === '*' || bundle.categories.includes(c.slug));
}

/** Набор показывается и продаётся, только если он опубликован и в нём минимум две опубликованные платные программы. */
export function isBundleAvailable(bundle: CatalogBundle): boolean {
  return bundle.published !== false && bundleCategories(bundle).length >= 2;
}

export function availableBundles(): CatalogBundle[] {
  return catalog.bundles.filter(isBundleAvailable);
}

/** Набор «скоро», пока ни в одной его платной категории нет видео. */
export function isBundleComingSoon(bundle: CatalogBundle): boolean {
  return bundleCategories(bundle).every(isComingSoon);
}

/**
 * День выхода будущей тренировки («2026-12-07») или null: видео уже готово, даты нет либо этот день прошёл
 * (тогда на сайте снова «Скоро», а не обещание задним числом). День считается по времени Мадрида.
 */
export function upcomingRelease(video: CatalogVideo, nowSec: number = Math.floor(Date.now() / 1000)): string | null {
  if (isVideoReady(video) || !video.releaseDate) return null;
  return nowSec <= endOfDay(video.releaseDate) ? video.releaseDate : null;
}

/** Ближайший день выхода среди будущих тренировок программы или null. */
export function nextRelease(category: CatalogCategory, nowSec?: number): string | null {
  const dates = category.videos
    .filter(isMainVideo)
    .map((v) => upcomingRelease(v, nowSec))
    .filter((d): d is string => Boolean(d))
    .sort();
  return dates[0] ?? null;
}

/** Готовое видео опубликованной категории. Неготовое (без UID в Stream) как будто не существует: playback и прогресс 404. */
export function findVideo(id: string): { video: CatalogVideo & { providerVideoId: string; durationSec: number }; category: CatalogCategory } | null {
  for (const category of publishedCategories()) {
    const video = category.videos.find((v) => v.id === id && isVideoReady(v)) as
      | (CatalogVideo & { providerVideoId: string; durationSec: number })
      | undefined;
    if (video) return { video, category };
  }
  return null;
}

/** Уменьшенная копия обложки тренировки (480 px по ширине): 01.jpg → 01-480.jpg. */
export function coverSmall(cover: string): string {
  return cover.replace(/(\.[a-z0-9]+)$/i, '-480$1');
}

/** Готовое превью тренировки (previewOf = её id), иначе null. */
export function previewOfVideo(category: CatalogCategory, videoId: string): CatalogVideo | null {
  return category.videos.find((v) => v.preview && v.previewOf === videoId && isVideoReady(v)) ?? null;
}

/** Каталог для браузера: без provider и providerVideoId. */
export function publicCatalog() {
  return {
    client: CABINET_CLIENT_VERSION,
    categories: publishedCategories().map((c) => ({
      slug: c.slug,
      title: c.title,
      subtitle: c.subtitle ?? null,
      cover: c.cover ?? null,
      // что понадобится для программы: карточка «Хочешь заниматься дальше?» под бесплатной тренировкой в кабинете
      equipment: c.equipment ?? null,
      free: c.free,
      price: c.price,
      priceRise: priceRise(c),
      accessDays: c.accessDays ?? null,
      accessMonths: c.accessMonths ?? null,
      accessUntil: c.accessUntil ?? null,
      landscape: Boolean(c.landscape),
      rolling: Boolean(c.rolling),
      releaseDays: c.releaseDays ?? null,
      comingSoon: isComingSoon(c),
      videos: c.videos.map((v) => ({
        id: v.id,
        title: v.title,
        description: v.description ?? null,
        equipment: v.equipment ?? null,
        durationSec: v.durationSec ?? null,
        releaseDate: upcomingRelease(v),
        kind: videoKind(v),
        preview: v.preview,
        previewOf: v.previewOf ?? null,
        warmup: Boolean(v.warmup),
        intro: Boolean(v.intro),
        cover: v.cover ?? null,
        captions: v.captions ?? [],
        landscape: Boolean(v.landscape ?? c.landscape),
        ready: isVideoReady(v),
      })),
    })),
    bundles: availableBundles().map((b) => ({
      slug: b.slug,
      title: b.title,
      cover: b.cover ?? null,
      categories: b.categories,
      price: b.price,
      comingSoon: isBundleComingSoon(b),
    })),
  };
}

/** То, что можно купить: опубликованная платная категория или набор. */
export interface Sellable {
  scope: string;
  kind: 'category' | 'bundle';
  title: Localized;
  price: Price;
  /** Видео ещё нет: оформить оплату нельзя (409 coming_soon). Уже оплаченное вебхук всё равно засчитает. */
  comingSoon: boolean;
  /** Срок доступа в днях (только у категории с accessDays), иначе null. */
  accessDays: number | null;
  /** Срок доступа в месяцах (только у категории с accessMonths), иначе null. */
  accessMonths: number | null;
  /** Конец доступа у категории с accessUntil (секунды Unix), иначе null. */
  accessEndsAt: number | null;
}

export function findSellable(scope: string): Sellable | null {
  const category = publishedCategories().find((c) => c.slug === scope);
  if (category) {
    return !category.free && category.price
      ? { scope, kind: 'category', title: category.title, price: category.price, comingSoon: isComingSoon(category), accessDays: category.accessDays ?? null, accessMonths: category.accessMonths ?? null, accessEndsAt: category.accessUntil ? endOfDay(category.accessUntil) : null }
      : null;
  }
  const bundle = availableBundles().find((b) => b.slug === scope);
  return bundle
    ? { scope, kind: 'bundle', title: bundle.title, price: bundle.price, comingSoon: isBundleComingSoon(bundle), accessDays: null, accessMonths: null, accessEndsAt: null }
    : null;
}
