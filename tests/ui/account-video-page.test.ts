// Замер страницы видео в кабинете (с 28.12.2026): событие video_page { state } рядом с video_start.
// Зачем: из заявок с рекламы страницу тренировки открывали, а запуск не нажал никто, и не было видно, что они видели:
// плеер, отказ или пустую рамку. Состояния и их список на сервере: MARKS.video_page в functions/api/events.ts.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { boot, FakeServer, fakeStream, flush, go, hideTab, read, setup, win } from './harness';
import { catalog, GLUTES_UNTIL, me, owns } from './fixtures';

setup();

const OWNER = me({ entitlements: [owns('glutes', GLUTES_UNTIL)] });
let track: ReturnType<typeof vi.fn>;

beforeEach(() => {
  track = vi.fn();
  (win as unknown as { track?: unknown }).track = track;
});
afterEach(() => {
  delete (win as unknown as { track?: unknown }).track;
});

/** Состояния страницы видео, которые ушли в статистику, по порядку. */
const states = () => track.mock.calls.filter((c) => c[0] === 'video_page').map((c) => (c[1] as { state: string }).state);

describe('замер страницы видео (video_page)', () => {
  it('плеер показан: shown с программой и видео; без запуска через 10 и 30 секунд уходят wait10 и wait30, по одному разу', async () => {
    fakeStream();
    await boot(FakeServer.with(OWNER, catalog()).playable('glutes-01'), { hash: '#/v/glutes-01' });

    expect(track.mock.calls.filter((c) => c[0] === 'video_page')).toEqual([['video_page', { slug: 'glutes', video_id: 'glutes-01', state: 'shown' }]]);
    await flush(9000);
    expect(states()).toEqual(['shown']);
    await flush(1500);
    expect(states()).toEqual(['shown', 'wait10']);
    await flush(20000);
    expect(states()).toEqual(['shown', 'wait10', 'wait30']);
    await flush(120000);
    expect(states()).toEqual(['shown', 'wait10', 'wait30']);
  });

  it('видео запустили: отметок ожидания нет', async () => {
    const player = fakeStream();
    await boot(FakeServer.with(OWNER, catalog()).playable('glutes-01'), { hash: '#/v/glutes-01' });
    await flush(3000);
    player.emit('play');
    await flush(60000);

    expect(states()).toEqual(['shown']);
    expect(track.mock.calls.some((c) => c[0] === 'video_start')).toBe(true);
  });

  it('ушла со страницы видео или свернула вкладку раньше: ожидание не засчитывается', async () => {
    fakeStream();
    const server = FakeServer.with(OWNER, catalog()).playable('glutes-01');
    await boot(server, { hash: '#/v/glutes-01' });
    await flush(4000);
    await go('#/c/glutes');
    await flush(60000);
    expect(states()).toEqual(['shown']);

    track.mockClear();
    await go('#/v/glutes-01');
    hideTab();
    await flush(60000);
    expect(states()).toEqual(['shown']);
  });

  it('плеер Stream не подключился (скрипт не загрузился): no_sdk, запуск тогда не виден', async () => {
    // Без подменённого Stream кабинет грузит скрипт плеера: перехватываем его и отвечаем ошибкой загрузки
    vi.stubGlobal('Stream', undefined);
    let script: { src?: string; onerror?: () => void } | null = null;
    vi.spyOn(win.document.head, 'appendChild').mockImplementation(((node: unknown) => {
      script = node as { src?: string; onerror?: () => void };
      return node;
    }) as never);
    await boot(FakeServer.with(OWNER, catalog()).playable('glutes-01'), { hash: '#/v/glutes-01' });
    expect(script!.src).toContain('embed.cloudflarestream.com');
    script!.onerror?.();
    await flush(0);

    expect(states()).toEqual(['shown', 'no_sdk']);
  });

  it('вместо плеера отказ: закрыто, открыто на другом устройстве, видео недоступно, нет связи', async () => {
    await boot(FakeServer.with(me(), catalog()), { hash: '#/v/glutes-01' });
    expect(track.mock.calls.filter((c) => c[0] === 'video_page')).toEqual([['video_page', { slug: 'glutes', video_id: 'glutes-01', state: 'locked' }]]);

    for (const [answer, state] of [
      [{ status: 503, body: { error: 'video_unavailable' } }, 'unavailable'],
      ['network', 'network'],
      [{ status: 403, body: { error: 'forbidden' } }, 'locked'],
    ] as const) {
      track.mockClear();
      await boot(FakeServer.with(OWNER, catalog()).on('GET /api/videos/glutes-01/playback', answer), { hash: '#/v/glutes-01' });
      await flush(30000);
      expect(states()).toEqual([state]);
    }
  });
});

describe('список событий', () => {
  it('analytics.js пропускает video_page, сервер знает те же состояния, что шлёт кабинет', () => {
    expect(read('src/js/analytics.js')).toMatch(/var ALLOWED = \[[^\]]*'video_page'/);
    const server = read('functions/api/events.ts').match(/video_page: \{ prop: 'state', values: \[([^\]]+)\] \}/)?.[1] ?? '';
    const known = server.split(',').map((s) => s.trim().replace(/'/g, ''));
    expect(known).toEqual(['shown', 'no_sdk', 'wait10', 'wait30', 'locked', 'elsewhere', 'unavailable', 'network']);
    const script = read('src/js/account.js');
    for (const state of [...script.matchAll(/pageState\('(\w+)'/g)].map((m) => m[1])) expect(known).toContain(state);
  });
});
