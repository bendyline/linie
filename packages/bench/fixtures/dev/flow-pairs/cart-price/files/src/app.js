import express from 'express';
import { catalog } from './catalog.js';
import { checkout } from './checkout.js';

const app = express();
app.use(express.json({ limit: '20kb' }));
app.use('/catalog', catalog);
app.use('/checkout', checkout);
app.listen(8080);
