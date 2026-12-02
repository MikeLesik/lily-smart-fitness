export interface Env {
  DB: D1Database;
  /** Перец для хешей кодов входа. Секрет. */
  AUTH_SECRET: string;
  /** local | test | preview | production */
  APP_ENV?: string;
  /** "Lily <hello@lily.coach>" */
  EMAIL_FROM?: string;
  /** Без ключа письма не шлются, код пишется в консоль. Секрет. */
  RESEND_API_KEY?: string;
  /** Публичный ключ виджета, отдаётся странице входа. */
  TURNSTILE_SITE_KEY?: string;
  /** Без секрета проверка Turnstile пропускается (локально и в тестах). Секрет. */
  TURNSTILE_SECRET_KEY?: string;
  /** Код из адреса customer-<код>.cloudflarestream.com. Не секрет. */
  STREAM_CUSTOMER_CODE?: string;
  /** id ключа подписи Stream. */
  STREAM_SIGNING_KEY_ID?: string;
  /** Ключ подписи Stream: base64 от JSON JWK, как его отдаёт API Stream. Секрет. */
  STREAM_SIGNING_JWK?: string;
  /** Ограниченный ключ Stripe (rk_test_/rk_live_). Секрет. */
  STRIPE_SECRET_KEY?: string;
  /** Секрет подписи вебхука (whsec_...). Секрет. */
  STRIPE_WEBHOOK_SECRET?: string;
  /**
   * Публичный ключ Stripe (pk_test_/pk_live_) для кнопок Apple Pay и Google Pay в окне покупки. Не секрет.
   * Без него (или если он из другого режима, чем STRIPE_SECRET_KEY) кошельки выключены: оплата только через страницу Stripe.
   */
  STRIPE_PUBLISHABLE_KEY?: string;
  /** Email админов через запятую (регистр не важен). Секрет. */
  ADMIN_EMAILS?: string;
  /** Публичный ключ проекта PostHog (phc_...). Без него события не отправляются. */
  POSTHOG_KEY?: string;
  /** https://eu.i.posthog.com */
  POSTHOG_HOST?: string;
  /** Ключ бота Telegram для уведомлений о покупках и сбоях. Без него уведомления молча не уходят. Секрет. */
  TELEGRAM_BOT_TOKEN?: string;
}
