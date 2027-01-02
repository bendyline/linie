import {
  type Budget,
  type Graph,
  MAX_PLACES,
  WORK_TO_LOOK,
  type Ways,
  circles,
  wayTo,
} from './regex-graph.ts';
import { type CharSet, charSet, hasChar, inBoth } from './regex-syntax.ts';

/** Finds the loops in a graph that can make a match slow, each with a text to try it on. */

/** Loops to try out for each pattern. */
export const MAX_LOOPS = 8;

/** Which characters to try first. The second kind gets past conditions that exclude the first. */
export const CHOICES: readonly (readonly CharSet[])[] = [
  ['a-z', '0-9', 'A-Z', '!-~', ' -~', '\t-\t', '\n-\n'],
  ['!-/', ' - ', '\t-\t', '\n-\n', ':-~', '0-9'],
].map((spans) => spans.map((span) => charSet([[span.charCodeAt(0), span.charCodeAt(2)]])));

export function chooseFrom(set: CharSet, choice: readonly CharSet[]): number {
  for (const wanted of choice) {
    const [char] = inBoth(set, wanted);
    if (char !== undefined) return char;
  }
  return set[0] ?? 0;
}

/** A text to try: `before` once, then `again` over and over. As sets, to choose characters from. */
export interface Attack {
  before: CharSet[];
  again: CharSet[];
}

/** Ways to move through a graph. */
function walk(graph: Graph, budget: Budget) {
  const { sets, whole } = graph;
  const nextIn = (allowed: ReadonlySet<number>) => (place: number) => {
    const next = graph.next[place] as Ways;
    budget.spend((next.size + 1) * WORK_TO_LOOK);
    return [...next.keys()].filter((at) => allowed.has(at));
  };
  const all = new Set(sets.keys());
  return {
    nextIn,
    /** Where nothing more is needed the match succeeds, and no other way is tried. So without those. */
    inside: new Set([...all].filter((place) => !whole.end.has(place))),
    /** What to read to get to a place, and what it reads itself. */
    start: (place: number): CharSet[] =>
      (wayTo([...whole.first.keys()], nextIn(all), (at) => at === place, budget) ?? []).map(
        (at) => sets[at] as CharSet,
      ),
  };
}

/** The loops of a graph that can read the same text in two ways, each with such a text. */
export function* ambiguousLoops(graph: Graph, budget: Budget): Generator<Attack> {
  const { sets } = graph;
  const { inside, nextIn, start } = walk(graph, budget);

  for (const circle of circles(inside, nextIn(inside))) {
    const members = new Set(circle);
    const nextOf = nextIn(members);
    for (const from of circle) {
      for (const [to, ways] of graph.next[from] as Ways) {
        if (ways < 2 || !members.has(to)) continue;
        const back = wayTo([to], nextOf, (at) => at === from, budget);
        if (!back) continue;
        yield { before: start(from), again: back.map((at) => sets[at] as CharSet) };
      }
    }
    if (circle.length < 2) continue;

    // Two places at once: a pair says that the same text can lead to either.
    const pair = (a: number, b: number) => Math.min(a, b) * MAX_PLACES + Math.max(a, b);
    const placesOf = (node: number) => [Math.floor(node / MAX_PLACES), node % MAX_PLACES] as const;
    const isSame = (node: number) => node % (MAX_PLACES + 1) === 0;
    const setOf = (node: number): CharSet => {
      const [a, b] = placesOf(node);
      return inBoth(sets[a] as CharSet, sets[b] as CharSet);
    };
    const nextPairs = new Map<number, number[]>();
    const nextOfPair = (node: number): number[] => {
      const known = nextPairs.get(node);
      if (known) return known;
      const [a, b] = placesOf(node);
      const pairs = new Set<number>();
      for (const x of nextOf(a)) {
        for (const y of nextOf(b)) {
          budget.spend(WORK_TO_LOOK);
          const next = pair(x, y);
          if (x === y || (!pairs.has(next) && setOf(next).length > 0)) pairs.add(next);
        }
      }
      const next = [...pairs];
      nextPairs.set(node, next);
      return next;
    };
    for (const pairs of circles(
      circle.map((place) => pair(place, place)),
      nextOfPair,
    )) {
      const within = new Set(pairs);
      const same = pairs.filter(isSame);
      if (same.length === 0 || same.length === pairs.length) continue;
      const nextWithin = (node: number) => {
        const next = nextOfPair(node);
        budget.spend(next.length * WORK_TO_LOOK);
        return next.filter((at) => within.has(at));
      };
      for (const node of same.reverse().slice(0, MAX_LOOPS)) {
        const apart = wayTo([node], nextWithin, (at) => !isSame(at), budget);
        const back =
          apart && wayTo([apart.at(-1) as number], nextWithin, (at) => at === node, budget);
        if (!back) continue;
        const again = [...apart.slice(1), ...back.slice(1)].map(setOf);
        yield { before: start(placesOf(node)[0]), again };
      }
    }
  }
}

/** Characters to try for each pattern when looking for loops in a row. */
const MAX_CHARS = 16;

/**
 * Loops in a row that can all read the same character, each with a text that repeats it. The
 * longest row comes first. Three loops can share a text of `n` characters in about `n * n / 2` ways,
 * and a search that starts anew at each place counts as one more loop.
 */
export function loopsInRow(graph: Graph, budget: Budget): Attack[] {
  const { inside, nextIn, start } = walk(graph, budget);
  const isLoop = (circle: readonly number[]) =>
    circle.length > 1 || (graph.next[circle[0] as number] as Ways).has(circle[0] as number);
  const looping = circles(inside, nextIn(inside)).filter(isLoop).flat();
  if (looping.length < 2) return [];

  const chars = new Set<number>();
  for (const [index, a] of looping.entries()) {
    for (const b of looping.slice(index + 1)) {
      budget.spend(WORK_TO_LOOK);
      const shared = inBoth(graph.sets[a] as CharSet, graph.sets[b] as CharSet);
      if (shared.length > 0) chars.add(chooseFrom(shared, CHOICES[0] as readonly CharSet[]));
      if (chars.size >= MAX_CHARS) break;
    }
  }
  const rows: { loops: number; attack: Attack }[] = [];
  for (const char of chars) {
    const readers = new Set(
      [...inside].filter((place) => hasChar(graph.sets[place] as CharSet, char)),
    );
    budget.spend(inside.size * WORK_TO_LOOK);
    const nextOf = nextIn(readers);
    /** For each place, how many loops there can be from it on. */
    const loopsFrom = new Map<number, number>();
    let best: { loops: number; place: number } | null = null;
    // A circle comes after all those that it leads to.
    for (const circle of circles(readers, nextOf)) {
      const after = circle.flatMap(nextOf).map((next) => loopsFrom.get(next) ?? 0);
      const loops =
        after.reduce((most, count) => Math.max(most, count), 0) + Number(isLoop(circle));
      for (const place of circle) loopsFrom.set(place, loops);
      if (loops > (best?.loops ?? 1)) best = { loops, place: circle[0] as number };
    }
    if (!best) continue;
    const attack = { before: start(best.place), again: [[char, char]] };
    rows.push({ loops: best.loops, attack });
  }
  return rows.sort((a, b) => b.loops - a.loops).map(({ attack }) => attack);
}
