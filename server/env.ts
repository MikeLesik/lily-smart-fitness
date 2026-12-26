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
  /**
   * Личный ключ PostHog (phx_…, права Query: Read и Project: Read) для раздела «Аналитика» в админке. Секрет.
   * Без него раздел показывает только продажи по дням из базы сайта.
   */
  POSTHOG_API_KEY?: string;
  /** Номер проекта PostHog. Не секрет; без него проект ищется по POSTHOG_KEY. */
  POSTHOG_PROJECT_ID?: string;
  /**
   * Письма-цепочки (server/email-chains.ts): "on" включает, всё остальное выключает. Уходят только при APP_ENV = production.
   * В wrangler.toml "off" в обеих средах: включает Михаил словом «включай письма» после того, как Лиля прочитает письма
   * (docs/PLAN-DEC-2026.md, этап B3). Не секрет.
   */
  EMAIL_CHAINS?: string;
  /** Ключ бота Telegram для уведомлений о покупках, сбоях и вопросах с сайта. Без него уведомления молча не уходят. Секрет. */
  TELEGRAM_BOT_TOKEN?: string;
  /**
   * Ключ Claude API для чата-помощника (server/chat.ts). Секрет: его создаёт и записывает владелец.
   * Без ключа помощник выключен: окно «Задать вопрос» предлагает написать Лиле, остальной сайт работает как раньше.
   */
  ANTHROPIC_API_KEY?: string;
  /**
   * Адрес вместо api.anthropic.com. Действует только локально и в тестах (APP_ENV local или test):
   * так окно чата проверяют без ключа, на подставном ответе (scripts/mock-claude.mjs).
   */
  ANTHROPIC_API_URL?: string;
  /**
   * Номер пикселя Meta, куда сервер шлёт события сайта (server/meta-capi.ts). Не секрет; задан только для production.
   * Без него или без META_CAPI_TOKEN в Meta ничего не уходит.
   */
  META_PIXEL_ID?: string;
  /**
   * Ключ Conversions API этого пикселя. Секрет: его создаёт в Events Manager и записывает владелец.
   * События уходят только при APP_ENV = production: на предпросмотре и локально запросов к Meta нет и с ключом.
   */
  META_CAPI_TOKEN?: string;
  /**
   * Секрет подписи уведомлений Resend («whsec_…», вебхук в кабинете Resend на /api/resend/webhook). Создаёт и записывает
   * владелец. Без него адрес отвечает 503, а админка не знает, дошли ли письма цепочки.
   */
  RESEND_WEBHOOK_SECRET?: string;
  /**
   * Ключ Meta Marketing API для раздела «Реклама» в админке (functions/api/admin/ads.ts): только чтение статистики
   * рекламного кабинета. Секрет, записывает владелец. Без него раздел показывает только цифры сайта.
   */
  META_ADS_TOKEN?: string;
  /**
   * Номер рекламного кабинета Meta («act_123» или цифры). Нужен, когда ключ видит несколько кабинетов: без него
   * сайт рекламу не читает, чтобы не показать чужую. Если кабинет у ключа один, берётся он.
   */
  META_AD_ACCOUNT?: string;
}
