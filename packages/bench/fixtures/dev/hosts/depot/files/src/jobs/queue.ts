import * as jobs from '../repositories/jobs.js';

/** What the worker knows how to do, and what each kind of job is given. */
export interface Payloads {
  'send-mail': { template: string; to: string; data: Record<string, string> };
  'deliver-webhook': { tenantId: string; hookId: string; event: string; data: object };
  'nightly-export': { accountId: string; day: string };
  cleanup: Record<string, never>;
}
export type JobKind = keyof Payloads;

export const JOB_KINDS: readonly JobKind[] = [
  'send-mail',
  'deliver-webhook',
  'nightly-export',
  'cleanup',
];

export interface When {
  runAt?: Date;
  /** Adds the job only if none with this key was added before. */
  dedupeKey?: string;
}

/**
 * Leaves work for the worker. A request never waits for mail or for someone else's server: it adds a
 * job and answers.
 */
export function enqueue<Kind extends JobKind>(
  kind: Kind,
  payload: Payloads[Kind],
  when: When = {},
): Promise<void> {
  return jobs.insert({ kind, payload, runAt: when.runAt, dedupeKey: when.dedupeKey });
}

/** How long to wait before the next try: 1, 4, 16 minutes and so on, at most a day. */
export function retryDelayMinutes(attempts: number): number {
  return Math.min(4 ** Math.max(0, attempts - 1), 24 * 60);
}
