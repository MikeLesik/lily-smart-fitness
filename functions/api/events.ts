import type { Env } from '../../server/env';
import { clientIp, json, readJson } from '../../server/http';
import { getSessionUser } from '../../server/session';
import { hit } from '../../server/ratelimit';
import { hmacHex } from '../../server/crypto';
import { capture } from '../../server/analytics';
import { adminEmails } from '../../server/admin';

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
};

/**
 * Замер (с 24.12.2026): сколько секунд страница была на экране (page_time) и какую долю того, что можно пролистать,
 * пролистали (page_scroll). Скрипт шлёт отметки, каждую один раз на страницу; число принимается только из списка.
 * Списки те же, что TIME_MARKS и SCROLL_MARKS в src/js/analytics.js (сверяет tests/ui/analytics.test.ts).
 */
const MARKS: Record<string, { prop: 'seconds' | 'percent'; values: readonly number[] }> = {
  page_time: { prop: 'seconds', values: [5, 15, 30, 60, 120, 300] },
  page_scroll: { prop: 'percent', values: [10, 25, 50, 75, 100] },
};

/** Событий в час с одного адреса: остальных и, отдельным счётчиком, отметок замера (их до 11 на страницу). */
const PER_HOUR = 600;
const MARKS_PER_HOUR = 1200;

/** kind: 'gift' у checkout_start со страницы подарка (js/gift.js). */
const PROPS = ['slug', 'video_id', 'locale', 'utm_source', 'utm_medium', 'utm_campaign', 'kind'] as const;

/**
 * Сеть Meta (Facebook, Inc., AS32934). Оттуда сайт открывают проверки ссылок и рекламы Facebook и Instagram, не люди:
 * событие уходит с отметкой robot = 'meta', «Аналитика» в админке таких не считает (с 06.12.2026).
 */
const META_ASN = 32934;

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
 */
export const onRequestPost: PagesFunction<Env> = async ({ request, env, waitUntil }) => {
  const body = await readJson<{ event: string; props: Record<string, unknown> }>(request);
  const name = typeof body.event === 'string' ? EVENTS[body.event] : undefined;
  if (!name) return json({ error: 'unknown_event' }, 400);
  const raw = body.props && typeof body.props === 'object' ? body.props : {};
  const mark = MARKS[name];
  if (mark && !mark.values.includes(raw[mark.prop] as number)) return json({ error: 'bad_mark' }, 400);
  if (!env.POSTHOG_KEY) return new Response(null, { status: 204 });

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
  if (path && path.startsWith('/')) {
    props.$current_url = origin + path;
    const pathname = path.split('?')[0];
    props.$pathname = pathname;
    const program = /^\/(?:en\/)?programs\/([\w-]+)\/?$/.exec(pathname);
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

  const send = Promise.all([capture(env, name, distinctId, props), link]);
  if (typeof waitUntil === 'function') waitUntil(send);
  await send;
  return new Response(null, { status: 204 });
};
