import { describe, expect, it } from 'vitest';
import headersFile from '../src/_headers?raw';
import { onRequest as apiMiddleware } from '../functions/api/_middleware';
import { onRequest as programsIndex } from '../functions/programs/index';
import { CSP, PERMISSIONS_POLICY } from '../server/security-headers';
import { call } from './helpers';

describe('защитные заголовки', () => {
  it('политика содержимого в src/_headers та же, что у страниц из функций', () => {
    const line = headersFile.split('\n').find((l: string) => l.trim().startsWith('Content-Security-Policy:'))!;
    expect(line.trim().slice('Content-Security-Policy:'.length).trim()).toBe(CSP);
    expect(headersFile).toContain('X-Frame-Options: DENY');
    expect(headersFile).toContain('Strict-Transport-Security: max-age=31536000');
  });

  it('разрешения браузера в src/_headers те же, что у страниц из функций', () => {
    const line = headersFile.split('\n').find((l: string) => l.trim().startsWith('Permissions-Policy:'))!;
    expect(line.trim().slice('Permissions-Policy:'.length).trim()).toBe(PERMISSIONS_POLICY);
  });

  it('Stripe.js для кнопок кошельков: скрипт, фреймы и запросы разрешены, остальное по-прежнему только своё', () => {
    const rule = (name: string) => CSP.split('; ').find((r) => r.startsWith(`${name} `))!.split(' ').slice(1);
    // Список из руководства Stripe (docs.stripe.com/security/guide, Content Security Policy, Stripe.js)
    expect(rule('script-src')).toEqual(expect.arrayContaining(['https://js.stripe.com', 'https://*.js.stripe.com']));
    expect(rule('frame-src')).toEqual(expect.arrayContaining(['https://js.stripe.com', 'https://*.js.stripe.com', 'https://hooks.stripe.com']));
    expect(rule('connect-src')).toEqual(["'self'", 'https://api.stripe.com']);
    // Встроенные скрипты и чужие стили, шрифты, картинки не разрешены
    expect(rule('script-src')).not.toContain("'unsafe-inline'");
    expect(rule('font-src')).toEqual(["'self'"]);
    expect(rule('img-src')).toEqual(["'self'", 'data:']);
    // Оплата кошельком идёт из фрейма Stripe: ему нужна возможность payment
    expect(PERMISSIONS_POLICY).toContain('payment=(self "https://js.stripe.com"');
  });

  it('страницы программ нельзя открыть во фрейме, скрипты только свои', async () => {
    const res = await call(programsIndex, { path: '/programs/' });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-security-policy')).toBe(CSP);
    expect(res.headers.get('x-frame-options')).toBe('DENY');
    expect(res.headers.get('strict-transport-security')).toContain('max-age=');
    expect(res.headers.get('permissions-policy')).toBe(PERMISSIONS_POLICY);
  });

  it('ответы API не кешируются и не открываются во фрейме', async () => {
    const res = await apiMiddleware({
      request: new Request('https://lily.coach/api/anything'),
      env: {},
      waitUntil() {},
      next: async () => new Response('{}', { headers: { 'content-type': 'application/json' } }),
    } as any);
    expect(res.headers.get('cache-control')).toBe('no-store');
    expect(res.headers.get('x-frame-options')).toBe('DENY');
    expect(res.headers.get('content-security-policy')).toContain("frame-ancestors 'none'");
  });
});
