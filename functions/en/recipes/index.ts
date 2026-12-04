import { recipesIndex } from '../../../server/pages/handlers';

/** /en/recipes/: Lily's free recipes (server-rendered from content/recipes.json). */
export const onRequest = recipesIndex('en');
