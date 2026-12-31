// Видео первого экрана главной (src/assets/videos/hero.mp4) и его заставка (src/assets/images/hero-poster.jpg).
// Файлы лежат под прежними именами, а Pages отдаёт их с кешем браузера на 4 часа: при замене видео номер ?v= в адресах
// обязан вырасти и совпасть на обеих главных и в hero.css (заставка стоит ещё и фоном блока, пока видео не началось).
// Михаил 31.12.2026: «на главной надо поменять видео».
import { statSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { read } from './harness';

const ROOT = path.resolve(import.meta.dirname, '../..');
const ru = read('src/index.html');
const en = read('src/en/index.html');
const css = read('src/css/hero.css');

const version = (text: string, pattern: RegExp): number => Number(text.match(pattern)?.[1] ?? 0);

describe('видео первого экрана главной', () => {
  it('RU и EN главные ссылаются на одну версию видео, не ниже второй', () => {
    const a = version(ru, /<source src="assets\/videos\/hero\.mp4\?v=(\d+)" type="video\/mp4">/);
    const b = version(en, /<source src="\.\.\/assets\/videos\/hero\.mp4\?v=(\d+)" type="video\/mp4">/);
    expect(a).toBeGreaterThanOrEqual(2);
    expect(b).toBe(a);
  });

  it('заставка одной версии на обеих главных и в hero.css, и номер у неё тот же, что у видео', () => {
    const video = version(ru, /hero\.mp4\?v=(\d+)/);
    const a = version(ru, /poster="assets\/images\/hero-poster\.jpg\?v=(\d+)"/);
    const b = version(en, /poster="\.\.\/assets\/images\/hero-poster\.jpg\?v=(\d+)"/);
    const c = version(css, /url\("\.\.\/assets\/images\/hero-poster\.jpg\?v=(\d+)"\)/);
    expect(a).toBe(video);
    expect(b).toBe(video);
    expect(c).toBe(video);
  });

  it('обе главные подключают одну версию hero.css', () => {
    const a = version(ru, /href="css\/hero\.css\?v=(\d+)"/);
    const b = version(en, /href="\.\.\/css\/hero\.css\?v=(\d+)"/);
    expect(a).toBeGreaterThan(0);
    expect(b).toBe(a);
  });

  it('видео остаётся немым, зацикленным и запускается само, без звуковой дорожки в разметке', () => {
    for (const page of [ru, en]) expect(page).toMatch(/<video autoplay loop muted playsinline poster="[^"]+">/);
  });

  it('файлы лёгкие: видео до 2,5 МБ, заставка до 150 КБ (первый экран грузится с телефона)', () => {
    expect(statSync(path.join(ROOT, 'src/assets/videos/hero.mp4')).size).toBeLessThan(2.5 * 1024 * 1024);
    expect(statSync(path.join(ROOT, 'src/assets/images/hero-poster.jpg')).size).toBeLessThan(150 * 1024);
  });
});
