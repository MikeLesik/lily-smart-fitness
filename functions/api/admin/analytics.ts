import type { Env } from '../../../server/env';
import { json } from '../../../server/http';
import { requireAdmin } from '../../../server/admin';
import { endOfDay } from '../../../server/catalog';
import { nowSec } from '../../../server/db';
import { hogql, PosthogError, posthogReadable } from '../../../server/posthog-query';

/**
 * Раздел «Аналитика» в админке (с 05.12.2026, задача Михаила «аналитику сделай сильнее»), только для админов.
 * GET ?days=7|30|90 → {
 *   configured: есть ли ключ чтения PostHog (POSTHOG_API_KEY); error: 'posthog', если PostHog не ответил;
 *   days, from: первый день периода (по Мадриду, включительно);
 *   sales: { count, sum } — оплаченные заказы периода из базы сайта (без возвратов), sum в центах;
 *   visitorsSince: 'ГГГГ-ММ-ДД' — день, с которого считаются посетители (VISITORS_SINCE);
 *   daily: [{ day: 'ГГГГ-ММ-ДД', visitors: число | null, sales, sum }] — каждый день периода, последний = сегодня;
 *     visitors null: PostHog не настроен или день до visitorsSince;
 *   visitors: { total, previous } — уникальные посетители за период и за такой же период до него
 *     (previous null, если прошлый период начинается раньше VISITORS_SINCE: сравнивать не с чем);
 *   funnel: { visitors, program, preview, buy, checkout, bought } — люди, дошедшие до шага (в любом порядке за период);
 *     buy: нажали «Купить» (событие buy_open, с 05.12.2026; раньше его не было, за прошлые дни 0);
 *   sources: [{ source, visitors, program, preview, buy, checkout, bought }] — откуда пришли (по первому заходу в периоде);
 *   countries: [{ country, visitors, program, preview, buy, checkout, bought }] — из каких стран (с 06.12.2026, Михаил:
 *     «надо сделать, чтобы видно»): двухбуквенный код страны первого захода в периоде, '' = не определена;
 *   chat: { opens, people, messages, leads } — окно «Задать вопрос».
 * }
 * Считаются только события боевого сайта (environment = production) и не считаются люди, хоть раз заходившие админом,
 * а также роботы и встроенный браузер приложения Claude (NOT_PEOPLE, по строке браузера) и проверки ссылок Meta
 * (META_REFERRER, отметка robot = 'meta').
 * Человек в PostHog: номер браузера, склеенный с учёткой после входа, поэтому «зашла гостьей и купила» это один человек.
 */

const PERIODS = [7, 30, 90];
const DAY = 86400;
const TZ = 'Europe/Madrid';

export function madridDate(sec: number): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(sec * 1000));
}

/** Календарный сдвиг даты ГГГГ-ММ-ДД на n дней (без часовых поясов). */
export function shiftDate(date: string, n: number): string {
  const [y, m, d] = date.split('-').map(Number);
  return new Date(Date.UTC(y, m - 1, d + n)).toISOString().slice(0, 10);
}

/** Начало дня по Мадриду, unix-секунды. */
function startOfDay(date: string): number {
  return endOfDay(date) - (DAY - 1);
}

/** Откуда пришёл: метка utm_source, иначе браузер Instagram или сайт, с которого перешли (возврат со страницы оплаты Stripe = прямой заход). */
const SOURCE = `multiIf(
  ifNull(toString(properties.utm_source), '') != '', lower(toString(properties.utm_source)),
  ifNull(toString(properties.$raw_user_agent), '') ILIKE '%Instagram%', 'instagram',
  ifNull(toString(properties.$referring_domain), '') ILIKE '%instagram%', 'instagram',
  ifNull(toString(properties.$referring_domain), '') ILIKE '%t.me%' OR ifNull(toString(properties.$referring_domain), '') ILIKE '%telegram%', 'telegram',
  ifNull(toString(properties.$referring_domain), '') ILIKE '%tiktok%', 'tiktok',
  ifNull(toString(properties.$referring_domain), '') ILIKE '%google%', 'google',
  ifNull(toString(properties.$referring_domain), '') ILIKE '%yandex%', 'yandex',
  ifNull(toString(properties.$referring_domain), '') ILIKE '%facebook%' OR ifNull(toString(properties.$referring_domain), '') ILIKE '%fb.%', 'facebook',
  ifNull(toString(properties.$referring_domain), '') = ''
    OR ifNull(toString(properties.$referring_domain), '') ILIKE '%lily.coach%'
    OR ifNull(toString(properties.$referring_domain), '') ILIKE '%pages.dev%'
    OR ifNull(toString(properties.$referring_domain), '') ILIKE '%stripe.com%', 'direct',
  lower(toString(properties.$referring_domain))
)`;

/**
 * Страна посетителя: PostHog определяет её сам по адресу, который сайт передаёт с событием ($ip в functions/api/events.ts),
 * и кладёт в $geoip_country_code. У событий с сервера (purchase из вебхука) адреса посетителя нет, поэтому страна берётся
 * только по первому заходу на страницу. С VPN это страна сервера VPN.
 */
