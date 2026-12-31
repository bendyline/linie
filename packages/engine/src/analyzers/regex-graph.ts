import type { CharSet, RegexNode } from './regex-syntax.ts';

/**
 * A regular expression as a graph: its places are the characters it can read, and lines lead to what
 * it can read next.
 */

/** What it takes to look something up in the graph or to add to it. */
export const WORK_TO_LOOK = 8;
/** Places in a pattern. Longer ones are word lists. */
export const MAX_PLACES = 2_000;
/** Up to here a counted repeat is written out in the graph. */
const MAX_COPIES = 4;

/** Says that something takes more work than it is worth. */
export class OutOfWork extends Error {}

/** The work that is left, counted in steps and not in time, so that every computer gets as far. */
export class Budget {
  left: number;
  constructor(work: number) {
    this.left = work;
  }
  spend(work = 1): void {
    this.left -= work;
    if (this.left < 0) throw new OutOfWork();
  }
}

/** How often each place comes up, up to twice, which is all that matters. */
export type Ways = ReadonlyMap<number, number>;

interface Part {
  /** In how many ways it can match without reading anything. */
  empty: number;
  /** Whether one of those has no condition, such as `$` or a lookahead. */
  isFree: boolean;
  first: Ways;
  last: Ways;
  /** The places after which nothing more is needed, and no condition is left. */
  end: ReadonlySet<number>;
}

const NOTHING: Part = {
  empty: 1,
  isFree: true,
  first: new Map(),
  last: new Map(),
  end: new Set(),
};
const CONDITION: Part = { ...NOTHING, isFree: false };

function addWays(to: Map<number, number>, from: Ways, times = 1): Map<number, number> {
  if (times === 0) return to;
  for (const [place, ways] of from) {
    to.set(place, Math.min(2, (to.get(place) ?? 0) + ways * times));
  }
  return to;
}

/** The graph of a pattern: what each place reads, and in how many ways it leads to the next. */
export class Graph {
  readonly sets: CharSet[] = [];
  readonly next: Map<number, number>[] = [];
  /** The bodies of lookaheads, which are matched on their own. */
  readonly inner: RegexNode[] = [];
  readonly whole: Part;
  readonly #budget: Budget;
  readonly #endlessFrom: number;

  /** A repeat that may go on for `endlessFrom` rounds or more counts as endless. */
  constructor(node: RegexNode, budget: Budget, endlessFrom: number) {
    this.#budget = budget;
    this.#endlessFrom = endlessFrom;
    this.whole = this.#build(node);
  }

  #build(node: RegexNode): Part {
    this.#budget.spend();
    switch (node.type) {
      case 'chars': {
        const place = this.sets.push(node.set) - 1;
        if (place >= MAX_PLACES) throw new OutOfWork();
        this.next.push(new Map());
        const only = new Map([[place, 1]]);
        return { empty: 0, isFree: false, first: only, last: only, end: new Set([place]) };
      }
      case 'sequence':
        return node.parts.reduce<Part>(
          (before, part) => this.#join(before, this.#build(part)),
          NOTHING,
        );
      case 'choice': {
        const options = node.options.map((option) => this.#build(option));
        this.#look(...options);
        return {
          empty: Math.min(
            2,
            options.reduce((sum, option) => sum + option.empty, 0),
          ),
          isFree: options.some((option) => option.isFree),
          first: options.reduce((all, { first }) => addWays(all, first), new Map()),
          last: options.reduce((all, { last }) => addWays(all, last), new Map()),
          end: new Set(options.flatMap(({ end }) => [...end])),
        };
      }
      case 'group':
        return this.#build(node.body);
      case 'repeat':
        return this.#repeat(node.body, node.min, node.max);
      case 'look':
        // A lookbehind reads backwards, which nothing here does.
        if (!node.behind) this.inner.push(node.body);
        return CONDITION;
      default:
        return CONDITION;
    }
  }

