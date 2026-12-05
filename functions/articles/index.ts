import { articlesIndex } from '../../server/pages/handlers';

/** /articles/: статьи Лили (HTML с сервера из content/articles.json), только по-русски. */
export const onRequest = articlesIndex();
