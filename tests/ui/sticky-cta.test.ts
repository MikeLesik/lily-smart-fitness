// Липкая панель главной («Программы от €69» и Telegram) до прокрутки спрятана. Safari на iPhone рисует страницу
// под своей плавающей строкой адреса, поэтому панель должна быть не только сдвинута вниз, но и невидима.
import { describe, expect, it, vi } from 'vitest';
import type { Element as HappyElement } from 'happy-dom';
import { $, doc, FakeServer, flush, read, setup, win } from './harness';
import { catalog, GUEST } from './fixtures';

setup();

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

// Разбор главной 28.12.2026: панель «Программы от €69» закрывала кнопку «Купить» в блоке программ и кнопку тарифа
// в сопровождении. В блоках со своей главной кнопкой (data-sticky-off) панель прячется, пока блок стоит под ней.
describe('липкая панель главной: не закрывает кнопки блоков со своей главной кнопкой', () => {
  const SCRIPT = read('src/js/main.js');
  const VIEW = 664;

  /** Главная после первого экрана: блок с data-sticky-off занимает по высоте окна от top до bottom. */
  async function home(block: { top: number; bottom: number } | null): Promise<void> {
    doc.documentElement.setAttribute('lang', 'ru');
    doc.body.innerHTML =
      '<nav class="nav"></nav><section class="hero"></section>' +
      '<section id="for-you"></section>' +
      (block ? '<section id="programs" data-sticky-off></section>' : '') +
      '<div class="sticky-cta" aria-hidden="true"><a href="#programs" class="sticky-cta-main">Программы</a></div>';
    const hero = doc.querySelector('.hero') as object;
    Object.defineProperty(hero, 'offsetTop', { value: 0, configurable: true });
    Object.defineProperty(hero, 'offsetHeight', { value: 600, configurable: true });
    Object.defineProperty(win, 'innerHeight', { value: VIEW, configurable: true });
    Object.defineProperty(win, 'scrollY', { value: 1200, configurable: true });
    if (block) {
      const el = doc.querySelector('[data-sticky-off]') as unknown as { getBoundingClientRect: () => object };
      el.getBoundingClientRect = () => ({ top: block.top, bottom: block.bottom, left: 0, right: 390, width: 390, height: block.bottom - block.top });
    }
    vi.stubGlobal('fetch', FakeServer.with(GUEST, catalog()).fetch);
    new Function(SCRIPT)();
    await flush();
  }

  const panel = () => $('.sticky-cta') as unknown as HappyElement & { inert: boolean };

  it('после первого экрана панель видна, когда под ней обычный блок', async () => {
    await home(null);
    expect(panel().classList.contains('visible')).toBe(true);
    expect(panel().getAttribute('aria-hidden')).toBe('false');
  });

  it('блок программ стоит под панелью: панель спрятана и недоступна', async () => {
    await home({ top: 60, bottom: 800 });
    expect(panel().classList.contains('visible')).toBe(false);
    expect(panel().getAttribute('aria-hidden')).toBe('true');
    expect(panel().inert).toBe(true);
  });

  it('блок программ ушёл выше панели: панель снова видна', async () => {
    await home({ top: -300, bottom: 500 });
    expect(panel().classList.contains('visible')).toBe(true);
  });

  it('блок программ ещё не дошёл до панели снизу: панель видна', async () => {
    await home({ top: 700, bottom: 1400 });
    expect(panel().classList.contains('visible')).toBe(true);
  });

  it('главная RU и EN: программы, бесплатный урок и сопровождение помечены, остальные блоки нет', () => {
    for (const page of ['src/index.html', 'src/en/index.html']) {
      const html = read(page);
      const marked = Array.from(html.matchAll(/<section id="([a-z-]+)"[^>]*\bdata-sticky-off\b/g)).map((m) => m[1]);
      expect(marked, page).toEqual(['programs', 'free', 'services']);
    }
  });

  it('пока панель спрятана у блока со своей кнопкой, кнопка чата остаётся маленькой и не лезет на кнопки блока', () => {
    const chat = read('src/css/chat.css');
    expect(chat).toMatch(/body:has\(\.sticky-cta\.is-parked\) \.chat-launcher \{[^}]*width: 3rem/);
  });
});
