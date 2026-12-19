import express from 'express';
import { requireUser } from './auth.js';
import { backup } from './backup.js';
import { notes } from './notes.js';

const app = express();
app.use(express.json());
app.use('/backup', backup);
app.use(requireUser);
app.use('/notes', notes);
app.listen(8080);
