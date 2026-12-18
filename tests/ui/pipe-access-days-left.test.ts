// Ревью задачи access-days-left: проверки по критериям приёмки SPEC.md, написаны независимо от тестов разработчика.
// Все даты задаются в местном времени машины (new Date(год, месяц, день, час)), поэтому «сегодня» и «дата конца»
// совпадают с тем, что видит зрительница в своём часовом поясе, и проверки не зависят от пояса машины.
import { describe, expect, it, vi } from 'vitest';
import { $, $$, boot, FakeServer, go, setup, text } from './harness';
import { catalog, me, owns } from './fixtures';

setup();

/** Секунды Unix для местного времени; месяц с единицы. */
function sec(y: number, m: number, d: number, h = 12, min = 0): number {
  return Math.floor(new Date(y, m - 1, d, h, min).getTime() / 1000);
}

function now(y: number, m: number, d: number, h = 10, min = 0): void {
  vi.setSystemTime(new Date(y, m - 1, d, h, min));
}

function meta(slug: string): string {
  const row = $$('a.cab-row').find((a) => a.getAttribute('href') === '#/c/' + slug);
  return text(row?.querySelector('.cab-row-meta'));
}

/** Только glutes: она на карточке «Продолжить». */
function onCard(expiresAt: unknown) {
  return me({ entitlements: [{ scope: 'glutes', source: 'stripe', expiresAt: expiresAt as number | null }] });
}

/** postpartum бессрочно (она на карточке), glutes строкой в списке «Мои программы». */
function inList(expiresAt: unknown) {
  return me({ entitlements: [owns('postpartum'), { scope: 'glutes', source: 'stripe', expiresAt: expiresAt as number | null }] });
}

