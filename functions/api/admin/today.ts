import type { Env } from '../../../server/env';
import { json } from '../../../server/http';
import { adminList, realUser, requireAdmin } from '../../../server/admin';
import { isMainVideo, paidCategories } from '../../../server/catalog';
import { nowSec } from '../../../server/db';

const DAY = 86400;
/** Начатая оплата показывается две недели: дальше писать о ней поздно. */
const UNPAID_DAYS = 14;
/** Доступ открыт столько дней, а тренировки не начаты: пора написать (как письмо start-nudge в server/email-chains.ts). */
const IDLE_DAYS = 3;
/** Конец доступа: за сколько дней до него и сколько дней после показываем. */
const ENDING_DAYS = 14;
/** Отклонённое письмо показывается две недели. */
const BOUNCE_DAYS = 14;
const LIMIT = 50;

/** Доступ к программе: оплата на сайте (и активированный подарок) или ручная выдача. Бесплатный урок не в счёт. */
const ACCESS = "e.source IN ('stripe', 'manual')";

/** Основные видео платных программ парами «программа, видео», JSON для json_each: по ним видно, начата ли программа. */
function mainVideoList(): string {
  return JSON.stringify(paidCategories().flatMap((c) => c.videos.filter(isMainVideo).map((v) => ({ s: c.slug, v: v.id }))));
}

/**
 * Блок «Что сделать сегодня» наверху админки (с 26.12.2026), только для админов. Кому стоит написать самой:
 * GET → {
 *   unpaid: [{ userId, email, scope, startedAt, letters }]  — начала оплату за последние 14 дней и доступа к программе нет;
 *                                                            letters: какие письма о начатой оплате ей уже ушли;
 *   notStarted: [{ userId, email, scope, grantedAt, source }] — доступ действует, открыт 3 дня назад или раньше,
 *                                                            ни одной тренировки программы не открывала;
 *   ending: [{ userId, email, scope, expiresAt }]            — доступ кончается за 14 дней или кончился не раньше 14 дней
 *                                                            назад и не продлён другим правом; раньше кончившиеся сверху;
 *   bounced: [{ userId, email, letter, bouncedAt }]          — письмо цепочки не дошло (адрес отклонён) за 14 дней;
 *   questions: число вопросов Лиле без ответа.
 * }
 * Тестовые учётки и админы не показываются (realUser в server/admin.ts).
 */
export const onRequestGet: PagesFunction<Env> = async ({ request, env }) => {
  const admin = await requireAdmin(env, request);
  if (admin instanceof Response) return admin;

  const now = nowSec();
  const admins = adminList(env);
  const real = realUser('u', '?2');

  const [unpaid, idle, ending, bounced, questions] = await Promise.all([
    env.DB.prepare(
      `SELECT u.id AS user_id, u.email, s.scope, s.created_at AS started_at,
              (SELECT GROUP_CONCAT(l.letter, ',') FROM email_log l WHERE l.user_id = u.id AND l.letter LIKE 'checkout-%:' || s.scope) AS letters
       FROM checkout_starts s JOIN users u ON u.id = s.user_id
       WHERE s.created_at > ?1 - ${UNPAID_DAYS * DAY} AND ${real}
         AND NOT EXISTS (SELECT 1 FROM entitlements e WHERE e.user_id = u.id AND (e.scope = s.scope OR e.scope = 'all')
                         AND ${ACCESS} AND e.status = 'active' AND (e.expires_at IS NULL OR e.expires_at > ?1))
       ORDER BY s.created_at DESC LIMIT ${LIMIT}`,
    )
      .bind(now, admins)
      .all<{ user_id: string; email: string; scope: string; started_at: number; letters: string | null }>(),
    // «Не начала»: у программы есть основные видео, и ни одно из них она не открывала (превью, разминка и вступление не в счёт).
    // Список «программа, видео» уходит одним параметром: один запрос на всех, а не по запросу на человека.
    env.DB.prepare(
      `SELECT u.id AS user_id, u.email, e.scope, e.source, MAX(e.created_at) AS granted_at
       FROM entitlements e JOIN users u ON u.id = e.user_id
       WHERE ${ACCESS} AND e.status = 'active' AND (e.expires_at IS NULL OR e.expires_at > ?1)
         AND e.created_at <= ?1 - ${IDLE_DAYS * DAY} AND ${real}
         AND e.scope IN (SELECT json_extract(v.value, '$.s') FROM json_each(?3) v)
         AND NOT EXISTS (SELECT 1 FROM progress p JOIN json_each(?3) v ON json_extract(v.value, '$.v') = p.video_id
                         WHERE p.user_id = u.id AND json_extract(v.value, '$.s') = e.scope)
       GROUP BY u.id, e.scope ORDER BY granted_at DESC LIMIT ${LIMIT}`,
    )
      .bind(now, admins, mainVideoList())
      .all<{ user_id: string; email: string; scope: string; source: string; granted_at: number }>(),
    env.DB.prepare(
      `SELECT u.id AS user_id, u.email, e.scope, e.expires_at
       FROM entitlements e JOIN users u ON u.id = e.user_id
       WHERE ${ACCESS} AND e.status = 'active' AND e.expires_at IS NOT NULL
         AND e.expires_at > ?1 - ${ENDING_DAYS * DAY} AND e.expires_at <= ?1 + ${ENDING_DAYS * DAY} AND ${real}
         AND NOT EXISTS (SELECT 1 FROM entitlements x WHERE x.user_id = e.user_id AND x.id <> e.id AND x.status = 'active'
                         AND (x.scope = e.scope OR x.scope = 'all') AND (x.expires_at IS NULL OR x.expires_at > e.expires_at))
       ORDER BY e.expires_at LIMIT ${LIMIT}`,
    )
      .bind(now, admins)
      .all<{ user_id: string; email: string; scope: string; expires_at: number }>(),
    env.DB.prepare(
      `SELECT u.id AS user_id, u.email, l.letter, l.bounced_at
       FROM email_log l JOIN users u ON u.id = l.user_id
       WHERE l.bounced_at IS NOT NULL AND l.bounced_at > ?1 - ${BOUNCE_DAYS * DAY} AND ${real}
       ORDER BY l.bounced_at DESC LIMIT ${LIMIT}`,
    )
      .bind(now, admins)
      .all<{ user_id: string; email: string; letter: string; bounced_at: number }>(),
    env.DB.prepare(`SELECT COUNT(*) AS n FROM chat_leads WHERE status = 'new'`).first<{ n: number }>(),
  ]);

  return json({
    unpaid: unpaid.results.map((r) => ({
      userId: r.user_id,
      email: r.email,
      scope: r.scope,
      startedAt: r.started_at,
      // «checkout-1:glutes» → «checkout-1»
      letters: (r.letters ? r.letters.split(',') : []).map((l) => l.split(':')[0]).sort(),
    })),
    notStarted: idle.results.map((r) => ({ userId: r.user_id, email: r.email, scope: r.scope, grantedAt: r.granted_at, source: r.source })),
    ending: ending.results.map((r) => ({ userId: r.user_id, email: r.email, scope: r.scope, expiresAt: r.expires_at })),
    bounced: bounced.results.map((r) => ({ userId: r.user_id, email: r.email, letter: r.letter, bouncedAt: r.bounced_at })),
    questions: questions?.n ?? 0,
  });
};
