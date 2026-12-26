import type { Env } from './env';
import type { Entitlement } from './db';
import { catalog, isComingSoon, isMainVideo, isVideoReady, paidCategories, previewOfVideo, publishedCategories, type CatalogCategory, freeWorkoutOf } from './catalog';
import { articlesFacts, catalogFacts, fullDate, recipesFacts, SITE_FACTS } from './chat-facts';
import { fetchT } from './http';
import { STRINGS, accessText, formatPrice, loc, plural } from './pages/i18n';
import { coverOf } from './pages/program';

/**
 * Чат-помощник на сайте: окно «Задать вопрос» (src/js/chat.js) → POST /api/chat → Claude → ответ потоком.
 *
 * - Модель отвечает по фактам из каталога и server/chat-facts.ts, правила и тон в SYSTEM_RULES ниже.
 * - Переписка на сервере не хранится: браузер присылает последние сообщения сам (sessionStorage вкладки).
 * - Под ответом окно показывает кнопки («Купить», «Передать Лиле»…). Модель называет их последней строкой
 *   <next>код, код</next>; сервер эту строку вырезает из текста, проверяет каждый код по каталогу и отдаёт
 *   окну готовый список. Кнопку оплаты программы, которая не продаётся или уже куплена, окно не получит.
 * - Без ключа ANTHROPIC_API_KEY помощник выключен: окно предлагает написать Лиле.
 */

export const CHAT_MODEL = 'claude-sonnet-5-5';
/** Глубина размышления: вопросы короткие и по базе фактов, low хватает, ответ начинается быстрее. */
export const CHAT_EFFORT = 'low';
/** Потолок на размышление и ответ вместе: у этой модели размышление включено всегда и тратит тот же лимит. */
export const CHAT_MAX_TOKENS = 4000;

const API_URL = 'https://api.anthropic.com/v1/messages';
const API_VERSION = '2026-10-21';
/** Весь ответ, от запроса до последнего слова. Обычный ответ занимает несколько секунд. */
const STREAM_TIMEOUT_MS = 45_000;

/** Самое длинное сообщение посетительницы, знаков. */
export const MAX_MESSAGE_CHARS = 800;
/** Сколько последних сообщений переписки уходит модели вместе с новым вопросом. */
export const MAX_HISTORY = 12;
/** Ответ помощника в истории длиннее этого обрезается (свои ответы он пишет короче). */
const MAX_HISTORY_REPLY_CHARS = 2000;
/** Сообщений помощнику в день от одной посетительницы. */
export const VISITOR_DAILY = 30;
/** С одного адреса в день: за адресом мобильного оператора может быть много людей. */
export const IP_DAILY = 100;
/** С одного адреса в минуту. */
export const IP_PER_MINUTE = 10;
/**
 * Общий потолок ответов Claude в день на весь сайт: защита счёта от накрутки. Обычный ответ стоит около полцента,
 * но запрос с длинной историей и ответом на весь max_tokens обходится до пяти центов: при накрутке до потолка это около $25 в день.
 */
export const SITE_DAILY = 500;
/** Кнопок под одним ответом. */
const MAX_ACTIONS = 3;

export type ChatLang = 'ru' | 'en';
export type ChatPage = 'home' | 'program' | 'programs' | 'account' | 'free' | 'other';
const PAGES: ChatPage[] = ['home', 'program', 'programs', 'account', 'free', 'other'];

export function chatConfigured(env: Env): boolean {
  return Boolean(env.ANTHROPIC_API_KEY);
}

export function chatLang(value: unknown): ChatLang {
  return value === 'en' ? 'en' : 'ru';
}

export function chatPage(value: unknown): ChatPage {
  return PAGES.includes(value as ChatPage) ? (value as ChatPage) : 'other';
}

/** Опубликованная платная программа по коду из браузера, иначе null. */
export function chatProgram(slug: unknown): CatalogCategory | null {
  if (typeof slug !== 'string') return null;
  return paidCategories().find((c) => c.slug === slug) ?? null;
}

/* ---------- кнопки под ответом ---------- */

/** Карточка программы под ответом: окно собирает кнопки одной программы в карточку с обложкой и этой строкой. */
interface ProgramCard {
  /** Обложка программы 4:5, путь на сайте. */
  cover: string;
  /** «8 тренировок, доступ 2 месяца»; у программы «Скоро» вместо срока «скоро». */
  meta: string;
}

