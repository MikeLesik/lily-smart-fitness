// Форма листа ожидания src/js/waitlist.js (с 05.12.2026) в браузерной среде: разметка та же, что рисует server/pages/program.ts.
import { describe, expect, it, vi } from 'vitest';
import { renderProgramPage } from '../../server/pages/program';
import { setCatalogForTests, type Catalog } from '../../server/catalog';
import fixture from '../fixtures/catalog.json';
import { $, doc, FakeServer, flush, read, setup, text, win } from './harness';

setup();

const SCRIPT = read('src/js/waitlist.js');

function memoryStorage(init: Record<string, string> = {}) {
  const map = new Map(Object.entries(init));
  return {
    getItem: (k: string) => (map.has(k) ? (map.get(k) as string) : null),
    setItem: (k: string, v: string) => void map.set(k, String(v)),
    removeItem: (k: string) => void map.delete(k),
    clear: () => map.clear(),
  };
}

let lastHtml = '';

/** Страница программы «Скоро» с сервера (postpartum на паузе) и запуск скрипта. */
async function page(server: FakeServer, lang: 'ru' | 'en' = 'ru'): Promise<void> {
  const c = structuredClone(fixture) as unknown as Catalog;
  c.categories.find((x) => x.slug === 'postpartum')!.salesPaused = true;
  setCatalogForTests(c);
  const html = renderProgramPage(c.categories.find((x) => x.slug === 'postpartum')!, lang);
  setCatalogForTests(fixture as unknown as Catalog);
  doc.documentElement.setAttribute('lang', lang);
  lastHtml = html;
  // Теги script страницы happy-dom не грузит: убираем их, скрипт формы запускаем сами
  doc.body.innerHTML = html
    .slice(html.indexOf('<body'), html.indexOf('</body>'))
    .replace(/^<body[^>]*>/, '')
    .replace(/<script\b[^>]*><\/script>/g, '');
  vi.stubGlobal('fetch', server.fetch);
  vi.stubGlobal('localStorage', memoryStorage({ lily_utm: JSON.stringify({ utm_source: 'instagram' }) }));
  new Function(SCRIPT)();
  await flush();
}

async function submit(email: string): Promise<void> {
  ($('#wait-email') as unknown as { value: string }).value = email;
  $('#wait')!.dispatchEvent(new win.Event('submit', { bubbles: true, cancelable: true }));
  await flush();
}

describe('лист ожидания на странице программы «Скоро»', () => {
  it('форма стоит в блоке «Скоро» и подключён свой скрипт', async () => {
    await page(new FakeServer());
    expect($('#wait')?.getAttribute('data-waitlist')).toBe('postpartum');
    expect(text($('#wait-text'))).toBe('Оставь email: пришлём одно письмо, когда программа откроется.');
    expect(text($('#wait button'))).toBe('Сообщить о старте');
    expect(lastHtml).toMatch(/<script src="\/js\/waitlist\.js\?v=\d+" defer><\/script>/);
  });

  it('почта уходит с языком и метками; после записи поле и кнопка прячутся, остаётся ответ', async () => {
    const s = new FakeServer().on('POST /api/waitlist', { body: { ok: true, added: true } });
    await page(s);
    await submit('  anna@example.com ');
    expect(s.calls.find((c) => c.path === '/api/waitlist')?.body).toEqual({
      scope: 'postpartum',
      email: 'anna@example.com',
      locale: 'ru',
      utm: { utm_source: 'instagram' },
    });
    expect(text($('.prg-wait-msg'))).toBe('Готово. Когда программа откроется, пришлём письмо на anna@example.com.');
    expect(($('#wait-email') as unknown as { hidden: boolean }).hidden).toBe(true);
  });

  it('уже в списке, опечатка, программа открылась, лимит: своя строка, поле остаётся', async () => {
    const s = new FakeServer().on('POST /api/waitlist', { body: { ok: true, added: false } });
    await page(s);
    await submit('anna@');
    expect(text($('.prg-wait-msg'))).toBe('Проверь адрес: в нём ошибка.');
    expect(s.count('POST /api/waitlist')).toBe(0);

    await submit('anna@example.com');
    expect(text($('.prg-wait-msg'))).toBe('Этот адрес уже в списке. Напишем, когда программа откроется.');

    const open = new FakeServer().on('POST /api/waitlist', { status: 409, body: { error: 'on_sale' } });
    await page(open);
    await submit('anna@example.com');
    expect(text($('.prg-wait-msg'))).toBe('Программа уже открыта. Обнови страницу, чтобы купить.');
    expect(($('#wait-email') as unknown as { hidden: boolean }).hidden).toBe(false);

    const busy = new FakeServer().on('POST /api/waitlist', { status: 429, body: { error: 'limit' } });
    await page(busy);
    await submit('anna@example.com');
    expect(text($('.prg-wait-msg'))).toBe('Слишком много попыток. Попробуй позже.');
  });

  it('английская страница: тексты и язык письма английские', async () => {
    const s = new FakeServer().on('POST /api/waitlist', { body: { ok: true, added: true } });
    await page(s, 'en');
    expect(text($('#wait button'))).toBe('Tell me when it opens');
    await submit('kate@example.com');
    expect((s.calls.find((c) => c.path === '/api/waitlist')?.body as { locale: string }).locale).toBe('en');
    expect(text($('.prg-wait-msg'))).toBe('Done. We will email kate@example.com when the program opens.');
  });
});
