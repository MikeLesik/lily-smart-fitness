// Версия account.js в трёх местах должна совпадать: VERSION в самом файле, ?v= в адресе скрипта на обеих
// страницах кабинета и число, которое сервер отдаёт в /api/catalog (client). Разошлись = старые вкладки
// не обновятся или, наоборот, каждая покупательница увидит перезагрузку и строку «Вышло обновление кабинета».
import { describe, expect, it } from 'vitest';
import { CABINET_CLIENT_VERSION } from '../../server/catalog';
import { read, VERSION } from './harness';

function scriptVersion(page: string): number {
  const m = read(page).match(/<script src="\/js\/account\.js\?v=(\d+)"><\/script>/);
  expect(m, `${page}: тег <script src="/js/account.js?v=N">`).not.toBeNull();
  return Number(m?.[1]);
}

describe('версия account.js', () => {
  it('VERSION в account.js записана числом', () => {
    expect(Number.isInteger(VERSION)).toBe(true);
    expect(VERSION).toBeGreaterThan(0);
  });

  it('совпадает с ?v= в src/account/index.html', () => {
    expect(scriptVersion('src/account/index.html')).toBe(VERSION);
  });

  it('совпадает с ?v= в src/en/account/index.html', () => {
    expect(scriptVersion('src/en/account/index.html')).toBe(VERSION);
  });

  it('совпадает с версией, которую сервер отдаёт в /api/catalog', () => {
    expect(CABINET_CLIENT_VERSION).toBe(VERSION);
  });
});

// 05.12.2026: в кабинете раздел рецептов уже не «скоро заполнится»
describe('кабинет: строка о рецептах', () => {
  it('без «скоро»', () => {
    const js = read('src/js/account.js');
    expect(js).not.toContain('скоро заполнится');
    expect(js).not.toContain('recipes is coming soon');
  });
});
