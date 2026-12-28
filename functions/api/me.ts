import type { Env } from '../../server/env';
import { json } from '../../server/http';
import { getActiveEntitlements, getExpiredEntitlements } from '../../server/db';
import { getSessionUser } from '../../server/session';
import { getUserOrders } from '../../server/orders';
import { retryPurchaseEmails } from '../../server/purchase';

/**
 * GET → { user, entitlements, expired, orders }. entitlements: действующие права с expiresAt (null = бессрочно).
 * expired: программы, срок которых закончился (и нового права нет). Гость получает пустые списки с кодом 200.
 * user.marketingConsent: галочка «Письма от Лили» в профиле (с 06.12.2026). true, только если согласие действует:
 * галочка стоит и отписки по ссылке из письма нет (/api/leads ставит галочку, но отписку не снимает).
 * user.unsubscribed (с 26.12.2026): отписалась по ссылке из письма, не приходят и письма о программе; кабинет говорит
 * об этом под галочкой, галочка возвращает все письма.
 * user.leadVideo (с 28.12.2026): id бесплатного видео, за которым она пришла (страница /free/<slug>/, users.lead_video),
 * или null. Кабинет ставит это видео первой карточкой главного экрана, пока оно не досмотрено.
 */
export const onRequestGet: PagesFunction<Env> = async ({ request, env, waitUntil }) => {
  const user = await getSessionUser(env, request);
  if (!user) return json({ user: null, entitlements: [], expired: [], orders: [] });
  // Письмо «Доступ открыт» могло не уйти с первого раза: повторяем, когда покупательница открыла кабинет.
  waitUntil(retryPurchaseEmails(env, user, new URL(request.url).origin).catch((err) => console.warn('[purchase] email retry failed', String(err))));
  const [entitlements, expired, prefs] = await Promise.all([
    getActiveEntitlements(env, user.id),
    getExpiredEntitlements(env, user.id),
    env.DB.prepare('SELECT marketing_consent = 1 AND unsubscribed_at IS NULL AS consent, unsubscribed_at IS NOT NULL AS unsubscribed, lead_video FROM users WHERE id = ?')
      .bind(user.id)
      .first<{ consent: number; unsubscribed: number; lead_video: string | null }>(),
  ]);
  return json({
    user: {
      id: user.id,
      email: user.email,
      locale: user.locale,
      marketingConsent: prefs?.consent === 1,
      unsubscribed: prefs?.unsubscribed === 1,
      leadVideo: prefs?.lead_video ?? null,
    },
    entitlements: entitlements.map((e) => ({ scope: e.scope, source: e.source, expiresAt: e.expires_at })),
    expired: expired.map((e) => ({ scope: e.scope, expiresAt: e.expires_at })),
    orders: await getUserOrders(env, user.id),
  });
};
