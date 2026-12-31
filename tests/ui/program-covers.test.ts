// Обложки программ: файл из каталога лежит на месте, рядом его webp-копия (главная и страницы программ
// подставляют .webp сами). Опечатка в имени файла в каталоге дала бы пустую карточку на главной.
import { existsSync } from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { read } from './harness';

const ROOT = path.resolve(import.meta.dirname, '../..');

type Item = { slug?: string; id?: string; cover?: string; published?: boolean };
const catalog = JSON.parse(read('content/catalog.json')) as { categories: Item[]; bundles?: Item[] };
const items = [...catalog.categories, ...(catalog.bundles ?? [])].filter((it) => it.cover && it.published !== false);

describe('обложки программ', () => {
  it('в каталоге есть опубликованные программы с обложкой', () => {
    expect(items.length).toBeGreaterThanOrEqual(5);
  });

  for (const it_ of items) {
    const name = it_.slug ?? it_.id ?? '?';
    it(`${name}: jpg и webp лежат в src`, () => {
      const cover = it_.cover as string;
      // Версию в адресе обложки главная на webp не переносит (main.js, coverHtml): новое фото кладём под новым именем.
      expect(cover, 'адрес обложки без ?v=').toMatch(/^\/assets\/images\/programs\/[a-z0-9-]+\.jpg$/);
      expect(existsSync(path.join(ROOT, 'src', cover)), cover).toBe(true);
      const webp = cover.replace(/\.jpg$/, '.webp');
      expect(existsSync(path.join(ROOT, 'src', webp)), webp).toBe(true);
    });
  }
});
