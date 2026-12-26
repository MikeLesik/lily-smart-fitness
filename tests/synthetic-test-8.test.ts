// Меры после пятого прогона ролей (26.12.2026, Михаил: «Делай» на окно покупки, страницу неудачной оплаты и письмо
// о тренировке). Что уходит в письмах цепочки, проверяет tests/email-chains.test.ts и tests/checkout-reminders.test.ts;
// окно покупки: tests/ui/buy.test.ts. Здесь тексты, каталог и страницы.
import { describe, expect, it } from 'vitest';
import realCatalog from '../content/catalog.json';
import emails from '../content/emails.json';
import { SITE_FACTS } from '../server/chat-facts';
import { LETTERS } from '../server/email-chains';
import cancelRu from '../src/checkout/cancel/index.html?raw';
import cancelEn from '../src/en/checkout/cancel/index.html?raw';
import adminJs from '../src/js/admin.js?raw';

type Texts = Record<string, Record<'ru' | 'en', { subject: string; paragraphs: string[]; button: { text: string; href: string } }>>;
const texts = emails as unknown as Texts;
const all = (k: string, l: 'ru' | 'en') => texts[k][l].paragraphs.join('\n');

describe('бесплатная тренировка в каталоге: подсказки для письма о ней', () => {
  const free = realCatalog.categories.find((c) => c.free)!;
  const glutes = realCatalog.categories.find((c) => c.slug === 'glutes')! as unknown as { freeWorkout: { video: string } };
  const workout = free.videos.find((v) => v.id === glutes.freeWorkout.video)! as unknown as {
    tips?: Record<'ru' | 'en', string[]>;
    inProgram?: Record<'ru' | 'en', string>;
  };

  it('у бесплатной тренировки программы есть подсказки на двух языках, поровну', () => {
    expect(workout.tips!.ru.length).toBeGreaterThanOrEqual(2);
    expect(workout.tips!.en.length).toBe(workout.tips!.ru.length);
    for (const t of [...workout.tips!.ru, ...workout.tips!.en]) expect(t.trim().length).toBeGreaterThan(20);
  });

  it('подсказки о том, что Лиля говорит в этом видео: точки опоры стопы и возврат через стопу', () => {
    const ru = workout.tips!.ru.join(' ');
    expect(ru).toContain('четыре точки опоры');
    expect(ru).toContain('дави в стопу');
    // без длинных тире и без рекомендаций по частоте: их Лиля в видео не даёт
    expect(ru).not.toMatch(/—|каждый день|раз в неделю/);
  });

  it('строка о том, где это упражнение в программе, есть на двух языках', () => {
    expect(workout.inProgram!.ru).toContain('перв');
    expect(workout.inProgram!.en).toMatch(/first workout/i);
  });
});

describe('письма о начатой оплате: ответить письмом, деньги не списаны, сразу к оплате', () => {
  it('первое письмо говорит, что деньги не списаны и что на письмо можно ответить', () => {
    expect(all('checkout-1', 'ru')).toContain('Деньги не списаны.');
    expect(all('checkout-1', 'ru')).toContain('просто ответь на это письмо или напиши мне в Telegram');
    expect(all('checkout-1', 'en')).toContain('Nothing was charged.');
    expect(all('checkout-1', 'en')).toContain('just reply to this email or message me on Telegram');
  });

  it('второе письмо зовёт ответить письмом, перевод не только для России', () => {
    expect(all('checkout-2', 'ru')).toContain('ответь на это письмо или напиши Лиле в Telegram: она подскажет, как оплатить переводом, и откроет доступ');
    expect(all('checkout-2', 'ru')).not.toContain('Не получается или платишь из России');
    expect(all('checkout-2', 'en')).toContain('reply to this email or message Lily on Telegram');
  });

  it('кнопка обоих писем открывает окно оплаты этой программы (?pay=), а не просто страницу', () => {
    for (const k of ['checkout-1', 'checkout-2']) {
      expect(texts[k].ru.button.href).toBe('/programs/{slug}/?pay={slug}#buy');
      expect(texts[k].en.button.href).toBe('/en/programs/{slug}/?pay={slug}#buy');
    }
    expect(texts['checkout-2'].ru.button.text).toBe('Вернуться к оплате');
    expect(texts['checkout-2'].en.button.text).toBe('Back to payment');
  });
});

describe('страница «Оплата не завершена»: другой способ оплатить и почта', () => {
  it('русская: Telegram или почта, Лиля подскажет, как оплатить переводом', () => {
    expect(cancelRu).toContain('href="mailto:hello@lily.coach"');
    expect(cancelRu).toContain('она подскажет, как оплатить переводом, и откроет доступ');
  });

  it('английская: то же', () => {
    expect(cancelEn).toContain('href="mailto:hello@lily.coach"');
    expect(cancelEn).toContain('she will suggest another way to pay and open your access');
  });
});

describe('помощник: карта не проходит', () => {
  it('знает порядок: другая карта или кошелёк, потом Лиля и перевод; не только для России', () => {
    expect(SITE_FACTS).toContain('- Карта не проходит (любая страна): сначала другая карта, Apple Pay или Google Pay.');
    expect(SITE_FACTS).toContain('она подскажет, как оплатить переводом, и откроет доступ вручную');
    expect(SITE_FACTS).toContain('PayPal среди способов оплаты на сайте не указан');
  });
});

describe('админка: у каждого письма цепочки есть строка «когда уходит»', () => {
  it('в MAIL_WHEN названы все письма, дни как в расписании', () => {
    for (const k of LETTERS) expect(adminJs, k).toContain(`'${k}': '`);
    expect(adminJs).toContain("'lead-workout-tips': 'на 3-й день после бесплатной тренировки, вместо рецепта'");
    expect(adminJs).toContain("'lead-3': 'на 5-й день после заявки'");
    expect(adminJs).toContain("'lead-2-workout': 'на 7-й день после тренировки'");
  });
});
