import type { Request, Response } from 'express';
import { db } from '../db';

const SHOWN = 200;

/** What the driver who is signed in sees about the last parcels in their van. */
export async function showLoad(request: Request, response: Response) {
  const { rows } = await db.query<{ code: string; weight: number }>(
    'SELECT code, weight FROM parcels WHERE van = $1 ORDER BY loaded_at DESC LIMIT $2',
    [request.driver.van, SHOWN],
  );
  const weights = rows.map((parcel) => parcel.weight);
  response.json({
    parcels: rows,
    total: weights.reduce((sum, weight) => sum + weight, 0),
    heaviest: Math.max(0, ...weights),
  });
}
