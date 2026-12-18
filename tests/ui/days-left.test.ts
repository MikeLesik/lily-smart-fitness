// «Осталось N дней» в кабинете за 7 календарных дней до конца срочного доступа (задача access-days-left).
// Время задаётся в местном часовом поясе (new Date(год, месяц, день, час)): дни считаются по часам зрительницы,
// поэтому проверки не зависят от пояса машины, на которой идут тесты.
import { describe, expect, it, vi } from 'vitest';
import { $, $$, boot, FakeServer, go, setup, text } from './harness';
import { catalog, me, owns } from './fixtures';

setup();

/** Секунды Unix для местного времени; month с единицы. */
function at(year: number, month: number, day: number, hour = 12, minute = 0): number {
  return Math.floor(new Date(year, month - 1, day, hour, minute).getTime() / 1000);
}

/** Сегодня в местном времени. */
function today(year: number, month: number, day: number, hour = 10): void {
  vi.setSystemTime(new Date(year, month - 1, day, hour, 0));
}

/** Мета-строка программы в списке «Мои программы». */
function rowMeta(slug: string): string {
  const row = $$('a.cab-row').find((a) => a.getAttribute('href') === '#/c/' + slug);
  return text(row?.querySelector('.cab-row-meta'));
}

/** Только «Круглые ягодицы»: они на карточке «Продолжить». */
function owner(expiresAt: number | null, scope = 'glutes') {
  return me({ entitlements: [owns(scope, expiresAt)] });
}

/** Ещё и бессрочная программа postpartum: она на карточке «Продолжить», «Круглые ягодицы» строкой в списке. */
function listOwner(expiresAt: number | null) {
  return me({ entitlements: [owns('postpartum'), owns('glutes', expiresAt)] });
}

