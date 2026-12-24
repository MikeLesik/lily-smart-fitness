// Превью-плеер страницы программы src/js/program.js в браузерной среде: разметка та же, что рисует server/pages/program.ts.
// Главное здесь: в каких браузерах плеер Cloudflare Stream стартует сам (autoplay=true), а в каких по своей кнопке.
// Плеер с autoplay показывает кружок загрузки, пока браузер не сообщит canplay, и только потом кнопку запуска.
// iPhone до нажатия внутри плеера видео может не буферизовать совсем: кружок висит вечно (случай Михаила, 10.12.2026).
// Браузеры Apple включают звук, только если нажали внутри самого плеера, поэтому там плеер ставится сразу при
// загрузке страницы (24.12.2026): первое же нажатие попадает в него. Раньше первое нажатие только ставило плеер.
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderProgramPage } from '../../server/pages/program';
import type { Catalog } from '../../server/catalog';
import fixture from '../fixtures/catalog.json';
import { $, $$, click, doc, FakeServer, fakeStream, flush, hideTab, read, restoreFromCache, setup, showTab, text, win } from './harness';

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

const APPLE: Array<[string, string, number]> = [
  ['Safari на iPhone', UA.iphoneSafari, 5],
  ['Chrome на iPhone (тот же движок)', UA.iphoneChrome, 5],
  ['браузер Instagram на iPhone', UA.iphoneInstagram, 5],
  ['iPad со строкой браузера как у Mac', UA.ipad, 5],
  ['Safari на Mac', UA.macSafari, 0],
];

const OTHERS: Array<[string, string, number]> = [
  ['Chrome на Android', UA.androidChrome, 5],
  ['Chrome на Mac', UA.macChrome, 0],
  ['Edge на Windows', UA.windowsEdge, 0],
  ['Firefox', UA.firefox, 0],
];

/** Какое превью стоит в плеере страницы (первое превью программы в тестовом каталоге). */
function previewId(): string {
  return $('[data-preview]')?.getAttribute('data-preview') ?? '';
}

const route = (id = previewId()) => `GET /api/videos/${id}/playback`;

interface PageOptions {
  touch?: number;
  lang?: 'ru' | 'en';
  /** Как сервер отвечает на просьбу о ссылке; по умолчанию отдаёт плеер. */
  answer?: Parameters<FakeServer['on']>[1];
  /** Свой fetch вместо подставного сервера: когда ответом управляет сам тест. */
  fetch?: () => Promise<unknown>;
}

/** Страница программы с сервера и запуск скрипта плеера в браузере с данной строкой и числом точек касания. */
async function page(userAgent: string, opts: PageOptions = {}): Promise<FakeServer> {
  const lang = opts.lang ?? 'ru';
  const c = fixture as unknown as Catalog;
  const html = renderProgramPage(c.categories.find((x) => x.slug === 'postpartum')!, lang);
  doc.documentElement.setAttribute('lang', lang);
  // Теги script страницы happy-dom не грузит: убираем их, скрипт плеера запускаем сами
  doc.body.innerHTML = html
    .slice(html.indexOf('<body'), html.indexOf('</body>'))
    .replace(/^<body[^>]*>/, '')
    .replace(/<script\b[^>]*><\/script>/g, '');
  const server = new FakeServer().on(route(), opts.answer ?? { body: { kind: 'iframe', url: PLAYER } });
  vi.stubGlobal('fetch', opts.fetch ?? server.fetch);
  vi.stubGlobal('navigator', { userAgent, maxTouchPoints: opts.touch ?? 0 });
  new Function(SCRIPT)();
  await flush();
  return server;
}

const box = () => $('[data-preview]')!;
const frame = () => $('[data-preview] iframe');
const frameSrc = () => new URL(frame()!.getAttribute('src') as string);

/** Страница плеера во фрейме загрузилась (happy-dom её не грузит, событие присылаем сами). */
async function frameLoaded(): Promise<void> {
  frame()!.dispatchEvent(new win.Event('load'));
  await flush();
}

/** Сколько раз страница сообщила в статистику о запуске превью и с каким видео. */
function plays(track: ReturnType<typeof vi.fn>): unknown[] {
  return track.mock.calls.filter((c) => c[0] === 'preview_play').map((c) => (c[1] as { video_id: string }).video_id);
}

afterEach(() => {
  vi.unstubAllGlobals();
  // Скрипт событий плеера страница добавляет в <head>; тело документа чистит setup(), шапку чистим сами
  doc.head.innerHTML = '';
});

