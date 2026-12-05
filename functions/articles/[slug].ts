import { articlePage } from '../../server/pages/handlers';

/** /articles/<slug>/: статья Лили (HTML с сервера из content/articles.json). */
export const onRequest = articlePage();
