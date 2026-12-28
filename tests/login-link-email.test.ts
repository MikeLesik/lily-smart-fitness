// Кнопка входа без кода в письме с кодом (28.12.2026): заявке «Открыть тренировку» или «Открыть урок», учётке без
// покупок «Открыть кабинет»; покупательнице, админу и ещё не созданной учётке письмо приходит как раньше, только с кодом.
import { env } from 'cloudflare:workers';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { onRequestPost as leads } from '../functions/api/leads';
import { onRequestPost as requestCode } from '../functions/api/auth/request-code';
import { onRequestGet as link } from '../functions/api/auth/link';
import { onRequestGet as me } from '../functions/api/me';
import { getOrCreateUser } from '../server/db';
import { sendLoginCode } from '../server/email';
import type { Env } from '../server/env';
import { call, freshEmail, grant, sessionCookie } from './helpers';

const E = env as unknown as Env;
const SITE = 'https://cabinet.lily-smart-fitness.pages.dev';

beforeEach(async () => {
  await env.DB.prepare('DELETE FROM rate_limits').run();
});
afterEach(() => vi.restoreAllMocks());

/** Текст письма, которое «ушло» (в тестах письмо пишется в консоль). */
async function mailOf(run: () => Promise<Response>): Promise<string> {
  const log = vi.spyOn(console, 'log').mockImplementation(() => {});
  const res = await run();
  expect(res.status).toBe(200);
  const text = log.mock.calls.map((a) => a.join(' ')).find((x) => x.startsWith('[email]')) ?? '';
  log.mockRestore();
  return text;
}

function linkIn(text: string): URL | null {
  const m = /https:\/\/\S+\/api\/auth\/link\?\S+/.exec(text);
  return m ? new URL(m[0]) : null;
}

describe('письмо с кодом: кнопка входа без кода', () => {
  it('заявке со страницы тренировки: «Открыть тренировку», ссылка входит и ведёт прямо на видео', async () => {
    const email = freshEmail('lead');
    const text = await mailOf(() => call(leads, { body: { email, consent: true, video: 'free-01' } }));
    expect(text).toMatch(/Код для входа: \d{6}/);
    expect(text).toContain('Открыть тренировку');
    expect(text).toContain('7 дней');
    const url = linkIn(text)!;
    expect(url.origin).toBe(SITE);
    expect(url.searchParams.get('next')).toBe('/account/#/v/free-01');

    const res = await call(link, { path: url.pathname + url.search });
    expect(res.headers.get('location')).toBe(`${SITE}/account/#/v/free-01`);
    const who = (await (await call(me, { cookie: sessionCookie(res) })).json()) as { user: { email: string } | null };
    expect(who.user?.email).toBe(email);
  });

  it('английской заявке: английский кабинет и английская кнопка', async () => {
    const email = freshEmail('lead');
    const text = await mailOf(() => call(leads, { body: { email, consent: true, video: 'free-01', locale: 'en' } }));
    expect(text).toContain('Open the workout');
    expect(linkIn(text)!.searchParams.get('next')).toBe('/en/account/#/v/free-01');
  });

  it('заявке на бесплатный урок без своей тренировки: «Открыть урок», ведёт в бесплатный раздел', async () => {
    const email = freshEmail('lead');
    const text = await mailOf(() => call(leads, { body: { email, consent: true } }));
    expect(text).toContain('Открыть урок');
    expect(linkIn(text)!.searchParams.get('next')).toBe('/account/#/c/free');
  });

  it('заявка позже просит код на странице входа: в письме снова её тренировка', async () => {
    const email = freshEmail('lead');
    await mailOf(() => call(leads, { body: { email, consent: true, video: 'free-01' } }));
    const text = await mailOf(() => call(requestCode, { body: { email } }));
    expect(text).toContain('Открыть тренировку');
    expect(linkIn(text)!.searchParams.get('next')).toBe('/account/#/v/free-01');
  });

  it('учётке без покупок и без бесплатного раздела: «Открыть кабинет»', async () => {
    const email = freshEmail('plain');
    await getOrCreateUser(E, email);
    const text = await mailOf(() => call(requestCode, { body: { email } }));
    expect(text).toContain('Открыть кабинет');
    expect(linkIn(text)!.searchParams.get('next')).toBe('/account/');
  });

  it('новой почте, покупательнице и админу письмо приходит только с кодом', async () => {
    const fresh = freshEmail('new');
    const buyer = freshEmail('buyer');
    await grant((await getOrCreateUser(E, buyer)).id, 'postpartum');
    await getOrCreateUser(E, 'boss@example.com');
    for (const email of [fresh, buyer, 'boss@example.com']) {
      const text = await mailOf(() => call(requestCode, { body: { email } }));
      expect(text).toMatch(/Код для входа: \d{6}/);
      expect(text).not.toContain('/api/auth/link');
      expect(text).not.toContain('Открыть');
    }
  });
});

describe('вид письма с кнопкой', () => {
  const PROD = { ...E, APP_ENV: 'production', RESEND_API_KEY: 're_test' } as Env;

  async function htmlOf(open?: Parameters<typeof sendLoginCode>[4]): Promise<{ html: string; text: string }> {
    let body: { html: string; text: string } = { html: '', text: '' };
    vi.stubGlobal(
      'fetch',
      vi.fn(async (_url: string, init: RequestInit) => {
        body = JSON.parse(String(init.body));
        return new Response(JSON.stringify({ id: 'x' }), { status: 200 });
      }),
    );
    await sendLoginCode(PROD, 'a@example.com', '515461', 'ru', open);
    vi.unstubAllGlobals();
    return body;
  }

  it('код остаётся на месте, под ним золотая кнопка со ссылкой входа и строка о сроке', async () => {
    const href = `${SITE}/api/auth/link?u=1&e=2&t=3&next=%2Faccount%2F%23%2Fv%2Ffree-01`;
    const { html, text } = await htmlOf({ kind: 'workout', href });
    expect(html).toContain('515461'.slice(0, 3));
    expect(html).toContain(`href="${href.replace(/&/g, '&amp;')}"`);
    expect(html).toContain('class="lm-btn"');
    expect(html).toContain('Открыть тренировку');
    expect(html).toContain('без кода');
    expect(html).toContain('7 дней');
    expect(text).toContain(href);
    // код стоит раньше кнопки: письмо остаётся письмом с кодом
    expect(html.indexOf('515')).toBeLessThan(html.indexOf('lm-btn" href'));
  });

  it('без кнопки письмо прежнее: ни ссылки входа, ни слов о ней', async () => {
    const { html, text } = await htmlOf();
    expect(html).not.toContain('/api/auth/link');
    expect(html).not.toContain('без кода');
    expect(text).not.toContain('без кода');
  });
});