describe('превью-плеер: браузеры, где плеер стартует сам по нажатию на обложку', () => {
  it('нажатие на обложку берёт подписанную ссылку и ставит плеер Stream с обложкой', async () => {
    const server = await page(UA.macChrome);
    expect(previewId()).toMatch(/^postpartum-\d+-preview$/);
    await click($('.prg-play'));
    await flush();
    expect(server.count(route())).toBe(1);
    const src = frameSrc();
    expect(src.origin + src.pathname).toBe(PLAYER);
    expect(src.searchParams.get('poster')).toMatch(/^https:\/\/lily\.coach\/assets\/images\//);
    expect(frame()?.getAttribute('allow')).toContain('autoplay');
    // плеер встаёт на место обложки: ни кнопки, ни картинки
    expect($('.prg-play')).toBeNull();
    expect($('.prg-player-poster')).toBeNull();
  });

  it.each(OTHERS)('%s: до нажатия плеер не ставится и ссылку страница не просит', async (_name, ua, touch) => {
    const server = await page(ua, { touch });
    expect(server.count(route())).toBe(0);
    expect(frame()).toBeNull();
    expect($('.prg-play')).not.toBeNull();
  });

  it.each(OTHERS)('%s: плеер стартует сам, цвет и фон у него свои', async (_name, ua, touch) => {
    await page(ua, { touch });
    await click($('.prg-play'));
    await flush();
    const src = frameSrc();
    expect(src.searchParams.get('autoplay')).toBe('true');
    expect(src.searchParams.get('poster')).toBeTruthy();
    expect(src.searchParams.has('primaryColor')).toBe(false);
    expect(src.searchParams.has('letterboxColor')).toBe(false);
  });

  it('запуск превью считается сразу по нажатию, скрипт событий плеера не нужен', async () => {
    const track = vi.fn();
    vi.stubGlobal('track', track);
    const stream = fakeStream();
    const attach = vi.fn(() => stream);
    vi.stubGlobal('Stream', attach);
    await page(UA.androidChrome, { touch: 5 });
    expect(plays(track)).toEqual([]);
    const id = previewId();
    await click($('.prg-play'));
    await flush();
    expect(plays(track)).toEqual([id]);
    expect(attach).not.toHaveBeenCalled();
    expect(doc.querySelector('script[src*="cloudflarestream"]')).toBeNull();
  });

  it('сервер не дал ссылку: обложка и кнопка остаются, под плеером сообщение', async () => {
    await page(UA.androidChrome, { touch: 5, answer: { status: 503, body: { error: 'video_unavailable' } } });
    await click($('.prg-play'));
    await flush();
    expect(frame()).toBeNull();
    expect($('.prg-play')).not.toBeNull();
    expect(text($('[data-preview-msg]'))).not.toBe('');
  });
});

describe('превью-плеер: браузеры Apple, плеер ставится сразу при загрузке страницы', () => {
  it.each(APPLE)('%s: плеер появляется без нажатия, без автозапуска, под нашей обложкой', async (_name, ua, touch) => {
    const server = await page(ua, { touch });
    expect(server.count(route())).toBe(1);
    expect($$('[data-preview] iframe')).toHaveLength(1);
    const src = frameSrc();
    expect(src.origin + src.pathname).toBe(PLAYER);
    expect(src.search).not.toContain('autoplay');
    expect(src.searchParams.get('poster')).toMatch(/^https:\/\/lily\.coach\/assets\/images\//);
    // кнопка плеера золотая, фон прозрачный: пока он рисует свою обложку, под ним видна наша
    expect(src.searchParams.get('primaryColor')).toBe('#C4A265');
    expect(src.searchParams.get('letterboxColor')).toBe('transparent');
    // пока страница плеера грузится, наша обложка с кнопкой на месте и лежит поверх него
    expect(box().firstElementChild).toBe(frame());
    expect($('.prg-play')).not.toBeNull();
    expect($('.prg-player-poster')).not.toBeNull();
    expect(box().classList.contains('is-ready')).toBe(false);
    expect(box().classList.contains('is-loading')).toBe(false);
    expect($('[data-preview-msg]')?.hasAttribute('hidden')).toBe(true);
  });

  it('плеер загрузился: наша кнопка уходит, плеер выходит наверх, наша обложка остаётся под ним', async () => {
    await page(UA.iphoneInstagram, { touch: 5 });
    await frameLoaded();
    expect($('.prg-play')).toBeNull();
    expect(box().classList.contains('is-ready')).toBe(true);
    expect($('.prg-player-poster')).not.toBeNull();
    expect($$('[data-preview] iframe')).toHaveLength(1);
  });

  it('наверх плеер поднимает сам скрипт, без правила в файле стилей', async () => {
    // В секунды выкладки браузер может получить новый скрипт со старым файлом стилей:
    // плеер, оставшийся под обложкой, нельзя было бы нажать
    await page(UA.iphoneInstagram, { touch: 5 });
    const style = () => (frame() as unknown as { style: { zIndex: string } }).style;
    // пока плеер грузится, он под обложкой и нашей кнопкой
    expect(style().zIndex).toBe('');
    await frameLoaded();
    expect(style().zIndex).toBe('1');
    expect(read('src/css/programs.css')).not.toContain('is-ready');
  });

  it('плеер не сообщил о загрузке за 8 секунд: открываем его всё равно', async () => {
    await page(UA.iphoneSafari, { touch: 5 });
    await flush(7900);
    expect(box().classList.contains('is-ready')).toBe(false);
    await flush(200);
    expect(box().classList.contains('is-ready')).toBe(true);
    expect($('.prg-play')).toBeNull();
  });

  it('запуск превью считается, когда плеер сообщил, что видео пошло, и только один раз', async () => {
    const stream = fakeStream();
    const track = vi.fn();
    vi.stubGlobal('track', track);
    await page(UA.iphoneInstagram, { touch: 5 });
    const id = previewId();
    await frameLoaded();
    // плеер стоит, но видео не включали: запуска нет
    expect(plays(track)).toEqual([]);
    stream.emit('play');
    expect(plays(track)).toEqual([id]);
    // пауза и снова пуск: это тот же просмотр
    stream.emit('pause');
    stream.emit('play');
    expect(plays(track)).toEqual([id]);
  });

  it('скрипт событий плеера страница подгружает сама, один раз', async () => {
    const sdk = 'script[src="https://embed.cloudflarestream.com/embed/sdk.latest.js"]';
    const server = await page(UA.iphoneSafari, { touch: 5 });
    expect(doc.head.querySelectorAll(sdk)).toHaveLength(1);
    // другое превью: второй раз скрипт не подключается
    const pick = $$('[data-preview-pick]').find((el) => el.getAttribute('data-preview-pick') !== previewId())!;
    server.on(route(pick.getAttribute('data-preview-pick') as string), { body: { kind: 'iframe', url: PLAYER } });
    await click(pick);
    await flush();
    expect(doc.head.querySelectorAll(sdk)).toHaveLength(1);
  });

  it('нажали на обложку, пока плеер грузится: метка «Загружаем видео…», второй плеер не ставится', async () => {
    const server = await page(UA.iphoneSafari, { touch: 5 });
    await click($('.prg-play'));
    await flush();
    expect(text($('.prg-play-label'))).toBe('Загружаем видео…');
    expect(box().classList.contains('is-loading')).toBe(true);
    expect(server.count(route())).toBe(1);
    expect($$('[data-preview] iframe')).toHaveLength(1);
    await frameLoaded();
    expect($('.prg-play')).toBeNull();
    expect(box().classList.contains('is-loading')).toBe(false);
  });

  it('ссылку при загрузке получить не удалось: обложка остаётся без сообщения, нажатие пробует снова', async () => {
    await page(UA.iphoneSafari, { touch: 5, answer: 'network' });
    expect(frame()).toBeNull();
    expect($('.prg-play')).not.toBeNull();
    expect($('[data-preview-msg]')?.hasAttribute('hidden')).toBe(true);
    // связь вернулась: нажатие на обложку ставит плеер
    const server = new FakeServer().on(route(), { body: { kind: 'iframe', url: PLAYER } });
    vi.stubGlobal('fetch', server.fetch);
    await click($('.prg-play'));
    await flush();
    expect(server.count(route())).toBe(1);
    expect($$('[data-preview] iframe')).toHaveLength(1);
  });

  it('ссылки нет и по нажатию: под плеером сообщение, как в остальных браузерах', async () => {
    await page(UA.iphoneSafari, { touch: 5, answer: { status: 503, body: { error: 'video_unavailable' } } });
    expect($('[data-preview-msg]')?.hasAttribute('hidden')).toBe(true);
    await click($('.prg-play'));
    await flush();
    expect(frame()).toBeNull();
    expect($('.prg-play')).not.toBeNull();
    expect(text($('[data-preview-msg]'))).toBe('Превью сейчас недоступно. Попробуй позже.');
  });

  it('нажали, пока ссылка ещё не пришла, а сервер отказал: сообщение показываем', async () => {
    let answer: (value: unknown) => void = () => {};
    const pending = new Promise((resolve) => {
      answer = resolve;
    });
    await page(UA.iphoneSafari, { touch: 5, fetch: () => pending });
    await click($('.prg-play'));
    expect(text($('.prg-play-label'))).toBe('Загружаем видео…');
    answer({ ok: false, status: 503, json: () => Promise.resolve({ error: 'video_unavailable' }) });
    await flush();
    expect(frame()).toBeNull();
    expect(text($('.prg-play-label'))).not.toBe('Загружаем видео…');
    expect(box().classList.contains('is-loading')).toBe(false);
    expect(text($('[data-preview-msg]'))).toBe('Превью сейчас недоступно. Попробуй позже.');
  });

  it('другое превью из «Что внутри»: в плеере оно, прежний плеер убран, счёт идёт по новому видео', async () => {
    const stream = fakeStream();
    const track = vi.fn();
    vi.stubGlobal('track', track);
    const server = await page(UA.iphoneInstagram, { touch: 5 });
    const first = previewId();
    await frameLoaded();
    const pick = $$('[data-preview-pick]').find((el) => el.getAttribute('data-preview-pick') !== first)!;
    const second = pick.getAttribute('data-preview-pick') as string;
    server.on(route(second), { body: { kind: 'iframe', url: 'https://customer-test.cloudflarestream.com/token456/iframe' } });
    await click(pick);
    await flush();
    expect(previewId()).toBe(second);
    expect($$('[data-preview] iframe')).toHaveLength(1);
    expect(frameSrc().pathname).toBe('/token456/iframe');
    expect(frameSrc().search).not.toContain('autoplay');
    // новая обложка с кнопкой лежит поверх нового плеера, пока он грузится
    expect(box().classList.contains('is-ready')).toBe(false);
    expect($('.prg-play')).not.toBeNull();
    await frameLoaded();
    expect(box().classList.contains('is-ready')).toBe(true);
    stream.emit('play');
    expect(plays(track)).toEqual([second]);
  });
});

// Подписанная ссылка плеера живёт два часа (PLAYBACK_TTL_SEC). Плеер, поставленный при загрузке страницы,
// может простоять во вкладке дольше: тогда нажатие на его кнопку кончилось бы ошибкой плеера.
describe('превью-плеер: браузеры Apple, вкладку оставили открытой надолго', () => {
  const MIN = 60 * 1000;
  const FRESH = { body: { kind: 'iframe', url: 'https://customer-test.cloudflarestream.com/token789/iframe' } };

  it('вкладка вернулась через полтора часа, превью не запускали: плеер ставится заново с новой ссылкой', async () => {
    const server = await page(UA.iphoneSafari, { touch: 5 });
    await frameLoaded();
    const first = frame();
    hideTab();
    await flush(95 * MIN);
    expect(server.count(route())).toBe(1);
    server.on(route(), FRESH);
    await showTab();
    expect(server.count(route())).toBe(2);
    expect($$('[data-preview] iframe')).toHaveLength(1);
    expect(frame()).not.toBe(first);
    expect(frameSrc().pathname).toBe('/token789/iframe');
    // пока новый плеер грузится, наша обложка с кнопкой снова сверху
    expect($('.prg-play')).not.toBeNull();
    expect(text($('.prg-play-label'))).not.toBe('Загружаем видео…');
    expect(box().classList.contains('is-ready')).toBe(false);
    await frameLoaded();
    expect($('.prg-play')).toBeNull();
    expect(box().classList.contains('is-ready')).toBe(true);
  });

  it('страницу достали кнопкой «Назад» через два часа: плеер тоже ставится заново', async () => {
    const server = await page(UA.iphoneInstagram, { touch: 5 });
    await frameLoaded();
    hideTab();
    await flush(120 * MIN);
    server.on(route(), FRESH);
    await restoreFromCache();
    expect(server.count(route())).toBe(2);
    expect(frameSrc().pathname).toBe('/token789/iframe');
  });

  it('вкладка на экране полтора часа: плеер обновляется сам', async () => {
    const server = await page(UA.macSafari);
    await frameLoaded();
    server.on(route(), FRESH);
    await flush(89 * MIN);
    expect(server.count(route())).toBe(1);
    await flush(2 * MIN);
    expect(server.count(route())).toBe(2);
    expect(frameSrc().pathname).toBe('/token789/iframe');
  });

  it('вкладка вернулась через час: ссылка ещё годится, плеер не трогаем', async () => {
    const server = await page(UA.iphoneSafari, { touch: 5 });
    await frameLoaded();
    const first = frame();
    hideTab();
    await flush(60 * MIN);
    await showTab();
    expect(server.count(route())).toBe(1);
    expect(frame()).toBe(first);
    expect(box().classList.contains('is-ready')).toBe(true);
  });

  it('превью уже запускали: плеер не трогаем, сколько бы ни прошло', async () => {
    const stream = fakeStream();
    const server = await page(UA.iphoneSafari, { touch: 5 });
    await frameLoaded();
    const first = frame();
    stream.emit('play');
    hideTab();
    await flush(180 * MIN);
    await showTab();
    await flush(180 * MIN);
    expect(server.count(route())).toBe(1);
    expect(frame()).toBe(first);
  });

  it('в остальных браузерах до нажатия обновлять нечего', async () => {
    const server = await page(UA.androidChrome, { touch: 5 });
    hideTab();
    await flush(180 * MIN);
    await showTab();
    expect(server.count(route())).toBe(0);
    expect(frame()).toBeNull();
  });
});
