import express from 'express';
import { books } from './books.js';
import { connect } from './connect.js';
import { requireUser } from './session.js';

const app = express();
app.use(requireUser);
app.use('/connect', connect);
app.use('/books', express.json({ limit: '100kb' }), books);
app.listen(8080);
