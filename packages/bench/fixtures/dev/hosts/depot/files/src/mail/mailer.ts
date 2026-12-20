import { config } from '../config/index.js';
import { post } from '../http/client.js';
import { log } from '../util/log.js';

export interface Message {
  to: string;
  subject: string;
  text: string;
  html: string;
}

const ADDRESS = /^[^\s@<>,;:"']{1,64}@[^\s@<>,;:"']{1,255}$/;
const MAX_SUBJECT = 150;

/** A subject is one line, whatever it was made from. */
function oneLine(text: string): string {
  return text.replace(/[\r\n\t]+/g, ' ').trim().slice(0, MAX_SUBJECT);
}

/**
 * Hands one mail to the mail service, which takes it as JSON. Throws if the service does not take
 * it, so that whoever sent it can try again.
 */
export async function send(message: Message): Promise<void> {
  if (!ADDRESS.test(message.to)) throw new Error('Not an address that mail can go to');
  const reply = await post(
    config.mail.apiUrl,
    JSON.stringify({
      from: config.mail.from,
      to: [message.to],
      subject: oneLine(message.subject),
      text: message.text,
      html: message.html,
    }),
    { headers: { authorization: `Bearer ${config.mail.apiKey}` }, timeoutMs: 8000 },
  );
  if (!reply.ok) throw new Error(`The mail service answered ${reply.status}`);
  log.info('mail sent', { subject: oneLine(message.subject) });
}
