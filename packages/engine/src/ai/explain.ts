/** A JSON schema, as far as Linie's questions use it. */
interface Shape {
  type?: string;
  description?: string;
  enum?: readonly string[];
  maxItems?: number;
  items?: Shape;
  properties?: Record<string, Shape>;
}

const OPENING = 'Answer in JSON. Fill in these fields, in this order:';

/**
 * Says in the question what each field of the answer is for. The engine of a
 * local model only keeps it from writing another shape. The model never gets
 * to see the schema, so it has to guess from the names.
 */
export function explainFields(schema: object): string {
  return [OPENING, ...linesFor(schema, '')].join('\n');
}

function linesFor({ properties = {} }: Shape, indent: string): string[] {
  return Object.entries(properties).flatMap(([name, shape]) => {
    const text = [kindOf(shape), shape.description].filter(Boolean).join('. ');
    const line = `${indent}- ${name}${text && `: ${text}`}`;
    return [line, ...linesFor(shape.items ?? shape, `${indent}  `)];
  });
}

function kindOf({ type, enum: choices, maxItems }: Shape): string {
  if (choices) return `One of ${choices.map((choice) => JSON.stringify(choice)).join(', ')}`;
  if (type === 'array') return maxItems ? `A list of at most ${maxItems}` : 'A list';
  return type === 'boolean' ? 'true or false' : '';
}
