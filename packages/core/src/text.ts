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
