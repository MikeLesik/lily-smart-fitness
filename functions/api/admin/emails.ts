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
              COUNT(*) AS sent, MAX(sent_at) AS last
       FROM email_log GROUP BY key`,
    ).all<{ key: string; sent: number; last: number }>(),
  ]);
  const byKey = new Map(log.results.map((r) => [r.key, r]));
  const origin = url.origin;

  return json({
    state: chainsEnabled(env) ? 'on' : 'off',
    consent: users?.consent ?? 0,
    unsubscribed: users?.unsubscribed ?? 0,
    sentToday: today?.n ?? 0,
    dayLimit: DAY_LIMIT,
    letters: LETTERS.map((key) => ({
      key,
      kind: letterKind(key),
      subject: {
        ru: renderLetter(key, 'ru', sampleVars(key, 'ru'), origin, '').subject,
        en: renderLetter(key, 'en', sampleVars(key, 'en'), origin, '').subject,
      },
      sent: byKey.get(key)?.sent ?? 0,
      lastSentAt: byKey.get(key)?.last ?? null,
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
