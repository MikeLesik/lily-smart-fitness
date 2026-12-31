// Карточки программ на главной на компьютере (с 26.12.2026, Михаил: «Пять в ряд»). Обложки сняты вертикально (4:5),
// а карточка показывала из них горизонтальное окно 4:3: терялось 40% кадра, у «Круглых ягодиц» не было видно ягодиц.
// Теперь окно обложки той же пропорции, что файл, а от 1200 px (там контейнер достигает полной ширины),
// когда программ пять и больше, карточки стоят по пять в ряд: весь список и кнопка «Купить» в одном экране.
// Телефон (с 27.12.2026, Михаил: «Сделай квадрат»): обложка в ленте квадратная. До этого окно было 16:10
// (уже 375 px 2:1), чтобы блок помещался в один экран, и у «Круглых ягодиц» были видны только голова и грудь.
// Блок программ на телефоне теперь выше одного экрана (753 px на 390, 733 на 360): это решение Михаила.
// С 31.12.2026 (Михаил о новой обложке «Живота после родов»: «не видно на телефоне фото нормально. Делай фото длиннее»):
// обложка в ленте телефона показывается целиком, 4:5, как на компьютере. Блок программ 812 px на 390 и 790 на 360.
import { describe, expect, it } from 'vitest';
import { read } from './harness';

const css = read('src/css/workouts.css');

/** Содержимое блока @media с этим условием, вместе с вложенными правилами. */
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

/** Объявления правила с этим селектором внутри куска стилей. */
function rule(block: string, selector: string): string {
  const at = block.indexOf(`${selector} {`);
  if (at < 0) return '';
  const open = block.indexOf('{', at);
  return block.slice(open + 1, block.indexOf('}', open));
}

const ratio = (decls: string) => {
  const m = decls.match(/aspect-ratio:\s*(\d+)\s*\/\s*(\d+)/);
  return m ? Number(m[1]) / Number(m[2]) : NaN;
};

const FIVE = '.programs-list:has(> .program-card:nth-child(5))';

describe('карточки программ на главной: компьютер', () => {
  const desktop = media('(min-width: 1024px)');
  const wide = media('(min-width: 1200px)');

  it('окно обложки той же пропорции, что файл обложки: кадр не обрезается', () => {
    const img = read('src/js/main.js').match(/class="program-card-cover">[\s\S]*?width="(\d+)" height="(\d+)"/);
    expect(img).toBeTruthy();
    expect(ratio(rule(desktop, '.program-card-cover'))).toBeCloseTo(Number(img![1]) / Number(img![2]), 5);
  });

  it('от 1200 px пять карточек в ряд, только когда программ пять и больше', () => {
    expect(rule(wide, FIVE)).toMatch(/grid-template-columns:\s*repeat\(5, minmax\(0, 1fr\)\)/);
    // без условия :has три программы заняли бы три пятых ширины
    expect(wide).not.toMatch(/(^|\})\s*\.programs-list\s*\{/);
  });

  it('в узкой карточке цена и кнопка стоят друг под другом, «Купить» и «Скоро» на всю ширину', () => {
    expect(rule(wide, `${FIVE} .program-card-footer`)).toMatch(/flex-wrap:\s*wrap/);
    expect(rule(wide, `${FIVE} .program-card-buy`)).toMatch(/flex:\s*1 1 100%/);
    expect(rule(wide, `${FIVE} .program-card-soon`)).toMatch(/flex:\s*1 1 100%/);
  });
});

describe('карточки программ на главной: телефон и планшет', () => {
  it('обложка в ленте целиком, в пропорции файла обложки: кадр не обрезается', () => {
    const img = read('src/js/main.js').match(/class="program-card-cover">[\s\S]*?width="(\d+)" height="(\d+)"/);
    expect(img).toBeTruthy();
    expect(ratio(rule(css, '.program-card-cover'))).toBeCloseTo(Number(img![1]) / Number(img![2]), 5);
  });

  it('кадр не сдвинут: окно и файл одной пропорции, смещение не нужно', () => {
    expect(rule(css, '.program-card-cover img')).not.toMatch(/object-position/);
  });

  it('на телефоне уже 375 px обложка такая же: своего окна у него нет', () => {
    expect(rule(media('(max-width: 374px)'), '.program-card-cover')).toBe('');
  });
});

describe('главная RU и EN подключают один и тот же workouts.css', () => {
  it('версия в ссылке одна', () => {
    const version = (page: string) => read(page).match(/workouts\.css\?v=(\d+)/)?.[1];
    expect(version('src/index.html')).toBeDefined();
    expect(version('src/en/index.html')).toBe(version('src/index.html'));
  });
});
