// Обложка каждой опубликованной программы лежит на сайте в двух видах (jpg и webp): страница и карточка берут оба.
import { existsSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import realCatalog from '../../content/catalog.json';

describe('обложки программ', () => {
  const cats = (realCatalog as unknown as { categories: Array<{ slug: string; published: boolean; cover?: string }> }).categories.filter((c) => c.published);

  it('у каждой опубликованной программы есть обложка, файл jpg и рядом webp', () => {
    for (const c of cats) {
      expect(c.cover, c.slug).toBeTruthy();
      const file = resolve(process.cwd(), 'src' + (c.cover as string).split('?')[0]);
      expect(existsSync(file), file).toBe(true);
      expect(existsSync(file.replace(/\.jpe?g$/, '.webp')), file + ' (webp)').toBe(true);
    }
  });
});
