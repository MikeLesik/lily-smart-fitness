/**
 * Защитные заголовки сайта. Для статики они заданы в src/_headers (Pages применяет его только к файлам),
 * для страниц и ответов из функций берутся отсюда. Политика содержимого в обоих местах одна и та же:
 * это сверяет тест tests/headers.test.ts.
 *
 * Что разрешено кроме своего сайта: Turnstile (форма входа), плеер и SDK Cloudflare Stream, Stripe.js (кнопки Apple Pay
 * и Google Pay в окне покупки, js/buy.js). Хосты Stripe взяты из его руководства (docs.stripe.com/security/guide, раздел
 * про Content Security Policy, список для Stripe.js): скрипт и фреймы js.stripe.com, фрейм hooks.stripe.com для
 * подтверждения оплаты банком, запросы на api.stripe.com.
 * Скрипты только из файлов: встроенных <script> и обработчиков on...= на страницах быть не должно.
 * Стили в атрибутах разрешены (письма и несколько мест в разметке их используют).
 */
export const CSP = [
  "default-src 'self'",
  "script-src 'self' https://challenges.cloudflare.com https://embed.cloudflarestream.com https://js.stripe.com https://*.js.stripe.com",
  "style-src 'self' 'unsafe-inline'",
  "img-src 'self' data:",
  "font-src 'self'",
  "media-src 'self' blob:",
  "connect-src 'self' https://api.stripe.com",
  'frame-src https://challenges.cloudflare.com https://*.cloudflarestream.com https://js.stripe.com https://*.js.stripe.com https://hooks.stripe.com',
  "frame-ancestors 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "object-src 'none'",
].join('; ');

/**
 * Что странице разрешено из возможностей браузера. payment: оплата кошельком идёт из фрейма Stripe, список
 * дословно из документации Stripe про Google Pay на сайте (docs.stripe.com/google-pay?platform=web).
 * То же значение стоит в src/_headers.
 */
export const PERMISSIONS_POLICY =
  'camera=(), microphone=(), geolocation=(), payment=(self "https://js.stripe.com" "https://checkout.stripe.com")';

/** Страницы, которые отдают функции (программы). */
export const PAGE_SECURITY_HEADERS: Record<string, string> = {
  'content-security-policy': CSP,
  'x-frame-options': 'DENY',
  'strict-transport-security': 'max-age=31536000',
  'permissions-policy': PERMISSIONS_POLICY,
  'x-content-type-options': 'nosniff',
  'referrer-policy': 'strict-origin-when-cross-origin',
};

/** Ответы API: это данные, а не страницы, им нечего загружать и незачем открываться во фрейме. */
export const API_SECURITY_HEADERS: Record<string, string> = {
  'content-security-policy': "default-src 'none'; frame-ancestors 'none'",
  'x-frame-options': 'DENY',
  'strict-transport-security': 'max-age=31536000',
  'x-content-type-options': 'nosniff',
};
