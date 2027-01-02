import { Router } from 'express';

export const halls = Router();

// Organizers look at a hall before they sell tickets for it.
halls.post('/halls/preview', (request, response) => {
  const rows = Number(request.body.rows);
  const columns = Number(request.body.columns);
  if (!isCount(rows) || !isCount(columns)) {
    return response.status(400).json({ error: 'A hall needs rows, and seats in each of them' });
  }
  const seats = Array.from({ length: rows * columns }, (_, index) => ({
    row: Math.floor(index / columns) + 1,
    seat: (index % columns) + 1,
    price: null,
  }));
  return response.json({ seats });
});

function isCount(value) {
  return Number.isInteger(value) && value > 0 && value <= 100;
}
