import express from 'express';
import { cached } from './cache.js';
import { lists } from './lists.js';
import { recipes } from './recipes.js';
import { findUser } from './session.js';

const app = express();
app.use(express.json({ limit: '50kb' }));
app.use(findUser);
// Most pages are the same for a few minutes, so this takes a lot of work off the database.
app.use('/api', cached({ seconds: 300 }));
app.use('/api/recipes', recipes);
app.use('/api/lists', lists);
app.listen(8080);
