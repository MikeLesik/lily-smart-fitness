import { describe, expect, it } from 'vitest';
import headersFile from '../src/_headers?raw';
import { onRequest as apiMiddleware } from '../functions/api/_middleware';
import { onRequest as programsIndex } from '../functions/programs/index';
import { CSP } from '../server/security-headers';
import { call } from './helpers';

describe('защитные заголовки', () => {
  it('политика содержимого в src/_headers та же, что у страниц из функций', () => {
    const line = headersFile.split('\n').find((l: string) => l.trim().startsWith('Content-Security-Policy:'))!;
    expect(line.trim().slice('Content-Security-Policy:'.length).trim()).toBe(CSP);
    expect(headersFile).toContain('X-Frame-Options: DENY');
    expect(headersFile).toContain('Strict-Transport-Security: max-age=31536000');
  });

  it('страницы программ нельзя открыть во фрейме, скрипты только свои', async () => {
    const res = await call(programsIndex, { path: '/programs/' });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-security-policy')).toBe(CSP);
    expect(res.headers.get('x-frame-options')).toBe('DENY');
    expect(res.headers.get('strict-transport-security')).toContain('max-age=');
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
