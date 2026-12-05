import { giftCertificatePage } from '../../../server/pages/handlers';

/** /gift/certificate/?t=…: сертификат подарка с кодом (ссылка из письма покупательнице и возврата из оплаты). */
export const onRequest = giftCertificatePage('ru');
