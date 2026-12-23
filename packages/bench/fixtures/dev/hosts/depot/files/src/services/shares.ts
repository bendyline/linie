import { config } from '../config/index.js';
import { notFound } from '../http/errors.js';
import * as repo from '../repositories/shares.js';
import type { Share } from '../repositories/shares.js';
import { hashToken, secureToken } from '../util/crypto.js';
import { daysFromNow } from '../util/time.js';

export type { Share };

const TOKEN = /^[A-Za-z0-9_-]{40,50}$/;

export interface NewLink {
  id: string;
  /** Shown once, when the link is made. Only its hash is kept. */
  url: string;
  expiresAt: Date;
}

/** Makes a link that opens one work order to whoever has it, for some days. */
export async function create(
  tenantId: string,
  orderId: string,
  createdBy: string,
  days: number | undefined,
): Promise<NewLink> {
  const token = secureToken(32);
  const lasts = Math.min(days ?? config.shares.defaultDays, config.shares.maxDays);
  const share = await repo.insert(tenantId, {
    orderId,
    tokenHash: hashToken(token),
    createdBy,
    expiresAt: daysFromNow(lasts),
  });
  return { id: share.id, url: `${config.publicUrl}/share/${token}`, expiresAt: share.expiresAt };
}

/**
 * The share behind a token. One that has ended or was taken back answers like one that never
 * existed, so that an old link tells nothing.
 */
export async function resolve(token: string): Promise<Share> {
  if (!TOKEN.test(token)) throw notFound('link');
  const share = await repo.findByTokenHash(hashToken(token));
  if (!share || share.revokedAt || share.expiresAt.getTime() <= Date.now()) throw notFound('link');
  return share;
}

export async function list(tenantId: string, orderId: string): Promise<object[]> {
  const shares = await repo.listForOrder(tenantId, orderId);
  return shares.map(({ id, expiresAt, revokedAt, createdAt }) => ({
    id,
    expiresAt,
    revokedAt,
    createdAt,
  }));
}

export async function revoke(tenantId: string, orderId: string, id: string): Promise<void> {
  if (!(await repo.revoke(tenantId, orderId, id))) throw notFound('link');
}
