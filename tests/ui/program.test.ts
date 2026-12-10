// Превью-плеер страницы программы src/js/program.js в браузерной среде: разметка та же, что рисует server/pages/program.ts.
// Главное здесь: в каких браузерах сайт просит плеер Cloudflare Stream стартовать самому (autoplay=true).
// Плеер с autoplay показывает кружок загрузки, пока браузер не сообщит canplay, и только потом кнопку запуска.
// iPhone до нажатия внутри плеера видео может не буферизовать совсем: кружок висит вечно (случай Михаила, 10.12.2026).
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderProgramPage } from '../../server/pages/program';
import type { Catalog } from '../../server/catalog';
import fixture from '../fixtures/catalog.json';
import { $, click, doc, FakeServer, flush, read, setup, text } from './harness';

setup();

const SCRIPT = read('src/js/program.js');
const PLAYER = 'https://customer-test.cloudflarestream.com/token123/iframe';

const UA = {
  iphoneSafari:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Mobile/15E148 Safari/604.1',
  iphoneChrome:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/143.0.7499.92 Mobile/15E148 Safari/604.1',
  iphoneInstagram:
    'Mozilla/5.0 (iPhone; CPU iPhone OS 18_7 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Mobile/23C55 Instagram 410.0.0.25.76 (iPhone17,3; iOS 27_2; ru_RU; ru; scale=3.00; 1206x2622)',
  ipad: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Safari/605.1.15',
  macSafari: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/27.2 Safari/605.1.15',
  macChrome: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36',
  androidChrome: 'Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Mobile Safari/537.36',
  windowsEdge:
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/143.0.0.0 Safari/537.36 Edg/143.0.0.0',
  firefox: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:146.0) Gecko/20100101 Firefox/146.0',
};

/** Какое превью стоит в плеере страницы (первое превью программы в тестовом каталоге). */
function previewId(): string {
  return $('[data-preview]')?.getAttribute('data-preview') ?? '';
}

/** Страница программы с сервера и запуск скрипта плеера в браузере с данной строкой и числом точек касания. */
async function page(userAgent: string, maxTouchPoints = 0, lang: 'ru' | 'en' = 'ru'): Promise<FakeServer> {
  const c = fixture as unknown as Catalog;
  const html = renderProgramPage(c.categories.find((x) => x.slug === 'postpartum')!, lang);
  doc.documentElement.setAttribute('lang', lang);
  // Теги script страницы happy-dom не грузит: убираем их, скрипт плеера запускаем сами
  doc.body.innerHTML = html
    .slice(html.indexOf('<body'), html.indexOf('</body>'))
    .replace(/^<body[^>]*>/, '')
    .replace(/<script\b[^>]*><\/script>/g, '');
  const server = new FakeServer().on(`GET /api/videos/${previewId()}/playback`, { body: { kind: 'iframe', url: PLAYER } });
  vi.stubGlobal('fetch', server.fetch);
  vi.stubGlobal('navigator', { userAgent, maxTouchPoints });
  new Function(SCRIPT)();
  await flush();
  return server;
}

/** Нажать на обложку превью и вернуть адрес плеера, который поставила страница. */
async function playerSrc(userAgent: string, maxTouchPoints = 0, lang: 'ru' | 'en' = 'ru'): Promise<URL> {
  await page(userAgent, maxTouchPoints, lang);
  await click($('.prg-play'));
  await flush();
  const src = $('[data-preview] iframe')?.getAttribute('src');
  expect(src, 'плеер не появился').toBeTruthy();
  return new URL(src as string);
}

afterEach(() => {
  vi.unstubAllGlobals();
});

describe('превью-плеер на странице программы', () => {
  it('нажатие на обложку берёт подписанную ссылку и ставит плеер Stream с обложкой', async () => {
    const server = await page(UA.macChrome);
    expect(previewId()).toMatch(/^postpartum-\d+-preview$/);
    await click($('.prg-play'));
    await flush();
    expect(server.count(`GET /api/videos/${previewId()}/playback`)).toBe(1);
    const src = new URL($('[data-preview] iframe')!.getAttribute('src') as string);
    expect(src.origin + src.pathname).toBe(PLAYER);
    expect(src.searchParams.get('poster')).toMatch(/^https:\/\/lily\.coach\/assets\/images\//);
    expect($('[data-preview] iframe')?.getAttribute('allow')).toContain('autoplay');
    expect($('.prg-play')).toBeNull();
  });

  it.each([
    ['Safari на iPhone', UA.iphoneSafari, 5],
    ['Chrome на iPhone (тот же движок)', UA.iphoneChrome, 5],
    ['браузер Instagram на iPhone', UA.iphoneInstagram, 5],
    ['iPad со строкой браузера как у Mac', UA.ipad, 5],
    ['Safari на Mac', UA.macSafari, 0],
  ])('%s: плеер не просят стартовать самому, сразу видна его кнопка запуска', async (_name, ua, touch) => {
    const src = await playerSrc(ua, touch);
    expect(src.searchParams.has('autoplay')).toBe(false);
    expect(src.search).not.toContain('autoplay');
    expect(src.searchParams.get('poster')).toBeTruthy();
  });

  it.each([
    ['Chrome на Android', UA.androidChrome, 5],
    ['Chrome на Mac', UA.macChrome, 0],
    ['Edge на Windows', UA.windowsEdge, 0],
    ['Firefox', UA.firefox, 0],
  ])('%s: плеер стартует сам по нажатию на обложку', async (_name, ua, touch) => {
    const src = await playerSrc(ua, touch);
    expect(src.searchParams.get('autoplay')).toBe('true');
    expect(src.searchParams.get('poster')).toBeTruthy();
  });

  it('сервер не дал ссылку: обложка и кнопка остаются, под плеером сообщение', async () => {
    await page(UA.iphoneSafari, 5);
    const server = new FakeServer().on(`GET /api/videos/${previewId()}/playback`, { status: 503, body: { error: 'video_unavailable' } });
    vi.stubGlobal('fetch', server.fetch);
    await click($('.prg-play'));
    await flush();
    expect($('[data-preview] iframe')).toBeNull();
    expect($('.prg-play')).not.toBeNull();
    expect(text($('[data-preview-msg]'))).not.toBe('');
  });
});
