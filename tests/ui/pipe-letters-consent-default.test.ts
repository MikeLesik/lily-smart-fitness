// Ревью задачи letters-consent-default: галочка на /free/ стоит заранее, снятая уходит в /api/leads как consent: false.
import { describe, expect, it, vi } from 'vitest';
import type { Element as HappyElement } from 'happy-dom';
import { FakeServer, doc, flush, read, setup, win } from './harness';

setup();

const PAGES = { ru: 'src/free/index.html', en: 'src/en/free/index.html' } as const;
const LEAD = read('src/js/lead.js');

async function bootFree(server: FakeServer, lang: 'ru' | 'en'): Promise<void> {
  const html = read(PAGES[lang]);
  const body = html.match(/<body class="([^"]*)">([\s\S]*)<\/body>/);
  if (!body) throw new Error(`В ${PAGES[lang]} не нашёлся <body>`);
  win.history.replaceState(null, '', lang === 'en' ? '/en/free/' : '/free/');
  doc.documentElement.setAttribute('lang', lang);
  doc.body.className = body[1];
  doc.body.innerHTML = body[2].replace(/<script[\s\S]*?<\/script>/g, '').replace(/<noscript>[\s\S]*?<\/noscript>/g, '');
  vi.stubGlobal('fetch', server.fetch);
  new Function(LEAD)();
  await flush();
}

function server(): FakeServer {
  return new FakeServer()
    .on('GET /api/auth/config', { body: {} })
    .on('GET /api/catalog', { status: 500, body: {} })
    .on('GET /api/me', { status: 401, body: { error: 'login_required' } })
    .on('POST /api/leads', { body: { ok: true } });
}

function box(): { checked: boolean } & HappyElement {
  const el = doc.querySelector('#lead-consent') as unknown as ({ checked: boolean } & HappyElement) | null;
  expect(el, 'галочка #lead-consent на странице').not.toBeNull();
  return el!;
}

async function submit(email: string): Promise<void> {
  (doc.querySelector('#lead-email') as unknown as { value: string }).value = email;
  const form = doc.querySelector('#lead-form')!;
  form.dispatchEvent(new win.Event('submit', { cancelable: true, bubbles: true }));
  await flush(10);
}

const leadsBodies = (s: FakeServer) => s.calls.filter((c) => c.method === 'POST' && c.path === '/api/leads').map((c) => c.body as { consent: boolean });

describe('К9: галочка на /free/ и /en/free/', () => {
  for (const lang of ['ru', 'en'] as const) {
    it(`К9 ${lang}: в HTML у #lead-consent атрибут checked, подпись прежняя`, () => {
      const html = read(PAGES[lang]);
      const input = html.match(/<input[^>]*id="lead-consent"[^>]*>/)?.[0] ?? '';
      expect(input).toMatch(/\schecked(\s|>|=)/);
      expect(html).toContain(lang === 'ru' ? '<span>Хочу получать письма от Лили</span>' : '<span>Send me emails from Lily</span>');
    });

    it(`К9 ${lang}: при загрузке галочка отмечена, без изменений формы уходит consent: true`, async () => {
      const s = server();
      await bootFree(s, lang);
      expect(box().checked).toBe(true);
      await submit('anna@example.com');
      expect(leadsBodies(s).map((b) => b.consent)).toEqual([true]);
    });

    it(`К9 ${lang}: снятая галочка уходит как consent: false`, async () => {
      const s = server();
      await bootFree(s, lang);
      box().checked = false;
      await submit('anna@example.com');
      expect(leadsBodies(s).map((b) => b.consent)).toEqual([false]);
    });
  }

  it('К9: «сменить почту» возвращает выбор женщины (сняла, значит снята), повторная отправка с consent: false', async () => {
    const s = server();
    await bootFree(s, 'ru');
    box().checked = false;
    await submit('anna@example.com');
    (doc.querySelector('[data-action="change-email"]') as unknown as { click(): void }).click();
    await flush();
    expect(box().checked).toBe(false);
    await submit('anna2@example.com');
    expect(leadsBodies(s).map((b) => b.consent)).toEqual([false, false]);
  });
});
