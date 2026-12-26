import type { Env } from '../../../server/env';
import { json, readJson } from '../../../server/http';
import { nowSec } from '../../../server/db';
import { requireAdmin } from '../../../server/admin';
import { hit } from '../../../server/ratelimit';
import { EmailError, sendLetter } from '../../../server/email';
import {
  DAY_LIMIT,
  LETTERS,
  chainsEnabled,
  letterKind,
  renderLetter,
  sampleVars,
  unsubscribeUrl,
  upcomingLetters,
  type LetterKey,
  type Rendered,
} from '../../../server/email-chains';

/** Пробных писем на одного админа в час. */
export const TEST_PER_HOUR = 20;
/** Пометка в теме пробного письма: в почте его не спутать с настоящим. */
const TEST_MARK = '[проба]';
const DAY = 86400;

type Lang = 'ru' | 'en';

function isLetter(value: unknown): value is LetterKey {
  return typeof value === 'string' && (LETTERS as readonly string[]).includes(value);
}

function isLang(value: unknown): value is Lang {
  return value === 'ru' || value === 'en';
}

/**
 * Письмо, каким его получит админ: подстановки из каталога (sampleVars), ссылка отписки самого админа на языке письма.
 * Её можно открыть: страница по GET ничего не меняет.
 */
async function sample(env: Env, origin: string, admin: { id: string }, letter: LetterKey, lang: Lang): Promise<{ r: Rendered; unsub: string }> {
  const unsub = await unsubscribeUrl(env, origin, { id: admin.id, locale: lang });
  return { r: renderLetter(letter, lang, sampleVars(letter, lang), origin, unsub), unsub };
}

/**
 * Раздел «Письма» в админке (этап B2 плана docs/PLAN-DEC-2026.md), только для админов.
 *
 * GET → { state: 'on' | 'off', consent, unsubscribed, sentToday, dayLimit, letters: [{ key, kind, subject: { ru, en }, sent, lastSentAt }] }.
 *   state 'on' только там, где письма правда уходят (chainsEnabled: боевой сайт и EMAIL_CHAINS = on).
 *   consent: действующие согласия (галочка и нет отписки); unsubscribed: отписались по ссылке из письма.
 *   sentToday: писем цепочек с начала суток UTC, тех же суток, по которым считается дневной предел DAY_LIMIT.
 *   sent у письма: все его строки в email_log (start-nudge:<программа> и т. п. считаются под start-nudge).
 * GET ?letter=<ключ>&lang=ru|en → { subject, text }: текстовая версия письма для предпросмотра.
 * С 26.12.2026:
 *   delivery: записан ли ключ уведомлений Resend (без него о доставке ничего не известно); у письма delivered, opened,
 *   bounced: скольким дошло, сколько открыли, у скольких адрес отклонён.
 * GET ?sent=<ключ> → { recipients: [{ email, key, sentAt, deliveredAt, openedAt, bouncedAt }] }: кому ушло, новые сверху, до 200.
 * GET ?queue=<дней> → { queue: [{ at, userId, email, letter, key, subject }] }: что цепочка отправит сейчас и в следующие дни
 *   (до 14), если ничего не изменится: upcomingLetters в server/email-chains.ts. Считается и при выключенной цепочке.
 */
