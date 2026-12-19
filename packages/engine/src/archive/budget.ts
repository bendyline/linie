import { LinieError } from '@bendyline/linie';

/** Stops everything, however deep inside an archive it happens. */
export class OverBudgetError extends LinieError {}

/** A small archive can unpack into something enormous. One budget covers all of it, nested or not. */
export class Budget {
  #bytes: number;
  #files: number;

  constructor(limits: { bytes: number; files: number }) {
    this.#bytes = limits.bytes;
    this.#files = limits.files;
  }

  /** The most that may still be unpacked. */
  get bytes(): number {
    return this.#bytes;
  }

  spendBytes(bytes: number): void {
    this.#bytes -= bytes;
    if (this.#bytes < 0) throw new OverBudgetError('It is too large when unpacked');
  }

  spendFile(): void {
    this.#files -= 1;
    if (this.#files < 0) throw new OverBudgetError('It has too many files');
  }
}
