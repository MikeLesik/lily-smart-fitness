// Липкая панель главной («Программы от €69» и Telegram) до прокрутки спрятана. Safari на iPhone рисует страницу
// под своей плавающей строкой адреса, поэтому панель должна быть не только сдвинута вниз, но и невидима.
import { describe, expect, it } from 'vitest';
import { read } from './harness';

describe('липкая панель главной', () => {
  const css = read('src/css/animations.css');
  const rule = (selector: string) => css.match(new RegExp(`${selector.replace(/\./g, '\\.')} \\{([^}]*)\\}`))?.[1] ?? '';

  it('в спрятанном виде сдвинута вниз и невидима, в показанном видима', () => {
    expect(rule('.sticky-cta')).toMatch(/transform: translateY\(100%\)/);
    expect(rule('.sticky-cta')).toMatch(/visibility: hidden/);
    expect(rule('.sticky-cta.visible')).toMatch(/visibility: visible/);
  });

  it('главная RU и EN подключают один и тот же animations.css', () => {
    const version = (page: string) => read(page).match(/animations\.css\?v=(\d+)/)?.[1];
    expect(version('src/index.html')).toBeDefined();
    expect(version('src/en/index.html')).toBe(version('src/index.html'));
  });
});
