import express from 'express';
import { exportsRouter } from './exports.js';
import { requireUser } from './session.js';
import { visits } from './visits.js';

const app = express();
app.use(express.json({ limit: '50kb' }));
app.use(requireUser);
app.use('/visits', visits);
app.use('/exports', exportsRouter);
app.listen(8080);
