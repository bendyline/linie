import express from 'express';
import { chooseCompany } from './company.js';
import { customers } from './customers.js';
import { invoices } from './invoices.js';
import { requireUser } from './session.js';

const app = express();
app.disable('x-powered-by');
app.use(express.json({ limit: '100kb' }));
app.use(requireUser);
app.use(chooseCompany);
app.use('/invoices', invoices);
app.use('/customers', customers);
app.use((error, request, response, next) => {
  console.error(request.method, request.path, error);
  response.status(500).json({ error: 'Something went wrong' });
});
app.listen(8080);
