// Вход по кнопке из письма (28.12.2026): GET /api/auth/link?u=&e=&t=&next= ставит сессию без кода и ведёт на next.
// Только учётка без покупок и ручных доступов и не админ; ссылка живёт 7 дней и работает не один раз: это дорога назад
// к бесплатной тренировке. Всё остальное (чужая подпись, срок, покупательница) молча ведёт на next без входа:
// кабинет сам попросит код.
import { env } from 'cloudflare:workers';
import { beforeEach, describe, expect, it } from 'vitest';
import { onRequestGet as link } from '../functions/api/auth/link';
import { onRequestGet as me } from '../functions/api/me';
import { LINK_TTL_SEC, linkAllowed, loginLink } from '../server/login-link';
import { getOrCreateUser } from '../server/db';
import type { Env } from '../server/env';
import { call, freshEmail, grant, sessionCookie } from './helpers';

const E = env as unknown as Env;
const SITE = 'https://cabinet.lily-smart-fitness.pages.dev';
const now = () => Math.floor(Date.now() / 1000);

beforeEach(async () => {
  await env.DB.prepare('DELETE FROM rate_limits').run();
});

/** Заявка: учётка с правом на бесплатный раздел, почта кодом не подтверждена. */
async function lead(email = freshEmail('lead')) {
  const user = await getOrCreateUser(E, email);
  await env.DB.prepare("INSERT INTO entitlements (id, user_id, scope, source, status, created_at) VALUES (?, ?, 'free', 'free', 'active', ?)")
    .bind(crypto.randomUUID(), user.id, now())
    .run();
  return user;
}

async function open(url: string) {
  const u = new URL(url);
  return call(link, { path: u.pathname + u.search });
}

async function verifiedAt(id: string) {
  return (await env.DB.prepare('SELECT verified_at FROM users WHERE id = ?').bind(id).first<{ verified_at: number | null }>())!.verified_at;
}

async function sessions(id: string) {
  return (await env.DB.prepare('SELECT COUNT(*) AS n FROM sessions WHERE user_id = ?').bind(id).first<{ n: number }>())!.n;
}

