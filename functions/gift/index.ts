import { giftPage } from '../../server/pages/handlers';

/** /gift/: подарить программу (сертификат с кодом) и ввести код подарка. */
export const onRequest = giftPage('ru');
