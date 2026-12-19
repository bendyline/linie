import { Router } from 'express';
import { db } from './db.js';

export const recipes = Router();

recipes.get('/', async (request, response) => {
  response.json(await db.all('SELECT id, title, minutes FROM recipes ORDER BY title LIMIT 500'));
});

recipes.get('/:id', async (request, response) => {
  const recipe = await db.one('SELECT * FROM recipes WHERE id = $1', [Number(request.params.id) || 0]);
  if (!recipe) return response.status(404).json({ error: 'There is no such recipe' });
  response.json(recipe);
});
