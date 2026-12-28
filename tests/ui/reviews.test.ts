// Отзывы на странице программы (server/pages/reviews.ts) взяты с главной: тексты, имена и фото обязаны совпадать
// с карточками главной на обоих языках. Отзывы настоящие, править их можно только там и там одновременно.
import { describe, expect, it } from 'vitest';
import type { Element as HappyElement } from 'happy-dom';
import { PROGRAM_REVIEWS } from '../../server/pages/reviews';
import { $, doc, read, setup, win } from './harness';

setup();

/** Текст без тегов и сущностей: так его видит читательница. */
function plain(html: string): string {
  return html
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&laquo;/g, '«')
    .replace(/&raquo;/g, '»')
    .replace(/\s+/g, ' ')
    .trim();
}

function homeCards(path: string) {
  const html = read(path);
  return [...html.matchAll(/<article class="testimonial-card">([\s\S]*?)<\/article>/g)].map((m) => ({
    photo: m[1].match(/reviews\/(\d+)\.jpg\?v=(\d+)/)!,
    alt: plain(m[1].match(/<img[^>]*alt="([^"]*)"/)![1]),
    text: plain(m[1].match(/<p class="testimonial-text"[^>]*>([\s\S]*?)<\/p>/)![1]),
    // у одной карточки главной имени нет
    author: plain(m[1].match(/<p class="testimonial-author">([\s\S]*?)<\/p>/)?.[1] ?? ''),
  }));
}

describe('отзывы страницы программы совпадают с главной', () => {
  const norm = (s: string) => s.replace(/ /g, ' ');

  it('три отзыва, у каждого есть своя карточка на главной RU и EN с тем же текстом, именем и фото', () => {
    expect(PROGRAM_REVIEWS).toHaveLength(3);
    for (const [lang, path] of [['ru', 'src/index.html'], ['en', 'src/en/index.html']] as const) {
      const cards = homeCards(path);
      expect(cards).toHaveLength(10);
      for (const r of PROGRAM_REVIEWS) {
        const card = cards.find((c) => c.photo[1] === r.photo);
        expect(card, `${lang} ${r.photo}`).toBeDefined();
        expect(Number(card!.photo[2])).toBe(r.photoVersion);
        expect(norm(r.text[lang] as string)).toBe(norm(card!.text));
        expect(norm(r.author[lang] as string)).toBe(norm(card!.author));
        expect(norm(r.alt[lang] as string)).toBe(norm(card!.alt));
      }
    }
  });

  // 28.12.2026, Михаил: «как первый отзыв вставить Лилю - Лиля, автор проекта» (фото до и после), затем
  // «набор мышечной массы по собственной методике» и «структура у этой такая как и у остальных»: фото, текст, имя.
  it('первой на главной RU и EN стоит Лиля: фото 10, текст о своей методике и подпись «Лиля, автор проекта», устроена как остальные карточки', () => {
    const ru = homeCards('src/index.html');
    const en = homeCards('src/en/index.html');
    for (const cards of [ru, en]) expect(cards[0].photo[1]).toBe('10');
    expect(ru[0].text).toBe('Это мой собственный результат: мышечную массу я набирала по своей методике.');
    expect(en[0].text).toBe('This is my own result: I built the muscle with my own method.');
    expect(ru[0].author).toBe('Лиля, автор проекта');
    expect(en[0].author).toBe('Lily, founder of the project');
    expect(ru[0].alt).toBe('Лиля: до и после');
    expect(en[0].alt).toBe('Lily: before and after');
    // Те же части и в том же порядке, что у карточки с именем (Карина, фото 01): фото, текст, кнопка, имя
    const parts = (html: string) => [...html.matchAll(/<(picture|p|button)[^>]* class="(testimonial-[a-z]+)"/g)].map((m) => m[2]);
    for (const path of ['src/index.html', 'src/en/index.html']) {
      const all = [...read(path).matchAll(/<article class="testimonial-card">([\s\S]*?)<\/article>/g)].map((m) => m[1]);
      const named = all.find((c) => c.includes('reviews/01.jpg'))!;
      expect(parts(all[0])).toEqual(parts(named));
      expect(parts(all[0])).toEqual(['testimonial-photo', 'testimonial-text', 'testimonial-more', 'testimonial-author']);
      expect(all[0]).toContain('<p class="testimonial-text" id="review-10">');
      expect(all[0]).toContain('aria-controls="review-10"');
      expect(all[0]).toContain('width="720" height="576"');
    }
    for (const name of ['10.jpg', '10.webp']) expect(read(`src/assets/images/reviews/${name}`).length).toBeGreaterThan(1000);
  });

  // 25.12.2026, Михаил: «Добавить как первый отзыв и фото до/после». Имени клиентки он не дал, на карточке его нет.
  // С 28.12.2026 он второй: первой стоит Лиля.
  it('вторым на главной RU и EN стоит отзыв о диастазе с фото 09, без имени; порядок карточек на двух языках один', () => {
    const ru = homeCards('src/index.html');
    const en = homeCards('src/en/index.html');
    expect(ru.map((c) => c.photo[1])).toEqual(en.map((c) => c.photo[1]));
    for (const cards of [ru, en]) {
      expect(cards[1].photo[1]).toBe('09');
      expect(cards[1].author).toBe('');
    }
    expect(ru[1].text).toContain('диастаз в 2,5 см нужно только оперировать');
    expect(ru[1].text).toContain('Спустя 4 месяца диастаз стал 0,8 см');
    expect(en[1].text).toContain('2.5 cm');
    expect(en[1].text).toContain('0.8 cm');
    for (const name of ['09.jpg', '09.webp']) expect(read(`src/assets/images/reviews/${name}`).length).toBeGreaterThan(1000);
  });
});

describe('js/more.js: кнопка «Читать полностью»', () => {
  it('раскрывает и сворачивает текст, меняет подпись и aria-expanded', () => {
    doc.body.innerHTML =
      '<p class="testimonial-text is-clamped" id="prg-review-1">Длинный отзыв</p>' +
      '<button type="button" class="testimonial-more" aria-controls="prg-review-1" aria-expanded="false" data-more="Читать полностью" data-less="Свернуть">Читать полностью</button>';
    new Function(read('src/js/more.js'))();
    const more = $('.testimonial-more') as HappyElement;
    const text = $('#prg-review-1') as HappyElement;
    // В happy-dom нет вёрстки: текст считается коротким, кнопка прячется. Показываем её, как сделал бы браузер.
    (more as unknown as { hidden: boolean }).hidden = false;
    text.classList.add('is-clamped');

    more.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
    expect(more.getAttribute('aria-expanded')).toBe('true');
    expect(text.classList.contains('is-clamped')).toBe(false);
    expect(more.textContent).toBe('Свернуть');

    more.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
    expect(more.getAttribute('aria-expanded')).toBe('false');
    expect(text.classList.contains('is-clamped')).toBe(true);
    expect(more.textContent).toBe('Читать полностью');
  });
});
