import { isUuid } from '../util/ids.js';
import { isIsoDay } from '../util/time.js';

/** What a field of a request must be. Returns the value to use, or throws `Invalid`. */
export type Check<Value> = (input: unknown, name: string) => Value;

export class Invalid extends Error {
  readonly field: string;

  constructor(field: string, message: string) {
    super(message);
    this.field = field;
  }
}

// Tabs and line breaks are fine in notes. The rest cannot be shown.
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/;

/** Free text, such as a name or a note. Shown escaped wherever it ends up on a page or in mail. */
export function text({ min = 0, max }: { min?: number; max: number }): Check<string> {
  return (input, name) => {
    if (typeof input !== 'string') throw new Invalid(name, 'must be text');
    const value = input.trim();
    if (value.length < min) throw new Invalid(name, min === 1 ? 'is missing' : 'is too short');
    if (value.length > max) throw new Invalid(name, `must have at most ${max} characters`);
    if (CONTROL.test(value)) throw new Invalid(name, 'has characters that cannot be shown');
    return value;
  };
}

/** Text of one fixed shape, such as a slug. */
export function pattern(shape: RegExp, { max }: { max: number }): Check<string> {
  return (input, name) => {
    if (typeof input !== 'string') throw new Invalid(name, 'must be text');
    if (input.length > max || !shape.test(input)) throw new Invalid(name, 'does not look right');
    return input;
  };
}

const EMAIL = /^[^\s@<>,;:"']{1,64}@[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9-]{1,63}){1,5}$/i;

export function email(): Check<string> {
  return (input, name) => {
    if (typeof input !== 'string' || input.length > 254 || !EMAIL.test(input)) {
      throw new Invalid(name, 'must be an email address');
    }
    return input.toLowerCase();
  };
}

export function oneOf<const Options extends readonly string[]>(
  options: Options,
): Check<Options[number]> {
  return (input, name) => {
    const found = options.find((option) => option === input);
    if (found === undefined) throw new Invalid(name, `must be one of ${options.join(', ')}`);
    return found;
  };
}

export function integer({ min, max }: { min: number; max: number }): Check<number> {
  return (input, name) => {
    if (typeof input !== 'number' || !Number.isSafeInteger(input) || input < min || input > max) {
      throw new Invalid(name, `must be a whole number from ${min} to ${max}`);
    }
    return input;
  };
}

export function bool(): Check<boolean> {
  return (input, name) => {
    if (typeof input !== 'boolean') throw new Invalid(name, 'must be true or false');
    return input;
  };
}

export function uuid(): Check<string> {
  return (input, name) => {
    if (!isUuid(input)) throw new Invalid(name, 'must be an id');
    return input;
  };
}

export function day(): Check<string> {
  return (input, name) => {
    if (!isIsoDay(input)) throw new Invalid(name, 'must be a day, such as 2026-03-09');
    return input;
  };
}

export function moment(): Check<string> {
  return (input, name) => {
    const at = typeof input === 'string' && input.length <= 40 ? new Date(input) : null;
    if (!at || Number.isNaN(at.getTime())) throw new Invalid(name, 'must be a date and time');
    return at.toISOString();
  };
}

export function optional<Value>(check: Check<Value>): Check<Value | undefined> {
  return (input, name) => (input === undefined || input === null ? undefined : check(input, name));
}

export function listOf<Value>(check: Check<Value>, { max }: { max: number }): Check<Value[]> {
  return (input, name) => {
    if (!Array.isArray(input) || input.length === 0 || input.length > max) {
      throw new Invalid(name, `must be a list of 1 to ${max}`);
    }
    return input.map((item, index) => check(item, `${name}[${index}]`));
  };
}

/** The name of an uploaded file as people see it. It is never used as a name on disk. */
export function cleanFileName(name: string): string {
  const base = name.split(/[\\/]/).at(-1) ?? '';
  const shown = base.replace(/[\u0000-\u001f\u007f"]/g, ' ').trim().slice(0, 120);
  return shown.length > 0 && shown !== '.' && shown !== '..' ? shown : 'file';
}
