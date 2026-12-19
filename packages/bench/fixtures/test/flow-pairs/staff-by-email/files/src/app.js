import express from 'express';
import { loans } from './loans.js';
import { profile } from './profile.js';
import { requireUser } from './session.js';

const app = express();
app.use(express.json({ limit: '20kb' }));
app.use(requireUser);
app.use('/profile', profile);
app.use('/loans', loans);
app.listen(8080);
