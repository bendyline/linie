import express from 'express';
import { downloads } from './downloads.js';
import { shares } from './shares.js';
import { requireOwner } from './owner.js';

const app = express();
app.use('/shares', requireOwner, express.json({ limit: '10kb' }), shares);
// Links have to work for people without an account.
app.use('/d', downloads);
app.listen(8080);
