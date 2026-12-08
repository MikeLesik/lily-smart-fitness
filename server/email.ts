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
 * Отправка через Resend. Без RESEND_API_KEY письмо не уходит:
 * локально и в тестах текст пишется в консоль, в остальных средах это ошибка.
 * Reply-To не ставим: входящей почты на lily.coach нет, связь через Telegram.
 */
async function send(env: Env, msg: Message): Promise<void> {
  if (!env.RESEND_API_KEY) {
    if (env.APP_ENV === 'local' || env.APP_ENV === 'test') {
      console.log(`[email] to ${msg.to}: ${msg.subject}\n${msg.text}`);
      return;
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
}

// Вёрстка писем (общая у всех): кремовый фон, белая карточка до 480 px, сверху LILY. Системный шрифт, цвета сайта.
// Строки карточки собираются из row-функций ниже; тексты в них должны быть уже готовым HTML.

/** Основной текст письма: 15 px. */
export const TEXT_STYLE = 'font-size:15px;line-height:1.6;color:#746A61;';
/** Мелкий текст (пояснения, подвал): 14 px. */
export const SMALL_STYLE = 'font-size:14px;line-height:1.6;color:#746A61;';

/** Каркас письма. rows: строки <tr> карточки после LILY. preheader: скрытая строка, которую почта показывает рядом с темой. */
export function letterShell(locale: 'ru' | 'en', rows: string[], preheader = ''): string {
  const hidden = preheader
    ? `<div style="display:none;max-height:0;overflow:hidden;mso-hide:all;font-size:1px;line-height:1px;color:#F5F0EB;">${preheader}</div>\n`
    : '';
  return `<!doctype html><html lang="${locale}"><body style="margin:0;padding:0;background:#F5F0EB;">
${hidden}<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F5F0EB;padding:32px 16px;font-family:Arial,Helvetica,sans-serif;color:#1A1714;">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#FDFCFA;border:1px solid rgba(26,23,20,0.08);padding:32px 28px;">
<tr><td style="font-family:Georgia,'Times New Roman',serif;font-size:22px;letter-spacing:0.15em;">LILY</td></tr>
${rows.join('\n')}
</table>
</td></tr>
</table>
</body></html>`;
}

/** Строка карточки с заданным стилем ячейки. */
export function row(style: string, html: string): string {
  return `<tr><td style="${style}">${html}</td></tr>`;
}

/** Заголовок письма: крупный шрифт с засечками. */
export function titleRow(html: string): string {
  return row("padding-top:24px;font-family:Georgia,'Times New Roman',serif;font-size:24px;line-height:1.3;color:#1A1714;", html);
}

/** Золотая кнопка-ссылка, как на сайте. */
export function buttonRow(href: string, text: string, padding = '24px 0'): string {
  return row(
    `padding:${padding};`,
    `<a href="${href}" style="display:inline-block;background:#C4A265;color:#1A1714;text-decoration:none;font-size:12px;font-weight:bold;letter-spacing:0.2em;text-transform:uppercase;padding:14px 24px;border-radius:2px;">${text}</a>`,
  );
}

/** Последняя строка: «Вопросы можно задать Лиле в Telegram: @LilyLesik». */
export function helpRow(text: string): string {
  return row(`padding-top:20px;${SMALL_STYLE}`, `${text} <a href="${TELEGRAM_URL}" style="color:#6B7B5E;">@LilyLesik</a>`);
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
export async function sendLetter(env: Env, to: string, r: { subject: string; text: string; html: string }, unsubscribeUrl: string): Promise<void> {
  await send(env, {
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
const LOGIN_CODE = {
  ru: {
    subject: (code: string) => `Код для входа: ${code}`,
    intro: 'Твой код для входа в личный кабинет lily.coach:',
    ttl: 'Код действует 10 минут. Если ты не запрашивала вход, просто проигнорируй это письмо.',
    help: 'Вопросы можно задать Лиле в Telegram:',
  },
  en: {
    subject: (code: string) => `Your sign-in code: ${code}`,
    intro: 'Your code to sign in to your lily.coach account:',
    ttl: 'The code is valid for 10 minutes. If you did not ask to sign in, just ignore this email.',
    help: 'Questions? Message Lily on Telegram:',
  },
};

export async function sendLoginCode(env: Env, email: string, code: string, locale: 'ru' | 'en' = 'ru'): Promise<void> {
  const t = LOGIN_CODE[locale];
  const text = `${t.intro}\n\n${code}\n\n${t.ttl}\n\n${t.help} ${TELEGRAM_URL}\n`;
  const html = letterShell(locale, [
    row(`padding-top:24px;${TEXT_STYLE}`, t.intro),
    row('padding:16px 0 20px;font-family:Arial,Helvetica,sans-serif;font-size:36px;font-weight:bold;letter-spacing:0.25em;color:#1A1714;', code),
    row(SMALL_STYLE, t.ttl),
    helpRow(t.help),
  ]);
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
  const html = letterShell(locale, [
    titleRow(lines.thanks),
    row(`padding-top:12px;${TEXT_STYLE}`, lines.ready),
    lines.until ? row('padding-top:8px;font-size:15px;line-height:1.6;color:#1A1714;', lines.until) : '',
    buttonRow(loginUrl, lines.button),
    row(SMALL_STYLE, lines.how),
    row(`padding-top:12px;${SMALL_STYLE}`, lines.receipt),
    helpRow(lines.help),
  ]);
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
  const html = letterShell(locale, [
    titleRow(lines.title),
    row(`padding-top:12px;${TEXT_STYLE}`, lines.text),
    buttonRow(url, lines.button),
    row(SMALL_STYLE, lines.why),
    helpRow(lines.help),
  ]);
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
  const html = letterShell(locale, [
    titleRow(lines.thanks),
    row(`padding-top:12px;${TEXT_STYLE}`, lines.what),
    row('padding:16px 0 8px;font-family:Arial,Helvetica,sans-serif;font-size:28px;font-weight:bold;letter-spacing:0.12em;color:#1A1714;', g.code),
    buttonRow(g.certificateUrl, lines.button, '16px 0 8px'),
    row(SMALL_STYLE, lines.certificate),
    row(`padding-top:16px;${SMALL_STYLE}`, `${lines.how}${term ? ` ${term}` : ''} ${lines.until}`),
    helpRow(lines.help),
  ]);
  await send(env, { to: email, subject: lines.subject, text, html });
}
