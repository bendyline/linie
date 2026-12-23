import { HttpError } from '../http/errors.js';
import { type Check, Invalid } from './text.js';

type Shape = Record<string, Check<unknown>>;
type Parsed<Fields extends Shape> = { [Name in keyof Fields]: ReturnType<Fields[Name]> };

export interface Schema<Value> {
  parse(input: unknown): Value;
}

function fieldsOf(input: unknown, shape: Shape): Record<string, unknown> {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    throw new Invalid('body', 'must be an object');
  }
  const fields = input as Record<string, unknown>;
  // A field nobody asked for is a mistake, or an attempt to set what the form does not offer.
  const extra = Object.keys(fields).find((name) => !Object.hasOwn(shape, name));
  if (extra !== undefined) throw new Invalid(extra.slice(0, 40), 'is not a field of this request');
  return fields;
}

/** Every field must be right. What the shape marks as optional may be left out. */
export function object<Fields extends Shape>(shape: Fields): Schema<Parsed<Fields>> {
  return {
    parse(input) {
      const fields = fieldsOf(input, shape);
      const parsed: Record<string, unknown> = {};
      for (const [name, check] of Object.entries(shape)) {
        parsed[name] = check(Object.hasOwn(fields, name) ? fields[name] : undefined, name);
      }
      return parsed as Parsed<Fields>;
    },
  };
}

/** For a change: only the fields that are given, and at least one. */
export function partial<Fields extends Shape>(shape: Fields): Schema<Partial<Parsed<Fields>>> {
  return {
    parse(input) {
      const fields = fieldsOf(input, shape);
      const parsed: Record<string, unknown> = {};
      for (const [name, check] of Object.entries(shape)) {
        if (Object.hasOwn(fields, name)) parsed[name] = check(fields[name], name);
      }
      if (Object.keys(parsed).length === 0) throw new Invalid('body', 'changes nothing');
      return parsed as Partial<Parsed<Fields>>;
    },
  };
}

/** Checks the body of a request, and answers 400 with the field that is wrong. */
export function validate<Value>(schema: Schema<Value>, input: unknown): Value {
  try {
    return schema.parse(input);
  } catch (error) {
    if (error instanceof Invalid) throw new HttpError(400, `${error.field} ${error.message}`);
    throw error;
  }
}
