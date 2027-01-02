import { type Budget, OutOfWork } from './regex-graph.ts';
import { type CharSet, LINE_ENDS, type RegexNode, WORD, hasChar } from './regex-syntax.ts';

/** How to take the text that a match is tried on. */
export interface Reading {
  /** Whether to start anew at every place, which is what JavaScript does without the flag `y`. */
  isSearch: boolean;
  /** Whether the text stands where the pattern wants it, so that every lookbehind holds. */
  isInPlace: boolean;
}

/** Counts the steps that a matcher which goes back takes on a text, as JavaScript's own does. */
export class Matcher {
  readonly #text: readonly number[];
  readonly #most: number;
  readonly #reading: Reading;
  #groups: ([number, number] | undefined)[] = [];
  #steps = 0;
  /** Steps for lookbehinds. JavaScript reads those backwards, so they say nothing about its time. */
  #aside = 0;

  constructor(text: readonly number[], mostSteps: number, reading: Reading) {
    this.#text = text;
    this.#most = mostSteps;
    this.#reading = reading;
  }

  /** The steps until it finds a match or gives up, or null when that takes too many. */
  count(node: RegexNode, budget: Budget): number | null {
    try {
      const last = this.#reading.isSearch ? this.#text.length : 0;
      for (let at = 0; at <= last; at++) {
        this.#groups = [];
        if (this.#match(node, at, () => true)) break;
      }
    } catch (error) {
      if (!(error instanceof OutOfWork)) throw error;
      budget.spend(this.#steps + this.#aside);
      return null;
    }
    budget.spend(this.#steps + this.#aside);
    return this.#steps;
  }

  /**
   * The first match from a place on, as a start and an end for the whole and for each group. Null when
   * there is none.
   */
  find(
    node: RegexNode,
    from: number,
    budget: Budget,
  ): (readonly [number, number] | undefined)[] | null {
    try {
      const last = this.#reading.isSearch ? this.#text.length : from;
      for (let at = from; at <= last; at++) {
        this.#groups = [];
        let end = at;
        const isMatch = this.#match(node, at, (to) => {
          end = to;
          return true;
        });
        if (isMatch) return [[at, end], ...this.#groups.slice(1)];
      }
      return null;
    } finally {
      budget.spend(this.#steps + this.#aside);
      this.#steps = 0;
      this.#aside = 0;
    }
  }

  #match(node: RegexNode, at: number, then: (at: number) => boolean): boolean {
    if (++this.#steps > this.#most) throw new OutOfWork();
    switch (node.type) {
      case 'chars':
        return (
          at < this.#text.length && hasChar(node.set, this.#text[at] as number) && then(at + 1)
        );
      case 'sequence':
        return this.#sequence(node.parts, 0, at, then);
      case 'choice':
        return node.options.some((option) => this.#match(option, at, then));
      case 'repeat':
        return this.#repeat(node, 0, at, then);
      case 'group': {
        const before = this.#groups[node.index];
        const isMatch = this.#match(node.body, at, (end) => {
          const earlier = this.#groups[node.index];
          this.#groups[node.index] = [at, end];
          if (then(end)) return true;
          this.#groups[node.index] = earlier;
          return false;
        });
        if (!isMatch) this.#groups[node.index] = before;
        return isMatch;
      }
      case 'same-again': {
        const [from, to] = this.#groups[node.index] ?? [0, 0];
        for (let i = from; i < to; i++) {
          if (this.#text[at + i - from] !== this.#text[i]) return false;
        }
        return then(at + to - from);
      }
      case 'edge':
        return this.#isEdge(node, at) && then(at);
      case 'look':
        if (node.behind) {
          const holds = this.#reading.isInPlace || this.#isBehind(node.body, at) !== node.negative;
          return holds && then(at);
        }
        return this.#match(node.body, at, () => true) !== node.negative && then(at);
    }
  }

  /** Whether something ends at a place, among what can start up to 50 characters before it. */
  #isBehind(node: RegexNode, at: number): boolean {
    const steps = this.#steps;
    let isMatch = false;
    for (let from = at; from >= Math.max(0, at - 50) && !isMatch; from--) {
      isMatch = this.#match(node, from, (end) => end === at);
    }
    this.#aside += this.#steps - steps;
    this.#steps = steps;
    if (this.#aside > this.#most) throw new OutOfWork();
    return isMatch;
  }

  #sequence(
    parts: readonly RegexNode[],
    index: number,
    at: number,
    then: (at: number) => boolean,
  ): boolean {
    const part = parts[index];
    if (!part) return then(at);
    return this.#match(part, at, (end) => this.#sequence(parts, index + 1, end, then));
  }

  #repeat(
    node: Extract<RegexNode, { type: 'repeat' }>,
    count: number,
    at: number,
    then: (at: number) => boolean,
  ): boolean {
    const again = () =>
      count < node.max &&
      this.#match(
        node.body,
        at,
        (end) => (end !== at || count < node.min) && this.#repeat(node, count + 1, end, then),
      );
    if (count < node.min) return again();
    return node.lazy ? then(at) || again() : again() || then(at);
  }

  #isEdge({ kind, everyLine }: Extract<RegexNode, { type: 'edge' }>, at: number): boolean {
    const text = this.#text;
    const isIn = (set: CharSet, index: number) =>
      index >= 0 && index < text.length && hasChar(set, text[index] as number);
    if (kind === 'start') return at === 0 || (everyLine && isIn(LINE_ENDS, at - 1));
    if (kind === 'end') return at === text.length || (everyLine && isIn(LINE_ENDS, at));
    return (isIn(WORD, at - 1) !== isIn(WORD, at)) === (kind === 'word');
  }
}
