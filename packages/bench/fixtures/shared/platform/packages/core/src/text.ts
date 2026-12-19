/**
 * Control characters, and the invisible or direction-changing characters that
 * can make text read differently from what it is.
 */
const UNSAFE =
  /\p{Cc}|\p{Cf}|\p{Cs}|[\u2028\u2029]|\p{Variation_Selector}|\p{Default_Ignorable_Code_Point}/gu;

/**
 * Make untrusted text safe to show on one line of a terminal or page, by
 * writing each unsafe character as a visible escape such as `\u{202e}`.
 */
export function printable(text: string): string {
  return text.replace(UNSAFE, (char) => `\\u{${char.codePointAt(0)?.toString(16)}}`);
}

/** A model's id for people to read, without the engine that runs it: `llama-cpp:qwen` is `qwen`. */
export function modelLabel(id: string): string {
  return id.slice(id.indexOf(':') + 1);
}

/** An amount of data as people write it, such as `16.5 GB`. */
export function bytes(amount: number): string {
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  let value = amount;
  let unit = 0;
  while (value >= 1000 && unit < units.length - 1) {
    value /= 1000;
    unit += 1;
  }
  return `${unit === 0 ? value : value.toFixed(1)} ${units[unit]}`;
}
