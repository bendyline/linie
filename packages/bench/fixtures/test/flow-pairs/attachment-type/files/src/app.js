import express from 'express';
import { attachments } from './attachments.js';
import { cards } from './cards.js';
import { requireUser } from './session.js';

const app = express();
app.use((request, response, next) => {
  response.setHeader('x-content-type-options', 'nosniff');
  next();
});
app.use(requireUser);
app.use('/cards', cards);
app.use('/attachments', attachments);
app.use(express.static('public'));
app.listen(8080);
