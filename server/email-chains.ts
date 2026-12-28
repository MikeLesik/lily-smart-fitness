import texts from '../content/emails.json';
import type { Env } from './env';
import { nowSec } from './db';
import { hmacHex, safeEqual } from './crypto';
import { hit } from './ratelimit';
import {
  endOfDay,
  findSellable,
  isMainVideo,
  isVideoReady,
  nextDay,
  paidCategories,
  priceRise,
  publishedCategories,
  type CatalogCategory,
  type CatalogVideo,
  type Price,
} from './catalog';
import { recipeGroups, recipePhoto, recipes, recipesInGroup, type Recipe } from './recipes';
import { SMALL_STYLE, TEXT_STYLE, buttonRow, formatDate, helpRow, letterShell, row, sendLetter, titleRow } from './email';
import { accessText, dayMonth, duration, fmt, formatPrice, loc, plural, priceWithRise, STRINGS, TELEGRAM } from './pages/i18n';
import { esc } from './pages/html';
import { linkAllowed, linkMaker } from './login-link';

/**
 * Письма-цепочки (декабрь 2026, этап B1 плана docs/PLAN-DEC-2026.md).
 *
 * После бесплатного урока (lead-1…lead-4, рецепты) только с согласием на письма;
 * входить по коду для них не нужно (LEAD_NEEDS_VERIFIED = false).
 * Пришедшей за бесплатной тренировкой (страница /free/glutes/, users.lead_video) первые два письма свои:
 * lead-1-workout и lead-2-workout вместо lead-1 и lead-2, в те же дни, и lead-workout-tips (о самой тренировке)
 * вместо рецепта третьего дня; lead-3 и lead-4 общие.
 * Служебные (start-nudge, new-workout, access-ending) всем, у кого есть доступ к программе и кто не отписался
 * (решение 2 Михаила). Доступ это оплата на сайте или ручная выдача: вручную доступ получают и те, кто платит
 * переводом, например в рублях (Михаил 14.12.2026: «все у кого есть доступ должны получать письма»).
 * Тексты в content/emails.json, здесь только правила: кому, когда и что подставить.
 *
 * Часы: GET /api/health (раз в 15 минут его открывает Worker lily-monitor, monitor-worker/) зовёт runEmailChains не чаще раза в 14 минут.
 * Письма уходят только при APP_ENV = production и EMAIL_CHAINS = on (chainsEnabled).
 * Пределы: 10 писем за запуск, 50 за сутки (запас Resend остаётся кодам входа), одной женщине одно письмо за 20 часов.
 * У каждого письма окно: срок прошёл, окно закрылось, письмо не уходит никогда (включение цепочки не будит старых лидов).
 * Запись в email_log ставится до отправки, первичный ключ не даёт второй; Resend отказал: запись удаляется,
 * письмо уйдёт в следующий запуск.
 */

export const LETTERS = [
  'lead-1',
  'lead-1-workout',
  'lead-recipe',
  'lead-workout-tips',
  'lead-2',
  'lead-2-workout',
  'lead-review',
  'lead-3',
  'lead-faq',
  'lead-4',
  'price-rise',
  'checkout-1',
  'checkout-2',
  'start-nudge',
  'new-workout',
  'access-ending',
] as const;
export type LetterKey = (typeof LETTERS)[number];

export interface DueLetter {
  userId: string;
  email: string;
  locale: 'ru' | 'en';
  letter: LetterKey;
  /** Ключ в email_log: lead-1, start-nudge:glutes, new-workout:glutes-04, access-ending:<id права>, checkout-1:glutes */
  logKey: string;
  vars: Record<string, string>;
  /** Письмо в ответ на её действие (checkout-1): не ждёт 20 часов после другого письма цепочки. */
  urgent?: boolean;
}

export interface Rendered {
  subject: string;
  text: string;
  html: string;
}

/** Служебным письмам согласие не нужно (решение 2 Михаила, 06.12.2026). true = служебные тоже только с галочкой. */
export const SERVICE_NEEDS_CONSENT = false;
/**
 * true = письма после первого (lead-2…lead-4) только тем, кто хоть раз вошёл по коду из письма (users.verified_at);
 * первое письмо уходит и без кода. false = все четыре письма уходят всем с галочкой, вошла она по коду или нет.
 * Сейчас false, решение Михаила 25.12.2026 («Все четыре»): оставившая почту, но не вошедшая, раньше не получала
 * ничего, потом одно напоминание; «почему только одним письмом хочешь ограничиться». Цена: галочку ставят до
 * проверки почты, поэтому чужой адрес, введённый в форму, получит четыре письма за восемь дней; в каждом есть
 * «Отписаться», заявок с одного адреса не больше 20 в час, писем цепочек не больше 50 в сутки.
 */
export const LEAD_NEEDS_VERIFIED = false;
/** Писем за один запуск. */
export const RUN_LIMIT = 10;
/** Писем цепочек за сутки (UTC): остальной дневной запас Resend остаётся кодам входа и письмам о покупке. */
export const DAY_LIMIT = 50;
/** Одной женщине не больше одного письма цепочек за это время. */
export const GAP_SEC = 20 * 3600;

const DAY = 86400;
const WEEK = 7 * DAY;

interface LeadSlot {
  letter: LetterKey;
  /** На какой день после якоря уходит письмо; окно у всех 3 дня. */
  day: number;
  /** Письмо того же дня для пришедшей за бесплатной тренировкой (страница /free/glutes/). */
  twin?: LetterKey;
  /** Письмо о программе: не уходит, если купить сейчас нечего. */
  program?: boolean;
}

/**
 * Первые две недели после заявки: семь писем через день (Михаил 26.12.2026 по итогам синтетического теста:
 * «пересмотреть периодичность рассылки»; с 25.12 те же семь писем шли каждый день, и роли отписывались на третьем).
 * Дальше раз в неделю (21-й, 28-й… день) письмо с рецептом, пока рецепты не кончатся: см. recipeOrder.
 * Покупка, ручная выдача доступа и отписка останавливают всё.
 */
const LEAD_WEEK: LeadSlot[] = [
  { letter: 'lead-1', day: 1, twin: 'lead-1-workout' },
  // Пришедшей за бесплатной тренировкой на третий день письмо о самой тренировке (26.12.2026, пятый прогон ролей:
  // рецепт и письмо о программе шли подряд «не о том, ради чего оставила почту», и роль отписывалась на втором из них).
  // Рецепты у неё начинаются с третьей недели. Письмо уходит, только если у тренировки в каталоге есть подсказки (tips).
  { letter: 'lead-recipe', day: 3, twin: 'lead-workout-tips' },
  // Письмо о программе стоит третьим, история Лили четвёртым (26.12.2026): с прежним порядком о программе шли
  // четыре письма подряд, и роли синтетического теста отписывались на первом из них.
  { letter: 'lead-3', day: 5, program: true },
  { letter: 'lead-2', day: 7, twin: 'lead-2-workout' },
  { letter: 'lead-review', day: 9, program: true },
  { letter: 'lead-faq', day: 11, program: true },
  { letter: 'lead-4', day: 13, program: true },
];
/** С какой недели после заявки идут еженедельные рецепты: третья (21-й день), первые две заняты письмами через день. */
const RECIPE_FROM_WEEK = 3;
const LEAD_WINDOW = 3 * DAY;
const LEAD_FIRST = DAY;
/**
 * Напоминание в день заявки (28.12.2026, решение Михаила «Письмо с кнопкой»): пришла за бесплатной тренировкой и не
 * запустила её. Первое письмо (lead-1-workout) уходит не через сутки, а в тот же вечер: не раньше чем через три часа
 * после заявки и только с 18:00 до 21:00 по Мадриду; не успело в этот вечер, уходит со следующего утра, с 9:00.
 * Через сутки после заявки действует обычное правило первого письма. Запустившей тренировку всё как раньше.
 * Зачем: из трёх заявок, открывших страницу тренировки, запуск не нажала ни одна, а первое письмо приходило через сутки.
 */
const EARLY_AFTER = 3 * 3600;
const EVENING_FROM = 18;
const EVENING_TO = 21;
const MORNING_FROM = 9;

const MADRID = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Madrid', hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit' });