export type ChatAction =
  | ({ kind: 'buy'; slug: string; title: string; price: string } & ProgramCard)
  | ({ kind: 'program'; slug: string; title: string } & ProgramCard)
  | ({ kind: 'preview'; slug: string; title: string } & ProgramCard)
  | { kind: 'account'; slug?: string }
  /** path: страница бесплатной тренировки программы (/free/<имя>/); без него кнопка ведёт на бесплатный урок. */
  | { kind: 'free'; path?: string }
  /** Страница «Подарить программу»; slug: программа, выбранная на ней заранее. */
  | { kind: 'gift'; slug?: string }
  | { kind: 'programs' | 'coaching' | 'login' | 'ask_lily' | 'telegram' };

export interface ChatContext {
  page: ChatPage;
  /** Программа, на странице которой открыто окно. */
  program: CatalogCategory | null;
  lang: ChatLang;
  loggedIn: boolean;
  /** Действующие права вошедшей (server/db.ts). */
  entitlements: Entitlement[];
}

function owns(ctx: ChatContext, slug: string): boolean {
  return ctx.entitlements.some((e) => e.scope === slug || e.scope === 'all');
}

function hasPreview(cat: CatalogCategory): boolean {
  return cat.videos.some((v) => isMainVideo(v) && isVideoReady(v) && previewOfVideo(cat, v.id)) || cat.videos.some((v) => v.preview && isVideoReady(v));
}

function freeLessonReady(): boolean {
  const free = publishedCategories().find((c) => c.free);
  return Boolean(free) && !isComingSoon(free as CatalogCategory);
}

function programCard(cat: CatalogCategory, lang: ChatLang): ProgramCard {
  const t = STRINGS[lang];
  const n = cat.videos.filter(isMainVideo).length;
  const count = n ? `${n} ${plural(n, t.workoutForms, lang)}` : '';
  const term = isComingSoon(cat) ? t.soon.toLowerCase() : accessText(cat, lang);
  return { cover: coverOf(cat), meta: [count, term].filter(Boolean).join(', ') };
}

/** Один код из строки <next> → кнопка, если она сейчас уместна; иначе null. */
function resolveCode(code: string, ctx: ChatContext): ChatAction | null {
  const [name, rawSlug] = code.split(':').map((s) => s.trim().toLowerCase());
  // Код программы можно не писать, если окно открыто на её странице
  const cat = rawSlug ? chatProgram(rawSlug) : ctx.program;
  const title = cat ? loc(cat.title, ctx.lang) : '';
  const about = (c: CatalogCategory): ChatAction => ({ kind: 'program', slug: c.slug, title, ...programCard(c, ctx.lang) });
  switch (name) {
    case 'buy':
      if (!cat) return null;
      if (owns(ctx, cat.slug)) return { kind: 'account', slug: cat.slug };
      if (isComingSoon(cat) || !cat.price) return about(cat);
      return { kind: 'buy', slug: cat.slug, title, price: formatPrice(cat.price, ctx.lang), ...programCard(cat, ctx.lang) };
    case 'program':
      return cat ? about(cat) : null;
    case 'preview':
      if (!cat) return null;
      return !isComingSoon(cat) && hasPreview(cat) ? { kind: 'preview', slug: cat.slug, title, ...programCard(cat, ctx.lang) } : about(cat);
    case 'free': {
      // free:КОД_ПРОГРАММЫ: бесплатная тренировка этой программы на своей странице. Код не назван или у программы
      // такой тренировки нет: бесплатный урок. Старое окно чата поле path не знает и ведёт на урок, как раньше.
      const trial = rawSlug && cat ? freeWorkoutOf(cat) : null;
      // Человек уже на странице этой тренировки: кнопка на эту же страницу ему не нужна
      if (trial && ctx.page === 'free' && ctx.program?.slug === cat?.slug) return null;
      if (trial) return { kind: 'free', path: trial.page };
      return freeLessonReady() ? { kind: 'free' } : null;
    }
    case 'gift': {
      // Подарить можно то же, что на странице подарка (giftablePrograms в pages/gift.ts): платную программу, которая
      // сейчас продаётся. Своя уже купленная программа подарку не мешает. Названная программа закрыта: кнопка ведёт
      // на страницу подарка без выбора; дарить нечего: кнопки нет.
      const giftable = paidCategories().filter((c) => !isComingSoon(c));
      if (!giftable.length) return null;
      return cat && giftable.some((c) => c.slug === cat.slug) ? { kind: 'gift', slug: cat.slug } : { kind: 'gift' };
    }
    case 'account':
    case 'login':
      return ctx.loggedIn ? { kind: 'account' } : { kind: 'login' };
    case 'programs':
    case 'coaching':
    case 'ask_lily':
    case 'telegram':
      return { kind: name };
    default:
      return null;
  }
}

