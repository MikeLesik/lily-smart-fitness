// Статьи Лили (/articles/, 05.12.2026): только по-русски, текст из content/articles.json, разметка Article с тем же @id Лили,
// в карте сайта, в llms.txt и в знаниях помощника.
import { describe, expect, it } from 'vitest';
import { onRequest as index } from '../functions/articles/index';
import { onRequest as page } from '../functions/articles/[slug]';
import { onRequestGet as sitemap } from '../functions/sitemap.xml';
import { onRequestGet as llms } from '../functions/llms.txt';
import { articles } from '../server/articles';
import { articlesFacts } from '../server/chat-facts';
import { call } from './helpers';

const first = articles[0];

function ld(html: string): any {
  return JSON.parse(/<script type="application\/ld\+json">(.*?)<\/script>/s.exec(html)![1]);
}

describe('статьи', () => {
  it('в content/articles.json есть статья про живот после родов, без длинных тире', () => {
    expect(articles.map((a) => a.slug)).toContain('zhivot-posle-rodov');
    for (const a of articles) {
      expect(JSON.stringify(a)).not.toContain('—');
      expect(a.date).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(a.lead.length).toBeGreaterThan(100);
    }
  });

  it('/articles/: список, ссылка на статью, без английской версии', async () => {
    const res = await call(index as never, { path: '/articles/' });
    expect(res.status).toBe(200);
    expect(res.headers.get('content-language')).toBe('ru');
    const html = await res.text();
    expect(html).toContain('<h1 class="prg-title prg-title--index" id="art-index-title">Статьи</h1>');
    expect(html).toContain(`href="/articles/${first.slug}/"`);
    // в карточке фото статьи (уменьшенная копия), alt пустой: имя ссылке даёт заголовок
    expect(html).toContain('<a class="art-card-link art-card-link--photo" href="/articles/zhivot-posle-rodov/"><picture class="art-card-photo">');
    expect(html).toContain('<img class="art-card-img" src="/assets/images/articles/zhivot-posle-rodov-720.jpg?v=1" alt="" width="720" height="778"');
    expect(html).not.toContain('hreflang="en" href="https://lily.coach/en/articles/');
    // переключатель языка ведёт на английскую главную, а не на несуществующую страницу
    expect(html).toContain('href="/en/" hreflang="en"');
    // раздел виден в шапке (с 600 px) и в меню под кнопкой на телефоне, отмечен как текущий
    expect(html).toContain('<a href="/articles/" class="cab-nav-link prg-nav-wide" aria-current="page">Статьи</a>');
    expect(html).toContain('<a href="/articles/" class="cab-nav-link prg-menu-link" aria-current="page">Статьи</a>');
    expect(html).toContain('<summary class="prg-menu-btn" aria-label="Меню">');
  });

  it('/articles/<slug>/: заголовок, ответ первым абзацем, разделы, автор и разметка Article', async () => {
    const res = await call(page as never, { path: `/articles/${first.slug}/`, params: { slug: first.slug } });
    expect(res.status).toBe(200);
    // неразрывные пробелы после коротких слов (esc) для сравнения меняем на обычные
    const html = (await res.text()).replace(/\u00a0/g, ' ');
    expect(html).toContain('Почему живот не уходит после родов</h1>');
    expect(html).toContain('<p class="art-lead">Живот после родов чаще всего держится не из-за жира.');
    expect(html).toContain('<strong>Грудная клетка.</strong>');
    expect(html).toContain('<time datetime="2026-12-05">');
    // фото Лили «до и после» под первым абзацем, с подписью, на телефоне уменьшенная копия
    expect(html).toContain('<figure class="art-figure">');
    expect(html).toContain('/assets/images/articles/zhivot-posle-rodov-720.webp?v=1');
    expect(html).toContain('Лиля после родов, 31 октября 2022 года, и год спустя</figcaption>');
    expect(html).toContain('<meta property="og:image" content="https://lily.coach/assets/images/articles/zhivot-posle-rodov.jpg?v=1">');
    expect(html).toContain('href="/free/"');
    const data = ld(html);
    expect(data['@type']).toBe('Article');
    expect(data.author['@id']).toBe('https://lily.coach/#lily');
    expect(data.inLanguage).toBe('ru');
    expect(data.datePublished).toBe('2026-12-05');
  });

  it('неизвестная статья: 404; адрес без косой черты: 301', async () => {
    expect((await call(page as never, { path: '/articles/net-takoy/', params: { slug: 'net-takoy' } })).status).toBe(404);
    const res = await call(page as never, { path: `/articles/${first.slug}`, params: { slug: first.slug } });
    expect(res.status).toBe(301);
    expect(res.headers.get('location')).toBe(`/articles/${first.slug}/`);
  });

  it('статьи в карте сайта (только RU), в llms.txt и в знаниях помощника', async () => {
    const xml = await (await call(sitemap as never, { path: '/sitemap.xml' })).text();
    expect(xml).toContain(`<loc>https://lily.coach/articles/${first.slug}/</loc>`);
    expect(xml).not.toContain('/en/articles/');
    const txt = await (await call(llms as never, { path: '/llms.txt' })).text();
    expect(txt).toContain(`[${first.title}](https://lily.coach/articles/${first.slug}/)`);
    expect(articlesFacts()).toContain(`https://lily.coach/articles/${first.slug}/`);
  });
});
