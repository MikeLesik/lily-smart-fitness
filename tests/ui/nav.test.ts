// Меню разделов в светлой шапке на телефоне (src/js/nav.js, с 05.12.2026): разметка та же, что рисует server/pages/layout.ts.
// Меню это <details>: открывается и без скрипта; скрипт закрывает его по Esc и по нажатию мимо.
import { describe, expect, it } from 'vitest';
import { renderArticlesIndex } from '../../server/pages/articles';
import { doc, read, setup, win } from './harness';

setup();

/** Типы DOM в проверке типов не подключены: описываем то, что нужно тесту. */
type Clickable = { click(): void; focus(): void };
type Menu = { open: boolean; querySelector(s: string): unknown; querySelectorAll(s: string): ArrayLike<{ textContent: string | null; getAttribute(n: string): string | null }> };

const SCRIPT = read('src/js/nav.js');

function page(): Menu {
  const html = renderArticlesIndex();
  doc.body.innerHTML = html
    .slice(html.indexOf('<body'), html.indexOf('</body>'))
    .replace(/^<body[^>]*>/, '')
    .replace(/<script\b[^>]*><\/script>/g, '');
  new Function(SCRIPT)();
  return doc.querySelector('details.prg-menu') as unknown as Menu;
}

describe('меню разделов в светлой шапке', () => {
  it('в меню Программы, Бесплатный урок, Подарить программу, Рецепты, Статьи; «Войти» стоит в шапке вне меню', () => {
    const menu = page();
    const links = Array.from(menu.querySelectorAll('.prg-menu-link')).map((a) => [a.textContent, a.getAttribute('href')]);
    expect(links).toEqual([
      ['Программы', '/programs/'],
      ['Бесплатный урок', '/free/'],
      ['Подарить программу', '/gift/'],
      ['Рецепты', '/recipes/'],
      ['Статьи', '/articles/'],
    ]);
    expect(menu.querySelector('[data-nav-login]')).toBeNull();
    expect(doc.querySelector('.prg-nav > [data-nav-login]')).not.toBeNull();
  });

  it('Esc закрывает меню и возвращает фокус на кнопку', () => {
    const menu = page();
    menu.open = true;
    (menu.querySelector('.prg-menu-link') as unknown as Clickable).focus();
    doc.dispatchEvent(new win.KeyboardEvent('keydown', { key: 'Escape', bubbles: true }));
    expect(menu.open).toBe(false);
    expect(doc.activeElement).toBe(menu.querySelector('summary'));
  });

  it('нажатие мимо меню закрывает его, нажатие внутри нет', () => {
    const menu = page();
    menu.open = true;
    (menu.querySelector('.prg-menu-panel') as unknown as Clickable).click();
    expect(menu.open).toBe(true);
    (doc.querySelector('h1') as unknown as Clickable).click();
    expect(menu.open).toBe(false);
  });
});