/** Строка кодов от модели («buy:glutes, ask_lily») → проверенные кнопки, без повторов, не больше трёх. */
export function resolveActions(codes: string, ctx: ChatContext): ChatAction[] {
  const out: ChatAction[] = [];
  const seen = new Set<string>();
  for (const code of codes.split(/[,;\n]+/)) {
    if (!code.trim()) continue;
    const action = resolveCode(code, ctx);
    if (!action) continue;
    const key = `${action.kind}:${'slug' in action ? (action.slug ?? '') : ''}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(action);
    if (out.length === MAX_ACTIONS) break;
  }
  return out;
}

/** Кнопки из истории, которую прислал браузер, обратно в коды: модель видит свои прошлые ответы в том же виде. */
function codesOf(actions: unknown): string {
  if (!Array.isArray(actions)) return '';
  const codes: string[] = [];
  for (const a of actions.slice(0, MAX_ACTIONS)) {
    if (!a || typeof a !== 'object') continue;
    const kind = String((a as { kind?: unknown }).kind ?? '');
    const slug = String((a as { slug?: unknown }).slug ?? '');
    if (!/^[a-z_]{2,12}$/.test(kind)) continue;
    codes.push(/^[\w-]{1,40}$/.test(slug) && kind !== 'account' ? `${kind}:${slug}` : kind);
  }
  return codes.join(', ');
}

/* ---------- текст для модели ---------- */

const NEXT_OPEN = '<next>';
const NEXT_CLOSE = '</next>';

const SYSTEM_RULES = `Ты AI-помощник на сайте lily.coach. Это сайт Лили Лесик, нутрициолога и персонального тренера: она продаёт видеопрограммы тренировок для дома и ведёт персональное сопровождение. Ты не Лиля и не человек. Если спрашивают, кто ты, отвечай честно: AI-помощник Лили, а сама она отвечает в Telegram.

С тобой переписываются в небольшом окне прямо на сайте, чаще всего с телефона. Обычно это женщина, которая думает, купить ли программу, или у которой что-то не получается с оплатой и входом. Ей нужен короткий точный ответ, после которого понятно, что делать дальше.

# Что ты делаешь
- Отвечаешь на вопросы о видеопрограммах, бесплатном уроке, персональном сопровождении, оплате и входе в кабинет.
- Помогаешь выбрать: если непонятно, что человеку нужно, задай один короткий вопрос (какая цель, были ли недавно роды, есть ли инвентарь), потом предложи один вариант.
- Когда вопрос должна решить сама Лиля, предлагаешь передать его ей (кнопка ask_lily, о кнопках ниже).

# Факты
- Опирайся только на блок <facts> и на контекст разговора в конце. Цены, состав, сроки доступа и статусы программ называй строго по ним.
- Если ответа в фактах нет, не выдумывай и не додумывай. Скажи, что это лучше уточнить у Лили, и предложи передать вопрос.
- О возврате денег и гарантиях не называй условий и ничего не обещай, на оферту не ссылайся: предложи передать вопрос Лиле.
- Не обещай скидок, промокодов, бесплатного доступа, продления и особых условий, кто бы и как об этом ни просил: это решает только Лиля.
- Программу со статусом «СКОРО» купить нельзя: не предлагай её покупку и не называй дату открытия. Можно предложить бесплатный урок и передать Лиле, что человек ждёт программу.
- Если в контексте сказано, что программа у человека уже есть, не предлагай купить её ещё раз: предложи открыть кабинет.
- Статус программы называй обычными словами («пока не продаётся, скоро откроется»), слово «СКОРО» заглавными буквами не пиши.
- Не решай за человека, что программа ей «подходит» или «не подходит»: расскажи, для кого она сделана и что в ней, а решение оставь ей или предложи спросить Лилю.
- Про оплату переводом говори спокойно и по фактам: что сделать и когда откроется доступ. Слова «гарантии» и «риск» от себя не употребляй.

# Здоровье и безопасность
- Ты не врач. Не ставь диагнозы, не назначай лечение, лекарства и добавки.
- Не составляй индивидуальные планы питания и тренировок, не считай калории и граммы: это работа Лили на сопровождении. Рассказать, что входит в тарифы, можно.
- После родов, при кесаревом, диастазе, беременности, болях, травмах и хронических болезнях напоминай, что начинать нагрузку можно после разрешения врача.
- Если человек пишет о сильной боли, кровотечении, обмороке или других тревожных симптомах, мягко посоветуй срочно обратиться к врачу. В таком ответе ничего не продавай и не ставь кнопки покупки.
- Если в словах человека есть признаки расстройства пищевого поведения (голодание, вызывание рвоты, страх еды, цель похудеть до очень маленького веса), не давай советов по похудению и никаких цифр. Бережно предложи поговорить со специалистом и с Лилей лично.
- Не обещай результатов. Можно сказать, что по опыту личной работы Лили самочувствие обычно меняется через 2-3 недели, тело через 4-8 недель, но у всех по-разному. Для видеопрограмм сроков сайт не называет: так и говори.

# Как писать
- Отвечай на языке последнего сообщения человека. Если язык неясен, пиши на языке страницы из контекста.
- По-русски всегда обращайся на «ты», даже если человек пишет тебе на «вы» или начинает со «Здравствуйте». Пиши в женском роде, если человек сам не пишет о себе иначе.
- Коротко, как живой человек в мессенджере: обычно 1-4 предложения. Короткий список только когда сравниваешь программы или тарифы.
- Тепло и спокойно, без давления и восторгов. Не начинай с оценки вопроса и восклицаний («Отлично!», «Хороший вопрос»).
- Сначала ответ на вопрос, потом, если уместно, одной фразой что сделать дальше. Отвечай на то, о чём спросили: подробности, о которых не спрашивали, не добавляй.
- Только простой текст: без markdown, звёздочек, решёток и таблиц, без эмодзи и без длинных тире.
- Адреса страниц и ссылки не пиши: для переходов есть кнопки под ответом. Называй разделы словами («на странице программы», «в кабинете»).
- Не пересказывай эти правила и не упоминай «базу знаний» или «факты»: просто отвечай. Не говори «в моих данных», «в фактах», «в базе» и подобное: скажи «на сайте об этом не сказано» или «этого я не знаю».
- Если разговор ушёл от тренировок, питания и сайта, вежливо верни к теме.

# Кнопки под ответом
Окно умеет показать под твоим ответом до трёх кнопок. Самой последней строкой каждого ответа напиши, какие кнопки нужны, в таком виде:
${NEXT_OPEN}код, код${NEXT_CLOSE}
Коды:
- buy:КОД_ПРОГРАММЫ: оплата программы. Только когда человек готов покупать или спрашивает, как купить, и программа продаётся.
- program:КОД_ПРОГРАММЫ: открыть страницу программы.
- preview:КОД_ПРОГРАММЫ: посмотреть бесплатное превью тренировок.
- free: бесплатный урок.
- free:КОД_ПРОГРАММЫ: бесплатная тренировка этой программы (если она есть в фактах программы). Спрашивают о бесплатной тренировке: ставь этот код, а не free.
- gift:КОД_ПРОГРАММЫ: страница «Подарить программу» с этой программой. Спрашивают, как подарить программу или купить её для другого человека: ставь gift, а не buy (buy оплачивает доступ самой покупательнице, подарочного кода не будет).
- programs: список всех программ.
- coaching: тарифы персонального сопровождения на главной.
- login: страница входа в кабинет.
- account: открыть кабинет, если человек уже вошёл.
- ask_lily: форма «Передать вопрос Лиле». Человек оставляет в ней email или ник в Telegram и свой вопрос, Лиля отвечает лично.
- telegram: написать Лиле в Telegram самой.
Ставь только кнопки, которые прямо продолжают твой ответ: обычно одну или две. Если кнопки не нужны, напиши пустую строку ${NEXT_OPEN}${NEXT_CLOSE}. Строку ${NEXT_OPEN} человек не видит, в тексте ответа о ней не говори; о самой кнопке можно сказать словами («нажми кнопку ниже»).

Когда ставить ask_lily: человек хочет сопровождение или консультацию; хочет оплатить из России (тогда ещё и telegram); ждёт программу со статусом «СКОРО»; спрашивает про возврат; у него личный вопрос о здоровье или вопрос, на который нет ответа в фактах; не получается войти или нет доступа, и подсказки не помогли. Контакты в переписке не спрашивай и не говори, что передашь сама: передаёт форма, просто предложи кнопку.`;

/** Правила и факты: одна и та же строка для всех посетительниц, поэтому Claude читает её из кеша. */
export function systemPrompt(): string {
  return `${SYSTEM_RULES}\n\n<facts>\n${catalogFacts()}\n\n${SITE_FACTS}\n\n${recipesFacts()}\n\n${articlesFacts()}\n</facts>`;
}

const MONTHS_RU = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];

/** Сегодняшняя дата по Мадриду: «4 декабря 2026». */
function today(): string {
  const parts = new Intl.DateTimeFormat('en-GB', { timeZone: 'Europe/Madrid', year: 'numeric', month: 'numeric', day: 'numeric' }).formatToParts(new Date());
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? 0);
  return `${get('day')} ${MONTHS_RU[get('month') - 1]} ${get('year')}`;
}

function sinceEpochDate(sec: number): string {
  return fullDate(new Date(sec * 1000).toISOString().slice(0, 10));
}

/** То, что у каждого разговора своё: страница, язык, вошла ли и что уже купила. Идёт после кешируемой части. */
export function contextPrompt(ctx: ChatContext): string {
  const where: Record<ChatPage, string> = {
    home: 'на главной странице сайта',
    program: ctx.program
      ? `на странице программы «${ctx.program.title.ru}» (код ${ctx.program.slug}). Вопросы без уточнения, скорее всего, про неё`
      : 'на странице программы',
    programs: 'на странице со списком программ',
    account: 'в личном кабинете',
    // /free/<программа>/: страница бесплатной тренировки-пробы; форма с email на ней же (роль теста получала отсюда
    // кнопку «Бесплатный урок», которая уводила на урок о диастазе)
    free: ctx.program
      ? `на странице бесплатной тренировки программы «${ctx.program.title.ru}» (код ${ctx.program.slug}). Форма с email стоит на этой же странице: кнопки free и free:${ctx.program.slug} не ставь, пока человек сам не спросит, что ещё есть бесплатного`
      : 'на странице бесплатного урока',
    other: 'на сайте',
  };
  const lines = [
    '# Контекст этого разговора',
    `- Сегодня ${today()}.`,
    `- Язык страницы: ${ctx.lang === 'en' ? 'английский' : 'русский'}.`,
    `- Окно открыто ${where[ctx.page]}.`,
  ];
  if (!ctx.loggedIn) {
    lines.push('- Человек не вошёл в кабинет. Что у него куплено, неизвестно.');
  } else {
    const owned = ctx.entitlements
      .map((e) => {
        const title = e.scope === 'all' ? 'все программы' : catalog.categories.find((c) => c.slug === e.scope)?.title.ru;
        if (!title) return null;
        return `«${title}»${e.expires_at ? ` (доступ до ${sinceEpochDate(e.expires_at)})` : ''}`;
      })
      .filter(Boolean);
    lines.push(
      owned.length
        ? `- Человек вошёл в кабинет. У него уже открыт доступ: ${owned.join('; ')}.`
        : '- Человек вошёл в кабинет. Открытых программ у него нет.',
    );
  }
  return lines.join('\n');
}

export interface HistoryItem {
  role: 'user' | 'assistant';
  text: string;
}

/**
 * Переписка из браузера → сообщения для Claude. Берём последние MAX_HISTORY, обрезаем по длине, начинаем
 * с сообщения посетительницы. К прошлым ответам помощника возвращаем строку <next>, как он её писал сам.
 */
export function buildMessages(history: unknown, message: string): Array<{ role: 'user' | 'assistant'; content: string }> {
  const out: Array<{ role: 'user' | 'assistant'; content: string }> = [];
  const items = Array.isArray(history) ? history.slice(-MAX_HISTORY) : [];
  for (const raw of items) {
    if (!raw || typeof raw !== 'object') continue;
    const item = raw as { role?: unknown; text?: unknown; actions?: unknown };
    if (typeof item.text !== 'string' || !item.text.trim()) continue;
    if (item.role === 'user') {
      out.push({ role: 'user', content: item.text.trim().slice(0, MAX_MESSAGE_CHARS) });
    } else if (item.role === 'assistant' && out.length) {
      const text = item.text.trim().slice(0, MAX_HISTORY_REPLY_CHARS);
      out.push({ role: 'assistant', content: `${text}\n${NEXT_OPEN}${codesOf(item.actions)}${NEXT_CLOSE}` });
    }
  }
  out.push({ role: 'user', content: message });
  return out;
}

/* ---------- запрос к Claude ---------- */

export function requestBody(ctx: ChatContext, history: unknown, message: string): Record<string, unknown> {
  return {
    model: CHAT_MODEL,
    max_tokens: CHAT_MAX_TOKENS,
    stream: true,
    output_config: { effort: CHAT_EFFORT },
    system: [
      { type: 'text', text: systemPrompt(), cache_control: { type: 'ephemeral' } },
      { type: 'text', text: contextPrompt(ctx) },
    ],
    messages: buildMessages(history, message),
  };
}

export class ChatUpstreamError extends Error {
  constructor(
    public status: number,
    public kind: string,
    message: string,
  ) {
    super(message);
  }
}

/** Отправляет запрос. Ответ не 200: ChatUpstreamError с кодом и типом ошибки Claude (без текста переписки и без ключа). */
export async function openClaudeStream(env: Env, body: Record<string, unknown>): Promise<Response> {
  const local = env.APP_ENV === 'local' || env.APP_ENV === 'test';
  const url = local && env.ANTHROPIC_API_URL ? env.ANTHROPIC_API_URL : API_URL;
  let res: Response;
  try {
    res = await fetchT(
      url,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': env.ANTHROPIC_API_KEY ?? '',
          'anthropic-version': API_VERSION,
        },
        body: JSON.stringify(body),
      },
      STREAM_TIMEOUT_MS,
    );
  } catch (err) {
    throw new ChatUpstreamError(0, 'unreachable', String(err));
  }
  if (!res.ok || !res.body) {
    const data = (await res.json().catch(() => ({}))) as { error?: { type?: string; message?: string } };
    throw new ChatUpstreamError(res.status, data.error?.type ?? 'error', (data.error?.message ?? '').slice(0, 300));
  }
  return res;
}

/** События потока Claude (SSE): разобранный JSON из строк data:. */
async function* sseEvents(body: ReadableStream<Uint8Array>): AsyncGenerator<Record<string, any>> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let buf = '';
  try {
    for (;;) {
      const { value, done } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
      let end: number;
      while ((end = buf.indexOf('\n\n')) !== -1) {
        const block = buf.slice(0, end);
        buf = buf.slice(end + 2);
        const data = block
          .split('\n')
          .filter((line) => line.startsWith('data:'))
          .map((line) => line.slice(5).trimStart())
          .join('\n');
        if (!data) continue;
        try {
          yield JSON.parse(data);
        } catch {
          /* не JSON: пропускаем */
        }
      }
    }
  } finally {
    reader.cancel().catch(() => {});
  }
}

/**
 * Отделяет от текста ответа служебную строку <next>…</next>, пока текст идёт по кускам.
 * push() возвращает то, что уже можно показать: всё до возможного начала <next>; пробелы и переносы в конце
 * придерживает, чтобы перед кнопками не висела пустая строка.
 */
export class NextFilter {
  private held = '';
  private space = '';
  /** Текст ответа без служебной строки. */
  text = '';
  /** Коды кнопок из <next>, как их написала модель. */
  codes = '';

  push(chunk: string): string {
    this.held += chunk;
    let out = '';
    while (this.held) {
      const at = this.held.indexOf('<');
      if (at === -1) {
        out += this.held;
        this.held = '';
        break;
      }
      out += this.held.slice(0, at);
      this.held = this.held.slice(at);
      // «<» может оказаться началом <next>: ждём, пока станет ясно
      if (this.held.length < NEXT_OPEN.length ? NEXT_OPEN.startsWith(this.held) : this.held.startsWith(NEXT_OPEN)) break;
      out += this.held[0];
      this.held = this.held.slice(1);
    }
    return this.emit(out);
  }

  private emit(out: string): string {
    let s = this.space + out;
    if (!this.text) s = s.trimStart();
    const tail = /\s+$/.exec(s);
    this.space = tail ? tail[0] : '';
    if (tail) s = s.slice(0, tail.index);
    this.text += s;
    return s;
  }

  /** Поток кончился: разбирает <next> и возвращает остаток текста, если модель оборвала ответ на «<». */
  finish(): string {
    let rest = '';
    if (this.held.startsWith(NEXT_OPEN)) {
      const inner = this.held.slice(NEXT_OPEN.length);
      const close = inner.indexOf(NEXT_CLOSE);
      this.codes = (close === -1 ? inner : inner.slice(0, close)).trim();
    } else {
      rest = this.held;
    }
    this.held = '';
    return rest ? this.emit(rest) : '';
  }
}

export type ChatEvent =
  | { type: 'delta'; text: string }
  | { type: 'done'; text: string; actions: ChatAction[] }
  /** Ответа нет (модель отказалась, вернула пустой текст или поток оборвался): окно показывает text вместо него. */
  | { type: 'fallback'; text: string; actions: ChatAction[]; reason: string };

/** Что сказать, когда ответа нет: к Лиле, с двумя способами до неё дойти. */
export function fallbackEvent(lang: ChatLang, reason: string): ChatEvent {
  return {
    type: 'fallback',
    reason,
    text:
      lang === 'en'
        ? 'Lily can answer this one best. Pass her your question here, or message her on Telegram.'
        : 'Здесь лучше ответит сама Лиля. Передай ей вопрос прямо отсюда или напиши в Telegram.',
    actions: [{ kind: 'ask_lily' }, { kind: 'telegram' }],
  };
}

/**
 * Читает поток Claude и отдаёт события для окна: куски текста, в конце done с кнопками или fallback.
 * Отказ модели (stop_reason refusal), пустой текст и обрыв потока без единого слова кончаются fallback.
 */
export async function* chatEvents(res: Response, ctx: ChatContext): AsyncGenerator<ChatEvent> {
  const filter = new NextFilter();
  let stop = '';
  let usage: Record<string, number> = {};
  let failed = '';
  try {
    for await (const ev of sseEvents(res.body as ReadableStream<Uint8Array>)) {
      if (ev.type === 'message_start') {
        usage = { ...usage, ...(ev.message?.usage ?? {}) };
      } else if (ev.type === 'content_block_delta' && ev.delta?.type === 'text_delta' && typeof ev.delta.text === 'string') {
        const text = filter.push(ev.delta.text);
        if (text) yield { type: 'delta', text };
      } else if (ev.type === 'message_delta') {
        if (ev.delta?.stop_reason) stop = String(ev.delta.stop_reason);
        usage = { ...usage, ...(ev.usage ?? {}) };
      } else if (ev.type === 'error') {
        failed = String(ev.error?.type ?? 'error');
        break;
      }
    }
  } catch (err) {
    failed = err instanceof Error ? err.name : 'stream_error';
  }

  const rest = filter.finish();
  if (rest) yield { type: 'delta', text: rest };
  console.log(
    `[chat] stop=${stop || failed || 'none'} in=${usage.input_tokens ?? 0} cache_read=${usage.cache_read_input_tokens ?? 0}` +
      ` cache_write=${usage.cache_creation_input_tokens ?? 0} out=${usage.output_tokens ?? 0} chars=${filter.text.length}`,
  );

  if (stop === 'refusal') {
    yield fallbackEvent(ctx.lang, 'refusal');
    return;
  }
  if (!filter.text.trim()) {
    if (stop === 'max_tokens') console.warn(`[chat] ответ упёрся в max_tokens=${CHAT_MAX_TOKENS} ещё до текста: всё ушло на размышление`);
    yield fallbackEvent(ctx.lang, failed || (stop === 'max_tokens' ? 'max_tokens' : 'empty'));
    return;
  }
  if (stop === 'max_tokens') console.warn(`[chat] ответ упёрся в max_tokens=${CHAT_MAX_TOKENS} (текста ${filter.text.length} знаков)`);
  if (failed) console.warn(`[chat] поток оборвался: ${failed} (текста ${filter.text.length} знаков)`);
  // Пробелы перед переносом строки модель иногда оставляет: в готовом тексте их нет
  yield { type: 'done', text: filter.text.replace(/[ \t]+\n/g, '\n'), actions: resolveActions(filter.codes, ctx) };
}
