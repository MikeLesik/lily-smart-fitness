import type { Env } from './env';
import type { Sellable } from './catalog';
import { hmacHex, safeEqual } from './crypto';
import { fetchT } from './http';

/**
 * Stripe без SDK: fetch к REST API, тело application/x-www-form-urlencoded.
 * Аккаунт общий с Restore Lab, поэтому всё наше помечено metadata.brand = "lily".
 */

const API = 'https://api.stripe.com';
export const BRAND = 'lily';

export class StripeError extends Error {
  constructor(
    readonly status: number,
    readonly code: string | undefined,
    message: string,
  ) {
    super(message);
  }
}

type Params = Record<string, unknown>;

/** {a: {b: [1]}} → a[b][0]=1 */
export function encodeForm(params: Params, prefix = '', out = new URLSearchParams()): URLSearchParams {
  for (const [key, value] of Object.entries(params)) {
    if (value === undefined || value === null) continue;
    const name = prefix ? `${prefix}[${key}]` : key;
    if (Array.isArray(value)) {
      value.forEach((v, i) => {
        if (v !== null && typeof v === 'object') encodeForm(v as Params, `${name}[${i}]`, out);
        else out.append(`${name}[${i}]`, String(v));
      });
    } else if (typeof value === 'object') {
      encodeForm(value as Params, name, out);
    } else {
      out.append(name, String(value));
    }
  }
  return out;
}

/**
 * version: версия API для этого запроса (заголовок Stripe-Version). Без неё действует версия аккаунта по умолчанию.
 */
export async function stripeRequest<T = any>(
  env: Env,
  method: 'GET' | 'POST',
  path: string,
  params: Params = {},
  opts: { version?: string } = {},
): Promise<T> {
  if (!env.STRIPE_SECRET_KEY) throw new StripeError(0, 'not_configured', 'STRIPE_SECRET_KEY is not set');
  const form = encodeForm(params);
  const url = method === 'GET' && [...form].length ? `${API}${path}?${form}` : `${API}${path}`;
  let res: Response;
  try {
    res = await fetchT(url, {
      method,
      headers: {
        authorization: `Bearer ${env.STRIPE_SECRET_KEY}`,
        ...(opts.version ? { 'stripe-version': opts.version } : {}),
        ...(method === 'POST' ? { 'content-type': 'application/x-www-form-urlencoded' } : {}),
      },
      body: method === 'POST' ? form.toString() : undefined,
    });
  } catch (err) {
    // Сеть или истёкшее время ожидания (10 с). status 0: Stripe не ответил, результат запроса неизвестен.
    throw new StripeError(0, 'unreachable', `Stripe unreachable: ${String(err)}`);
  }
  const data = (await res.json().catch(() => ({}))) as any;
  if (!res.ok) {
    throw new StripeError(res.status, data?.error?.code, data?.error?.message ?? `Stripe ${res.status}`);
  }
  return data as T;
}

/* ---------- Цены из каталога ---------- */

const priceCache = new Map<string, string>();

export type Locale = 'ru' | 'en';

/**
 * Товар на языке покупательницы: lily_<scope> (RU), lily_<scope>_en (EN), чтобы Stripe показал название на её языке.
 * Подарок отдельным товаром (lily_<scope>_gift, lily_<scope>_gift_en): на странице оплаты и в отчётах Stripe он «Подарок: …».
 */
function productKey(item: Sellable, locale: Locale, gift = false): string {
  return `${BRAND}_${item.scope}${gift ? '_gift' : ''}${locale === 'en' ? '_en' : ''}`;
}

function productName(item: Sellable, locale: Locale, gift: boolean): string {
  const title = (locale === 'en' && item.title.en) || item.title.ru;
  if (!gift) return title;
  return locale === 'en' ? `Gift: ${title}` : `Подарок: ${title}`;
}

/** <товар>_<amount>_<currency>: новая цена в каталоге = новый ключ = новая Price в Stripe. */
export function lookupKey(item: Sellable, locale: Locale = 'ru', gift = false): string {
  return `${productKey(item, locale, gift)}_${item.price.amount}_${item.price.currency.toLowerCase()}`;
}

async function findPrice(env: Env, key: string): Promise<string | null> {
  const list = await stripeRequest<{ data: Array<{ id: string }> }>(env, 'GET', '/v1/prices', {
    lookup_keys: [key],
    active: true,
    limit: 1,
  });
  return list.data[0]?.id ?? null;
}

/**
 * Находит или создаёт в Stripe товар lily_<scope> и цену с lookup_key из каталога.
 * Так источником цены остаётся content/catalog.json, а в Stripe ничего не заводится руками.
 */