/** День («2027-01-10») и час по времени Мадрида. */
function madridTime(sec: number): { date: string; hour: number } {
  const parts = MADRID.formatToParts(new Date(sec * 1000));
  const get = (type: string) => parts.find((x) => x.type === type)?.value ?? '';
  return { date: `${get('year')}-${get('month')}-${get('day')}`, hour: Number(get('hour')) };
}

/** Можно ли сейчас отправить напоминание в день заявки: вечер того же дня или любое время с 9:00 до 21:00 следующих дней. */
function earlyHour(anchor: number, now: number): boolean {
  if (now < anchor + EARLY_AFTER) return false;
  const at = madridTime(now);
  if (at.hour >= EVENING_TO) return false;
  return at.hour >= EVENING_FROM || (at.hour >= MORNING_FROM && at.date > madridTime(anchor).date);
}
/**
 * Письмо о повышении цены: окно открывается за 2 дня и 14 часов до конца последнего дня старой цены, то есть утром
 * (около 10:00 по Мадриду) за три дня до повышения: «до 10 января» = утро 8 января.
 */
const PRICE_RISE_BEFORE = 2 * DAY + 14 * 3600;
/** Брошенная оплата: первое письмо через час после начала оплаты, второе через сутки; через трое суток окно закрыто. */
const CHECKOUT_FIRST = 3600;
const CHECKOUT_SECOND = DAY;
const CHECKOUT_END = 3 * DAY;
const NUDGE_AFTER = 3 * DAY;
const NUDGE_WINDOW = 4 * DAY;
const NEW_WORKOUT_WINDOW = 3 * DAY;
const ENDING_BEFORE = 7 * DAY;

/** Вид письма: маркетинговое (нужна галочка) или служебное. */
export function letterKind(letter: LetterKey): 'marketing' | 'service' {
  return letter.startsWith('lead-') || letter === 'price-rise' ? 'marketing' : 'service';
}

/** Личное письмо от Лили простым текстом (style: personal в content/emails.json), а не в общем виде с карточкой. */
export function isPersonal(letter: LetterKey): boolean {
  return TEXTS[letter].ru.style === 'personal';
}

type Lang = 'ru' | 'en';

interface LetterText {
  subject: string;
  /** Скрытая строка рядом с темой. У личного письма её нет: рядом с темой почта показывает начало самого письма. */
  preheader?: string;
  paragraphs: string[];
  button: { text: string; href: string };
  /**
   * personal: письмо от Лили простым текстом, как написанное от руки: без знака, карточки и кнопки, одна ссылка
   * текстом и подпись (Михаил 25.12.2026 прислал такое письмо магазина о брошенной оплате: «внедрим у себя»).
   * Абзац, в котором только адрес, становится ссылкой. Без поля письмо в общем виде (letterShell).
   */
  style?: 'personal';
  signature?: string;
  /** Строка под подписью личного письма, как у письма с телефона: «Отправлено с iPhone» (Михаил 25.12.2026). */
  sentFrom?: string;
  /** После какого по счёту абзаца стоит фото письма (подстановки image и imageAlt); без поля фото нет. */
  imageAfter?: number;
  /**
   * Вторая ссылка письма строкой перед кнопкой: текст и короткая ссылка («…ждёт тебя в кабинете: открыть»).
   * Нужна той, кто оставила почту и видео так и не открыла: без неё к видео ведёт только первое письмо.
   */
  also?: LinkLine;
  /** Строка о программе перед кнопкой; стоит, только когда программу сейчас можно купить (подстановка slug). */
  offer?: LinkLine;
  /**
   * Абзац о том, как войти (подстановка {signIn} в paragraphs): code, когда ссылки письма ведут в кабинет как есть
   * и войти нужно по коду; link, когда кнопка письма сама входит без кода (server/login-link.ts).
   */
  signIn?: { code: string; link: string };
}

/** Строка со ссылкой перед кнопкой письма: текст, слова ссылки и адрес на сайте (в них работают подстановки письма). */
interface LinkLine {
  text: string;
  link: string;
  href: string;
}

interface CommonText {
  unsubscribe: string;
  help: string;
  equipmentFallback: string;
  and: string;
  /** Строка о языке видео в письме о бесплатной тренировке: с субтитрами и без (в русском письме пусто). */
  workoutLanguageSubtitles: string;
  workoutLanguage: string;
  /** Последний абзац письма с рецептом: о программе, которую сейчас можно купить ({program} {price} {access}). */
  recipeOffer: LinkLine;
  /** Строка письма с рецептом о том, где смотреть приготовление: шаги на сайте или видео (у рецептов без шагов). */
  recipeSteps: string;
  recipeVideo: string;
  /** Напоминание о бесплатном видео тем, кто оставил почту и ни разу не вошёл по коду: строка со ссылкой перед кнопкой. */
  unopened: LinkLine;
  /** То же напоминание, когда ссылка письма сама входит без кода (server/login-link.ts). */
  unopenedOneTap: LinkLine;
  /** О программе, которая «Скоро» ({program}): конец оговорки в письме о программе у пришедших за уроком. */
  soonProgram: LinkLine;
}

const TEXTS = texts as unknown as Record<LetterKey, Record<Lang, LetterText>> & { _common: Record<Lang, CommonText> };

/** Цепочка включена: только боевой сайт и EMAIL_CHAINS = on. */
export function chainsEnabled(env: Env): boolean {
  return env.APP_ENV === 'production' && env.EMAIL_CHAINS === 'on';
}

// ---------------------------------------------------------------------------------------------------------------
// Подстановки: всё из каталога. dueLetters и sampleVars пользуются одними и теми же функциями, поэтому набор ключей
// у настоящего письма и у пробного один и тот же (это сверяет тест).

const QUOTES: Record<Lang, [string, string]> = { ru: ['«', '»'], en: ['“', '”'] };

function quote(text: string, l: Lang): string {
  return `${QUOTES[l][0]}${text}${QUOTES[l][1]}`;
}

