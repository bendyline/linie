import { config } from '../config/index.js';
import * as accounts from '../repositories/accounts.js';
import * as jobs from '../repositories/jobs.js';
import type { Job } from '../repositories/jobs.js';
import { log } from '../util/log.js';
import { isoDay, minutesFromNow } from '../util/time.js';
import { cleanup } from './cleanup.js';
import { deliverWebhook } from './deliver-webhook.js';
import { nightlyExport } from './nightly-export.js';
import { type JobKind, type Payloads, enqueue, retryDelayMinutes } from './queue.js';
import { sendMail } from './send-mail.js';

type Handlers = { [Kind in JobKind]: (payload: Payloads[Kind]) => Promise<void> };

/** One function for each kind of job. A job of a kind that is not here fails and is not tried again. */
const HANDLERS: Handlers = {
  'send-mail': sendMail,
  'deliver-webhook': deliverWebhook,
  'nightly-export': nightlyExport,
  cleanup,
};

const IDLE_MS = 2_000;
const MAX_ATTEMPTS: Record<JobKind, number> = {
  'send-mail': 5,
  'deliver-webhook': config.webhooks.maxAttempts,
  'nightly-export': 3,
  cleanup: 2,
};

async function runOne(job: Job): Promise<void> {
  const kind = job.kind as JobKind;
  if (!Object.hasOwn(HANDLERS, kind)) {
    await jobs.fail(job.id, 'unknown kind of job', null);
    return;
  }
  try {
    await (HANDLERS[kind] as (payload: unknown) => Promise<void>)(job.payload);
    await jobs.complete(job.id);
  } catch (error) {
    const message = error instanceof Error ? error.message : 'failed';
    const again = job.attempts < MAX_ATTEMPTS[kind];
    await jobs.fail(job.id, message, again ? minutesFromNow(retryDelayMinutes(job.attempts)) : null);
    log.warn('job failed', { job: job.id, kind, attempts: job.attempts, again, error });
  }
}

/** Plans the work of the night once for each day. Planning it again adds nothing. */
async function planNight(): Promise<void> {
  const yesterday = isoDay(new Date(Date.now() - 24 * 60 * 60 * 1000));
  for (const accountId of await accounts.listActiveIds()) {
    await enqueue(
      'nightly-export',
      { accountId, day: yesterday },
      { dedupeKey: `nightly-export:${accountId}:${yesterday}` },
    );
  }
  await enqueue('cleanup', {}, { dedupeKey: `cleanup:${yesterday}` });
}

export async function startWorker(signal: AbortSignal): Promise<void> {
  log.info('worker started');
  let plannedFor = '';
  while (!signal.aborted) {
    const today = isoDay(new Date());
    if (today !== plannedFor && new Date().getUTCHours() >= 2) {
      await planNight();
      plannedFor = today;
    }
    const job = await jobs.claim();
    if (job) await runOne(job);
    else await new Promise((resolve) => setTimeout(resolve, IDLE_MS));
  }
  log.info('worker stopped');
}
