// Видео по частям (27.12.2026). Safari на iPhone и Mac просит видео кусками (заголовок Range) и без ответа 206
// может его не играть. На lily.coach куски отдаёт кеш Cloudflare, а на предпросмотре (*.pages.dev) кеша нет:
// сервер файлов Pages на запрос куска отвечал целым файлом с кодом 200. Теперь кусок вырезает корневая прослойка.
import { describe, expect, it } from 'vitest';
import { onRequest as rootMiddleware } from '../functions/_middleware';

const BYTES = new Uint8Array(1000).map((_, i) => i % 251);

interface Options {
  range?: string;
  method?: string;
  type?: string;
  status?: number;
}

async function ask(path: string, o: Options = {}): Promise<Response> {
  const headers = new Headers();
  if (o.range) headers.set('range', o.range);
  return rootMiddleware({
    request: new Request(`https://cabinet.lily-smart-fitness.pages.dev${path}`, { method: o.method ?? 'GET', headers }),
    next: async () =>
      new Response(o.method === 'HEAD' ? null : BYTES, {
        status: o.status ?? 200,
        headers: { 'content-type': o.type ?? 'video/mp4', 'content-length': String(BYTES.length), etag: '"abc"', 'cache-control': 'public, max-age=14400' },
      }),
  } as unknown as Parameters<typeof rootMiddleware>[0]) as Promise<Response>;
}

const VIDEO = '/assets/videos/glutes/hero-loop.mp4?v=1';

async function bytes(res: Response): Promise<number[]> {
  return Array.from(new Uint8Array(await res.arrayBuffer()));
}

describe('видео по частям: запрос с Range получает 206 и нужный кусок', () => {
  it('первые два байта (так Safari проверяет сервер перед показом видео)', async () => {
    const res = await ask(VIDEO, { range: 'bytes=0-1' });
    expect(res.status).toBe(206);
    expect(res.headers.get('content-range')).toBe('bytes 0-1/1000');
    expect(res.headers.get('content-length')).toBe('2');
    expect(res.headers.get('accept-ranges')).toBe('bytes');
    expect(res.headers.get('content-type')).toBe('video/mp4');
    expect(await bytes(res)).toEqual([0, 1]);
  });

  it('кусок из середины', async () => {
    const res = await ask(VIDEO, { range: 'bytes=300-399' });
    expect(res.status).toBe(206);
    expect(res.headers.get('content-range')).toBe('bytes 300-399/1000');
    expect(await bytes(res)).toEqual(Array.from(BYTES.slice(300, 400)));
  });

  it('с байта и до конца; конец дальше файла обрезается по файлу', async () => {
    const tail = await ask(VIDEO, { range: 'bytes=990-' });
    expect(tail.headers.get('content-range')).toBe('bytes 990-999/1000');
    expect((await bytes(tail)).length).toBe(10);
    const over = await ask(VIDEO, { range: 'bytes=990-5000' });
    expect(over.status).toBe(206);
    expect(over.headers.get('content-range')).toBe('bytes 990-999/1000');
  });

  it('последние N байт', async () => {
    const res = await ask(VIDEO, { range: 'bytes=-5' });
    expect(res.status).toBe(206);
    expect(res.headers.get('content-range')).toBe('bytes 995-999/1000');
    expect(await bytes(res)).toEqual(Array.from(BYTES.slice(995)));
  });

  it('остальные заголовки файла (кеш, метка версии) сохраняются', async () => {
    const res = await ask(VIDEO, { range: 'bytes=0-9' });
    expect(res.headers.get('etag')).toBe('"abc"');
    expect(res.headers.get('cache-control')).toBe('public, max-age=14400');
  });

  it('кусок за концом файла: 416 с размером файла', async () => {
    const res = await ask(VIDEO, { range: 'bytes=1000-1010' });
    expect(res.status).toBe(416);
    expect(res.headers.get('content-range')).toBe('bytes */1000');
  });
});

describe('видео по частям: что остаётся как было', () => {
  it('запрос без Range: файл целиком, с отметкой, что куски поддерживаются', async () => {
    const res = await ask(VIDEO);
    expect(res.status).toBe(200);
    expect(res.headers.get('accept-ranges')).toBe('bytes');
    expect((await bytes(res)).length).toBe(1000);
  });

  it('непонятный Range или несколько кусков сразу: файл целиком', async () => {
    for (const range of ['bytes=abc', 'items=0-1', 'bytes=0-1,5-6', 'bytes=5-2']) {
      const res = await ask(VIDEO, { range });
      expect(res.status, range).toBe(200);
      expect((await bytes(res)).length, range).toBe(1000);
    }
  });

  it('не видео (страница, картинка, API) с Range не трогается', async () => {
    for (const [path, type] of [['/programs/glutes/', 'text/html; charset=utf-8'], ['/assets/images/og-image.jpg', 'image/jpeg'], ['/api/catalog', 'application/json']]) {
      const res = await ask(path, { range: 'bytes=0-1', type });
      expect(res.status, path).toBe(200);
      expect(res.headers.get('content-range'), path).toBeNull();
    }
  });

  it('видео не нашлось (404) или запрос не GET: ответ как есть', async () => {
    expect((await ask(VIDEO, { range: 'bytes=0-1', status: 404 })).status).toBe(404);
    const head = await ask(VIDEO, { range: 'bytes=0-1', method: 'HEAD' });
    expect(head.status).toBe(200);
  });
});
