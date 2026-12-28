import type { Env } from '../../server/env';
import { clientIp, json, readJson } from '../../server/http';
import { getSessionUser } from '../../server/session';
import { hit } from '../../server/ratelimit';
import { hmacHex } from '../../server/crypto';
import { capture } from '../../server/analytics';
import { adminEmails } from '../../server/admin';
import { findSellable } from '../../server/catalog';
import { metaConfig, sendMetaEvents, validFbc, type MetaEvent, type MetaEventName } from '../../server/meta-capi';

/** События, которые шлёт браузер: из плана (5.5) и события чата-помощника. purchase отправляет только сервер. */
const EVENTS: Record<string, string> = {
  page_view: '$pageview',
  lead_submit: 'lead_submit',
  login_code_sent: 'login_code_sent',
  login_success: 'login_success',
  preview_play: 'preview_play',
  checkout_start: 'checkout_start',
  video_start: 'video_start',
  video_complete: 'video_complete',
  // Окно «Задать вопрос» (js/chat.js): открыли, спросили, передали вопрос Лиле, нажали «Купить» под ответом. Текст вопросов сюда не идёт.
  chat_open: 'chat_open',
  chat_message: 'chat_message',
  chat_lead: 'chat_lead',
  chat_buy_click: 'chat_buy_click',
  // Нажали «Купить»: открылось окно покупки (js/buy.js), с 05.12.2026
  buy_open: 'buy_open',
  // Замер: сколько были на странице и докуда долистали (js/analytics.js), с 24.12.2026; числа в MARKS ниже
  page_time: 'page_time',
  page_scroll: 'page_scroll',
  // Петля первого экрана страницы программы: состояние в MARKS ниже
  hero_loop: 'hero_loop',
  // Страница видео в кабинете (js/account.js, с 28.12.2026): состояние в MARKS ниже
  video_page: 'video_page',
};

/**
 * Замер (с 24.12.2026): сколько секунд страница была на экране (page_time) и какую долю того, что можно пролистать,
 * пролистали (page_scroll). Скрипт шлёт отметки, каждую один раз на страницу; число принимается только из списка.
 * Списки те же, что TIME_MARKS и SCROLL_MARKS в src/js/analytics.js (сверяет tests/ui/analytics.test.ts).
 */
const MARKS: Record<string, { prop: 'seconds' | 'percent' | 'state'; values: readonly (number | string)[] }> = {
  page_time: { prop: 'seconds', values: [5, 15, 30, 60, 120, 300] },
  page_scroll: { prop: 'percent', values: [10, 25, 50, 75, 100] },
  // Петля первого экрана страницы программы (js/program.js, с 27.12.2026), один раз на страницу: пошла сама,
  // браузер отказал в запуске (режим энергосбережения iPhone) или выключена («меньше движения», экономия трафика)
  hero_loop: { prop: 'state', values: ['playing', 'blocked', 'off'] },
  // Страница видео в кабинете (с 28.12.2026): плеер показан (shown), скрипт плеера не подключился и запуск не виден
  // (no_sdk), страница 10 и 30 секунд на экране без запуска (wait10, wait30), вместо плеера отказ: закрыто (locked),
  // открыто на другом устройстве (elsewhere), видео недоступно (unavailable), нет связи (network).
  // Зачем: заявки с рекламы открывали страницу тренировки и не запускали её, а что они видели, было неизвестно.
  video_page: { prop: 'state', values: ['shown', 'no_sdk', 'wait10', 'wait30', 'locked', 'elsewhere', 'unavailable', 'network'] },
};

/** Событий в час с одного адреса: остальных и, отдельным счётчиком, отметок замера (их до 12 на страницу). */
const PER_HOUR = 600;
const MARKS_PER_HOUR = 1200;

/** kind: 'gift' у checkout_start со страницы подарка (js/gift.js). */
const PROPS = ['slug', 'video_id', 'locale', 'utm_source', 'utm_medium', 'utm_campaign', 'kind'] as const;

/**
 * Сеть Meta (Facebook, Inc., AS32934). Оттуда сайт открывают проверки ссылок и рекламы Facebook и Instagram, не люди:
 * событие уходит с отметкой robot = 'meta', «Аналитика» в админке таких не считает (с 06.12.2026).
 */
const META_ASN = 32934;

/**
 * События для Meta (server/meta-capi.ts, с 25.12.2026): какие события браузера и под каким именем уходят в Meta,
 * если с событием пришла годная метка рекламного клика (props.fbc). Просмотр страницы программы даёт ещё и ViewContent.
 * Остальные события (замер, превью, вход, чат) в Meta не идут.
 */
const META_EVENTS: Record<string, MetaEventName> = {
  page_view: 'PageView',
  buy_open: 'AddToCart',
  checkout_start: 'InitiateCheckout',
  // Заявка на бесплатный урок или тренировку (почта принята сервером): у события нет товара и суммы
  lead_submit: 'Lead',
};

/** Номер посетителя из браузера (analytics.js: 16 случайных байт в hex, хранится до 13 месяцев). */
const VISITOR = /^[a-f0-9]{32}$/;
const CABINET = /^\/(?:en\/)?account\/?$/;

function str(v: unknown, max = 200): string | null {
  return typeof v === 'string' && v.trim() ? v.trim().slice(0, max) : null;
}