export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const admin = await requireAdmin(env, request);
  if (admin instanceof Response) return admin;
  const url = new URL(request.url);

  if (url.searchParams.has('letter')) {
    const letter = url.searchParams.get('letter');
    const lang = url.searchParams.get('lang') ?? 'ru';
    if (!isLetter(letter) || !isLang(lang)) return json({ error: 'invalid_letter' }, 400);
    const { r } = await sample(env, url.origin, admin, letter, lang);
    return json({ subject: r.subject, text: r.text });
  }

  if (url.searchParams.has('sent')) {
    const letter = url.searchParams.get('sent');
    if (!isLetter(letter)) return json({ error: 'invalid_letter' }, 400);
    const { results } = await env.DB.prepare(
      `SELECT u.email, l.letter, l.sent_at, l.delivered_at, l.opened_at, l.bounced_at
       FROM email_log l JOIN users u ON u.id = l.user_id
       WHERE l.letter = ?1 OR l.letter LIKE ?1 || ':%' ORDER BY l.sent_at DESC LIMIT 200`,
    )
      .bind(letter)
      .all<{ email: string; letter: string; sent_at: number; delivered_at: number | null; opened_at: number | null; bounced_at: number | null }>();
    return json({
      recipients: results.map((r) => ({ email: r.email, key: r.letter, sentAt: r.sent_at, deliveredAt: r.delivered_at, openedAt: r.opened_at, bouncedAt: r.bounced_at })),
    });
  }

  if (url.searchParams.has('queue')) {
    const days = Math.min(Math.max(Math.floor(Number(url.searchParams.get('queue')) || 7), 1), 14);
    return json({ queue: await upcomingLetters(env, nowSec(), days) });
  }

  const now = nowSec();
  const [users, today, log] = await Promise.all([
    env.DB.prepare(
      `SELECT COALESCE(SUM(marketing_consent = 1 AND unsubscribed_at IS NULL), 0) AS consent,
              COALESCE(SUM(unsubscribed_at IS NOT NULL), 0) AS unsubscribed
       FROM users`,
    ).first<{ consent: number; unsubscribed: number }>(),
    env.DB.prepare('SELECT COUNT(*) AS n FROM email_log WHERE sent_at >= ?').bind(now - (now % DAY)).first<{ n: number }>(),
    // Ключ в журнале: «lead-1» или «start-nudge:glutes»; письмо это часть до двоеточия
    env.DB.prepare(
      `SELECT CASE WHEN instr(letter, ':') > 0 THEN substr(letter, 1, instr(letter, ':') - 1) ELSE letter END AS key,
              COUNT(*) AS sent, MAX(sent_at) AS last,
              COUNT(delivered_at) AS delivered, COUNT(opened_at) AS opened, COUNT(bounced_at) AS bounced
       FROM email_log GROUP BY key`,
    ).all<{ key: string; sent: number; last: number; delivered: number; opened: number; bounced: number }>(),
  ]);
  const byKey = new Map(log.results.map((r) => [r.key, r]));
  const origin = url.origin;

  return json({
    state: chainsEnabled(env) ? 'on' : 'off',
    consent: users?.consent ?? 0,
    unsubscribed: users?.unsubscribed ?? 0,
    sentToday: today?.n ?? 0,
    dayLimit: DAY_LIMIT,
    delivery: Boolean(env.RESEND_WEBHOOK_SECRET),
    letters: LETTERS.map((key) => ({
      key,
      kind: letterKind(key),
      subject: {
        ru: renderLetter(key, 'ru', sampleVars(key, 'ru'), origin, '').subject,
        en: renderLetter(key, 'en', sampleVars(key, 'en'), origin, '').subject,
      },
      sent: byKey.get(key)?.sent ?? 0,
      lastSentAt: byKey.get(key)?.last ?? null,
      delivered: byKey.get(key)?.delivered ?? 0,
      opened: byKey.get(key)?.opened ?? 0,
      bounced: byKey.get(key)?.bounced ?? 0,
    })),
  });
};

/**
 * POST { letter, lang } → { ok: true, to }: пробное письмо на почту самого админа (адрес из тела не читается),
 * тема с пометкой «[проба]», те же заголовки отписки, что у настоящего. Работает и при выключенной цепочке,
 * и на предпросмотре; в email_log не пишется и дневной предел цепочек не тратит.
 * 400 invalid_letter, 429 limit (больше 20 в час), 502 email_failed (Resend не принял).
 */
export const onRequestPost: PagesFunction<Env> = async ({ request, env }) => {
  const admin = await requireAdmin(env, request);
  if (admin instanceof Response) return admin;
  const body = await readJson<{ letter: string; lang: string }>(request);
  if (!isLetter(body.letter) || !isLang(body.lang)) return json({ error: 'invalid_letter' }, 400);
  if (!(await hit(env, `admin:test-letter:${admin.id}`, TEST_PER_HOUR, 3600))) return json({ error: 'limit' }, 429);

  const { r, unsub } = await sample(env, new URL(request.url).origin, admin, body.letter, body.lang);
  try {
    await sendLetter(env, admin.email, { ...r, subject: `${TEST_MARK} ${r.subject}` }, unsub);
  } catch (err) {
    if (err instanceof EmailError) return json({ error: 'email_failed' }, 502);
    throw err;
  }
  return json({ ok: true, to: admin.email });
};
