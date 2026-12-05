import { llmsText } from '../server/llms';

/** /llms.txt: справка о сайте для ИИ-помощников, собирается из каталога и рецептов (server/llms.ts). */
export const onRequestGet: PagesFunction = async () =>
  new Response(llmsText(), { headers: { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'public, max-age=3600' } });
