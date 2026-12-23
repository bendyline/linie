import { issue } from '../auth/tokens.js';
import { config } from '../config/index.js';
import { send } from '../mail/mailer.js';
import { inviteMail } from '../mail/templates.js';

export interface Invited {
  id: string;
  email: string;
  name: string;
}

/**
 * Mails a new user the link with which they choose their password. Sent at once and kept nowhere:
 * the link is the only way in until they have a password.
 */
export async function sendInvite(user: Invited, company: string, invitedBy: string): Promise<void> {
  const token = await issue('invite', user.id);
  await send(
    inviteMail({
      to: user.email,
      name: user.name,
      company,
      invitedBy,
      link: `${config.publicUrl}/accept-invite#${token}`,
    }),
  );
}