const COUNTRY = `upper(ifNull(toString(properties.$geoip_country_code), ''))`;

/**
 * Строка браузера, которая не человек (с 05.12.2026, Михаил: «убери» наши проверки из статистики):
 * встроенный браузер приложения Claude (Claude/…), поисковые и рекламные роботы (bingbot/, AhrefsBot/, Googlebot/,
 * сборщики Meta), безголовый Chrome. «bot» только с / или ; после него: у телефонов Cubot в строке «CUBOT_».
 * Синтаксис RE2 (HogQL match), сверяется в тестах обычным RegExp.
 */
export const NOT_PEOPLE = 'claude/|bot[/;]|crawler|spider|headless|lighthouse|facebookexternalhit|meta-(webindexer|external)';

/**
 * Проверки ссылок Meta (с 06.12.2026, Михаил: «Да убери»). Ссылку на сайт в посте, сторис или рекламе Facebook и Instagram
 * Meta открывает своими браузерами из своих дата-центров (Прайнвилл, Лулео, Клони, Алтуна…): обычная строка браузера,
 * переход с www.facebook.com или m.facebook.com, одна страница, 0 секунд. В «Откуда приходят» они были «Facebook».
 * Живые люди с Facebook приходят из его приложения (в строке браузера FBAN, FBAV или FB_IAB) или через l.facebook.com,
 * из Instagram через l.instagram.com: их правило не трогает. Новые события из сети Meta сайт помечает сам
 * (robot = 'meta', functions/api/events.ts). Точки в адресе классом [.]: без обратной косой, одинаково в RE2 и в тестах.
 */
export const META_REFERRER = '^(www|m)[.]facebook[.]com$';
export const FB_APP = 'fban|fbav|fb_iab';

/**
 * С этой минуты гостя узнают по номеру его браузера (analytics.js, lily_vid): на lily.coach первое событие с номером
 * 02.12.2026 в 12:52 UTC (13:52 по Мадриду). До неё гость получал новый номер каждый день, и «посетители» были посещениями,
 * а не людьми. Михаил 05.12.2026: «посещения до включения персонализации… убери, чтобы статистика была точная».
 * Посетители, путь к покупке, источники и чат считаются только с этой минуты; продажи из базы сайта как раньше.
 */
export const VISITORS_SINCE = Date.UTC(2026, 11, 2, 12, 52) / 1000;

const UA = `lower(ifNull(toString(properties.$raw_user_agent), ''))`;

/**
 * Боевой сайт, без людей, заходивших админом (их отметка internal склеена с номером браузера), без роботов, Claude
 * и проверок ссылок Meta.
 */
function base(from: number): string {
  return `timestamp >= fromUnixTimestamp(${from})
    AND properties.environment = 'production'
    AND person_id NOT IN (
      SELECT DISTINCT person_id FROM events
      WHERE timestamp >= fromUnixTimestamp(${from - 180 * DAY})
        AND (toString(properties.internal) = 'true'
          OR toString(properties.robot) = 'meta'
          OR match(${UA}, '${NOT_PEOPLE}')
          OR (match(lower(ifNull(toString(properties.$referring_domain), '')), '${META_REFERRER}')
            AND NOT match(${UA}, '${FB_APP}')))
    )`;
}

const PROGRAM_PAGE = `match(ifNull(toString(properties.$pathname), ''), '^/(en/)?programs/[^/]+/?$')`;

/** Путь к покупке по людям, в разрезе источника (by = 'source') или страны первого захода (by = 'country'). */
export function funnelQuery(from: number, by: 'source' | 'country' = 'source'): string {
  return `SELECT source, count() AS visitors, countIf(program) AS program, countIf(preview) AS preview,
      countIf(buy) AS buy, countIf(checkout) AS checkout, countIf(bought) AS bought
    FROM (
      SELECT person_id,
        argMinIf(src, timestamp, event = '$pageview') AS source,
        countIf(event = '$pageview') > 0 AS visited,
        countIf(event = '$pageview' AND ${PROGRAM_PAGE}) > 0 AS program,
        countIf(event = 'preview_play') > 0 AS preview,
        countIf(event = 'buy_open') > 0 AS buy,
        countIf(event = 'checkout_start') > 0 AS checkout,
        countIf(event = 'purchase') > 0 AS bought
      FROM (
        SELECT person_id, event, timestamp, properties, ${by === 'country' ? COUNTRY : SOURCE} AS src
        FROM events
        WHERE ${base(from)} AND event IN ('$pageview', 'preview_play', 'buy_open', 'checkout_start', 'purchase')
      )
      GROUP BY person_id
    )
    WHERE visited
    GROUP BY source
    ORDER BY visitors DESC
    LIMIT 50`;
}

export function dailyQuery(from: number): string {
  return `SELECT toString(toDate(toTimeZone(timestamp, '${TZ}'))) AS day, count(DISTINCT person_id) AS visitors
    FROM events
    WHERE ${base(from)} AND event = '$pageview'
    GROUP BY day
    ORDER BY day
    LIMIT 120`;
}

