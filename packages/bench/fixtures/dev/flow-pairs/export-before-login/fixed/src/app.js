import express from 'express';
import { requireAdmin, requireUser } from './auth.js';
import { backup } from './backup.js';
import { notes } from './notes.js';

const app = express();
app.use(express.json());
app.use(requireUser);
app.use('/backup', requireAdmin, backup);
app.use('/notes', notes);
app.listen(8080);
