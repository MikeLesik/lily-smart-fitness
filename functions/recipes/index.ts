import { recipesIndex } from '../../server/pages/handlers';

/** /recipes/: бесплатные рецепты Лили (HTML с сервера из content/recipes.json). */
export const onRequest = recipesIndex('ru');
