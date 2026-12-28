import type { Env } from './env';
import { fetchT } from './http';

export const TELEGRAM_URL = 'https://t.me/LilyLesik';

export class EmailError extends Error {}

interface Message {
  to: string;
  subject: string;
  text: string;
  html: string;
  /** Дополнительные заголовки письма (List-Unsubscribe у писем-цепочек). */
  headers?: Record<string, string>;
}

/**
 * Отправка через Resend. Возвращает номер письма в Resend (null: локально, в тестах или ответ без номера).
 * Без RESEND_API_KEY письмо не уходит:
 * локально и в тестах текст пишется в консоль, в остальных средах это ошибка.
 * Reply-To не ставим: ответ уходит на адрес отправителя hello@lily.coach, а он с 26.12.2026 пересылается
 * (Cloudflare Email Routing, правило в аккаунте Михаила). Отправитель с другого адреса @lily.coach ответов не получит:
 * пересылается только hello@.
 */
async function send(env: Env, msg: Message): Promise<string | null> {
  if (!env.RESEND_API_KEY) {
    if (env.APP_ENV === 'local' || env.APP_ENV === 'test') {
      console.log(`[email] to ${msg.to}: ${msg.subject}\n${msg.text}`);
      return null;
    }
    throw new EmailError('RESEND_API_KEY is not set');
  }
  let res: Response;
  try {
    res = await fetchT('https://api.resend.com/emails', {
      method: 'POST',
      headers: { authorization: `Bearer ${env.RESEND_API_KEY}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        from: env.EMAIL_FROM ?? 'Lily <hello@lily.coach>',
        to: [msg.to],
        subject: msg.subject,
        text: msg.text,
        html: msg.html,
        ...(msg.headers ? { headers: msg.headers } : {}),
      }),
    });
  } catch (err) {
    // Сеть или истёкшее время ожидания: для вызывающего это тот же сбой почты.
    console.error('[email] resend unreachable', String(err));
    throw new EmailError('resend unreachable');
  }
  if (!res.ok) {
    console.error('[email] resend failed', res.status, (await res.text()).slice(0, 300));
    throw new EmailError(`resend ${res.status}`);
  }
  // Номер письма в Resend: по нему вебхук Resend сообщает о доставке (functions/api/resend/webhook.ts)
  try {
    const data = (await res.json()) as { id?: unknown };
    return typeof data.id === 'string' ? data.id : null;
  } catch {
    return null;
  }
}

// Вёрстка писем (общая у всех, вид с 24.12.2026: Михаил выбрал макет «код на плашке»). Кремовый фон, белая карточка
// до 480 px, сверху по центру знак, LILY и золотая линия. Шрифт сайта Cormorant Garamond грузится со своего сервера
// (его показывает почта Apple; Gmail шрифты не грузит и ставит Georgia, поэтому размеры выбраны годными для обоих).
// Светлая тема целиком во встроенных стилях: почта, которая вырежет <style>, покажет правильное светлое письмо.
// Тёмная тема в <style> по классам lm-*: у каждого элемента с цветом текста должен быть такой класс (сверяет
// tests/email-design.test.ts). Строки карточки собираются из row-функций ниже; тексты в них должны быть уже готовым HTML.

/** Шрифт писем и ровные цифры (у Cormorant по умолчанию цифры старого стиля). */
const FONT = "font-family:'Cormorant Garamond',Georgia,'Times New Roman',serif;font-variant-numeric:lining-nums;font-feature-settings:'lnum';";

/** Основной текст письма: 18 px. */
export const TEXT_STYLE = `${FONT}font-size:18px;line-height:1.5;color:#746A61;`;
/** Мелкий текст (пояснения, подвал): 17 px. */
export const SMALL_STYLE = `${FONT}font-size:17px;line-height:1.5;color:#746A61;`;
/** Строка тёмным цветом (срок доступа). */
const INK_STYLE = `${FONT}font-size:18px;line-height:1.5;color:#1A1714;`;

/**
 * Сайт, с которого письмо берёт шрифт и знак: тот, что его отправил. Предпросмотр шлёт письма со своими файлами,
 * чтобы новый вид можно было проверить до выкладки на lily.coach.
 */
export function mailAssets(env: Env): string {
  return env.APP_ENV === 'preview' ? 'https://cabinet.lily-smart-fitness.pages.dev' : 'https://lily.coach';
}

/** Блок <style>: шрифт (те же файлы и наборы знаков, что в src/css/fonts.css, один файл на веса 300–700) и тёмная тема. */
function headStyle(assets: string): string {
  const face = (set: string, range: string) =>
    `@font-face{font-family:'Cormorant Garamond';font-style:normal;font-weight:300 700;font-display:swap;` +
    `src:url(${assets}/assets/fonts/cormorant-garamond-normal-${set}.woff2) format('woff2');unicode-range:${range}}`;
  const dark = [
    '.lm-bg{background:#1A1714!important}',
    '.lm-card{background:#1A1714!important;border-color:rgba(196,162,101,0.34)!important}',
    '.lm-ink{color:#F5F0EB!important}',
    '.lm-muted{color:rgba(245,240,235,0.68)!important}',
    '.lm-link{color:#8A9A7A!important}',
    '.lm-hr{border-top-color:rgba(245,240,235,0.12)!important}',
    '.lm-code{background:rgba(245,240,235,0.04)!important;border-color:#C4A265!important;color:#D4B87A!important}',
    '.lm-btn{background:#C4A265!important;color:#1A1714!important}',
    '.lm-pre{color:#1A1714!important}',
    '.lm-mark{display:none!important}',
    '.lm-mark-dark{display:block!important;max-height:none!important;overflow:visible!important}',
  ];
  return [
    face('cyrillic', 'U+0301,U+0400-045F,U+0490-0491,U+04B0-04B1,U+2116'),
    face('latin', 'U+0000-00FF,U+0131,U+0152-0153,U+02BB-02BC,U+02C6,U+02DA,U+02DC,U+0304,U+0308,U+0329,U+2000-206F,U+20AC,U+2122,U+2191,U+2193,U+2212,U+2215,U+FEFF,U+FFFD'),
    ':root{color-scheme:light dark;supported-color-schemes:light dark}',
    `@media (prefers-color-scheme: dark){${dark.join('')}}`,
  ].join('\n');
}

/**
 * Каркас письма. rows: строки <tr> карточки под шапкой. assets: сайт, с которого берутся шрифт и знак (mailAssets
 * или адрес сайта, который собрал письмо). preheader: скрытая строка, которую почта показывает рядом с темой.
 */
export function letterShell(locale: 'ru' | 'en', rows: string[], opts: { assets: string; preheader?: string }): string {
  const hidden = opts.preheader
    ? `<div class="lm-pre" style="display:none;max-height:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;color:#F5F0EB;">${opts.preheader}</div>\n`
    : '';
  const img = (file: string) => `src="${opts.assets}/assets/images/mail/${file}" width="28" height="30" alt="" style="display:block;margin:0 auto 12px;border:0;"`;
  return `<!doctype html><html lang="${locale}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light dark"><meta name="supported-color-schemes" content="light dark"><style>
${headStyle(opts.assets)}
</style></head><body class="lm-bg" style="margin:0;padding:0;background:#F5F0EB;">
${hidden}<table role="presentation" class="lm-bg" width="100%" cellpadding="0" cellspacing="0" border="0" style="background:#F5F0EB;">
<tr><td align="center" style="padding:28px 14px 40px;">
<table role="presentation" class="lm-card" width="100%" cellpadding="0" cellspacing="0" border="0" style="max-width:480px;background:#FDFCFA;border:1px solid rgba(26,23,20,0.08);">
<tr><td style="padding:36px 24px 28px;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0">
<tr><td align="center" style="text-align:center;"><img class="lm-mark" ${img('mark.png')}><div class="lm-mark-dark" style="display:none;max-height:0;overflow:hidden;mso-hide:all;"><img ${img('mark-light.png')}></div><div class="lm-ink" style="${FONT}font-size:22px;font-weight:600;line-height:1;letter-spacing:0.34em;padding-left:0.34em;color:#1A1714;">LILY</div><div style="width:40px;height:1px;margin:20px auto 24px;background:#C4A265;font-size:1px;line-height:1px;">&nbsp;</div></td></tr>
${rows.join('\n')}
</table>
</td></tr>
</table>
</td></tr>
</table>
</body></html>`;
}

/** Строка карточки с заданным стилем ячейки. Класс тёмной темы ставится по цвету текста строки. */
export function row(style: string, html: string): string {
  const cls = /(?:^|;)color:#1A1714/i.test(style) ? 'lm-ink' : /(?:^|;)color:#746A61/i.test(style) ? 'lm-muted' : '';
  return `<tr><td${cls ? ` class="${cls}"` : ''} style="${style}">${html}</td></tr>`;
}

/** Заголовок письма. */
export function titleRow(html: string): string {
  return row(`${FONT}font-size:28px;font-weight:500;line-height:1.15;color:#1A1714;`, html);
}

/** Золотая кнопка-ссылка, как на сайте. */
export function buttonRow(href: string, text: string, padding = '26px 0 24px', center = false): string {
  return row(
    `padding:${padding};${center ? 'text-align:center;' : ''}`,
    `<a class="lm-btn" href="${href}" style="display:inline-block;background:#C4A265;color:#1A1714;text-decoration:none;${FONT}font-size:14px;font-weight:700;line-height:1.2;letter-spacing:0.14em;text-transform:uppercase;padding:15px 26px;border-radius:2px;">${text}</a>`,
  );
}

/**
 * Тёмная плашка с золотыми знаками: код входа, код подарка. В тёмной теме плашка прозрачная с золотой рамкой
 * (рамка есть и в светлой, цветом плашки, чтобы размер не менялся).
 */
function plateRow(inner: string, fontSize: number, spacing: string, padding: string): string {
  return (
    `<tr><td style="padding:${padding};"><table role="presentation" width="100%" cellpadding="0" cellspacing="0" border="0"><tr>` +
    `<td class="lm-code" align="center" style="background:#1A1714;border:1px solid #1A1714;border-radius:2px;padding:${Math.round(fontSize * 0.6)}px 0 ${Math.round(fontSize * 0.56)}px;` +
    `font-family:'Cormorant Garamond','Times New Roman',Times,serif;font-variant-numeric:lining-nums;font-feature-settings:'lnum';` +
    `font-size:${fontSize}px;font-weight:600;line-height:1;letter-spacing:${spacing};color:#D4B87A;text-align:center;white-space:nowrap;">${inner}</td>` +
    `</tr></table></td></tr>`
  );
}

/** Последние строки: тонкий разделитель и «Вопросы можно задать Лиле в Telegram: @LilyLesik». */
export function helpRow(text: string, center = false): string {
  return (
    `<tr><td style="padding-top:24px;"><div class="lm-hr" style="border-top:1px solid rgba(26,23,20,0.08);font-size:1px;line-height:1px;">&nbsp;</div></td></tr>\n` +
    row(`padding-top:18px;${center ? 'text-align:center;' : ''}${SMALL_STYLE}`, `${text} <a class="lm-link" href="${TELEGRAM_URL}" style="color:#6B7B5E;">@LilyLesik</a>`)
  );
}

/** Адрес отписки в один клик (POST /api/unsubscribe, RFC 8058) из адреса страницы отписки: те же u и t. */
export function oneClickUnsubscribeUrl(pageUrl: string): string {
  const url = new URL(pageUrl);
  const query = new URLSearchParams({ u: url.searchParams.get('u') ?? '', t: url.searchParams.get('t') ?? '' });
  return `${url.origin}/api/unsubscribe?${query}`;
}

/**
 * Письмо цепочки (server/email-chains.ts собирает тему, текст и HTML). К запросу в Resend добавляются заголовки
 * отписки: почтовые службы показывают кнопку «Отписаться» и шлют POST на /api/unsubscribe без захода на сайт.
 */
export async function sendLetter(env: Env, to: string, r: { subject: string; text: string; html: string }, unsubscribeUrl: string): Promise<string | null> {
  return send(env, {
    to,
    subject: r.subject,
    text: r.text,
    html: r.html,
    headers: {
      'List-Unsubscribe': `<${oneClickUnsubscribeUrl(unsubscribeUrl)}>`,
      'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
    },
  });
}

// Тексты писем: черновик до согласования с Лилей.
// intro идёт в текстовую версию письма; в HTML он разбит на заголовок (title) и строку под ним (where: слова до
// адреса сайта и после него, сам адрес стоит ссылкой, иначе почта красит его в свой синий).
const LOGIN_CODE = {
  ru: {
    subject: (code: string) => `Код для входа: ${code}`,
    intro: 'Твой код для входа в личный кабинет lily.coach:',
    title: 'Твой код для входа',
    where: ['в личный кабинет ', ''],
    ttl: 'Код действует 10 минут. Если ты не запрашивала вход, просто проигнорируй это письмо.',
    help: 'Вопросы можно задать Лиле в Telegram:',
    open: {
      lead: 'Или открой одной кнопкой, без кода:',
      button: { workout: 'Открыть тренировку', lesson: 'Открыть урок', account: 'Открыть кабинет' },
      note: 'Кнопка работает 7 дней. Не пересылай это письмо: по кнопке откроется твой кабинет.',
    },
  },
  en: {
    subject: (code: string) => `Your sign-in code: ${code}`,
    intro: 'Your code to sign in to your lily.coach account:',
    title: 'Your sign-in code',
    where: ['for your ', ' account'],
    ttl: 'The code is valid for 10 minutes. If you did not ask to sign in, just ignore this email.',
    help: 'Questions? Message Lily on Telegram:',
    open: {
      lead: 'Or open it in one tap, no code needed:',
      button: { workout: 'Open the workout', lesson: 'Open the lesson', account: 'Open my account' },
      note: 'The button works for 7 days. Please do not forward this email: the button opens your account.',
    },
  },
};

/**
 * Кнопка входа без кода в письме с кодом (server/login-link.ts): что она открывает и готовая ссылка. Её получает
 * только учётка без покупок: заявка на бесплатную тренировку или урок, кабинет без программ.
 */
export interface OpenButton {
  kind: 'workout' | 'lesson' | 'account';
  href: string;
}

export async function sendLoginCode(env: Env, email: string, code: string, locale: 'ru' | 'en' = 'ru', open?: OpenButton): Promise<void> {
  const t = LOGIN_CODE[locale];
  const site = mailAssets(env);
  const label = open ? t.open.button[open.kind] : '';
  const text =
    `${t.intro}\n\n${code}\n\n${t.ttl}\n\n` +
    (open ? `${t.open.lead}\n${label}: ${open.href}\n${t.open.note}\n\n` : '') +
    `${t.help} ${TELEGRAM_URL}\n`;
  // Цифры кода стоят в письме подряд, без пробела: так их находят кнопка «Скопировать код» в Gmail и автоподстановка
  // Apple. Зазор между половинами кода нарисован отступом. Первый отступ уравновешивает разрядку после последней цифры.
  const half = Math.ceil(code.length / 2);
  const digits = `<span style="padding-left:0.14em;">${code.slice(0, half)}</span><span style="padding-left:0.26em;">${code.slice(half)}</span>`;
  const center = 'text-align:center;';
  const link = `<a class="lm-muted" href="${site}${locale === 'en' ? '/en' : ''}/login/" style="color:#746A61;text-decoration:none;">lily.coach</a>`;
  const html = letterShell(
    locale,
    [
      row(`${center}${FONT}font-size:29px;font-weight:500;line-height:1.15;color:#1A1714;`, t.title),
      row(`padding-top:5px;${center}${FONT}font-size:19px;line-height:1.3;color:#746A61;`, `${t.where[0]}${link}${t.where[1]}`),
      plateRow(digits, 50, '0.14em', '24px 0'),
      row(`${center}${TEXT_STYLE}`, t.ttl),
      // Кнопка входа без кода стоит ниже кода: письмо остаётся письмом с кодом (тему и цифры находят Gmail и Apple)
      ...(open
        ? [
            row(`padding-top:22px;${center}${INK_STYLE}`, t.open.lead),
            buttonRow(open.href.replace(/&/g, '&amp;'), label, '14px 0 12px', true),
            row(`${center}${SMALL_STYLE}`, t.open.note),
          ]
        : []),
      helpRow(t.help, true),
    ],
    { assets: site },
  );
  await send(env, { to: email, subject: t.subject(code), text, html });
}

const MONTHS_RU = ['января', 'февраля', 'марта', 'апреля', 'мая', 'июня', 'июля', 'августа', 'сентября', 'октября', 'ноября', 'декабря'];
const MONTHS_EN = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];

/** Дата из секунд Unix (UTC): «25 декабря 2026», EN «25 December 2026». Без Intl, чтобы не зависеть от данных локалей. */
export function formatDate(sec: number, locale: 'ru' | 'en'): string {
  const d = new Date(sec * 1000);
  const month = (locale === 'en' ? MONTHS_EN : MONTHS_RU)[d.getUTCMonth()];
  return `${d.getUTCDate()} ${month} ${d.getUTCFullYear()}`;
}

// Письмо о покупке: черновик до согласования с Лилей.
// expiresAt: срок доступа программы (секунды Unix), null = бессрочно, строки про срок нет.
export async function sendPurchaseEmail(
  env: Env,
  email: string,
  programTitle: string,
  origin: string,
  locale: 'ru' | 'en' = 'ru',
  expiresAt: number | null = null,
): Promise<void> {
  const prefix = locale === 'en' ? '/en' : '';
  const loginUrl = `${origin}${prefix}/login/?next=${encodeURIComponent(`${prefix}/account/`)}`;
  const subject = locale === 'en' ? `Access is open: “${programTitle}”` : `Доступ открыт: «${programTitle}»`;
  const lines =
    locale === 'en'
      ? {
          thanks: 'Thank you for your purchase!',
          ready: `“${programTitle}” is waiting for you in your account.`,
          button: 'Open my account',
          until: expiresAt ? `Access is open until ${formatDate(expiresAt, 'en')}.` : '',
          how: `You can sign in from any device: open ${origin}/en/login/, enter this email (${email}) and we will send you a code. No password needed.`,
          receipt: 'Your payment receipt is always in your account, under “Profile”.',
          help: 'Questions? Message Lily on Telegram:',
        }
      : {
          thanks: 'Спасибо за покупку!',
          ready: `Программа «${programTitle}» уже ждёт тебя в личном кабинете.`,
          button: 'Открыть кабинет',
          until: expiresAt ? `Доступ открыт до ${formatDate(expiresAt, 'ru')}.` : '',
          how: `Входить можно с любого устройства: открой ${origin}/login/, введи этот email (${email}), и мы пришлём код. Пароль не нужен.`,
          receipt: 'Чек об оплате всегда есть в кабинете, в разделе «Профиль».',
          help: 'Вопросы можно задать Лиле в Telegram:',
        };
  const text = `${lines.thanks}\n\n${lines.ready}${lines.until ? ` ${lines.until}` : ''}\n\n${lines.button}: ${loginUrl}\n\n${lines.how}\n\n${lines.receipt}\n\n${lines.help} ${TELEGRAM_URL}\n`;
  const html = letterShell(
    locale,
    [
      titleRow(lines.thanks),
      row(`padding-top:14px;${TEXT_STYLE}`, lines.ready),
      lines.until ? row(`padding-top:8px;${INK_STYLE}`, lines.until) : '',
      buttonRow(loginUrl, lines.button),
      row(SMALL_STYLE, lines.how),
      row(`padding-top:12px;${SMALL_STYLE}`, lines.receipt),
      helpRow(lines.help),
    ],
    { assets: mailAssets(env) },
  );
  await send(env, { to: email, subject, text, html });
}

// Письмо листа ожидания «программа открылась» (с 05.12.2026): одно на человека, рассылает админ кнопкой в админке.
// Черновик до согласования с Лилей.
export async function sendWaitlistEmail(env: Env, email: string, programTitle: string, url: string, locale: 'ru' | 'en' = 'ru'): Promise<void> {
  const lines =
    locale === 'en'
      ? {
          subject: `“${programTitle}” is open`,
          title: 'The program is open',
          text: `You asked us to let you know when “${programTitle}” opens. It is open now: you can watch the preview and buy it on the program page.`,
          button: 'See the program',
          why: 'This is the only email about it: you left this address on lily.coach to hear about the start.',
          help: 'Questions? Message Lily on Telegram:',
        }
      : {
          subject: `Программа «${programTitle}» открылась`,
          title: 'Программа открылась',
          text: `Ты просила сообщить, когда откроется программа «${programTitle}». Она открыта: на странице программы можно посмотреть превью и купить её.`,
          button: 'Смотреть программу',
          why: 'Это единственное письмо об этом: ты оставила этот адрес на lily.coach, чтобы узнать о старте.',
          help: 'Вопросы можно задать Лиле в Telegram:',
        };
  const text = `${lines.title}\n\n${lines.text}\n\n${lines.button}: ${url}\n\n${lines.why}\n\n${lines.help} ${TELEGRAM_URL}\n`;
  const html = letterShell(
    locale,
    [
      titleRow(lines.title),
      row(`padding-top:14px;${TEXT_STYLE}`, lines.text),
      buttonRow(url, lines.button),
      row(SMALL_STYLE, lines.why),
      helpRow(lines.help),
    ],
    { assets: mailAssets(env) },
  );
  await send(env, { to: email, subject: lines.subject, text, html });
}

export interface GiftEmailData {
  /** Название программы на языке письма. */
  title: string;
  /** LILY-XXXX-XXXX */
  code: string;
  /** Страница сертификата: распечатать, сохранить в PDF, переслать. */
  certificateUrl: string;
  /** Страница, где вводят код (/gift/). */
  redeemUrl: string;
  /** До какого момента код можно активировать (секунды Unix). */
  validUntil: number;
  /** Срок доступа: дни с активации, дата конца или null (бессрочно). */
  term: { months: number } | { days: number } | { until: string } | null;
}

function giftTermLine(term: GiftEmailData['term'], locale: 'ru' | 'en'): string {
  if (!term) return '';
  if ('months' in term) {
    return locale === 'en'
      ? `Access lasts ${term.months} ${term.months === 1 ? 'month' : 'months'} and starts on the day the code is activated.`
      : `Доступ на ${term.months} ${plural(term.months, ['месяц', 'месяца', 'месяцев'])} начнётся в день активации кода.`;
  }
  if ('days' in term) {
    return locale === 'en'
      ? `Access lasts ${term.days} days and starts on the day the code is activated.`
      : `Доступ на ${term.days} ${plural(term.days, ['день', 'дня', 'дней'])} начнётся в день активации кода.`;
  }
  const [y, m, d] = term.until.split('-').map(Number);
  return locale === 'en'
    ? `Access is open until ${d} ${MONTHS_EN[m - 1]} ${y}.`
    : `Доступ открыт до ${d} ${MONTHS_RU[m - 1]} ${y}.`;
}

function plural(n: number, forms: [string, string, string]): string {
  const n10 = n % 10;
  const n100 = n % 100;
  if (n10 === 1 && n100 !== 11) return forms[0];
  if (n10 >= 2 && n10 <= 4 && (n100 < 10 || n100 >= 20)) return forms[1];
  return forms[2];
}

// Письмо покупательнице подарка (с 05.12.2026): код и ссылка на сертификат. Одно на заказ (orders.purchase_email_at).
// Черновик до согласования с Лилей.
export async function sendGiftEmail(env: Env, email: string, g: GiftEmailData, locale: 'ru' | 'en' = 'ru'): Promise<void> {
  const until = formatDate(g.validUntil, locale);
  const term = giftTermLine(g.term, locale);
  const lines =
    locale === 'en'
      ? {
          subject: `Your gift is ready: “${g.title}”`,
          thanks: 'Thank you! Your gift is ready',
          what: `You bought “${g.title}” as a gift. Here is the gift code:`,
          button: 'Open the certificate',
          certificate: 'You can print the certificate, save it as a PDF or forward the link.',
          how: `To activate it, she opens ${g.redeemUrl}, enters the code and signs in with her own email.`,
          until: `The code can be activated until ${until}.`,
          help: 'Questions? Message Lily on Telegram:',
        }
      : {
          subject: `Подарок готов: «${g.title}»`,
          thanks: 'Спасибо! Подарок готов',
          what: `Ты купила в подарок программу «${g.title}». Код подарка:`,
          button: 'Открыть сертификат',
          certificate: 'Сертификат можно распечатать, сохранить в PDF или переслать ссылкой.',
          how: `Чтобы получить подарок, получательница открывает ${g.redeemUrl}, вводит код и входит по своей почте.`,
          until: `Активировать код можно до ${until}.`,
          help: 'Вопросы можно задать Лиле в Telegram:',
        };
  const text =
    `${lines.thanks}\n\n${lines.what}\n\n${g.code}\n\n${lines.button}: ${g.certificateUrl}\n${lines.certificate}\n\n` +
    `${lines.how}${term ? ` ${term}` : ''} ${lines.until}\n\n${lines.help} ${TELEGRAM_URL}\n`;
  const html = letterShell(
    locale,
    [
      titleRow(lines.thanks),
      row(`padding-top:14px;${TEXT_STYLE}`, lines.what),
      // код длиннее кода входа (LILY-XXXX-XXXX), поэтому знаки мельче: плашка должна помещаться на телефоне 360 px
      plateRow(g.code, 25, '0.08em', '18px 0 4px'),
      buttonRow(g.certificateUrl, lines.button, '16px 0 12px'),
      row(SMALL_STYLE, lines.certificate),
      row(`padding-top:16px;${SMALL_STYLE}`, `${lines.how}${term ? ` ${term}` : ''} ${lines.until}`),
      helpRow(lines.help),
    ],
    { assets: mailAssets(env) },
  );
  await send(env, { to: email, subject: lines.subject, text, html });
}
