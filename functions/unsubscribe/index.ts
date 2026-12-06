import { unsubscribePage } from '../../server/pages/unsubscribe';

/** /unsubscribe/?u=…&t=…: отписка от писем-цепочек (ссылка из подвала письма). По GET только кнопка, базу меняет POST /api/unsubscribe. */
export const onRequest = unsubscribePage('ru');
