import express from 'express';
import { requireKey } from './auth.js';
import { batch } from './batch.js';
import { stock } from './stock.js';

export const PORT = 8080;
const app = express();
app.use(express.json({ limit: '200kb' }));
app.use(requireKey);
app.post('/batch', batch);
app.use('/stock', stock);
app.listen(PORT);