describe('за 7 дней до конца доступа', () => {
  it('К1: за 10 дней строки нет ни в одном из трёх мест', async () => {
    today(2026, 12, 18);
    await boot(FakeServer.with(owner(at(2026, 12, 28)), catalog()));

    expect($('.cab-days-left')).toBeNull();
    expect(text($('.cab-continue-until'))).toBe('Доступ до 28 декабря');

    await go('#/c/glutes');
    expect($('.cab-days-left')).toBeNull();
    expect(text($('.cab-access'))).toBe('Доступ до 28 декабря');

    await boot(FakeServer.with(listOwner(at(2026, 12, 28)), catalog()));
    expect($('.cab-days-left')).toBeNull();
    expect(rowMeta('glutes')).toMatch(/ · доступ до 28 декабря$/);
    expect(rowMeta('glutes')).not.toMatch(/[Оо]стал|[Пп]оследний/);
  });

  it('К2, К3, К4: ровно 7 дней на первом экране, в списке и в шапке программы', async () => {
    today(2026, 12, 18);
    await boot(FakeServer.with(owner(at(2026, 12, 25, 12)), catalog()));

    const card = $('.cab-continue');
    expect(text(card?.querySelector('.cab-days-left'))).toBe('Осталось 7 дней');
    expect(text(card?.querySelector('.cab-continue-until'))).toBe('Доступ до 25 декабря');

    await go('#/c/glutes');
    expect(text($('.cab-access'))).toBe('Доступ до 25 декабря');
    expect(text($('.cab-head .cab-days-left'))).toBe('Осталось 7 дней');
    // Новая строка стоит сразу под «Доступ до …»
    expect($('.cab-access')?.nextElementSibling?.className).toBe('cab-meta cab-days-left');

    await boot(FakeServer.with(listOwner(at(2026, 12, 25, 12)), catalog()));
    expect(rowMeta('glutes')).toMatch(/ · осталось 7 дней$/);
    expect(rowMeta('glutes')).not.toContain('доступ до');
  });

  it('К5: склонение RU на карточке и в списке', async () => {
    const cases: [number, string][] = [
      [1, 'Остался 1 день'],
      [2, 'Осталось 2 дня'],
      [3, 'Осталось 3 дня'],
      [4, 'Осталось 4 дня'],
      [5, 'Осталось 5 дней'],
      [6, 'Осталось 6 дней'],
      [7, 'Осталось 7 дней'],
    ];
    for (const [n, label] of cases) {
      today(2026, 12, 18);
      await boot(FakeServer.with(owner(at(2026, 12, 18 + n, 9)), catalog()));
      expect(text($('.cab-continue .cab-days-left'))).toBe(label);
      await boot(FakeServer.with(listOwner(at(2026, 12, 18 + n, 9)), catalog()));
      expect(rowMeta('glutes')).toMatch(new RegExp(' · ' + label.charAt(0).toLowerCase() + label.slice(1) + '$'));
    }
  });

  it('К6: последний день доступа (RU)', async () => {
    today(2026, 12, 18, 10);
    await boot(FakeServer.with(owner(at(2026, 12, 18, 23)), catalog()));

    expect(text($('.cab-continue .cab-days-left'))).toBe('Последний день доступа');
    await go('#/c/glutes');
    expect(text($('.cab-head .cab-days-left'))).toBe('Последний день доступа');

    await boot(FakeServer.with(listOwner(at(2026, 12, 18, 23)), catalog()));
    expect(rowMeta('glutes')).toMatch(/ · последний день доступа$/);
  });

  it('К6: последний день доступа (EN)', async () => {
    today(2026, 12, 18, 10);
    await boot(FakeServer.with(owner(at(2026, 12, 18, 23)), catalog()), { lang: 'en' });

    expect(text($('.cab-continue .cab-days-left'))).toBe('Last day of access');
    await boot(FakeServer.with(listOwner(at(2026, 12, 18, 23)), catalog()), { lang: 'en' });
    expect(rowMeta('glutes')).toMatch(/ · last day of access$/);
  });

  it('К7: английский кабинет, 1 и 7 дней', async () => {
    today(2026, 12, 18);
    await boot(FakeServer.with(owner(at(2026, 12, 19)), catalog()), { lang: 'en' });
    expect(text($('.cab-continue .cab-days-left'))).toBe('1 day left');
    await boot(FakeServer.with(listOwner(at(2026, 12, 19)), catalog()), { lang: 'en' });
    expect(rowMeta('glutes')).toMatch(/ · 1 day left$/);

    today(2026, 12, 18);
    await boot(FakeServer.with(owner(at(2026, 12, 25)), catalog()), { lang: 'en' });
    expect(text($('.cab-continue .cab-days-left'))).toBe('7 days left');
    expect(text($('.cab-continue-until'))).toBe('Access until 25 December');

    await go('#/c/glutes');
    expect(text($('.cab-access'))).toBe('Access until 25 December');
    expect(text($('.cab-head .cab-days-left'))).toBe('7 days left');

    await boot(FakeServer.with(listOwner(at(2026, 12, 25)), catalog()), { lang: 'en' });
    expect(rowMeta('glutes')).toMatch(/ · 7 days left$/);
    expect(rowMeta('glutes')).not.toContain('access until');
  });

  it('К8: срок прошёл, программа как раньше, строки нет', async () => {
    today(2026, 12, 18);
    const ended = at(2026, 12, 17);
    await boot(FakeServer.with(me({ expired: [{ scope: 'glutes', expiresAt: ended }] }), catalog()));

    expect($('.cab-days-left')).toBeNull();
    expect(rowMeta('glutes')).toBe('Доступ закончился 17 декабря');

    await go('#/c/glutes');
    expect($('.cab-days-left')).toBeNull();
  });

  it('К9: бессрочное право, бесплатная программа и набор «Все программы» без срока', async () => {
    today(2026, 12, 18);
    await boot(FakeServer.with(owner(null), catalog()));
    expect($('.cab-days-left')).toBeNull();
    await boot(FakeServer.with(listOwner(null), catalog()));
    expect($('.cab-days-left')).toBeNull();
    expect(rowMeta('glutes')).not.toMatch(/осталось|остался|последний/);
    await go('#/c/glutes');
    expect($('.cab-days-left')).toBeNull();
    await go('#/c/free');
    expect($('.cab-days-left')).toBeNull();

    // Срочное право на программу, но открыт и бессрочный набор: срока нет
    today(2026, 12, 18);
    await boot(FakeServer.with(me({ entitlements: [owns('glutes', at(2026, 12, 20)), owns('all', null)] }), catalog()));
    expect($('.cab-days-left')).toBeNull();
    expect(rowMeta('glutes')).not.toMatch(/осталось|остался|последний/);
    await go('#/c/glutes');
    expect($('.cab-days-left')).toBeNull();
  });

  it('К10: граница суток считается по дате, а не по 24 часам', async () => {
    today(2026, 12, 18, 23);
    await boot(FakeServer.with(owner(at(2026, 12, 25, 1)), catalog()));
    expect(text($('.cab-continue .cab-days-left'))).toBe('Осталось 7 дней');

    today(2026, 12, 18, 1);
    await boot(FakeServer.with(owner(at(2026, 12, 26, 23)), catalog()));
    expect($('.cab-days-left')).toBeNull();
    await boot(FakeServer.with(listOwner(at(2026, 12, 26, 23)), catalog()));
    expect($('.cab-days-left')).toBeNull();
    expect(rowMeta('glutes')).toMatch(/ · доступ до 26 декабря$/);
  });
});
