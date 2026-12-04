import { recipePage } from '../../../server/pages/handlers';

/** /en/recipes/<slug>/: one of Lily's recipes (server-rendered from content/recipes.json). */
export const onRequest = recipePage('en');
