const MINUTE = 60_000;
const DAY = 24 * 60 * MINUTE;
const ISO_DAY = /^\d{4}-\d{2}-\d{2}$/;

export function minutesFromNow(minutes: number): Date {
  return new Date(Date.now() + minutes * MINUTE);
}

export function daysFromNow(days: number): Date {
  return new Date(Date.now() + days * DAY);
}

export function daysAgo(days: number): Date {
  return new Date(Date.now() - days * DAY);
}

/** The day of a moment in UTC, as 2026-03-09. */
export function isoDay(moment: Date): string {
  return moment.toISOString().slice(0, 10);
}

/** A day as people type it in a filter, or null if it is not one. */
export function parseDay(text: unknown): Date | null {
  if (typeof text !== 'string' || !ISO_DAY.test(text)) return null;
  const moment = new Date(`${text}T00:00:00.000Z`);
  return Number.isNaN(moment.getTime()) || isoDay(moment) !== text ? null : moment;
}

export function isIsoDay(text: unknown): text is string {
  return parseDay(text) !== null;
}

export function nextDay(moment: Date): Date {
  return new Date(moment.getTime() + DAY);
}