describe('ссылка входа из письма', () => {
  it('ведёт на /api/auth/link с номером учётки, сроком на 7 дней, подписью и адресом возврата', async () => {
    const user = await lead();
    const url = new URL(await loginLink(E, SITE, user.id, '/account/#/v/free-01'));
    expect(url.origin + url.pathname).toBe(`${SITE}/api/auth/link`);
    expect(url.searchParams.get('u')).toBe(user.id);
    expect(Number(url.searchParams.get('e'))).toBeGreaterThan(now() + LINK_TTL_SEC - 60);
    expect(Number(url.searchParams.get('e'))).toBeLessThanOrEqual(now() + LINK_TTL_SEC);
    expect(url.searchParams.get('t')).toMatch(/^[0-9a-f]{32}$/);
    expect(url.searchParams.get('next')).toBe('/account/#/v/free-01');
    expect(LINK_TTL_SEC).toBe(7 * 86400);
  });

  it('заявка входит без кода: сессия, почта подтверждена, переход сразу на тренировку', async () => {
    const user = await lead();
    expect(await verifiedAt(user.id)).toBeNull();
    const res = await open(await loginLink(E, SITE, user.id, '/account/?utm_source=email#/v/free-01'));
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(`${SITE}/account/?utm_source=email#/v/free-01`);
    expect(res.headers.get('cache-control')).toContain('no-store');
    expect(res.headers.get('referrer-policy')).toBe('no-referrer');
    const cookie = sessionCookie(res);
    expect(cookie).toMatch(/^lily_session=.{43}$/);
    const who = (await (await call(me, { cookie })).json()) as { user: { id: string } | null };
    expect(who.user?.id).toBe(user.id);
    expect(await verifiedAt(user.id)).toBeGreaterThan(now() - 60);
  });

  it('работает не один раз: вторая попытка по той же ссылке снова входит', async () => {
    const user = await lead();
    const url = await loginLink(E, SITE, user.id, '/account/');
    expect(sessionCookie(await open(url))).toMatch(/^lily_session=/);
    expect(sessionCookie(await open(url))).toMatch(/^lily_session=/);
  });

  it('срок вышел: входа нет, ведёт на адрес возврата', async () => {
    const user = await lead();
    const url = await loginLink(E, SITE, user.id, '/account/#/v/free-01', now() - LINK_TTL_SEC - 10);
    const res = await open(url);
    expect(res.status).toBe(303);
    expect(res.headers.get('location')).toBe(`${SITE}/account/#/v/free-01`);
    expect(res.headers.get('set-cookie')).toBeNull();
    expect(await sessions(user.id)).toBe(0);
    expect(await verifiedAt(user.id)).toBeNull();
  });

  it('чужая подпись, чужой номер учётки и продлённый срок не входят', async () => {
    const user = await lead();
    const other = await lead();
    const good = new URL(await loginLink(E, SITE, user.id, '/account/'));
    const broken = [
      (u: URL) => u.searchParams.set('t', '0'.repeat(32)),
      (u: URL) => u.searchParams.set('t', 'xyz'),
      (u: URL) => u.searchParams.delete('t'),
      (u: URL) => u.searchParams.set('u', other.id),
      (u: URL) => u.searchParams.set('u', 'нет-такой'),
      (u: URL) => u.searchParams.set('e', String(Number(u.searchParams.get('e')) + 86400)),
      (u: URL) => u.searchParams.set('e', 'завтра'),
    ];
    for (const spoil of broken) {
      const u = new URL(good);
      spoil(u);
      const res = await open(u.toString());
      expect(res.status).toBe(303);
      expect(res.headers.get('set-cookie')).toBeNull();
    }
    expect(await sessions(user.id)).toBe(0);
    expect(await sessions(other.id)).toBe(0);
  });

  it('учётка с доступом к программе, с заказом или админская по ссылке не открывается', async () => {
    const withRight = await lead();
    await grant(withRight.id, 'postpartum');
    const withOrder = await lead();
    await env.DB.prepare(
      "INSERT INTO orders (id, user_id, email, stripe_session_id, amount, currency, items, status, created_at) VALUES (?, ?, ?, ?, 6900, 'eur', '[\"postpartum\"]', 'refunded', 0)",
    )
      .bind(crypto.randomUUID(), withOrder.id, withOrder.email, `cs_test_${crypto.randomUUID()}`)
      .run();
    const admin = await lead('boss@example.com');
    for (const user of [withRight, withOrder, admin]) {
      expect(await linkAllowed(E, user)).toBe(false);
      const res = await open(await loginLink(E, SITE, user.id, '/account/#/v/free-01'));
      expect(res.status).toBe(303);
      expect(res.headers.get('location')).toBe(`${SITE}/account/#/v/free-01`);
      expect(res.headers.get('set-cookie')).toBeNull();
      expect(await sessions(user.id)).toBe(0);
    }
    expect(await linkAllowed(E, await lead())).toBe(true);
  });

  it('адрес возврата только свой: чужой сайт заменяется кабинетом', async () => {
    const user = await lead();
    for (const next of ['https://evil.example/', '//evil.example/', '/\\evil.example', 'account/', '', 'javascript:alert(1)']) {
      const res = await open(await loginLink(E, SITE, user.id, next));
      expect(res.status).toBe(303);
      expect(res.headers.get('location')).toBe(`${SITE}/account/`);
    }
    // без next совсем
    const u = new URL(await loginLink(E, SITE, user.id, '/account/'));
    u.searchParams.delete('next');
    expect((await open(u.toString())).headers.get('location')).toBe(`${SITE}/account/`);
  });

  it('английский кабинет и страницы сайта остаются как в письме', async () => {
    const user = await lead();
    for (const next of ['/en/account/#/v/free-01', '/programs/glutes/?utm_source=email&utm_medium=chain']) {
      const res = await open(await loginLink(E, SITE, user.id, next));
      expect(res.headers.get('location')).toBe(SITE + next);
    }
  });
});