export function extraQuery(from: number, prevFrom: number): string {
  return `SELECT
      count(DISTINCT if(event = '$pageview' AND timestamp < fromUnixTimestamp(${from}), person_id, NULL)) AS previous,
      countIf(event = 'chat_open' AND timestamp >= fromUnixTimestamp(${from})) AS opens,
      count(DISTINCT if(event = 'chat_open' AND timestamp >= fromUnixTimestamp(${from}), person_id, NULL)) AS people,
      countIf(event = 'chat_message' AND timestamp >= fromUnixTimestamp(${from})) AS messages,
      countIf(event = 'chat_lead' AND timestamp >= fromUnixTimestamp(${from})) AS leads
    FROM events
    WHERE ${base(prevFrom)} AND event IN ('$pageview', 'chat_open', 'chat_message', 'chat_lead')`;
}

const num = (v: unknown): number => {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
};

interface Steps {
  visitors: number;
  program: number;
  preview: number;
  buy: number;
  checkout: number;
  bought: number;
}
interface Source extends Steps {
  source: string;
}

const steps = (r: unknown[]): Steps => ({
  visitors: num(r[1]),
  program: num(r[2]),
  preview: num(r[3]),
  buy: num(r[4]),
  checkout: num(r[5]),
  bought: num(r[6]),
});

export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const admin = await requireAdmin(env, request);
  if (admin instanceof Response) return admin;

  const asked = Number(new URL(request.url).searchParams.get('days'));
  const days = PERIODS.includes(asked) ? asked : 7;
  const today = madridDate(nowSec());
  const first = shiftDate(today, -(days - 1));
  const from = startOfDay(first);
  const prevFrom = startOfDay(shiftDate(first, -days));

  // Продажи по дням: база сайта, по времени Мадрида
  const orders = await env.DB.prepare(`SELECT amount, created_at FROM orders WHERE status = 'paid' AND created_at >= ?`)
    .bind(from)
    .all<{ amount: number; created_at: number }>();
  const daily = Array.from({ length: days }, (_, i) => ({ day: shiftDate(first, i), visitors: null as number | null, sales: 0, sum: 0 }));
  const byDay = new Map(daily.map((d) => [d.day, d]));
  const sales = { count: 0, sum: 0 };
  for (const o of orders.results) {
    const d = byDay.get(madridDate(o.created_at));
    if (!d) continue;
    d.sales += 1;
    d.sum += o.amount;
    sales.count += 1;
    sales.sum += o.amount;
  }

  // Посетителей считаем только с VISITORS_SINCE: дни до неё без числа (null), сравнение с прошлым периодом, только если он весь после неё
  const visitorsSince = madridDate(VISITORS_SINCE);
  const vFrom = Math.max(from, VISITORS_SINCE);
  const comparable = prevFrom >= VISITORS_SINCE;
  const result = { configured: posthogReadable(env), days, from: first, visitorsSince, sales, daily };
  if (!result.configured) return json(result);

  try {
    const [funnelRows, countryRows, dailyRows, extraRows] = await Promise.all([
      hogql(env, 'lily admin: funnel by source', funnelQuery(vFrom)),
      hogql(env, 'lily admin: countries', funnelQuery(vFrom, 'country')),
      hogql(env, 'lily admin: visitors by day', dailyQuery(vFrom)),
      hogql(env, 'lily admin: previous period and chat', extraQuery(vFrom, Math.max(prevFrom, VISITORS_SINCE))),
    ]);

    const sources: Source[] = funnelRows.map((r) => ({ source: String(r[0] ?? '') || 'direct', ...steps(r) }));
    // Код страны только из двух латинских букв: всё остальное считаем «не определена»
    const countries = countryRows.map((r) => ({ country: /^[A-Z]{2}$/.test(String(r[0] ?? '')) ? String(r[0]) : '', ...steps(r) }));
    const funnel = sources.reduce(
      (t, s) => ({
        visitors: t.visitors + s.visitors,
        program: t.program + s.program,
        preview: t.preview + s.preview,
        buy: t.buy + s.buy,
        checkout: t.checkout + s.checkout,
        bought: t.bought + s.bought,
      }),
      { visitors: 0, program: 0, preview: 0, buy: 0, checkout: 0, bought: 0 },
    );

    for (const d of daily) d.visitors = d.day >= visitorsSince ? 0 : null;
    for (const r of dailyRows) {
      const d = byDay.get(String(r[0]));
      if (d) d.visitors = num(r[1]);
    }

    const e = extraRows[0] ?? [];
    return json({
      ...result,
      visitors: { total: funnel.visitors, previous: comparable ? num(e[0]) : null },
      funnel,
      sources,
      countries,
      chat: { opens: num(e[1]), people: num(e[2]), messages: num(e[3]), leads: num(e[4]) },
    });
  } catch (err) {
    console.warn('[admin analytics] posthog', err instanceof PosthogError ? `${err.status} ${err.message}` : String(err));
    return json({ ...result, error: 'posthog' });
  }
};
