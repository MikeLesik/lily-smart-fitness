import data from '../content/articles.json';

/**
 * Статьи Лили (с 05.12.2026, пункт «статьи-ответы» плана «чтобы ИИ советовали»): тексты Лили, собранные из её записей
 * в Telegram-канале и поправленные ею самой. Только по-русски: английской версии нет, адресов /en/articles/ нет.
 * Блоки: заголовок раздела (h2), абзац (p), список с точками (ul) и по порядку (ol); пункт списка = [начало жирным, текст].
 */

export type ArticleItem = [string, string];

export type ArticleBlock = { h2: string } | { p: string } | { ul: ArticleItem[] } | { ol: ArticleItem[] };

export interface Article {
  slug: string;
  /** День публикации, ГГГГ-ММ-ДД. */
  date: string;
  title: string;
  /** Для <meta name="description"> и карточки в списке. */
  description: string;
  /** Первый абзац: короткий ответ на вопрос из заголовка. */
  lead: string;
  /** Фото под первым абзацем: только реальные фото Лили. phone: уменьшенная копия для телефона; source: пост, откуда фото. */
  image?: { src: string; phone?: string; width: number; height: number; alt: string; caption: string; source?: string };
  blocks: ArticleBlock[];
}

/** Новые сверху. */
export const articles: Article[] = [...(data.articles as Article[])].sort((a, b) => b.date.localeCompare(a.date));

export function findArticle(slug: string): Article | undefined {
  return articles.find((a) => a.slug === slug);
}