export async function ensurePrice(env: Env, item: Sellable, locale: Locale = 'ru', gift = false): Promise<string> {
  const key = lookupKey(item, locale, gift);
  const cacheKey = `${env.STRIPE_SECRET_KEY}|${key}`;
  const cached = priceCache.get(cacheKey);
  if (cached) return cached;

  let priceId = await findPrice(env, key);
  if (!priceId) {
    const productId = productKey(item, locale, gift);
    try {
      await stripeRequest(env, 'GET', `/v1/products/${productId}`);
    } catch (err) {
      if (!(err instanceof StripeError) || err.status !== 404) throw err;
      await stripeRequest(env, 'POST', '/v1/products', {
        id: productId,
        name: productName(item, locale, gift),
        metadata: { brand: BRAND, scope: item.scope, ...(gift ? { kind: 'gift' } : {}) },
      });
    }
    try {
      const price = await stripeRequest<{ id: string }>(env, 'POST', '/v1/prices', {
        product: productId,
        currency: item.price.currency.toLowerCase(),
        unit_amount: item.price.amount,
        lookup_key: key,
        metadata: { brand: BRAND, scope: item.scope },
      });
      priceId = price.id;
    } catch (err) {
      // Параллельный запрос мог создать цену с тем же lookup_key.
      priceId = await findPrice(env, key);
      if (!priceId) throw err;
    }
  }
  priceCache.set(cacheKey, priceId);
  return priceId;
}

/* ---------- Checkout ---------- */

export interface CheckoutSession {
  id: string;
  url?: string;
  /** Есть у сессии для кнопок кошельков (ui_mode elements): с ним Stripe.js рисует кнопки и подтверждает оплату. */
  client_secret?: string | null;
  status?: string;
  payment_status: 'paid' | 'unpaid' | 'no_payment_required';
  amount_total: number | null;
  currency: string | null;
  customer_email?: string | null;
  customer_details?: { email?: string | null } | null;
  payment_intent?: string | { id: string; latest_charge?: string | { id: string; receipt_url?: string | null } | null } | null;
  metadata?: Record<string, string> | null;
  created?: number;
}

export interface CheckoutInput {
  item: Sellable;
  /** Почта покупательницы. null только у гостьи, которая платит кошельком: почту в сессию передаст сам кошелёк. */
  email: string | null;
  userId?: string;
  origin: string;
  locale: 'ru' | 'en';
  utm: Record<string, string>;
  /** Секунды Unix: после этого момента страница оплаты перестаёт принимать платёж (у программы с доступом до даты). */
  expiresAt?: number;
  /**
   * 'page' (по умолчанию): страница оплаты Stripe, в ответе url.
   * 'wallet': кнопки Apple Pay и Google Pay в окне покупки на сайте, в ответе client_secret.
   */
  ui?: 'page' | 'wallet';
  /**
   * Подарок: оплата без права для плательщицы, после оплаты создаётся код (server/gifts.ts).
   * Страница оплаты Stripe или кошелёк на странице подарка. Почта = куда придёт сертификат (у гостьи с кошельком её даст кошелёк).
   */
  gift?: boolean;
}

/**
 * Кошельки на сайте: Express Checkout Element поверх Checkout Session с ui_mode "elements".
 * Версия API запроса и Stripe.js в браузере (STRIPE_JS в src/js/buy.js) из одного выпуска Stripe: так советует
 * документация (docs.stripe.com/sdks/stripejs-versioning), и так оплата не зависит от версии по умолчанию у общего аккаунта.
 * Обновляются вместе: tests/ui/buy.test.ts сверяет имя выпуска в обоих местах.
 */
export const WALLET_API_VERSION = '2026-11-18.endive';

/**
 * Публичный ключ Stripe для браузера (уходит в /api/catalog) или null, если кошельки выключены:
 * ключа нет, он не похож на публичный, оплата не настроена либо ключи из разных режимов (тестовый и боевой).
 */
export function walletConfig(env: Env): { key: string } | null {
  const key = (env.STRIPE_PUBLISHABLE_KEY ?? '').trim();
  const secret = env.STRIPE_SECRET_KEY ?? '';
  const m = /^pk_(test|live)_[A-Za-z0-9]+$/.exec(key);
  if (!m || !secret) return null;
  if (secret.includes('_test_') !== (m[1] === 'test')) return null;
  return { key };
}

