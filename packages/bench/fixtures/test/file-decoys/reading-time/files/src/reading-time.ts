const WORDS_PER_MINUTE = 220;

/** Roughly how many minutes an article takes to read, at least one. */
export function readingTime(text: string): number {
  let words = 0;
  let inWord = false;
  for (const character of text) {
    const isSpace = character.trim() === '';
    if (!isSpace && !inWord) words += 1;
    inWord = !isSpace;
  }
  return Math.max(1, Math.round(words / WORDS_PER_MINUTE));
}
