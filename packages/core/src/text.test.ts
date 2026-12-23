import { describe, expect, it } from 'vitest';
import { isThroughGezel, modelLabel, modelPlace, printable } from './index.ts';

describe('printable', () => {
  it('leaves ordinary text alone, whatever the language', () => {
    const text = 'src/größe/日本語 👍.ts';
    expect(printable(text)).toBe(text);
  });

  it.each([
    ['terminal escape codes', '\u001b[2Jgone', '\\u{1b}[2Jgone'],
    ['line breaks', 'a\r\nb\u2028c', 'a\\u{d}\\u{a}b\\u{2028}c'],
    ['direction overrides', 'evil\u202egpj.exe', 'evil\\u{202e}gpj.exe'],
    ['zero-width characters', 'ad\u200bmin', 'ad\\u{200b}min'],
    ['invisible tag characters', 'ok\u{e0041}', 'ok\\u{e0041}'],
    ['half of a surrogate pair', 'x\ud800', 'x\\u{d800}'],
  ])('escapes %s', (_name, input, expected) => {
    expect(printable(input)).toBe(expected);
  });
});

it('shows a model without its engine', () => {
  expect(modelLabel('llama-cpp:qwen3.8-27b-q4')).toBe('qwen3.8-27b-q4');
  expect(modelLabel('qwen3.8-27b-q4')).toBe('qwen3.8-27b-q4');
});

it('knows from its id where a model runs, and never says "here" of one it does not know', () => {
  expect(modelPlace('mlx:qwen')).toBe('on this computer');
  expect(modelPlace('openai:gpt-9')).toBe('at OpenAI, through Gezel');
  // Ollama can pass a question on to another computer.
  expect(modelPlace('ollama:qwen')).not.toContain('this computer');
  for (const id of ['mlx:a', 'codex-cli:a', 'a']) expect(isThroughGezel(id)).toBe(false);
  for (const id of ['openai:a', 'ollama:a', 'constructor:a']) expect(isThroughGezel(id)).toBe(true);
});
