import express from 'express';
import { database } from '../database.js';
import { hashPassword } from '../passwords.js';

const router = express.Router();
router.use(express.json({ limit: '10kb' }));

router.post('/reset/confirm', async (req, res) => {
  const { token, password } = req.body;
  if (typeof token !== 'string' || typeof password !== 'string') {
    return res.status(400).json({ error: 'Bad request' });
  }
  const reset = await database.collection('resets').findOne({ token, expires: { $gt: new Date() } });
  if (!reset) return res.status(400).json({ error: 'This link is no longer valid' });

  await database
    .collection('users')
    .updateOne({ _id: reset.userId }, { $set: { password: await hashPassword(password) } });
  await database.collection('resets').deleteOne({ _id: reset._id });
  res.json({ ok: true });
});

export default router;
