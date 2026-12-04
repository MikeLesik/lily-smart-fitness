// Фото рецептов (05.12.2026): у каждого рецепта из content/recipes.json лежат большое фото и карточка 400×500, jpg и webp.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { read } from './harness';

const ROOT = path.resolve(import.meta.dirname, '../..');
const data = JSON.parse(read('content/recipes.json')) as { recipes: Array<{ slug: string }> };

describe('фото рецептов', () => {
  it('для каждого рецепта четыре файла', () => {
    for (const r of data.recipes) {
      for (const name of [r.slug, `${r.slug}-400`]) {
        for (const ext of ['jpg', 'webp']) {
          const file = path.join(ROOT, 'src/assets/images/recipes', `${name}.${ext}`);
          expect(existsSync(file), file).toBe(true);
        }
      }
    }
  });

  it('статических страниц рецептов больше нет: их рисует сервер', () => {
    expect(existsSync(path.join(ROOT, 'src/recipes/index.html'))).toBe(false);
    expect(existsSync(path.join(ROOT, 'src/en/recipes/index.html'))).toBe(false);
  });
});
