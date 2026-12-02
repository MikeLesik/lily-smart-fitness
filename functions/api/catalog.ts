import type { Env } from '../../server/env';
import { json } from '../../server/http';
import { publicCatalog } from '../../server/catalog';
import { walletConfig } from '../../server/stripe';

/**
 * Публичный каталог: категории, видео (без UID в хостинге), цены, наборы.
 * wallet: публичный ключ Stripe для кнопок Apple Pay и Google Pay в окне покупки (js/buy.js берёт каталог по нажатию «Купить»);
 * null = кошельки выключены, оплата только через страницу Stripe.
 */
export const onRequestGet: PagesFunction<Env> = async ({ env }) => json({ ...publicCatalog(), wallet: walletConfig(env) });
