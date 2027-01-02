import express from 'express';
import { forms } from './forms.js';
import { photos } from './photos.js';
import { plans } from './plans.js';

const app = express();
app.disable('x-powered-by');
app.use('/photos', photos);
app.use('/plans', plans);
app.use('/forms', forms);
app.use((error, request, response, next) => {
  response.status(404).end();
});
app.listen(8090);
