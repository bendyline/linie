import { Router } from 'express';
import { signIn } from '../accounts.js';

export const login = Router();
const SITE = 'https://app.example.com';

/** After signing in, people go back to the page they came from. */
login.post('/login', async (request, response) => {
  const { email, password } = request.body;
  const session = await signIn(String(email), String(password));
  if (!session) return response.status(401).render('login', { failed: true });
  response.cookie('session', session.id, { httpOnly: true, secure: true, sameSite: 'lax' });

  const next = String(request.query.next ?? '/');
  const target = URL.canParse(next, SITE) ? new URL(next, SITE) : new URL(SITE);
  response.redirect(target.origin === SITE ? target.href : SITE);
});
