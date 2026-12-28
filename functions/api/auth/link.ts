import type { Env } from '../../../server/env';
import { clientIp } from '../../../server/http';
import { hit } from '../../../server/ratelimit';
import { nowSec } from '../../../server/db';
import { createSession } from '../../../server/session';
import { checkLoginLink, linkAllowed, safeNext } from '../../../server/login-link';
import { capture } from '../../../server/analytics';

const HOUR = 60 * 60;
const PER_IP_PER_HOUR = 60;

/**
 * GET ?u=&e=&t=&next= → 303 на next. Кнопка из письма (с кодом и писем цепочки): подпись верна, срок не вышел и
 * в учётке нет покупок (server/login-link.ts): ставит сессию и подтверждает почту, как вход по коду. Иначе просто
 * ведёт на next без входа: кабинет сам отправит ко входу по коду, а страница сайта откроется как обычно.
 * Ответ одинаков по виду для любой причины отказа; адрес со ссылкой дальше не передаётся (no-referrer).
 */
export const onRequestGet: PagesFunction<Env> = async ({ request, env, waitUntil }) => {
  const url = new URL(request.url);
  const to = url.origin + safeNext(url.searchParams.get('next'), url.origin);
  const headers = new Headers({ location: to, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' });
  const go = () => new Response(null, { status: 303, headers });

  if (!(await hit(env, `link:ip:${clientIp(request)}`, PER_IP_PER_HOUR, HOUR))) return go();
  const userId = url.searchParams.get('u');
  if (!(await checkLoginLink(env, userId, url.searchParams.get('e'), url.searchParams.get('t')))) return go();
  const user = await env.DB.prepare('SELECT id, email FROM users WHERE id = ?').bind(userId).first<{ id: string; email: string }>();
  if (!user || !(await linkAllowed(env, user))) return go();

  // Письмо пришло на этот адрес, и по нему нажали: почта подтверждена, как кодом. Сессии, выданные до этого без кода, закрываются.
  const first = await env.DB.prepare('UPDATE users SET verified_at = ?1 WHERE id = ?2 AND verified_at IS NULL').bind(nowSec(), user.id).run();
  if (first.meta.changes > 0) await env.DB.prepare('DELETE FROM sessions WHERE user_id = ?').bind(user.id).run();
  headers.set('set-cookie', await createSession(env, user.id));
  waitUntil(capture(env, 'login_success', user.id, { via: 'link' }));
  return go();
};