/** ««A», «B» и «C»» */
function listJoin(items: string[], l: Lang): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} ${TEXTS._common[l].and} ${items[items.length - 1]}`;
}

function mainVideos(cat: CatalogCategory): CatalogVideo[] {
  return cat.videos.filter(isMainVideo);
}

function readyMainVideos(cat: CatalogCategory): CatalogVideo[] {
  return mainVideos(cat).filter(isVideoReady);
}

/** «8 тренировок» (EN «8 workouts») */
function workouts(n: number, l: Lang): string {
  return `${n} ${plural(n, STRINGS[l].workoutForms, l)}`;
}

/** После «из»: «из 1 тренировки», «из 8 тренировок» (EN «of 8 workouts»). */
function workoutsOf(n: number, l: Lang): string {
  if (l === 'en') return workouts(n, l);
  return `${n} ${n % 10 === 1 && n % 100 !== 11 ? 'тренировки' : 'тренировок'}`;
}

/** Длина тренировок: «26 мин» или «21–26 мин». */
function lengthOf(videos: CatalogVideo[], l: Lang): string {
  const secs = videos.map((v) => v.durationSec ?? 0).filter((s) => s > 0);
  if (!secs.length) return '';
  const lo = Math.min(...secs);
  const hi = Math.max(...secs);
  const a = duration(lo, l);
  const b = duration(hi, l);
  if (a === b) return a;
  // Секунды и минуты вместе бывают только у коротких видео: «50 с–2 мин»
  if (lo < 60) return `${a}–${b}`;
  const loMin = Math.round(lo / 60);
  const hiMin = Math.round(hi / 60);
  return loMin === hiMin ? b : fmt(STRINGS[l].minutes, { n: `${loMin}–${hiMin}` });
}

/** «Что понадобится»: у тренировки, иначе у программы, иначе «смотри в описании тренировки». */
function equipmentOf(cat: CatalogCategory, video: CatalogVideo | null, l: Lang): string {
  return loc(video?.equipment, l).trim() || loc(cat.equipment, l).trim() || TEXTS._common[l].equipmentFallback;
}

function freeLesson(): CatalogCategory | null {
  return publishedCategories().find((c) => c.free) ?? null;
}

/** Программа для lead-3 и lead-4: первая по порядку каталога, которую сейчас можно купить (не «Скоро»). */
export function leadProgram(): CatalogCategory | null {
  return paidCategories().find((c) => findSellable(c.slug)?.comingSoon === false) ?? null;
}

/** Готовые видео бесплатного раздела без превью: первым идёт урок, за ним короткие тренировки. */
function freeVideos(): CatalogVideo[] {
  return (freeLesson()?.videos ?? []).filter((v) => !v.preview && isVideoReady(v));
}

/** Бесплатная тренировка, за которой пришла лид (users.lead_video): готовое видео бесплатного раздела, иначе null. */
function freeWorkout(id: string | null): CatalogVideo | null {
  return (id && freeVideos().find((v) => v.id === id)) || null;
}

/** Урок называем по его видео: название и подзаголовок раздела описывают весь раздел (урок и тренировку). */
function lessonVars(l: Lang): Record<string, string> {
  const free = freeLesson();
  const lesson = loc(freeVideos()[0]?.title, l);
  return { lesson: lesson || (free && (loc(free.subtitle, l) || loc(free.title, l))) || (l === 'en' ? 'Free lesson' : 'Бесплатный урок') };
}

/** Письмо о бесплатной тренировке: название, о чём она, длина, что понадобится, язык видео и id для ссылки. */
function freeWorkoutVars(video: CatalogVideo, l: Lang): Record<string, string> {
  const c = TEXTS._common[l];
  return {
    workout: loc(video.title, l),
    about: loc(video.description, l).trim(),
    length: lengthOf([video], l),
    equipment: loc(video.equipment, l).trim() || c.equipmentFallback,
    language: video.captions?.includes('en') ? c.workoutLanguageSubtitles : c.workoutLanguage,
    videoId: video.id,
  };
}

/** Сколько подсказок несёт письмо о тренировке: абзацы {tip1}…{tip4} в content/emails.json. */
const TIPS_MAX = 4;

/** У бесплатной тренировки есть подсказки на обоих языках: о ней можно написать отдельное письмо. */
function hasTips(video: CatalogVideo | null): video is CatalogVideo {
  return !!video?.tips && video.tips.ru.length > 0 && video.tips.en.length > 0;
}

/**
 * Письмо о самой тренировке: подсказки из каталога (пустые абзацы пропадают) и, если программу сейчас можно купить,
 * строка о ней: где это упражнение в программе, сколько в ней тренировок и сколько длится одна. Цены в письме нет.
 */
function tipsVars(video: CatalogVideo, program: CatalogCategory | null, l: Lang): Record<string, string> {
  const tips = video.tips?.[l] ?? [];
  const out: Record<string, string> = { ...freeWorkoutVars(video, l) };
  for (let i = 0; i < TIPS_MAX; i++) out[`tip${i + 1}`] = (tips[i] ?? '').trim();
  if (program) {
    Object.assign(out, programVars(program, l), {
      inProgram: loc(video.inProgram, l).trim(),
      count: workouts(mainVideos(program).length, l),
      programLength: lengthOf(readyMainVideos(program), l),
    });
  }
  return out;
}

function programVars(cat: CatalogCategory, l: Lang): Record<string, string> {
  return { program: loc(cat.title, l), slug: cat.slug };
}

/**
 * Пришла за уроком о диастазе, а письмо о другой программе: программа, которая «Скоро», и лист ожидания на её странице
 * (подстановки soon и soonSlug, строка _common.soonProgram). Стоит во всех письмах о программе (Михаил 26.12.2026 о мамах
 * после родов: «надо вайт лист может сделать для них»). Пришедшей за тренировкой для ягодиц строка не нужна.
 */
function soonVars(cat: CatalogCategory, l: Lang, lesson: boolean): Record<string, string> {
  if (!lesson) return {};
  const soon = paidCategories().find((c) => c.slug !== cat.slug && findSellable(c.slug)?.comingSoon === true);
  return soon ? { soon: loc(soon.title, l), soonSlug: soon.slug } : {};
}

function lead3Vars(cat: CatalogCategory, l: Lang, lesson: boolean): Record<string, string> {
  const ready = readyMainVideos(cat);
  // Пришла за уроком о диастазе, а письмо о другой программе: её оговорка из каталога. Пришедшей за тренировкой
  // для ягодиц абзац не нужен, он пустой и пропадает.
  return {
    caution: lesson ? loc(cat.caution, l).trim() : '',
    ...soonVars(cat, l, lesson),
    ...programVars(cat, l),
    count: workouts(mainVideos(cat).length, l),
    open: fmt(plural(ready.length, STRINGS[l].openForms, l), { n: ready.length }),
    // «, сейчас открыто 7» только пока открыты не все: «8 тренировок, сейчас открыто 8» звучало машинно
    openTail:
      ready.length < mainVideos(cat).length
        ? (l === 'ru' ? ', сейчас ' : ', ') + fmt(plural(ready.length, STRINGS[l].openForms, l), { n: ready.length })
        : '',
    length: lengthOf(ready, l),
    equipment: equipmentOf(cat, null, l),
    // Цена со сроком и доступ уже в письме пятого дня (26.12.2026): раньше они появлялись только на девятый
    price: priceWithRise(cat, l),
    access: accessText(cat, l),
  };
}

function lead4Vars(cat: CatalogCategory, l: Lang, lesson: boolean): Record<string, string> {
  // Цена со сроком, пока объявленное повышение впереди: «€69 до 10 января, потом €89» (priceRise в каталоге).
  // Отзыв в письме о восстановлении после родов: пришедшей за уроком о диастазе рядом с ценой стоит оговорка программы.
  return { ...programVars(cat, l), ...soonVars(cat, l, lesson), price: priceWithRise(cat, l), access: accessText(cat, l), caution: lesson ? loc(cat.caution, l).trim() : '' };
}

/**
 * Порядок рецептов в письмах: по одному из каждого раздела по кругу (завтрак, основное, закуска, десерт, снова завтрак…),
 * внутри раздела как на сайте (первыми стоят рецепты с лучшими фото). Первый уходит на второй день, дальше по одному в неделю.
 */
export function recipeOrder(): Recipe[] {
  const groups = recipeGroups.map((g) => recipesInGroup(g.id));
  const out: Recipe[] = [];
  for (let i = 0; out.length < recipes.length && i < recipes.length; i++) {
    for (const list of groups) if (list[i]) out.push(list[i]);
  }
  return out;
}

/** Письмо с рецептом: название, слова Лили о нём, фото (маленькое, 400×500) и строка о программе, если её можно купить. */
const INGREDIENTS_MAX = 10;

/** Состав рецепта одной строкой через точку с запятой: в самих пунктах есть запятые («сёмга, 60–80 г»). */
function ingredientsLine(recipe: Recipe, l: Lang): string {
  const items = recipe.ingredients.flatMap((b) => b.items[l]);
  const more = items.length - INGREDIENTS_MAX;
  const shown = more > 0 ? items.slice(0, INGREDIENTS_MAX) : items;
  return shown.join('; ') + (more > 0 ? (l === 'ru' ? `; ещё ${more} на сайте` : `; ${more} more on the site`) : '');
}

export function recipeVars(recipe: Recipe, program: CatalogCategory | null, l: Lang): Record<string, string> {
  const title = loc(recipe.title, l);
  const c = TEXTS._common[l];
  return {
    title,
    intro: loc(recipe.intro, l).trim(),
    slug: recipe.slug,
    image: recipePhoto(recipe, true),
    imageAlt: title,
    // Состав прямо в письме (26.12.2026): «состав и шаги на сайте» без состава читалось как приманка. Длинный список
    // (два блока, сэндвич) обрезается на десяти строках.
    ingredients: ingredientsLine(recipe, l),
    // У двух рецептов шагов на сайте нет (процесс на видео в канале): письмо шагов не обещает
    howto: recipe.steps.ru.length ? c.recipeSteps : c.recipeVideo,
    // Цены в письме с рецептом нет: фраза «стоит €69 до 10 января…» слово в слово шла в трёх письмах недели.
    // Программа названа строкой со ссылкой (_common.recipeOffer): «загляни в программу» без ссылки вело в никуда.
    ...(program ? { program: loc(program.title, l), programSlug: program.slug } : {}),
  };
}

/** Письмо о повышении цены: до какого дня цена прежняя, с какого новая, обе цены и коротко о программе. */
function priceRiseVars(cat: CatalogCategory, rise: { until: string; price: Price }, l: Lang): Record<string, string> {
  return {
    ...programVars(cat, l),
    date: dayMonth(rise.until, l),
    next: dayMonth(nextDay(rise.until), l),
    price: formatPrice(cat.price, l),
    newPrice: formatPrice(rise.price, l),
    count: workouts(mainVideos(cat).length, l),
    length: lengthOf(readyMainVideos(cat), l),
    access: accessText(cat, l),
  };
}

/** Письма о брошенной оплате: программа, сколько тренировок и сколько длится одна, цена (со сроком) и срок доступа. */
function checkoutVars(cat: CatalogCategory, l: Lang): Record<string, string> {
  return {
    ...programVars(cat, l),
    count: workouts(mainVideos(cat).length, l),
    length: lengthOf(readyMainVideos(cat), l),
    price: priceWithRise(cat, l),
    access: accessText(cat, l),
    telegram: TELEGRAM,
  };
}

/** С чего начать: вступление, разминка, первая готовая тренировка (что из этого есть в программе). */
function startVars(cat: CatalogCategory, l: Lang): Record<string, string> {
  const ready = cat.videos.filter(isVideoReady);
  const first = ready.find(isMainVideo);
  const steps = [...ready.filter((v) => v.intro), ...ready.filter((v) => v.warmup), ...(first ? [first] : [])];
  // Сколько займёт первый заход целиком и что для него нужно (своё у разминки и у первой тренировки)
  const seconds = steps.reduce((sum, v) => sum + (v.durationSec ?? 0), 0);
  const needs = [...new Set(steps.map((v) => loc(v.equipment, l).trim()).filter(Boolean))];
  return {
    ...programVars(cat, l),
    steps: listJoin(steps.map((v) => quote(loc(v.title, l), l)), l),
    total: duration(Math.round(seconds / 60) * 60, l),
    equipment: needs.join(', ') || equipmentOf(cat, null, l),
  };
}

function workoutVars(cat: CatalogCategory, video: CatalogVideo, l: Lang): Record<string, string> {
  return {
    program: loc(cat.title, l),
    workout: loc(video.title, l),
    length: lengthOf([video], l),
    equipment: equipmentOf(cat, video, l),
    videoId: video.id,
  };
}

function endingVars(cat: CatalogCategory, expiresAt: number, done: number, l: Lang): Record<string, string> {
  return {
    ...programVars(cat, l),
    date: formatDate(expiresAt, l),
    done: String(done),
    count: workoutsOf(readyMainVideos(cat).length, l),
    // цена повторной покупки на день письма: к концу доступа она может быть уже выше, чем при покупке
    price: priceWithRise(cat, l),
    access: accessText(cat, l),
  };
}

/** Программа-заглушка для пробных писем, если в каталоге нет ни одной платной программы. */
const SAMPLE_PROGRAM: CatalogCategory = {
  slug: 'program',
  title: { ru: 'Программа', en: 'Program' },
  free: false,
  published: true,
  price: { amount: 6900, currency: 'eur' },
  accessMonths: 2,
  videos: [
    {
      id: 'program-01',
      title: { ru: 'Тренировка 1', en: 'Workout 1' },
      durationSec: 1500,
      preview: false,
      provider: 'stream',
      providerVideoId: 'sample',
    },
  ],
};

/** Подстановки для пробного письма и предпросмотра в админке: первая продающаяся программа каталога. */
export function sampleVars(letter: LetterKey, locale: 'ru' | 'en'): Record<string, string> {
  const cat = leadProgram() ?? paidCategories().find((c) => readyMainVideos(c).length > 0) ?? SAMPLE_PROGRAM;
  const ready = readyMainVideos(cat);
  switch (letter) {
    case 'lead-1':
      return lessonVars(locale);
    case 'lead-1-workout': {
      const videos = freeVideos();
      return freeWorkoutVars(videos[videos.length - 1] ?? SAMPLE_PROGRAM.videos[0], locale);
    }
    case 'lead-2':
    case 'lead-2-workout':
      return {};
    case 'lead-recipe':
      return recipeVars(recipeOrder()[0], leadProgram(), locale);
    case 'lead-workout-tips': {
      // пробное письмо: тренировка с подсказками, иначе последняя в разделе (абзацы подсказок тогда пустые и пропадают)
      const videos = freeVideos();
      return tipsVars(videos.find(hasTips) ?? videos[videos.length - 1] ?? SAMPLE_PROGRAM.videos[0], leadProgram(), locale);
    }
    case 'lead-3':
      // пробное письмо показывает вариант с оговоркой (как у пришедшей за уроком)
      return lead3Vars(cat, locale, true);
    case 'lead-4':
      return lead4Vars(cat, locale, true);
    case 'lead-review':
    case 'lead-faq':
      // пробное письмо показывает вариант пришедшей за уроком: со строкой о листе ожидания программы «Скоро»
      return { ...checkoutVars(cat, locale), ...soonVars(cat, locale, true) };
    case 'checkout-1':
    case 'checkout-2':
      return checkoutVars(cat, locale);
    case 'price-rise': {
      // Повышения в каталоге нет: пробное письмо показывает условный срок через три дня и цену на €20 выше
      const base = cat.price ?? SAMPLE_PROGRAM.price!;
      const rise = priceRise(cat) ?? { until: new Date((nowSec() + 3 * DAY) * 1000).toISOString().slice(0, 10), price: { ...base, amount: base.amount + 2000 } };
      return priceRiseVars(cat, rise, locale);
    }
    case 'start-nudge':
      return startVars(cat, locale);
    case 'new-workout':
      return workoutVars(cat, ready[ready.length - 1] ?? SAMPLE_PROGRAM.videos[0], locale);
    case 'access-ending':
      return endingVars(cat, nowSec() + ENDING_BEFORE, Math.min(2, ready.length), locale);
  }
}

// ---------------------------------------------------------------------------------------------------------------
// Кому что пора

interface Candidate {
  due: DueLetter;
  /** Когда закроется окно письма: из нескольких писем одной женщине уходит то, чьё окно закроется раньше. */
  deadline: number;
}

interface UserCols {
  id: string;
  email: string;
  locale: string;
  /** Ключи писем, которые уже ушли (через запятую) */
  sent: string | null;
}

const USER_COLS = `u.id, u.email, u.locale, (SELECT GROUP_CONCAT(l.letter, ',') FROM email_log l WHERE l.user_id = u.id) AS sent`;
/** За последние 20 часов письма цепочек не было. ?1 = now. */
const NOT_RECENT = `NOT EXISTS (SELECT 1 FROM email_log r WHERE r.user_id = u.id AND r.sent_at > ?1 - ${GAP_SEC})`;
/** Служебным: не отписалась (и галочка, если SERVICE_NEEDS_CONSENT). */
const SERVICE_OK = SERVICE_NEEDS_CONSENT ? 'u.unsubscribed_at IS NULL AND u.marketing_consent = 1' : 'u.unsubscribed_at IS NULL';
/**
 * Право, которое считается доступом к программе: оплата на сайте (stripe, сюда же активированный подарок) и ручная
 * выдача (manual). Право на бесплатный урок (free) доступом к программе не считается.
 */
const ACCESS_SOURCE = "e.source IN ('stripe', 'manual')";

function localeOf(locale: string): Lang {
  return locale === 'en' ? 'en' : 'ru';
}

/**
 * Письма, которые считаются ушедшими сверх журнала: по человеку ключи писем. Нужны только прогнозу очереди
 * (upcomingLetters): так письмо, поставленное в очередь на сегодня, не встаёт в неё снова на завтра.
 */
type Assumed = ReadonlyMap<string, ReadonlySet<string>>;

function sentKeys(row: UserCols, assumed?: Assumed): Set<string> {
  const keys = new Set(row.sent ? row.sent.split(',') : []);
  for (const k of assumed?.get(row.id) ?? []) keys.add(k);
  return keys;
}

function candidate(row: UserCols, letter: LetterKey, logKey: string, deadline: number, vars: Record<string, string>, urgent = false): Candidate {
  return { due: { userId: row.id, email: row.email, locale: localeOf(row.locale), letter, logKey, vars, ...(urgent ? { urgent } : {}) }, deadline };
}

/** Подстановки письма первой недели (кроме рецепта: у него свои). */
function leadVars(letter: LetterKey, workout: CatalogVideo | null, program: CatalogCategory | null, l: Lang): Record<string, string> {
  switch (letter) {
    case 'lead-1':
      return lessonVars(l);
    case 'lead-1-workout':
      return freeWorkoutVars(workout!, l);
    case 'lead-workout-tips':
      return tipsVars(workout!, program, l);
    case 'lead-3':
      return lead3Vars(program!, l, !workout);
    case 'lead-4':
      return lead4Vars(program!, l, !workout);
    case 'lead-review':
    case 'lead-faq':
      return { ...checkoutVars(program!, l), ...soonVars(program!, l, !workout) };
    default:
      return {};
  }
}

/**
 * Письма после заявки: право на бесплатный урок, галочка, ничего не покупала. Якорь: позже из «выдан урок» и «дала согласие».
 * Первые две недели письмо через день (LEAD_WEEK), дальше раз в неделю рецепт (recipeOrder), пока рецепты не кончатся.
 * Вход по коду не нужен (LEAD_NEEDS_VERIFIED).
 */
async function leadCandidates(env: Env, now: number, assumed?: Assumed): Promise<Candidate[]> {
  const free = freeLesson();
  if (!free) return [];
  const program = leadProgram();
  const order = recipeOrder();
  // Последнее письмо: рецепт с номером order.length - 1 на неделе order.length + RECIPE_FROM_WEEK - 2; дальше окно закрыто навсегда
  // У получившей на третий день письмо о тренировке рецепты идут с первого, поэтому кончаются на неделю позже.
  const lastEnd = (Math.max(order.length, 1) + RECIPE_FROM_WEEK - 1) * WEEK + LEAD_WINDOW;
  const anchor = 'MAX(f.free_at, COALESCE(u.consent_at, 0))';
  const { results } = await env.DB.prepare(
    `SELECT ${USER_COLS}, u.lead_video, u.verified_at, ${anchor} AS anchor,
       EXISTS (SELECT 1 FROM progress p WHERE p.user_id = u.id AND p.video_id = u.lead_video) AS started
     FROM users u
     JOIN (SELECT user_id, MIN(created_at) AS free_at FROM entitlements
           WHERE scope = ?2 AND source = 'free' AND status = 'active' GROUP BY user_id) f ON f.user_id = u.id
     WHERE u.marketing_consent = 1 AND u.unsubscribed_at IS NULL
       AND NOT EXISTS (SELECT 1 FROM orders o WHERE o.user_id = u.id)
       AND NOT EXISTS (SELECT 1 FROM entitlements x WHERE x.user_id = u.id AND x.source IN ('stripe', 'manual'))
       AND ${NOT_RECENT}
       AND ${anchor} <= ?1 - ${EARLY_AFTER}
       AND ${anchor} > ?1 - ?3`,
  )
    .bind(now, free.slug, lastEnd)
    .all<UserCols & { anchor: number; lead_video: string | null; verified_at: number | null; started: number }>();

  const out: Candidate[] = [];
  for (const r of results) {
    const sent = sentKeys(r, assumed);
    const l = localeOf(r.locale);
    // Пришла за бесплатной тренировкой, и она есть в каталоге: первое письмо и история о ней, а не об уроке
    const workout = freeWorkout(r.lead_video);
    // Выключатель LEAD_NEEDS_VERIFIED: при true не вошедшей по коду уходит только первое письмо
    const onlyFirst = LEAD_NEEDS_VERIFIED && r.verified_at === null;
    // Ни разу не вошла по коду: письма первых двух недель после первого начинаются с напоминания о бесплатном видео,
    // за которым она пришла (название, длина, ссылка прямо на него). Первое письмо само о видео; еженедельные рецепты
    // идут без напоминания.
    const waiting = workout ?? freeVideos()[0] ?? null;
    const unopened: Record<string, string> =
      r.verified_at === null && waiting
        ? { unopened: '1', freeTitle: loc(waiting.title, l), freeLength: lengthOf([waiting], l), freeVideoId: waiting.id }
        : {};
    // Пришла за тренировкой с подсказками: на третий день письмо о ней вместо рецепта. Если рецепт третьего дня
    // (первый по порядку) ей уже ушёл (до этой правки), всё как раньше. Получившей письмо о тренировке недельные
    // рецепты идут с первого: рецепт третьего дня она не получала.
    const tipsLead = hasTips(workout);
    const firstRecipeSent = !!order[0] && sent.has(`lead-recipe:${order[0].slug}`);
    const weeklyFrom = sent.has('lead-workout-tips') ? 0 : 1;
    const recipeLetter = (n: number, end: number, extra: Record<string, string> = {}) => {
      const recipe = order[n];
      const key = recipe && `lead-recipe:${recipe.slug}`;
      if (key && !sent.has(key)) out.push(candidate(r, 'lead-recipe', key, end, { ...recipeVars(recipe, program, l), ...extra }));
    };

    // Напоминание в день заявки: тренировку не запустила, первое письмо о ней уходит уже вечером (см. EARLY_AFTER)
    if (workout && !r.started && now < r.anchor + LEAD_FIRST && !sent.has('lead-1-workout') && !sent.has('lead-1') && earlyHour(r.anchor, now)) {
      out.push(candidate(r, 'lead-1-workout', 'lead-1-workout', r.anchor + LEAD_FIRST + LEAD_WINDOW, leadVars('lead-1-workout', workout, program, l)));
    }

    for (const slot of LEAD_WEEK) {
      const start = r.anchor + slot.day * DAY;
      const end = start + LEAD_WINDOW;
      if (now < start || now >= end) continue;
      if (slot.program && !program) continue;
      if (onlyFirst && slot.letter !== 'lead-1') continue;
      // Письмо о тренировке вместо рецепта: только если у тренировки есть подсказки и рецепт этого дня ещё не ушёл
      const twin = workout && slot.twin && (slot.twin !== 'lead-workout-tips' || (tipsLead && !firstRecipeSent)) ? slot.twin : null;
      const letter = twin ?? slot.letter;
      if (letter === 'lead-recipe') {
        recipeLetter(0, end, unopened);
        continue;
      }
      // Письмо этого дня у женщины одно: общее или о тренировке
      if (sent.has(slot.letter) || (slot.twin && sent.has(slot.twin))) continue;
      out.push(candidate(r, letter, letter, end, { ...leadVars(letter, workout, program, l), ...(slot.day === 1 ? {} : unopened) }));
    }

    // После первых двух недель: неделя 3 (21-й день) = рецепт 1, неделя 4 = рецепт 2…
    const week = Math.floor((now - r.anchor) / WEEK);
    const end = r.anchor + week * WEEK + LEAD_WINDOW;
    if (week >= RECIPE_FROM_WEEK && now < end && !onlyFirst) recipeLetter(week - RECIPE_FROM_WEEK + weeklyFrom, end);
  }
  return out;
}

/**
 * price-rise: объявленное повышение цены (priceRise в каталоге) через три дня. Всем с галочкой «Письма от Лили», кто не
 * отписался и у кого этой программы нет; одно письмо на повышение. Уходит первым из писем дня: срок у него настоящий.
 */
async function priceRiseCandidates(env: Env, now: number, assumed?: Assumed): Promise<Candidate[]> {
  const out: Candidate[] = [];
  for (const cat of paidCategories()) {
    const rise = priceRise(cat, now);
    if (!rise || findSellable(cat.slug)?.comingSoon !== false) continue;
    const start = endOfDay(rise.until) - PRICE_RISE_BEFORE;
    if (now < start) continue;
    const key = `price-rise:${cat.slug}:${rise.until}`;
    const { results } = await env.DB.prepare(
      `SELECT ${USER_COLS} FROM users u
       WHERE u.marketing_consent = 1 AND u.unsubscribed_at IS NULL AND ${NOT_RECENT}
         AND NOT EXISTS (SELECT 1 FROM entitlements e WHERE e.user_id = u.id AND (e.scope = ?2 OR e.scope = 'all')
                         AND ${ACCESS_SOURCE} AND e.status = 'active' AND (e.expires_at IS NULL OR e.expires_at > ?1))`,
    )
      .bind(now, cat.slug)
      .all<UserCols>();
    for (const r of results) {
      if (sentKeys(r, assumed).has(key)) continue;
      out.push(candidate(r, 'price-rise', key, start, priceRiseVars(cat, rise, localeOf(r.locale))));
    }
  }
  return out;
}

/**
 * checkout-1 и checkout-2: начала оплату программы (checkout_starts) и не оплатила. Первое через час, второе через сутки,
 * каждое один раз на программу. Не пишем, если доступ к программе уже есть (оплата, ручная выдача, право на всё),
 * если программу сейчас нельзя купить и если отписалась. Галочка «Письма от Лили» не нужна: это ответ на её действие.
 * Первое письмо не ждёт 20 часов после другого письма цепочки (urgent), второе ждёт.
 */
async function checkoutCandidates(env: Env, now: number, assumed?: Assumed): Promise<Candidate[]> {
  const { results } = await env.DB.prepare(
    `SELECT ${USER_COLS}, s.scope, s.created_at AS started_at,
            EXISTS (SELECT 1 FROM email_log r WHERE r.user_id = u.id AND r.sent_at > ?1 - ${GAP_SEC}) AS recent
     FROM checkout_starts s JOIN users u ON u.id = s.user_id
     WHERE ${SERVICE_OK}
       AND s.created_at <= ?1 - ${CHECKOUT_FIRST} AND s.created_at > ?1 - ${CHECKOUT_END}
       AND NOT EXISTS (SELECT 1 FROM entitlements e WHERE e.user_id = u.id AND (e.scope = s.scope OR e.scope = 'all')
                       AND ${ACCESS_SOURCE} AND e.status = 'active' AND (e.expires_at IS NULL OR e.expires_at > ?1))
     ORDER BY s.created_at`,
  )
    .bind(now)
    .all<UserCols & { scope: string; started_at: number; recent: number }>();

  const out: Candidate[] = [];
  for (const r of results) {
    const cat = paidCategories().find((c) => c.slug === r.scope);
    if (!cat || findSellable(cat.slug)?.comingSoon !== false) continue;
    const sent = sentKeys(r, assumed);
    const vars = checkoutVars(cat, localeOf(r.locale));
    const second = r.started_at + CHECKOUT_SECOND;
    if (now < second) {
      const key = `checkout-1:${r.scope}`;
      if (!sent.has(key)) out.push(candidate(r, 'checkout-1', key, second, vars, true));
    } else {
      const key = `checkout-2:${r.scope}`;
      if (!sent.has(key) && !r.recent) out.push(candidate(r, 'checkout-2', key, r.started_at + CHECKOUT_END, vars));
    }
  }
  return out;
}

/** start-nudge: доступ открыт 3 дня назад (оплата или ручная выдача), а основных видео программы ещё не открывала. */
async function nudgeCandidates(env: Env, now: number, assumed?: Assumed): Promise<Candidate[]> {
  const { results } = await env.DB.prepare(
    `SELECT ${USER_COLS}, e.scope, e.created_at AS granted_at
     FROM entitlements e JOIN users u ON u.id = e.user_id
     WHERE ${ACCESS_SOURCE} AND e.status = 'active' AND (e.expires_at IS NULL OR e.expires_at > ?1)
       AND e.created_at <= ?1 - ${NUDGE_AFTER} AND e.created_at > ?1 - ${NUDGE_AFTER + NUDGE_WINDOW}
       AND ${SERVICE_OK} AND ${NOT_RECENT}
     ORDER BY e.created_at`,
  )
    .bind(now)
    .all<UserCols & { scope: string; granted_at: number }>();

  const out: Candidate[] = [];
  const seen = new Set<string>();
  for (const r of results) {
    const cat = paidCategories().find((c) => c.slug === r.scope);
    const key = `start-nudge:${r.scope}`;
    if (!cat || sentKeys(r, assumed).has(key) || seen.has(`${r.id} ${key}`)) continue;
    const ids = mainVideos(cat).map((v) => v.id);
    if (!ids.length) continue;
    const started = await env.DB.prepare('SELECT 1 AS x FROM progress WHERE user_id = ?1 AND video_id IN (SELECT value FROM json_each(?2)) LIMIT 1')
      .bind(r.id, JSON.stringify(ids))
      .first();
    if (started) continue;
    seen.add(`${r.id} ${key}`);
    out.push(candidate(r, 'start-nudge', key, r.granted_at + NUDGE_AFTER + NUDGE_WINDOW, startVars(cat, localeOf(r.locale))));
  }
  return out;
}

/** Опубликованная платная программа и готовое основное видео по id видео. */
function findMainVideo(id: string): { cat: CatalogCategory; video: CatalogVideo } | null {
  for (const cat of paidCategories()) {
    const video = cat.videos.find((v) => v.id === id && isMainVideo(v) && isVideoReady(v));
    if (video) return { cat, video };
  }
  return null;
}

/** new-workout: о видео из known_videos с announce = 1 тем, чей действующий доступ к программе старше появления видео. */
async function newWorkoutCandidates(env: Env, now: number, assumed?: Assumed): Promise<Candidate[]> {
  const { results: videos } = await env.DB.prepare(
    `SELECT video_id, first_seen_at FROM known_videos
     WHERE announce = 1 AND first_seen_at <= ?1 AND first_seen_at > ?1 - ${NEW_WORKOUT_WINDOW}
     ORDER BY first_seen_at`,
  )
    .bind(now)
    .all<{ video_id: string; first_seen_at: number }>();

  const out: Candidate[] = [];
  for (const v of videos) {
    const found = findMainVideo(v.video_id);
    if (!found) continue;
    const key = `new-workout:${v.video_id}`;
    const { results } = await env.DB.prepare(
      `SELECT ${USER_COLS} FROM users u
       WHERE ${SERVICE_OK} AND ${NOT_RECENT}
         AND EXISTS (SELECT 1 FROM entitlements e WHERE e.user_id = u.id AND e.scope = ?2 AND ${ACCESS_SOURCE}
                     AND e.status = 'active' AND (e.expires_at IS NULL OR e.expires_at > ?1) AND e.created_at < ?3)`,
    )
      .bind(now, found.cat.slug, v.first_seen_at)
      .all<UserCols>();
    for (const r of results) {
      if (sentKeys(r, assumed).has(key)) continue;
      out.push(candidate(r, 'new-workout', key, v.first_seen_at + NEW_WORKOUT_WINDOW, workoutVars(found.cat, found.video, localeOf(r.locale))));
    }
  }
  return out;
}

/**
 * access-ending: действующий доступ к программе со сроком, до конца 7 дней или меньше. Не пишем, если доступ к этой программе
 * продлён другим правом (новая покупка, ручная выдача, старое «all»): тогда он не кончается.
 */
async function endingCandidates(env: Env, now: number, assumed?: Assumed): Promise<Candidate[]> {
  const { results } = await env.DB.prepare(
    `SELECT ${USER_COLS}, e.id AS right_id, e.scope, e.expires_at
     FROM entitlements e JOIN users u ON u.id = e.user_id
     WHERE ${ACCESS_SOURCE} AND e.status = 'active' AND e.expires_at IS NOT NULL
       AND e.expires_at > ?1 AND e.expires_at <= ?1 + ${ENDING_BEFORE}
       AND NOT EXISTS (SELECT 1 FROM entitlements x WHERE x.user_id = e.user_id AND x.id <> e.id AND x.status = 'active'
                       AND (x.scope = e.scope OR x.scope = 'all') AND (x.expires_at IS NULL OR x.expires_at > e.expires_at))
       AND ${SERVICE_OK} AND ${NOT_RECENT}`,
  )
    .bind(now)
    .all<UserCols & { right_id: string; scope: string; expires_at: number }>();

  const out: Candidate[] = [];
  for (const r of results) {
    const cat = paidCategories().find((c) => c.slug === r.scope);
    const key = `access-ending:${r.right_id}`;
    if (!cat || sentKeys(r, assumed).has(key)) continue;
    const ids = readyMainVideos(cat).map((v) => v.id);
    const done = await env.DB.prepare(
      'SELECT COUNT(*) AS n FROM progress WHERE user_id = ?1 AND completed = 1 AND video_id IN (SELECT value FROM json_each(?2))',
    )
      .bind(r.id, JSON.stringify(ids))
      .first<{ n: number }>();
    out.push(candidate(r, 'access-ending', key, r.expires_at, endingVars(cat, r.expires_at, done?.n ?? 0, localeOf(r.locale))));
  }
  return out;
}

/**
 * Письма, которые пора отправить: не больше limit, одной женщине одно (то, чьё окно закроется раньше),
 * срочные первыми. Ничего не записывает.
 */
export async function dueLetters(env: Env, now: number, limit: number, assumed?: Assumed): Promise<DueLetter[]> {
  const all = [
    ...(await leadCandidates(env, now, assumed)),
    ...(await priceRiseCandidates(env, now, assumed)),
    ...(await checkoutCandidates(env, now, assumed)),
    ...(await nudgeCandidates(env, now, assumed)),
    ...(await newWorkoutCandidates(env, now, assumed)),
    ...(await endingCandidates(env, now, assumed)),
  ];
  const order = (c: Candidate) => LETTERS.indexOf(c.due.letter);
  const best = new Map<string, Candidate>();
  for (const c of all) {
    const prev = best.get(c.due.userId);
    if (!prev || c.deadline < prev.deadline || (c.deadline === prev.deadline && order(c) < order(prev))) best.set(c.due.userId, c);
  }
  return [...best.values()]
    .sort((a, b) => a.deadline - b.deadline || order(a) - order(b))
    .slice(0, Math.max(0, limit))
    .map((c) => c.due);
}

export interface UpcomingLetter {
  /** На какой момент письмо подошло бы: now (уйдёт в ближайший запуск) или now + N суток. */
  at: number;
  userId: string;
  email: string;
  letter: LetterKey;
  /** Ключ в email_log, как у DueLetter.logKey. */
  key: string;
  /** Тема, с которой письмо уйдёт этой женщине: её язык, её программа, её рецепт или дата. */
  subject: string;
}

/**
 * Очередь писем на ближайшие дни для админки (с 26.12.2026): что цепочка отправила бы сейчас и в это же время в каждый
 * из следующих days дней, если ничего не изменится (никто не купит, не отпишется, не выйдет новая тренировка).
 * Те же правила, что у отправки (dueLetters): одной женщине одно письмо за проход, письмо из очереди считается ушедшим
 * для следующих дней. Ничего не записывает и не отправляет; работает и там, где цепочка выключена.
 */
export async function upcomingLetters(env: Env, now: number, days: number): Promise<UpcomingLetter[]> {
  const assumed = new Map<string, Set<string>>();
  const out: UpcomingLetter[] = [];
  for (let d = 0; d <= days; d++) {
    const at = now + d * DAY;
    for (const due of await dueLetters(env, at, 500, assumed)) {
      // Адрес сайта и ссылка отписки на тему не влияют
      const subject = renderLetter(due.letter, due.locale, due.vars, 'https://lily.coach', 'https://lily.coach/unsubscribe/').subject;
      out.push({ at, userId: due.userId, email: due.email, letter: due.letter, key: due.logKey, subject });
      if (!assumed.has(due.userId)) assumed.set(due.userId, new Set());
      assumed.get(due.userId)!.add(due.logKey);
    }
  }
  return out;
}

/**
 * Готовые основные видео программ, которые выходят частями (rolling), дописываются в known_videos.
 * По программе ещё нет ни одной строки: все её видео пишутся без объявления (первый запуск ни о чём не объявляет).
 * Иначе новое видео получает announce = 1. Ключ это id видео в каталоге, не UID: замена ролика ничего не объявляет.
 */
async function syncKnownVideos(env: Env, now: number): Promise<void> {
  for (const cat of publishedCategories().filter((c) => c.rolling && !c.free)) {
    const ready = readyMainVideos(cat).map((v) => v.id);
    if (!ready.length) continue;
    const known = await env.DB.prepare('SELECT COUNT(*) AS n FROM known_videos WHERE video_id IN (SELECT value FROM json_each(?1))')
      .bind(JSON.stringify(mainVideos(cat).map((v) => v.id)))
      .first<{ n: number }>();
    const announce = (known?.n ?? 0) > 0 ? 1 : 0;
    await env.DB.batch(
      ready.map((id) => env.DB.prepare('INSERT OR IGNORE INTO known_videos (video_id, first_seen_at, announce) VALUES (?1, ?2, ?3)').bind(id, now, announce)),
    );
  }
}

/**
 * Один проход цепочки: записать новые видео, найти письма, отправить. Выключенная цепочка ничего не делает и в базу
 * не пишет. Возвращает, сколько ушло и сколько не ушло (Resend отказал).
 */
export async function runEmailChains(env: Env, origin: string, now: number = nowSec()): Promise<{ sent: number; failed: number }> {
  if (!chainsEnabled(env)) return { sent: 0, failed: 0 };
  await syncKnownVideos(env, now);
  const due = await dueLetters(env, now, RUN_LIMIT);
  let sent = 0;
  let failed = 0;
  for (const d of due) {
    // Запись до отправки: первичный ключ не даст второго такого же письма, условие не даст второго письма за 20 часов,
    // даже если два запуска идут одновременно.
    // Срочное письмо (ответ на её действие) 20 часов не ждёт: от второго такого же защищает первичный ключ.
    const claim = await env.DB.prepare(
      `INSERT OR IGNORE INTO email_log (user_id, letter, sent_at)
       SELECT ?1, ?2, ?3 WHERE NOT EXISTS (SELECT 1 FROM email_log WHERE user_id = ?1 AND sent_at > ?3 - ?4)`,
    )
      .bind(d.userId, d.logKey, now, d.urgent ? 0 : GAP_SEC)
      .run();
    if (!claim.meta.changes) continue;
    const release = () => env.DB.prepare('DELETE FROM email_log WHERE user_id = ? AND letter = ? AND sent_at = ?').bind(d.userId, d.logKey, now).run();
    if (!(await hit(env, 'chains:day', DAY_LIMIT, DAY))) {
      await release();
      break;
    }
    try {
      const unsub = await unsubscribeUrl(env, origin, { id: d.userId, locale: d.locale });
      // Учётке без покупок ссылки письма в кабинет входят сами, без кода (server/login-link.ts); купившей и админу как раньше
      const login = (await linkAllowed(env, { id: d.userId, email: d.email })) ? await linkMaker(env, origin, d.userId, now) : undefined;
      const resendId = await sendLetter(env, d.email, renderLetter(d.letter, d.locale, d.vars, origin, unsub, login), unsub);
      sent += 1;
      // Номер письма в Resend: по нему придёт сообщение о доставке. Не записался: письмо всё равно ушло.
      if (resendId) {
        await env.DB.prepare('UPDATE email_log SET resend_id = ?1 WHERE user_id = ?2 AND letter = ?3 AND sent_at = ?4')
          .bind(resendId, d.userId, d.logKey, now)
          .run()
          .catch((err) => console.warn('[chains] resend id not saved', String(err)));
      }
    } catch (err) {
      await release();
      failed += 1;
      console.error('[chains] letter failed', d.letter, String(err));
    }
  }
  if (sent || failed) console.log(`[chains] sent ${sent}, failed ${failed}`);
  return { sent, failed };
}

// ---------------------------------------------------------------------------------------------------------------
// Письмо

/** Ссылка на свой сайт с метками письма; метки встают до «#», чтобы адреса кабинета (#/c/…) работали. */
function withUtm(url: string, letter: LetterKey): string {
  const hash = url.indexOf('#');
  const base = hash === -1 ? url : url.slice(0, hash);
  const tail = hash === -1 ? '' : url.slice(hash);
  const utm = `utm_source=email&utm_medium=chain&utm_campaign=${letter}`;
  return `${base}${base.includes('?') ? '&' : '?'}${utm}${tail}`;
}

// Единственная строка письма системным шрифтом: 12 px у Cormorant не прочесть, а ссылка обязана быть видна.
const UNSUB_STYLE = 'padding-top:16px;font-family:Arial,Helvetica,sans-serif;font-size:12px;line-height:1.5;color:#746A61;';

/** Адрес кабинета (RU и EN): только такие ссылки письма входят без кода, страницы сайта открыты и так. */
const CABINET_PATH = /^\/(?:en\/)?account\//;

/**
 * Тема, текст и HTML письма. Вёрстка как у «Доступ открыт» (server/email.ts). Неизвестная подстановка остаётся как есть.
 * login: ссылка входа без кода для этой получательницы (server/login-link.ts); с ней ссылки письма в кабинет входят
 * сами, а письмо говорит о кнопке, а не о коде. Без неё (купившая, админ, пробное письмо) всё как раньше.
 */
export function renderLetter(
  letter: LetterKey,
  locale: 'ru' | 'en',
  given: Record<string, string>,
  origin: string,
  unsubscribeUrl: string,
  login?: (next: string) => string,
): Rendered {
  const t = TEXTS[letter][locale];
  const c = TEXTS._common[locale];
  const vars = t.signIn ? { ...given, signIn: login ? t.signIn.link : t.signIn.code } : given;
  const fill = (s: string) => s.replace(/\{(\w+)\}/g, (m, k: string) => (Object.prototype.hasOwnProperty.call(vars, k) ? vars[k] : m));
  /** Ссылка на свой сайт с метками письма: в кабинет через вход без кода, если он есть. */
  const site = (path: string) => {
    const tagged = withUtm(path, letter);
    return login && CABINET_PATH.test(path) ? login(tagged) : `${origin}${tagged}`;
  };
  const subject = fill(t.subject);
  const preheader = fill(t.preheader ?? '');
  // Пустая подстановка в конце абзаца (у видео нет описания, в русском письме нет строки о языке) не оставляет пробел
  // Абзац, который целиком состоит из пустой подстановки (строка о программе, когда купить нечего), пропадает
  const paragraphs = t.paragraphs.map((p) => fill(p).trim()).filter(Boolean);
  const href = site(fill(t.button.href));
  const image = t.imageAfter ? vars.image : '';
  if (t.style === 'personal') return personalLetter(locale, subject, paragraphs, { text: t.button.text, href }, [t.signature ?? '', t.sentFrom ?? ''], c.unsubscribe, unsubscribeUrl);

  // Строки со ссылкой перед кнопкой: своя вторая ссылка письма; лист ожидания программы «Скоро» (подстановка soonSlug);
  // вошедшей в письме с рецептом программа (подстановка programSlug).
  // Не вошедшей по коду (подстановка unopened) письмо начинается с напоминания о её бесплатном видео, а программу
  // рецепт ей не называет: двух зовущих строк разом письмо не несёт. У письма со своей второй ссылкой напоминания нет.
  const link = (x: LinkLine) => ({ text: fill(x.text).trim(), link: fill(x.link), href: site(fill(x.href)) });
  const first = (vars.unopened && !t.also ? [login ? c.unopenedOneTap : c.unopened] : []).map(link);
  const also = [
    ...(t.also ? [t.also] : []),
    ...(t.offer && vars.slug ? [t.offer] : []),
    ...(vars.soonSlug ? [c.soonProgram] : []),
    ...(!vars.unopened && letter === 'lead-recipe' && vars.programSlug ? [c.recipeOffer] : []),
  ].map(link);
  const linkRow = (x: { text: string; link: string; href: string }, top: number) =>
    row(`padding-top:${top}px;${TEXT_STYLE}`, `${esc(x.text)} <a class="lm-link" href="${esc(x.href)}" style="color:#6B7B5E;">${esc(x.link)}</a>`);
  const text =
    `${first.map((x) => `${x.text} ${x.href}\n\n`).join('')}${paragraphs.join('\n\n')}\n\n${also.map((x) => `${x.text} ${x.href}\n\n`).join('')}${t.button.text}: ${href}\n\n` +
    `${c.help} ${TELEGRAM}\n\n${c.unsubscribe}: ${unsubscribeUrl}\n`;
  const html = letterShell(
    locale,
    [
      titleRow(esc(subject)),
      ...first.map((x) => linkRow(x, 16)),
      ...paragraphs.flatMap((p, i) => [
        row(`padding-top:${i === 0 && !first.length ? 16 : 12}px;${TEXT_STYLE}`, esc(p)),
        // Фото письма (рецепт): с того же сайта, что и ссылки; ширина по карточке, углы как у фото на сайте
        ...(image && i + 1 === t.imageAfter
          ? [row('padding-top:18px;', `<img src="${esc(origin + image)}" width="432" alt="${esc(vars.imageAlt ?? '')}" style="display:block;width:100%;max-width:432px;height:auto;border:0;border-radius:8px;">`)]
          : []),
      ]),
      ...also.map((x) => linkRow(x, 12)),
      // под кнопкой сразу разделитель и строка помощи: нижний отступ кнопки меньше обычного
      buttonRow(esc(href), esc(t.button.text), '26px 0 6px'),
      helpRow(esc(c.help)),
      // Отписка мелко в самом низу (Михаил 06.12.2026: «Мелким внизу оставь»)
      row(UNSUB_STYLE, `<a class="lm-muted" href="${esc(unsubscribeUrl)}" style="color:#746A61;">${esc(c.unsubscribe)}</a>`),
    ],
    // шрифт и знак письмо берёт с того же сайта, что и ссылки в нём
    { assets: origin, preheader: esc(preheader) },
  );
  return { subject, text, html };
}

const PERSONAL_FONT = "font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,Helvetica,Arial,sans-serif;font-size:16px;line-height:1.55;";

/**
 * Личное письмо: обычный текст системным шрифтом, без знака, карточки, кнопки и своих цветов (почта сама красит его
 * в светлой и тёмной теме). Абзац, в котором только адрес, стоит ссылкой. Ссылка письма одна, текстом; под ней подпись
 * и мелко «Отписаться».
 */
function personalLetter(
  locale: 'ru' | 'en',
  subject: string,
  paragraphs: string[],
  link: { text: string; href: string },
  /** Подпись и, если задана, строка телефона под ней. */
  signature: [string, string],
  unsubscribeLabel: string,
  unsubscribeUrl: string,
): Rendered {
  const isUrl = (p: string) => /^https:\/\/\S+$/.test(p);
  const text =
    `${paragraphs.join('\n\n')}\n\n${link.text} ${link.href}\n\n` +
    `${signature.filter(Boolean).join('\n\n')}\n\n\n${unsubscribeLabel}: ${unsubscribeUrl}\n`;
  const p = (inner: string) => `<p style="margin:0 0 16px;">${inner}</p>`;
  const html =
    `<!doctype html><html lang="${locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">` +
    `<meta name="color-scheme" content="light dark"><title>${esc(subject)}</title></head>` +
    `<body style="margin:0;padding:16px;${PERSONAL_FONT}">` +
    paragraphs.map((x) => p(isUrl(x) ? `<a href="${esc(x)}">${esc(x.replace(/^https:\/\//, ''))}</a>` : esc(x))).join('') +
    p(`<a href="${esc(link.href)}">${esc(link.text)}</a>`) +
    signature.filter(Boolean).map((x) => p(esc(x))).join('') +
    `<p style="margin:40px 0 0;font-size:12px;line-height:1.5;opacity:0.7;"><a href="${esc(unsubscribeUrl)}" style="color:inherit;">${esc(unsubscribeLabel)}</a></p>` +
    `</body></html>`;
  return { subject, text, html };
}

// ---------------------------------------------------------------------------------------------------------------
// Отписка

/** Подпись ссылки отписки: первые 32 знака HMAC от «unsub:<id>». */
async function unsubscribeToken(env: Env, userId: string): Promise<string> {
  return (await hmacHex(env.AUTH_SECRET, `unsub:${userId}`)).slice(0, 32);
}

/** Страница отписки на языке письма: /unsubscribe/?u=<id>&t=<подпись> (EN /en/unsubscribe/). */
export async function unsubscribeUrl(env: Env, origin: string, user: { id: string; locale: string }): Promise<string> {
  const prefix = user.locale === 'en' ? '/en' : '';
  return `${origin}${prefix}/unsubscribe/?u=${encodeURIComponent(user.id)}&t=${await unsubscribeToken(env, user.id)}`;
}

/** Подходит ли подпись к id (ничего не меняет: страница по GET только показывает кнопку). */
export async function checkUnsubscribe(env: Env, userId: unknown, token: unknown): Promise<boolean> {
  if (typeof userId !== 'string' || typeof token !== 'string') return false;
  if (!userId || userId.length > 64 || !/^[0-9a-f]{32}$/.test(token)) return false;
  return safeEqual(token, await unsubscribeToken(env, userId));
}

/**
 * Отписка: marketing_consent = 0, unsubscribed_at = сейчас (повтор оставляет первое время). После неё не уходит ни одно
 * письмо цепочек; код входа и письмо о покупке приходят как раньше. false = подпись не подошла, база не тронута.
 */
export async function unsubscribe(env: Env, userId: string, token: string): Promise<boolean> {
  if (!(await checkUnsubscribe(env, userId, token))) return false;
  await env.DB.prepare('UPDATE users SET marketing_consent = 0, unsubscribed_at = COALESCE(unsubscribed_at, ?2) WHERE id = ?1')
    .bind(userId, nowSec())
    .run();
  return true;
}