export async function createCheckoutSession(env: Env, input: CheckoutInput): Promise<CheckoutSession> {
  const gift = Boolean(input.gift);
  const wallet = input.ui === 'wallet';
  const price = await ensurePrice(env, input.item, input.locale, gift);
  const kind = gift ? { kind: 'gift' } : {};
  const metadata = { brand: BRAND, scope: input.item.scope, locale: input.locale, ...input.utm, ...(wallet ? { ui: 'wallet' } : {}), ...kind };
  const prefix = input.locale === 'en' ? '/en' : '';
  const returnTo = `${input.origin}/api/checkout/complete?session_id={CHECKOUT_SESSION_ID}`;
  const common = {
    mode: 'payment',
    line_items: [{ price, quantity: 1 }],
    // Почта задана: покупательница её на оплате не меняет. Нет почты (гостья с кошельком): её передаст кошелёк.
    customer_email: input.email ?? undefined,
    client_reference_id: input.userId,
    metadata,
    payment_intent_data: {
      metadata: { brand: BRAND, scope: input.item.scope, ...kind },
      statement_descriptor_suffix: 'LILY COACH',
    },
    // Промокоды выключены: аккаунт общий с Restore Lab, его код без привязки к товарам сработал бы и здесь.
    // Чтобы включить свои, заведи купон с привязкой к товарам lily_* и верни allow_promotion_codes: true.
    expires_at: input.expiresAt,
    // Только евро: без пересчёта в валюту покупательницы. Перекрывает настройку Adaptive Pricing общего аккаунта.
    adaptive_pricing: { enabled: false },
    locale: input.locale,
  };
  if (wallet) {
    return stripeRequest<CheckoutSession>(
      env,
      'POST',
      '/v1/checkout/sessions',
      {
        ...common,
        ui_mode: 'elements',
        // Только карта: с ней идут Apple Pay и Google Pay (если включены в настройках аккаунта), без Link, Klarna и прочих кнопок.
        allowed_payment_method_types: ['card'],
        // После оплаты Stripe.js ведёт сюда же, куда возвращает страница оплаты. success_url, cancel_url и
        // branding_settings у сессии с ui_mode elements Stripe не принимает.
        return_url: returnTo,
      },
      { version: WALLET_API_VERSION },
    );
  }
  return stripeRequest<CheckoutSession>(env, 'POST', '/v1/checkout/sessions', {
    ...common,
    success_url: returnTo,
    // Подарок: отказ от оплаты возвращает на страницу подарка с той же программой
    cancel_url: gift
      ? `${input.origin}${prefix}/gift/?program=${encodeURIComponent(input.item.scope)}`
      : `${input.origin}${prefix}/checkout/cancel/?scope=${encodeURIComponent(input.item.scope)}`,
    // Над кнопкой оплаты: это подарок, код придёт на почту
    custom_text: gift ? { submit: { message: giftSubmitText(input.item, input.locale) } } : undefined,
    // Оформление страницы оплаты под lily.coach (аккаунт общий с Restore Lab).
    branding_settings: {
      display_name: 'Lily',
      background_color: '#F5F0EB',
      button_color: '#C4A265',
      border_style: 'rectangular',
      icon: { type: 'url', url: 'https://lily.coach/assets/images/apple-touch-icon.png' },
      logo: { type: 'url', url: 'https://lily.coach/assets/images/apple-touch-icon.png' },
    },
  });
}

/** Русская форма слова к числу: «день», «дня», «дней». */
function ruForm(n: number, forms: [string, string, string]): string {
  const m10 = n % 10;
  const m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return forms[0];
  if (m10 >= 2 && m10 <= 4 && (m100 < 10 || m100 >= 20)) return forms[1];
  return forms[2];
}

/** Строка над кнопкой оплаты подарка на странице Stripe (до 1200 знаков). */
function giftSubmitText(item: Sellable, locale: Locale): string {
  const months = item.accessMonths;
  const days = item.accessDays;
  if (locale === 'en') {
    const term = months
      ? `${months} ${months === 1 ? 'month' : 'months'}`
      : days
        ? `${days} ${days === 1 ? 'day' : 'days'}`
        : '';
    return `This is a gift. After payment you will get a certificate with a code by email.${term ? ` Access for ${term} starts when the code is activated.` : ''}`;
  }
  const term = months
    ? `${months} ${ruForm(months, ['месяц', 'месяца', 'месяцев'])}`
    : days
      ? `${days} ${ruForm(days, ['день', 'дня', 'дней'])}`
      : '';
  return `Это подарок. После оплаты на почту придёт сертификат с кодом.${term ? ` Доступ на ${term} начнётся, когда код активируют.` : ''}`;
}

export function retrieveCheckoutSession(env: Env, id: string): Promise<CheckoutSession> {
  return stripeRequest<CheckoutSession>(env, 'GET', `/v1/checkout/sessions/${encodeURIComponent(id)}`, {
    expand: ['payment_intent.latest_charge'],
  });
}

/* ---------- Вебхук ---------- */

const TOLERANCE_SEC = 300;

/** Проверка заголовка Stripe-Signature: t=..., v1=... (HMAC-SHA256 от "t.payload"). */
export async function verifyStripeSignature(payload: string, header: string | null, secret: string): Promise<boolean> {
  if (!header) return false;
  let t = 0;
  const v1: string[] = [];
  for (const part of header.split(',')) {
    const [k, v] = part.split('=', 2);
    if (k === 't') t = Number(v);
    else if (k === 'v1' && v) v1.push(v);
  }
  if (!t || !v1.length) return false;
  if (Math.abs(Math.floor(Date.now() / 1000) - t) > TOLERANCE_SEC) return false;
  const expected = await hmacHex(secret, `${t}.${payload}`);
  return v1.some((sig) => safeEqual(sig, expected));
}
