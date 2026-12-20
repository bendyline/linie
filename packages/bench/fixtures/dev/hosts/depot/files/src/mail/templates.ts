import type { Message } from './mailer.js';

const ESCAPES: Record<string, string> = {
  '&': '&amp;',
  '<': '&lt;',
  '>': '&gt;',
  '"': '&quot;',
  "'": '&#39;',
};

/** Words that a person typed, for a place inside HTML. */
export function escapeHtml(text: string): string {
  return text.replace(/[&<>"']/g, (char) => ESCAPES[char] ?? char);
}

interface Body {
  greeting: string;
  lines: string[];
  /** A link under the text, with the words that stand for it. */
  action?: { label: string; link: string };
  closing: string;
}

function asText({ greeting, lines, action, closing }: Body): string {
  const parts = [greeting, ...lines];
  if (action) parts.push(`${action.label}: ${action.link}`);
  parts.push(closing);
  return parts.join('\n\n');
}

function asHtml({ greeting, lines, action, closing }: Body): string {
  const paragraphs = [greeting, ...lines].map((line) => `<p>${escapeHtml(line)}</p>`);
  if (action) {
    paragraphs.push(`<p><a href="${escapeHtml(action.link)}">${escapeHtml(action.label)}</a></p>`);
  }
  paragraphs.push(`<p>${escapeHtml(closing)}</p>`);
  return `<!doctype html><html><body style="font-family: sans-serif">${paragraphs.join('')}</body></html>`;
}

function message(to: string, subject: string, body: Body): Message {
  return { to, subject, text: asText(body), html: asHtml(body) };
}

export function resetMail(fields: { to: string; name: string; link: string }): Message {
  return message(fields.to, 'Set a new password for Depot', {
    greeting: `Hello ${fields.name},`,
    lines: [
      'Someone asked to set a new password for your account. If that was you, use the link below.',
      'It works once, for half an hour. If it was not you, you need not do anything.',
    ],
    action: { label: 'Set a new password', link: fields.link },
    closing: 'Depot',
  });
}

export function inviteMail(fields: {
  to: string;
  name: string;
  company: string;
  invitedBy: string;
  link: string;
}): Message {
  return message(fields.to, `${fields.company} invited you to Depot`, {
    greeting: `Hello ${fields.name},`,
    lines: [
      `${fields.invitedBy} added you to ${fields.company} on Depot, where the work orders are kept.`,
      'Choose a password to start. The link works once, for a week.',
    ],
    action: { label: 'Choose a password', link: fields.link },
    closing: 'Depot',
  });
}

const STATUS_WORDS: Record<string, string> = {
  scheduled: 'has been scheduled',
  done: 'is done',
};

export function orderUpdateMail(fields: {
  to: string;
  company: string;
  customer: string;
  reference: string;
  title: string;
  status: string;
}): Message {
  const happened = STATUS_WORDS[fields.status] ?? 'has changed';
  return message(fields.to, `${fields.company}: work order ${fields.reference}`, {
    greeting: `Hello ${fields.customer},`,
    lines: [`Your work order ${fields.reference}, "${fields.title}", ${happened}.`],
    closing: fields.company,
  });
}

export function invoiceMail(fields: {
  to: string;
  company: string;
  customer: string;
  number: string;
  amount: string;
  payLink: string;
}): Message {
  return message(fields.to, `${fields.company}: invoice ${fields.number}`, {
    greeting: `Hello ${fields.customer},`,
    lines: [`Invoice ${fields.number} from ${fields.company} is ready. The amount is ${fields.amount}.`],
    action: { label: 'Pay the invoice', link: fields.payLink },
    closing: fields.company,
  });
}
