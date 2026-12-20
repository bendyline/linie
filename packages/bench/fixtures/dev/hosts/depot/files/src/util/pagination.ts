export interface Page {
  limit: number;
  offset: number;
}

const DEFAULT_LIMIT = 50;
const MAX_LIMIT = 200;
const MAX_OFFSET = 100_000;

function whole(text: unknown, otherwise: number, most: number): number {
  if (typeof text !== 'string' || !/^\d{1,6}$/.test(text)) return otherwise;
  return Math.min(Number(text), most);
}

/** `?limit=` and `?offset=` of a list, within what the database should be asked for. */
export function pageOf(query: Record<string, unknown>): Page {
  return {
    limit: Math.max(1, whole(query.limit, DEFAULT_LIMIT, MAX_LIMIT)),
    offset: whole(query.offset, 0, MAX_OFFSET),
  };
}

export function paged<Row>(rows: Row[], page: Page): { items: Row[]; next: number | null } {
  // One more row than asked for tells whether there is a next page.
  const hasMore = rows.length > page.limit;
  return {
    items: hasMore ? rows.slice(0, page.limit) : rows,
    next: hasMore ? page.offset + page.limit : null,
  };
}
