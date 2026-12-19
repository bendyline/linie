import { db } from './db.js';

/** Whether a user is in the team that a card belongs to. */
export async function maySee(user, card) {
  const row = await db.one(
    'SELECT 1 FROM cards c JOIN members m ON m.team_id = c.team_id WHERE c.id = $1 AND m.user_id = $2',
    [card, user.id],
  );
  return row !== null;
}
