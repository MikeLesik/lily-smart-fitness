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
      expect(cards).toHaveLength(8);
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
