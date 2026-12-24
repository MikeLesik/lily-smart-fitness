// Кадр первого экрана программы (heroPoster в content/catalog.json, 24.12.2026): страница ссылается на четыре файла,
// кадр 1280×720 и уменьшенную копию 854×480, оба в jpg и webp. Нет файла: на первом экране тёмный прямоугольник.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { read } from './harness';

const ROOT = path.resolve(import.meta.dirname, '../..');
const data = JSON.parse(read('content/catalog.json')) as { categories: Array<{ slug: string; heroPoster?: string }> };
const withPoster = data.categories.filter((c) => c.heroPoster);

describe('кадр первого экрана программы', () => {
  it('задан хотя бы у одной программы', () => {
    expect(withPoster.map((c) => c.slug)).toContain('glutes');
  });

  it('маленький портрет Лили для строки под кнопкой лежит в jpg и webp', () => {
    for (const ext of ['jpg', 'webp']) {
      const file = path.join(ROOT, 'src/assets/images', `lily-about-144.${ext}`);
      expect(existsSync(file), file).toBe(true);
    }
  });

  it('у каждого кадра лежат четыре файла: кадр и копия -480, jpg и webp', () => {
    for (const c of withPoster) {
      const base = c.heroPoster!.replace(/\?.*$/, '').replace(/\.jpg$/, '');
      for (const name of [base, `${base}-480`]) {
        for (const ext of ['jpg', 'webp']) {
          const file = path.join(ROOT, 'src', `${name}.${ext}`);
          expect(existsSync(file), file).toBe(true);
        }
      }
    }
  });
});
