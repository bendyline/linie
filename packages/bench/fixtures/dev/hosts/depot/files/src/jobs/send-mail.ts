import { send } from '../mail/mailer.js';
import { invoiceMail, orderUpdateMail } from '../mail/templates.js';
import type { Payloads } from './queue.js';

/**
 * Sends one mail that a request left for later. The job names a template and gives the words to put
 * in it. It never holds a link that lets someone in: those mails are sent at once and not kept.
 */
export async function sendMail(job: Payloads['send-mail']): Promise<void> {
  const { template, to, data } = job;
  const field = (name: string) => data[name] ?? '';

  if (template === 'order-update') {
    await send(
      orderUpdateMail({
        to,
        company: field('company'),
        customer: field('customer'),
        reference: field('reference'),
        title: field('title'),
        status: field('status'),
      }),
    );
    return;
  }
  if (template === 'invoice') {
    await send(
      invoiceMail({
        to,
        company: field('company'),
        customer: field('customer'),
        number: field('number'),
        amount: field('amount'),
        payLink: field('payLink'),
      }),
    );
    return;
  }
  throw new Error(`There is no mail template ${template.slice(0, 40)}`);
}
