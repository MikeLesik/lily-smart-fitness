import { unsubscribePage } from '../../../server/pages/unsubscribe';

/** /en/unsubscribe/?u=…&t=…: unsubscribe from the email chains (link in the email footer). GET only shows the button. */
export const onRequest = unsubscribePage('en');
