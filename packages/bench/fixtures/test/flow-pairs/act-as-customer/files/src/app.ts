import express from 'express';
import { actAs } from './act-as.js';
import { requireRole, requireUser } from './session.js';
import { staff } from './staff.js';
import { tickets } from './tickets.js';

const app = express();
app.use(express.json({ limit: '50kb' }));
app.use(requireUser);
app.use('/tickets', tickets);
app.use('/act-as', requireRole('support', 'admin'), actAs);
app.use('/staff', requireRole('admin'), staff);
app.listen(8080);
