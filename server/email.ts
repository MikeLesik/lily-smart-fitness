import type { Env } from './env';
import { fetchT } from './http';

const TELEGRAM_URL = 'https://t.me/LilyLesik';

export class EmailError extends Error {}

interface Message {
  to: string;
  subject: string;
  text: string;
  html: string;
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
  const html = `<!doctype html><html lang="${locale}"><body style="margin:0;padding:0;background:#F5F0EB;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F5F0EB;padding:32px 16px;font-family:Arial,Helvetica,sans-serif;color:#1A1714;">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#FDFCFA;border:1px solid rgba(26,23,20,0.08);padding:32px 28px;">
<tr><td style="font-family:Georgia,'Times New Roman',serif;font-size:22px;letter-spacing:0.15em;">LILY</td></tr>
<tr><td style="padding-top:24px;font-size:15px;line-height:1.6;color:#746A61;">${t.intro}</td></tr>
<tr><td style="padding:16px 0 20px;font-family:Arial,Helvetica,sans-serif;font-size:36px;font-weight:bold;letter-spacing:0.25em;color:#1A1714;">${code}</td></tr>
<tr><td style="font-size:14px;line-height:1.6;color:#746A61;">${t.ttl}</td></tr>
<tr><td style="padding-top:20px;font-size:14px;line-height:1.6;color:#746A61;">${t.help} <a href="${TELEGRAM_URL}" style="color:#6B7B5E;">@LilyLesik</a></td></tr>
</table>
</td></tr>
</table>
</body></html>`;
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
  const html = `<!doctype html><html lang="${locale}"><body style="margin:0;padding:0;background:#F5F0EB;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F5F0EB;padding:32px 16px;font-family:Arial,Helvetica,sans-serif;color:#1A1714;">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#FDFCFA;border:1px solid rgba(26,23,20,0.08);padding:32px 28px;">
<tr><td style="font-family:Georgia,'Times New Roman',serif;font-size:22px;letter-spacing:0.15em;">LILY</td></tr>
<tr><td style="padding-top:24px;font-family:Georgia,'Times New Roman',serif;font-size:24px;line-height:1.3;color:#1A1714;">${lines.thanks}</td></tr>
<tr><td style="padding-top:12px;font-size:15px;line-height:1.6;color:#746A61;">${lines.ready}</td></tr>
${lines.until ? `<tr><td style="padding-top:8px;font-size:15px;line-height:1.6;color:#1A1714;">${lines.until}</td></tr>` : ''}
<tr><td style="padding:24px 0;"><a href="${loginUrl}" style="display:inline-block;background:#C4A265;color:#1A1714;text-decoration:none;font-size:12px;font-weight:bold;letter-spacing:0.2em;text-transform:uppercase;padding:14px 24px;border-radius:2px;">${lines.button}</a></td></tr>
<tr><td style="font-size:14px;line-height:1.6;color:#746A61;">${lines.how}</td></tr>
<tr><td style="padding-top:12px;font-size:14px;line-height:1.6;color:#746A61;">${lines.receipt}</td></tr>
<tr><td style="padding-top:20px;font-size:14px;line-height:1.6;color:#746A61;">${lines.help} <a href="${TELEGRAM_URL}" style="color:#6B7B5E;">@LilyLesik</a></td></tr>
</table>
</td></tr>
</table>
</body></html>`;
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
  const html = `<!doctype html><html lang="${locale}"><body style="margin:0;padding:0;background:#F5F0EB;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F5F0EB;padding:32px 16px;font-family:Arial,Helvetica,sans-serif;color:#1A1714;">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#FDFCFA;border:1px solid rgba(26,23,20,0.08);padding:32px 28px;">
<tr><td style="font-family:Georgia,'Times New Roman',serif;font-size:22px;letter-spacing:0.15em;">LILY</td></tr>
<tr><td style="padding-top:24px;font-family:Georgia,'Times New Roman',serif;font-size:24px;line-height:1.3;color:#1A1714;">${lines.title}</td></tr>
<tr><td style="padding-top:12px;font-size:15px;line-height:1.6;color:#746A61;">${lines.text}</td></tr>
<tr><td style="padding:24px 0;"><a href="${url}" style="display:inline-block;background:#C4A265;color:#1A1714;text-decoration:none;font-size:12px;font-weight:bold;letter-spacing:0.2em;text-transform:uppercase;padding:14px 24px;border-radius:2px;">${lines.button}</a></td></tr>
<tr><td style="font-size:14px;line-height:1.6;color:#746A61;">${lines.why}</td></tr>
<tr><td style="padding-top:20px;font-size:14px;line-height:1.6;color:#746A61;">${lines.help} <a href="${TELEGRAM_URL}" style="color:#6B7B5E;">@LilyLesik</a></td></tr>
</table>
</td></tr>
</table>
</body></html>`;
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
  term: { days: number } | { until: string } | null;
}

function giftTermLine(term: GiftEmailData['term'], locale: 'ru' | 'en'): string {
  if (!term) return '';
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
  const html = `<!doctype html><html lang="${locale}"><body style="margin:0;padding:0;background:#F5F0EB;">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#F5F0EB;padding:32px 16px;font-family:Arial,Helvetica,sans-serif;color:#1A1714;">
<tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:480px;background:#FDFCFA;border:1px solid rgba(26,23,20,0.08);padding:32px 28px;">
<tr><td style="font-family:Georgia,'Times New Roman',serif;font-size:22px;letter-spacing:0.15em;">LILY</td></tr>
<tr><td style="padding-top:24px;font-family:Georgia,'Times New Roman',serif;font-size:24px;line-height:1.3;color:#1A1714;">${lines.thanks}</td></tr>
<tr><td style="padding-top:12px;font-size:15px;line-height:1.6;color:#746A61;">${lines.what}</td></tr>
<tr><td style="padding:16px 0 8px;font-family:Arial,Helvetica,sans-serif;font-size:28px;font-weight:bold;letter-spacing:0.12em;color:#1A1714;">${g.code}</td></tr>
<tr><td style="padding:16px 0 8px;"><a href="${g.certificateUrl}" style="display:inline-block;background:#C4A265;color:#1A1714;text-decoration:none;font-size:12px;font-weight:bold;letter-spacing:0.2em;text-transform:uppercase;padding:14px 24px;border-radius:2px;">${lines.button}</a></td></tr>
<tr><td style="font-size:14px;line-height:1.6;color:#746A61;">${lines.certificate}</td></tr>
<tr><td style="padding-top:16px;font-size:14px;line-height:1.6;color:#746A61;">${lines.how}${term ? ` ${term}` : ''} ${lines.until}</td></tr>
<tr><td style="padding-top:20px;font-size:14px;line-height:1.6;color:#746A61;">${lines.help} <a href="${TELEGRAM_URL}" style="color:#6B7B5E;">@LilyLesik</a></td></tr>
</table>
</td></tr>
</table>
</body></html>`;
  await send(env, { to: email, subject: lines.subject, text, html });
}
