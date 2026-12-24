// Знак для шапки писем (server/email.ts, letterShell): две картинки, тёмная для светлой темы и кремовая для тёмной.
// В письме они показаны 28×30 px, файлы втрое крупнее.
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

function png(name: string): { width: number; height: number; colorType: number; bytes: number } {
  const data = readFileSync(resolve(__dirname, '../../src/assets/images/mail', name));
  expect(data.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a');
  expect(data.subarray(12, 16).toString('latin1')).toBe('IHDR');
  return { width: data.readUInt32BE(16), height: data.readUInt32BE(20), colorType: data[25], bytes: data.length };
}

describe('знак для писем', () => {
  it('обе картинки на месте: 84×90, с прозрачным фоном, лёгкие', () => {
    for (const name of ['mark.png', 'mark-light.png']) {
      const p = png(name);
      expect([p.width, p.height], name).toEqual([84, 90]);
      // 6 = RGBA, 4 = серый с альфой, 3 = палитра (прозрачность в tRNS)
      expect([3, 4, 6], name).toContain(p.colorType);
      expect(p.bytes, name).toBeLessThan(12000);
    }
  });
});
