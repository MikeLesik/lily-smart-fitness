import { recipePage } from '../../server/pages/handlers';

/** /recipes/<slug>/: рецепт Лили (HTML с сервера из content/recipes.json). */
export const onRequest = recipePage('ru');
