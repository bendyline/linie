import type { Scope } from '../auth/scope.js';
import { badRequest } from '../http/errors.js';
import * as repo from '../repositories/reports.js';
import type { Range } from '../repositories/reports.js';
import { nextDay, parseDay } from '../util/time.js';

const MAX_DAYS = 3 * 366;
const DAY_MS = 24 * 60 * 60 * 1000;

function dayOf(query: Record<string, unknown>, name: string): Date | undefined {
  const text = query[name];
  if (text === undefined) return undefined;
  const moment = parseDay(text);
  if (!moment) throw badRequest(`${name} must be a day, such as 2026-03-09`);
  return moment;
}

/** The days that a report covers: `?from=` and `?to=`, both optional, `to` being the last day. */
export function rangeOf(query: Record<string, unknown>): Range {
  const from = dayOf(query, 'from');
  const last = dayOf(query, 'to');
  const to = last ? nextDay(last) : undefined;
  if (from && to) {
    if (to.getTime() <= from.getTime()) throw badRequest('to is before from');
    if (to.getTime() - from.getTime() > MAX_DAYS * DAY_MS) throw badRequest('That is too many days');
  }
  return { from, to };
}

export interface Summary {
  orders: repo.StatusCount[];
  money: repo.Money[];
}

/** How many orders are in each state, and what was invoiced, paid and given back. */
export async function summary(scope: Scope, range: Range): Promise<Summary> {
  const [orders, money] = await Promise.all([
    repo.ordersByStatus(scope, range),
    repo.money(scope, range),
  ]);
  return { orders, money };
}

export function revenue(scope: Scope, range: Range): Promise<repo.MonthRevenue[]> {
  return repo.revenueByMonth(scope, range);
}

export function workload(scope: Scope, range: Range): Promise<repo.Workload[]> {
  return repo.workload(scope, range);
}
