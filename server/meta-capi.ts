import type { Env } from './env';
import { fetchT } from './http';
import { alert } from './telegram';

/**
 * События сайта для Meta (Conversions API), с 25.12.2026: чтобы рекламу можно было оптимизировать на покупку.
 * Отправка только с сервера: скрипта Meta и её cookie в браузере нет, политика содержимого не меняется.
 *
 * Что уходит: событие (PageView, ViewContent, AddToCart, InitiateCheckout, Purchase, Lead: заявка на бесплатный урок или тренировку), время, адрес страницы без параметров,
 * строка браузера, IP (у покупки его нет), метка рекламного клика fbc и, где есть программа, её slug, цена и валюта.
 * Почта, телефон, номер посетителя и метки UTM не уходят.
 *
 * Чьи события: только тех, кто пришёл по рекламе Meta. Метку клика собирает src/js/analytics.js из fbclid в адресе,
 * если там же utm_source=meta_ads, и хранит в localStorage.lily_utm семь дней. Нет годной метки: в Meta ничего не уходит.
 * Не уходят и события админов, и проверки ссылок из сети Meta (functions/api/events.ts).
 *
 * Включено только на боевом сайте (APP_ENV production) с номером пикселя META_PIXEL_ID и ключом META_CAPI_TOKEN.
 * На предпросмотре, локально и в тестах запросов к Meta нет и с ключом. Сбой Meta сайту не мешает.
 */

/** Версия Graph API. Та же, что у скриптов рекламного кабинета (~/Claude/Artifacts/meta-ads). */
export const META_API_VERSION = 'v27.0';

/** Сколько живёт метка рекламного клика. Столько же в src/js/analytics.js (FBC_TTL); сверяет tests/ui/analytics.test.ts. */
export const FBC_MAX_AGE_MS = 7 * 24 * 60 * 60 * 1000;

/** Часы браузера могут спешить: метку «из будущего» принимаем в этих пределах. */
const FBC_AHEAD_MS = 5 * 60 * 1000;

/** fb.1.<время клика, мс>.<fbclid>: вид, в котором Meta ждёт метку клика. */
const FBC = /^fb\.1\.(\d{13})\.[A-Za-z0-9_-]{1,480}$/;

export interface MetaConfig {
  pixelId: string;
  token: string;
}

/** Настройки отправки или null, если она выключена: не боевой сайт, нет номера пикселя или ключа. */
export function metaConfig(env: Env): MetaConfig | null {
  if (env.APP_ENV !== 'production') return null;
  const pixelId = (env.META_PIXEL_ID ?? '').trim();
  const token = (env.META_CAPI_TOKEN ?? '').trim();
  if (!/^\d{5,30}$/.test(pixelId) || !token) return null;
  return { pixelId, token };
}

/** Метка рекламного клика, если она нужного вида и не старше семи дней; иначе null. */
export function validFbc(value: unknown, nowMs: number = Date.now()): string | null {
  if (typeof value !== 'string') return null;
  const m = FBC.exec(value);
  if (!m) return null;
  const age = nowMs - Number(m[1]);
  return age <= FBC_MAX_AGE_MS && age >= -FBC_AHEAD_MS ? value : null;
}

export type MetaEventName = 'PageView' | 'ViewContent' | 'AddToCart' | 'InitiateCheckout' | 'Purchase' | 'Lead';

export interface MetaEvent {
  name: MetaEventName;
  /** Номер события: по нему Meta не считает повтор дважды. */
  id: string;
  /** Адрес страницы без параметров. */
  url: string;
  userAgent: string;
  /** Годная метка рекламного клика (validFbc). */
  fbc: string;
  ip?: string | null;
  /** Программа и сумма в минимальных единицах валюты (центы), как в каталоге и в Stripe. */
  product?: { scope: string; amount: number; currency: string } | null;
}

/**
 * Один запрос к Meta со списком событий. true, если Meta приняла. Не бросает исключений:
 * отказ Meta уходит в лог и в «Сбои» (не чаще раза в десять минут), обрыв связи только в лог.
 */
export async function sendMetaEvents(env: Env, events: MetaEvent[]): Promise<boolean> {
  const cfg = metaConfig(env);
  if (!cfg || !events.length) return false;
  const now = Math.floor(Date.now() / 1000);
  const data = events.map((e) => ({
    event_name: e.name,
    event_time: now,
    event_id: e.id,
    action_source: 'website',
    event_source_url: e.url,
    user_data: {
      client_user_agent: e.userAgent,
      ...(e.ip ? { client_ip_address: e.ip } : {}),
      fbc: e.fbc,
    },
    ...(e.product
      ? {
          custom_data: {
            currency: e.product.currency.toUpperCase(),
            value: e.product.amount / 100,
            content_ids: [e.product.scope],
            content_type: 'product',
          },
        }
      : {}),
  }));
  try {
    const res = await fetchT(
      `https://graph.facebook.com/${META_API_VERSION}/${cfg.pixelId}/events`,
      {
        method: 'POST',
        // Ключ идёт заголовком, не в адресе: адреса попадают в логи
        headers: { authorization: `Bearer ${cfg.token}`, 'content-type': 'application/json' },
        body: JSON.stringify({ data }),
      },
      5000,
    );
    if (res.ok) return true;
    const detail = (await res.text().catch(() => '')).split(cfg.token).join('…').slice(0, 300);
    console.warn('[meta-capi]', res.status, detail);
    await alert(env, 'meta-capi', `Meta не приняла события сайта (${events.map((e) => e.name).join(', ')}): ${res.status} ${detail}`);
    return false;
  } catch (err) {
    console.warn('[meta-capi] failed', String(err));
    return false;
  }
}