  /** Counts the work of copying what is known about these parts. */
  #look(...parts: Part[]): void {
    for (const { first, last, end } of parts) {
      this.#budget.spend((first.size + last.size + end.size + 1) * WORK_TO_LOOK);
    }
  }

  #connect(from: Ways, to: Ways): void {
    this.#budget.spend(from.size * to.size * WORK_TO_LOOK);
    for (const [place, ways] of from) addWays(this.next[place] as Map<number, number>, to, ways);
  }

  #join(a: Part, b: Part): Part {
    this.#connect(a.last, b.first);
    this.#look(a, b);
    return {
      empty: Math.min(2, a.empty * b.empty),
      isFree: a.isFree && b.isFree,
      first: addWays(new Map(a.first), b.first, a.empty),
      last: addWays(new Map(b.last), a.last, b.empty),
      end: new Set(b.isFree ? [...b.end, ...a.end] : b.end),
    };
  }

  #repeat(body: RegexNode, min: number, max: number): Part {
    if (max === 0) return NOTHING;
    if (max > MAX_COPIES && max < this.#endlessFrom) return this.#repeat(body, Math.min(min, 1), 2);
    if (max > MAX_COPIES) {
      const before = min > 1 ? this.#build(body) : NOTHING;
      const loop = this.#build(body);
      this.#connect(loop.last, loop.first);
      // A round that reads nothing is not tried once there were enough, so it adds no way.
      return this.#join(before, min > 0 ? loop : { ...loop, empty: 1, isFree: true });
    }
    let rest = NOTHING;
    for (let copy = max; copy > 0; copy--) {
      const joined = this.#join(this.#build(body), rest);
      rest = copy > min ? { ...joined, empty: 1, isFree: true } : joined;
    }
    return rest;
  }
}

/** The groups of nodes that all lead to each other, by Tarjan's algorithm. */
export function circles(
  starts: Iterable<number>,
  nextOf: (node: number) => readonly number[],
): number[][] {
  const order = new Map<number, number>();
  const lowest = new Map<number, number>();
  const isOpen = new Set<number>();
  const open: number[] = [];
  const found: number[][] = [];
  for (const start of starts) {
    if (order.has(start)) continue;
    const path: { node: number; next: readonly number[]; at: number }[] = [];
    const enter = (node: number) => {
      order.set(node, order.size);
      lowest.set(node, order.size - 1);
      open.push(node);
      isOpen.add(node);
      path.push({ node, next: nextOf(node), at: 0 });
    };
    const lower = (node: number, to: number) =>
      lowest.set(node, Math.min(lowest.get(node) as number, to));
    enter(start);
    for (let step = path.at(-1); step; step = path.at(-1)) {
      const { node } = step;
      const next = step.next[step.at++];
      if (next !== undefined) {
        if (!order.has(next)) enter(next);
        else if (isOpen.has(next)) lower(node, order.get(next) as number);
        continue;
      }
      path.pop();
      const parent = path.at(-1);
      if (parent) lower(parent.node, lowest.get(node) as number);
      if (lowest.get(node) !== order.get(node)) continue;
      const circle = open.splice(open.lastIndexOf(node));
      for (const member of circle) isOpen.delete(member);
      found.push(circle);
    }
  }
  return found;
}

/** The shortest way from some nodes to one that fits, without the node it starts from. */
export function wayTo(
  starts: readonly number[],
  nextOf: (node: number) => readonly number[],
  isThere: (node: number) => boolean,
  budget: Budget,
): number[] | null {
  const cameFrom = new Map<number, number | null>();
  const queue: number[] = [];
  const add = (node: number, from: number | null) => {
    if (cameFrom.has(node)) return;
    cameFrom.set(node, from);
    queue.push(node);
  };
  for (const start of starts) add(start, null);
  for (let node = queue[0], at = 0; node !== undefined; node = queue[++at]) {
    budget.spend(WORK_TO_LOOK);
    if (isThere(node)) {
      const way: number[] = [];
      for (let back: number | null = node; back !== null; back = cameFrom.get(back) ?? null) {
        way.unshift(back);
      }
      return way;
    }
    for (const next of nextOf(node)) add(next, node);
  }
  return null;
}