describe('pipe-access-days-left', () => {
  it('К1: за 10 календарных дней строки нет ни в одном месте (RU и EN), «Доступ до» на месте', async () => {
    now(2026, 12, 18, 9);
    const until = sec(2026, 12, 28, 20);
    await boot(FakeServer.with(onCard(until), catalog()));
    expect($('.cab-days-left')).toBeNull();
    expect(text($('.cab-continue'))).not.toMatch(/[Оо]стал|[Пп]оследний день/);
    expect(text($('.cab-continue-until'))).toBe('Доступ до 28 декабря');
    await go('#/c/glutes');
    expect($('.cab-days-left')).toBeNull();
    expect(text($('.cab-access'))).toBe('Доступ до 28 декабря');

    await boot(FakeServer.with(inList(until), catalog()));
    expect($('.cab-days-left')).toBeNull();
    expect(meta('glutes')).toMatch(/ · доступ до 28 декабря$/);

    await boot(FakeServer.with(inList(until), catalog()), { lang: 'en' });
    expect($('.cab-days-left')).toBeNull();
    expect(meta('glutes')).not.toMatch(/left|last day/i);
  });

  it('К2: карточка «Продолжить» при 7 днях: «Осталось 7 дней» под «Доступ до 25 декабря»', async () => {
    now(2026, 12, 18);
    await boot(FakeServer.with(onCard(sec(2026, 12, 25, 12)), catalog()));
    const card = $('.cab-continue');
    expect(text(card?.querySelector('.cab-continue-until'))).toBe('Доступ до 25 декабря');
    expect(text(card?.querySelector('.cab-days-left'))).toBe('Осталось 7 дней');
    // Новая строка идёт после «Доступ до …» и с тем же классом cab-meta
    const until = card?.querySelector('.cab-continue-until');
    const left = card?.querySelector('.cab-days-left');
    expect(left?.classList.contains('cab-meta')).toBe(true);
    expect(until && left ? until.compareDocumentPosition(left) & 4 : 0).toBeTruthy();
    // На первом экране строка одна
    expect($$('.cab-days-left')).toHaveLength(1);
  });

  it('К3: шапка экрана программы #/c/glutes при 7 днях', async () => {
    now(2026, 12, 18);
    await boot(FakeServer.with(onCard(sec(2026, 12, 25, 12)), catalog()), { hash: '#/c/glutes' });
    expect(text($('.cab-access'))).toBe('Доступ до 25 декабря');
    const left = $('.cab-days-left');
    expect(text(left)).toBe('Осталось 7 дней');
    expect(left?.tagName).toBe('P');
    expect(left?.classList.contains('cab-meta')).toBe(true);
    expect($('.cab-access')?.nextElementSibling).toBe(left);
  });

  it('К4: строка в списке «Мои программы» при 7 днях', async () => {
    now(2026, 12, 18);
    await boot(FakeServer.with(inList(sec(2026, 12, 25, 12)), catalog()));
    expect(meta('glutes')).toMatch(/ · осталось 7 дней$/);
    expect(meta('glutes')).not.toMatch(/доступ до/i);
    // Бессрочная программа на карточке без строки
    expect($('.cab-continue .cab-days-left')).toBeNull();
  });

  it('К5: склонение RU на карточке, в шапке и в списке', async () => {
    const forms: Record<number, string> = {
      1: 'Остался 1 день', 2: 'Осталось 2 дня', 3: 'Осталось 3 дня', 4: 'Осталось 4 дня',
      5: 'Осталось 5 дней', 6: 'Осталось 6 дней', 7: 'Осталось 7 дней',
    };
    for (let n = 1; n <= 7; n++) {
      now(2026, 12, 18, 15);
      const until = sec(2026, 12, 18 + n, 8);
      await boot(FakeServer.with(onCard(until), catalog()));
      expect(text($('.cab-continue .cab-days-left'))).toBe(forms[n]);
      await go('#/c/glutes');
      expect(text($('.cab-days-left'))).toBe(forms[n]);
      await boot(FakeServer.with(inList(until), catalog()));
      expect(meta('glutes').endsWith(' · ' + forms[n][0].toLowerCase() + forms[n].slice(1))).toBe(true);
    }
  });

  it('К6: последний день: RU и EN, полная и короткая форма', async () => {
    now(2026, 12, 18, 10);
    const until = sec(2026, 12, 18, 23);
    await boot(FakeServer.with(onCard(until), catalog()));
    expect(text($('.cab-continue .cab-days-left'))).toBe('Последний день доступа');
    await go('#/c/glutes');
    expect(text($('.cab-days-left'))).toBe('Последний день доступа');
    await boot(FakeServer.with(inList(until), catalog()));
    expect(meta('glutes')).toMatch(/ · последний день доступа$/);

    await boot(FakeServer.with(onCard(until), catalog()), { lang: 'en' });
    expect(text($('.cab-continue .cab-days-left'))).toBe('Last day of access');
    await go('#/c/glutes');
    expect(text($('.cab-days-left'))).toBe('Last day of access');
    await boot(FakeServer.with(inList(until), catalog()), { lang: 'en' });
    expect(meta('glutes')).toMatch(/ · last day of access$/);
  });

  it('К6: за минуту до конца ещё «Последний день», в момент конца строки нет', async () => {
    now(2026, 12, 18, 22, 59);
    const until = sec(2026, 12, 18, 23);
    await boot(FakeServer.with(onCard(until), catalog()));
    expect(text($('.cab-continue .cab-days-left'))).toBe('Последний день доступа');

    // Сервер ещё отдаёт право в entitlements, а время уже вышло: строки быть не должно
    now(2026, 12, 18, 23, 0);
    await boot(FakeServer.with(onCard(until), catalog()));
    expect($('.cab-days-left')).toBeNull();
  });

  it('К7: EN кабинет, 1 и 7 дней, «Access until» на месте', async () => {
    now(2026, 12, 18);
    await boot(FakeServer.with(onCard(sec(2026, 12, 19, 18)), catalog()), { lang: 'en' });
    expect(text($('.cab-continue .cab-days-left'))).toBe('1 day left');
    await go('#/c/glutes');
    expect(text($('.cab-days-left'))).toBe('1 day left');

    await boot(FakeServer.with(onCard(sec(2026, 12, 25, 12)), catalog()), { lang: 'en' });
    expect(text($('.cab-continue .cab-days-left'))).toBe('7 days left');
    expect(text($('.cab-continue-until'))).toMatch(/^Access until 25 December/);
    await go('#/c/glutes');
    expect(text($('.cab-access'))).toMatch(/^Access until 25 December/);
    expect(text($('.cab-days-left'))).toBe('7 days left');

    await boot(FakeServer.with(inList(sec(2026, 12, 25, 12)), catalog()), { lang: 'en' });
    expect(meta('glutes')).toMatch(/ · 7 days left$/);
    expect(meta('glutes')).not.toMatch(/access until/i);
    await boot(FakeServer.with(inList(sec(2026, 12, 19, 12)), catalog()), { lang: 'en' });
    expect(meta('glutes')).toMatch(/ · 1 day left$/);
  });

  it('К8: срок прошёл: «Доступ закончился» и «Купить снова», строки нет', async () => {
    now(2026, 12, 18);
    const ended = sec(2026, 12, 16, 20);
    const server = () => FakeServer.with(me({ expired: [{ scope: 'glutes', expiresAt: ended }] }), catalog());
    await boot(server());
    expect($('.cab-days-left')).toBeNull();
    expect(meta('glutes')).toMatch(/^Доступ закончился 16 декабря/);
    await boot(server(), { hash: '#/c/glutes' });
    expect($('.cab-days-left')).toBeNull();
    expect(text($('.cab-actions [data-buy="glutes"]'))).toMatch(/^Купить снова/);
  });

  it('К9: бессрочно, бесплатная программа, набор all без срока: строки нет нигде', async () => {
    now(2026, 12, 18);
    await boot(FakeServer.with(onCard(null), catalog()));
    expect($('.cab-days-left')).toBeNull();
    await go('#/c/glutes');
    expect($('.cab-days-left')).toBeNull();
    await go('#/c/free');
    expect($('.cab-days-left')).toBeNull();

    // Гостевой кабинет без прав: карточка у бесплатной программы
    await boot(FakeServer.with(me(), catalog()));
    expect($('.cab-days-left')).toBeNull();

    // Набор all без срока перекрывает срочное право на программу
    const withAll = () => FakeServer.with(
      me({ entitlements: [owns('glutes', sec(2026, 12, 20)), owns('postpartum', sec(2026, 12, 21)), owns('all', null)] }),
      catalog(),
    );
    await boot(withAll());
    expect($('.cab-days-left')).toBeNull();
    expect(text($('.cab-rows'))).not.toMatch(/осталось|остался|последний день/);
    await boot(withAll(), { hash: '#/c/glutes' });
    expect($('.cab-days-left')).toBeNull();
  });

  it('Риск из SPEC: странный expiresAt не роняет список и не даёт строки', async () => {
    now(2026, 12, 18);
    for (const bad of ['soon', NaN, 0, -5, {}]) {
      await boot(FakeServer.with(inList(bad), catalog()));
      expect($('.cab-days-left')).toBeNull();
      expect($$('a.cab-row').some((a) => a.getAttribute('href') === '#/c/glutes')).toBe(true);
      expect(meta('glutes')).not.toMatch(/осталось|остался|последний день/);
    }
  });

  it('К10: граница суток по дате, а не по 24 часам', async () => {
    now(2026, 12, 18, 23);
    await boot(FakeServer.with(onCard(sec(2026, 12, 25, 1)), catalog()));
    expect(text($('.cab-continue .cab-days-left'))).toBe('Осталось 7 дней');
    expect(text($('.cab-continue-until'))).toBe('Доступ до 25 декабря');

    now(2026, 12, 18, 1);
    await boot(FakeServer.with(onCard(sec(2026, 12, 26, 23)), catalog()));
    expect($('.cab-days-left')).toBeNull();
    await boot(FakeServer.with(inList(sec(2026, 12, 26, 23)), catalog()));
    expect(meta('glutes')).toMatch(/ · доступ до 26 декабря$/);

    // Сегодня 23:59, конец завтра в 00:01: это 1 день, а не «последний»
    now(2026, 12, 18, 23, 59);
    await boot(FakeServer.with(onCard(sec(2026, 12, 19, 0, 1)), catalog()));
    expect(text($('.cab-continue .cab-days-left'))).toBe('Остался 1 день');
  });

  it('К10: переход на летнее время внутри окна не сбивает счёт', async () => {
    // В поясах с летним временем (Мадрид: 28 марта 2027) сутки перехода короче; в поясе без него проверка тоже верна
    now(2027, 3, 25, 12);
    await boot(FakeServer.with(onCard(sec(2027, 4, 1, 0, 30)), catalog()));
    expect(text($('.cab-continue .cab-days-left'))).toBe('Осталось 7 дней');
    now(2027, 10, 27, 12);
    await boot(FakeServer.with(onCard(sec(2027, 11, 3, 23, 30)), catalog()));
    expect(text($('.cab-continue .cab-days-left'))).toBe('Осталось 7 дней');
  });
});
