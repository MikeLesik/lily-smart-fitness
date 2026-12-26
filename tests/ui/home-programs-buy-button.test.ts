// Кнопка «Купить» в карточке программы на главной, телефон (26.12.2026, Михаил: «Поправь кнопку»).
// Пока у цены стоит срок («€69 €89», под ними «до 10 января», блок 91 px), цена, промежуток 12 px и кнопка с жёсткой
// шириной 120 px вместе занимали 223 px, а внутри карточки на телефоне 360 px всего 204 px (на 375 px: 214).
// Кнопка упиралась в правый край карточки. Теперь кнопка занимает 120 px, когда место есть, и сжимается до текста
// с полями, когда его нет, но не сильнее: у золотой кнопки стоит overflow: hidden, без своего min-width она
// сжималась бы наравне с ценой и текст вылезал бы на поля. Замеры в браузере: «Купить» 62 px, «Открыть» 72 px;
// на 360 px кнопке остаётся 101 px, значит поля не шире 14 px с каждой стороны. На телефоне уже 360 px
// «Открыть» рядом с ценой со сроком не помещается: там кнопка уходит под цену.
import { describe, expect, it } from 'vitest';
import { read } from './harness';

const css = read('src/css/workouts.css');

/** Объявления правила с этим селектором внутри куска стилей. */
function rule(block: string, selector: string): string {
  const at = block.indexOf(`${selector} {`);
  if (at < 0) return '';
  const open = block.indexOf('{', at);
  return block.slice(open + 1, block.indexOf('}', open));
}

/** Содержимое блока @media с этим условием. */
function media(query: string): string {
  const head = `@media ${query} {`;
  const start = css.indexOf(head);
  if (start < 0) return '';
  const open = start + head.length - 1;
  let depth = 0;
  for (let i = open; i < css.length; i++) {
    if (css[i] === '{') depth++;
    else if (css[i] === '}' && --depth === 0) return css.slice(open + 1, i);
  }
  return '';
}

describe('кнопка «Купить» в карточке программы на главной', () => {
  const buy = rule(css, '.program-card-buy');

  it('занимает 7.5rem, когда место есть, и сжимается, когда его нет', () => {
    expect(buy).toMatch(/flex:\s*0 1 7\.5rem/);
    expect(buy).not.toMatch(/min-width:\s*7\.5rem/);
    expect(buy).not.toMatch(/flex-shrink:\s*0/);
  });

  it('не сжимается сильнее своего текста с полями', () => {
    expect(buy).toMatch(/min-width:\s*min-content/);
  });

  // Цена со сроком это две строки, но её «ширина в одну строку» 175 px: без этого правила строка делила бы
  // нехватку места между ценой и кнопкой, и кнопка была бы уже 120 px даже там, где раньше помещалась (390 px).
  it('цена берёт остаток строки и сжимается первой: кнопка уже 7.5rem, только когда цена сжата до своего текста', () => {
    expect(rule(css, '.program-card-price')).toMatch(/flex:\s*1 1 0/);
  });

  it('поля по бокам не шире 14 px: «Открыть» помещается рядом с ценой со сроком на телефоне 360 px', () => {
    const m = buy.match(/padding-inline:\s*([\d.]+)rem/);
    expect(m).toBeTruthy();
    expect(Number(m![1]) * 16).toBeLessThanOrEqual(14);
  });

  it('на телефоне уже 360 px кнопка стоит под ценой, на всю ширину', () => {
    const tiny = media('(max-width: 359px)');
    expect(rule(tiny, '.program-card-footer')).toMatch(/flex-wrap:\s*wrap/);
    expect(rule(tiny, '.program-card-buy')).toMatch(/flex:\s*1 1 100%/);
  });

  // На 320 px «Скоро · сообщить о старте» рядом с ценой тоже не помещается и переносится: остаётся справа, как везде.
  it('на телефоне уже 360 px перенесённое «Скоро» стоит справа', () => {
    expect(rule(media('(max-width: 359px)'), '.program-card-soon')).toMatch(/margin-left:\s*auto/);
  });
});
