// Лента тарифов сопровождения на телефоне открывается на тарифе «Интеграция» (отмечен «Популярное»).
// Михаил 28.12.2026, прислав снимок ленты на этой карточке: «по умолчанию сделай эту программу».
import { describe, expect, it, vi } from 'vitest';
import { doc, FakeServer, flush, read, setup } from './harness';
import { catalog, GUEST } from './fixtures';

setup();

const SCRIPT = read('src/js/main.js');

/** Главная с лентой тарифов: ширина ленты, ширина её содержимого и где на экране стоит «Интеграция». */
async function home(o: { width: number; content: number; featuredLeft: number }): Promise<{ scrollLeft: number }> {
  doc.documentElement.setAttribute('lang', 'ru');
  doc.body.innerHTML =
    '<nav class="nav"></nav><section class="hero"></section>' +
    '<div class="scroll-peek"><div class="pricing-list horizontal-scroll" style="padding-left: 24px">' +
    '<div class="pricing-card">Старт</div>' +
    '<div class="pricing-card pricing-card--featured">Интеграция</div>' +
    '<div class="pricing-card">VIP</div>' +
    '</div></div>';
  const list = doc.querySelector('.pricing-list') as unknown as { scrollLeft: number; getBoundingClientRect: () => object };
  Object.defineProperty(list, 'clientWidth', { value: o.width, configurable: true });
  Object.defineProperty(list, 'scrollWidth', { value: o.content, configurable: true });
  list.getBoundingClientRect = () => ({ left: 0, right: o.width, width: o.width });
  const featured = doc.querySelector('.pricing-card--featured') as unknown as { getBoundingClientRect: () => object };
  featured.getBoundingClientRect = () => ({ left: o.featuredLeft, right: o.featuredLeft + 312, width: 312 });
  vi.stubGlobal('fetch', FakeServer.with(GUEST, catalog()).fetch);
  new Function(SCRIPT)();
  await flush();
  return list;
}

describe('лента тарифов сопровождения', () => {
  it('на телефоне открывается на «Интеграции»: карточка встаёт к левому полю ленты', async () => {
    // телефон 390: карточка 312 px, промежуток 16, «Интеграция» вторая и стоит на 24 + 312 + 16 = 352
    const list = await home({ width: 390, content: 1048, featuredLeft: 352 });
    expect(list.scrollLeft).toBe(328);
  });

  it('планшет: «Интеграция» и так целиком на экране, ленту не двигаем, «Старт» остаётся виден', async () => {
    const list = await home({ width: 800, content: 1232, featuredLeft: 448 });
    expect(list.scrollLeft).toBe(0);
  });

  it('тарифы стоят сеткой (листать нечего): лента не сдвигается', async () => {
    const list = await home({ width: 1100, content: 1100, featuredLeft: 380 });
    expect(list.scrollLeft).toBe(0);
  });

  it('на главной RU и EN «Популярное» отмечен один тариф, второй по счёту', () => {
    for (const page of ['src/index.html', 'src/en/index.html']) {
      const cards = Array.from(read(page).matchAll(/<div class="(pricing-card[^"]*)">/g)).map((m) => m[1]);
      expect(cards, page).toEqual(['pricing-card', 'pricing-card pricing-card--featured', 'pricing-card']);
    }
  });
});
