import type { Env } from '../../../server/env';
import { nowSec } from '../../../server/db';
import { adminEmails } from '../../../server/admin';
import { createSession, getSessionUser } from '../../../server/session';
import { retrieveCheckoutSession, StripeError } from '../../../server/stripe';
import { certificatePath, claimCheckoutLogin, fulfillCheckoutSession, isUntouchedAccount } from '../../../server/orders';
import { ensurePurchaseEmail, onNewPurchase } from '../../../server/purchase';
import { issueLoginCode } from '../../../server/login-flow';
import { alert } from '../../../server/telegram';

/** Ссылка возврата даёт вход без кода только один раз и только в первый час после оплаты. */
const LOGIN_WINDOW_SEC = 60 * 60;

/** Подсказка странице входа: на какую почту только что ушёл код. Живёт 10 минут, как сам код. */
export const LOGIN_HINT_COOKIE = 'lily_login_hint';

function redirect(location: string, setCookie?: string): Response {
  const headers = new Headers({ location, 'referrer-policy': 'no-referrer' });
  if (setCookie) headers.set('set-cookie', setCookie);
  return new Response(null, { status: 302, headers });
}

/**
 * GET ?session_id= — возврат из Stripe Checkout. Проверяет оплату в Stripe (не верит параметрам браузера),
 * выдаёт право (если вебхук ещё не успел) и ведёт в кабинет на купленную программу.
 * Без кода входит только в запись, где кроме этой покупки ничего нет (см. isUntouchedAccount): почту при оплате
 * вводит плательщик, и её никто не проверял. В существующий кабинет и в запись админа вход только по коду из письма,
 * код отправляется сразу.
 */
export const onRequestGet: PagesFunction<Env> = async ({ request, env, waitUntil }) => {
  const url = new URL(request.url);
  const id = url.searchParams.get('session_id') ?? '';
  if (!/^cs_[A-Za-z0-9_]+$/.test(id)) return redirect('/checkout/cancel/');

  let session;
  try {
    session = await retrieveCheckoutSession(env, id);
  } catch (err) {
    // Такой сессии в Stripe нет: платить было нечем.
    if (err instanceof StripeError && err.status === 404) return redirect('/checkout/cancel/');
    // Stripe не ответил или отказал: оплата могла пройти, «деньги не списаны» показывать нельзя.
    // Доступ выдаст вебхук; покупательница видит «оплата обрабатывается».
    waitUntil(alert(env, 'checkout-complete', `Не удалось проверить оплату при возврате из Stripe: ${String(err)}. Доступ выдаст вебхук.`));
    const ru = /(^|[,\s])ru\b/i.test(request.headers.get('accept-language') ?? 'ru');
    return redirect(`${ru ? '' : '/en'}/checkout/success/?pending=1`);
  }

  const locale = session.metadata?.locale === 'en' ? 'en' : 'ru';
  const prefix = locale === 'en' ? '/en' : '';
  const r = await fulfillCheckoutSession(env, session);
  if (r.result === 'unpaid') return redirect(`${prefix}/checkout/success/?pending=1`);
  if (r.result === 'skipped') {
    if (r.reason === 'foreign') return redirect(`${prefix}/checkout/cancel/`);
    // Наш оплаченный платёж не засчитан: человек должен узнать и выдать доступ вручную.
    waitUntil(alert(env, `order-skipped:${id}`, `Оплата прошла, но заказ не создан (${r.reason}). Сессия Stripe ${id}. Выдай доступ вручную в админке.`));
    return redirect(`${prefix}/checkout/success/?pending=1`);
  }

  if (r.result === 'created') waitUntil(onNewPurchase(env, r, session, url.origin));
  else if (!r.order.purchase_email_at) waitUntil(ensurePurchaseEmail(env, r.order, r.scope, locale, url.origin, r.expiresAt));

  // Подарок: вход в кабинет не нужен (доступа у плательщицы нет), сразу страница сертификата с кодом.
  if (r.gift) return redirect(`${certificatePath(r.gift.token, r.gift.locale)}&paid=1`);

  const target = r.scope === 'all' ? `${prefix}/account/?paid=all#/` : `${prefix}/account/?paid=${r.scope}#/c/${r.scope}`;
  // Покупала из своего кабинета: вход уже есть.
  if ((await getSessionUser(env, request))?.id === r.order.user_id) return redirect(target);

  const fresh = nowSec() - r.order.created_at < LOGIN_WINDOW_SEC && r.order.status === 'paid';
  const login = `${prefix}/login/?next=${encodeURIComponent(target)}`;
  if (!fresh) return redirect(login);

  const admin = adminEmails(env).includes(r.order.email);
  if (!admin && (await isUntouchedAccount(env, r.order))) {
    return (await claimCheckoutLogin(env, r.order.id)) ? redirect(target, await createSession(env, r.order.user_id)) : redirect(login);
  }

  // У этой почты уже есть кабинет: доказать, что почта её, может только код из письма. Отправляем его сразу, один раз на заказ.
  if ((await claimCheckoutLogin(env, r.order.id)) && (await issueLoginCode(env, r.order.email, locale))) {
    const hint = `${LOGIN_HINT_COOKIE}=${encodeURIComponent(r.order.email)}; Path=/; Secure; SameSite=Lax; Max-Age=600`;
    return redirect(`${login}&paid=1`, hint);
  }
  return redirect(`${login}&paid=1`);
};
