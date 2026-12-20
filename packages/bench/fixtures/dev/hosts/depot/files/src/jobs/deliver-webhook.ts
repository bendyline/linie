import { post } from '../http/client.js';
import { assertPublic } from '../http/public-address.js';
import * as webhooks from '../repositories/webhooks.js';
import { hmacHex } from '../util/crypto.js';
import type { Payloads } from './queue.js';

/** Thrown for a delivery that should be tried again later. */
export class DeliveryFailed extends Error {}

/**
 * Posts one event to one webhook. The address was checked when the webhook was registered, and is
 * checked again here, because the name may point somewhere else by now. The body is signed with the
 * secret of the webhook, and the time is part of what is signed.
 */
export async function deliverWebhook(job: Payloads['deliver-webhook']): Promise<void> {
  const hook = await webhooks.find(job.tenantId, job.hookId);
  // Removed since the event was planned.
  if (!hook) return;

  const sentAt = Math.floor(Date.now() / 1000);
  const body = JSON.stringify({ event: job.event, sentAt, data: job.data });
  const headers = {
    'x-depot-event': job.event,
    'x-depot-signature': `t=${sentAt},v1=${hmacHex(hook.secret, `${sentAt}.${body}`)}`,
  };

  let status: number | null = null;
  let error: string | null = null;
  try {
    const address = await assertPublic(hook.url);
    const response = await post(hook.url, body, { headers, address, timeoutMs: 5000, redirect: 'error' });
    status = response.status;
    if (!response.ok) error = `answered ${response.status}`;
  } catch (cause) {
    error = cause instanceof Error ? cause.message : 'failed';
  }
  await webhooks.recordDelivery(hook.id, job.event, { status, error });
  if (error) throw new DeliveryFailed(error);
}