/**
 * POST { event, props } → 204. Прокси событий в PostHog без скрипта PostHog и без cookie.
 * Гость = номер посетителя из его браузера (props.vid), один и тот же в любой день и с любого адреса;
 * если номера нет (браузер не даёт хранить, старый скрипт в кеше), гость считается по-старому:
 * хеш IP + браузера с солью дня. Вошедшая = id пользователя (тот же, что у purchase с сервера).
 * Вход и открытие кабинета склеивают номер браузера с учёткой ($identify): всё, что гостья смотрела
 * до входа и покупки, становится историей одного человека. Заходы админов помечены internal.
 * Метка рекламного клика (props.fbc) в PostHog не идёт: с ней событие уходит ещё и в Meta (META_EVENTS выше),
 * кроме заходов админов и проверок ссылок из сети Meta. Отправка в Meta от ключа PostHog не зависит.
 */
export const onRequestPost: PagesFunction<Env> = async ({ request, env, waitUntil }) => {
  const body = await readJson<{ event: string; props: Record<string, unknown> }>(request);
  const name = typeof body.event === 'string' ? EVENTS[body.event] : undefined;
  if (!name) return json({ error: 'unknown_event' }, 400);
  const raw = body.props && typeof body.props === 'object' ? body.props : {};
  const mark = MARKS[name];
  if (mark && !mark.values.includes(raw[mark.prop] as number | string)) return json({ error: 'bad_mark' }, 400);
  // Годная метка рекламного клика и событие, которое нужно Meta; на предпросмотре и без ключа Meta всегда null
  const metaName = typeof body.event === 'string' ? META_EVENTS[body.event] : undefined;
  const fbc = metaName && metaConfig(env) ? validFbc(raw.fbc) : null;
  if (!env.POSTHOG_KEY && !fbc) return new Response(null, { status: 204 });

  const ip = clientIp(request);
  // У замера свой счётчик: его отметки не съедают лимит просмотров, превью и оплат с того же адреса
  const allowed = mark ? hit(env, `events:engage:ip:${ip}`, MARKS_PER_HOUR, 60 * 60) : hit(env, `events:ip:${ip}`, PER_HOUR, 60 * 60);
  if (!(await allowed)) return new Response(null, { status: 204 });

  const props: Record<string, unknown> = {};
  if (mark) props[mark.prop] = raw[mark.prop];
  for (const k of PROPS) {
    const v = str(raw[k], 100);
    if (v) props[k] = v;
  }

  const origin = new URL(request.url).origin;
  const path = str(raw.path, 300);
  /** Программа, чью страницу смотрят (по адресу), и адрес страницы без параметров: для Meta. */
  let pageProgram: string | null = null;
  let pageUrl = origin + '/';
  if (path && path.startsWith('/')) {
    props.$current_url = origin + path;
    const pathname = path.split('?')[0];
    props.$pathname = pathname;
    pageUrl = origin + pathname;
    const program = /^\/(?:en\/)?programs\/([\w-]+)\/?$/.exec(pathname);
    if (program) pageProgram = program[1];
    if (program && !props.slug) props.slug = program[1];
  }
  const referrer = str(raw.referrer, 500);
  if (referrer) {
    try {
      const ref = new URL(referrer);
      props.$referrer = referrer;
      props.$referring_domain = ref.hostname;
    } catch {
      /* не URL: пропускаем */
    }
  }
  const ua = request.headers.get('user-agent');
  if (ua) props.$raw_user_agent = ua.slice(0, 400);
  props.$ip = ip;
  if (request.cf?.asn === META_ASN) props.robot = 'meta';

  const visitor = typeof raw.vid === 'string' && VISITOR.test(raw.vid) ? raw.vid : null;
  if (visitor) props.visitor = visitor;

  const user = await getSessionUser(env, request);
  let distinctId: string;
  let link: Promise<void> | null = null;
  if (user) {
    distinctId = user.id;
    props.$process_person_profile = true;
    if (adminEmails(env).includes(user.email.toLowerCase())) props.internal = true;
    // Кабинет открывают и после входа без кода (возврат из оплаты), и те, кто вошёл до появления номера
    const cabinet = name === '$pageview' && typeof props.$pathname === 'string' && CABINET.test(props.$pathname);
    if (visitor && (name === 'login_success' || cabinet)) {
      link = capture(env, '$identify', user.id, { $anon_distinct_id: `v_${visitor}`, visitor });
    }
  } else if (visitor) {
    distinctId = `v_${visitor}`;
    props.$process_person_profile = false;
  } else {
    const day = new Date().toISOString().slice(0, 10);
    distinctId = 'anon_' + (await hmacHex(`${env.AUTH_SECRET}:${day}`, `${ip}|${ua ?? ''}`)).slice(0, 32);
    props.$process_person_profile = false;
  }

  // В Meta: только человек, пришедший по рекламе (годная метка), не админ и не проверка ссылки из сети Meta
  let meta: Promise<boolean> | null = null;
  if (fbc && metaName && ua && !props.robot && !props.internal) {
    const product = (slug: unknown) => {
      const item = typeof slug === 'string' ? findSellable(slug) : null;
      return item ? { scope: item.scope, amount: item.price.amount, currency: item.price.currency } : null;
    };
    const base = { url: pageUrl, userAgent: ua.slice(0, 400), fbc, ip: ip === 'unknown' ? null : ip };
    const list: MetaEvent[] = [];
    if (metaName === 'PageView') {
      list.push({ ...base, name: 'PageView', id: crypto.randomUUID() });
      const viewed = product(pageProgram);
      if (viewed) list.push({ ...base, name: 'ViewContent', id: crypto.randomUUID(), product: viewed });
    } else {
      list.push({ ...base, name: metaName, id: crypto.randomUUID(), product: product(props.slug) });
    }
    meta = sendMetaEvents(env, list);
  }

  const send = Promise.all([capture(env, name, distinctId, props), link, meta]);
  if (typeof waitUntil === 'function') waitUntil(send);
  await send;
  return new Response(null, { status: 204 });
};
