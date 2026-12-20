import { config } from '../config/index.js';
import { conflict, notFound } from '../http/errors.js';
import { assertPublic } from '../http/public-address.js';
import { enqueue } from '../jobs/queue.js';
import * as repo from '../repositories/webhooks.js';
import type { Webhook } from '../repositories/webhooks.js';
import { secureToken } from '../util/crypto.js';
import { isUuid } from '../util/ids.js';

/** A webhook without its secret, which is shown only when the webhook is made. */
function describe(hook: Webhook): object {
  return { id: hook.id, url: hook.url, events: hook.events, createdAt: hook.createdAt };
}

export async function list(tenantId: string): Promise<object[]> {
  return (await repo.list(tenantId)).map(describe);
}

/**
 * Registers an address that we post events of the account to. It has to be an https address on the
 * internet, and it is checked again each time something is sent to it.
 */
export async function register(
  tenantId: string,
  createdBy: string,
  fields: { url: string; events: readonly string[] },
): Promise<object> {
  await assertPublic(fields.url);
  if ((await repo.count(tenantId)) >= config.webhooks.maxPerAccount) {
    throw conflict(`An account has at most ${config.webhooks.maxPerAccount} webhooks`);
  }
  const secret = secureToken(24);
  const hook = await repo.insert(tenantId, {
    url: new URL(fields.url).toString(),
    events: [...new Set(fields.events)],
    secret,
    createdBy,
  });
  return { ...describe(hook), secret };
}

export async function remove(tenantId: string, id: string): Promise<void> {
  if (!isUuid(id) || !(await repo.remove(tenantId, id))) throw notFound('webhook');
}

export async function deliveries(tenantId: string, id: string): Promise<repo.Delivery[]> {
  if (!isUuid(id) || !(await repo.find(tenantId, id))) throw notFound('webhook');
  return repo.listDeliveries(tenantId, id);
}

/** Plans one delivery for each webhook of the account that wants this event. */
export async function announce(tenantId: string, event: string, data: object): Promise<void> {
  for (const hook of await repo.listForEvent(tenantId, event)) {
    await enqueue('deliver-webhook', { tenantId, hookId: hook.id, event, data });
  }
}

/** Sends a made-up event, so that an admin can see whether their receiver works. */
export async function test(tenantId: string, id: string): Promise<void> {
  const hook = isUuid(id) ? await repo.find(tenantId, id) : null;
  if (!hook) throw notFound('webhook');
  await enqueue('deliver-webhook', {
    tenantId,
    hookId: hook.id,
    event: 'test',
    data: { message: 'This is a test from Depot.' },
  });
}
