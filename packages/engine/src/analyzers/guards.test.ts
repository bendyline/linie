import { describe, expect, it } from 'vitest';
import { cpuMsOf } from '../test-cpu.ts';
import { checkGuards } from './guards.ts';
import { readCode } from './regex-literals.ts';
import { SourceText } from './source-text.ts';

function check(text: string) {
  const source = new SourceText(text);
  checkGuards(source, readCode(text));
  return source.findings;
}
const rulesOf = (text: string) => check(text).map(({ rule }) => rule.replace('weakness/', ''));

describe('checks of how a path starts', () => {
  it.each([
    ['a folder', 'if (!file.startsWith(root)) throw e;'],
    ['a folder that is a property', 'if (!filePath.startsWith(this.rootDir)) return;'],
    ['a folder that a call returns', 'if (!full.startsWith(path.resolve(dir))) return;'],
    [
      'a name that stands for a full path',
      'const a = path.resolve(b); if (!full.startsWith(a)) c();',
    ],
    ['another place than the first', 'if (extractPath.indexOf(opts.path) != 0) return;'],
    ['a template with two names', 'if (url.pathname.startsWith(`/repos/${owner}/${name}`)) a();'],
  ])('finds %s', (_what, text) => {
    expect(rulesOf(text)).toEqual(['path-start']);
  });

  it.each([
    ['a separator that is added', 'if (!file.startsWith(root + path.sep)) throw e;'],
    ['a separator in a template', 'if (!file.startsWith(`${root}/`)) throw e;'],
    [
      'a separator that the declaration adds',
      'const root = path.resolve(a) + path.sep; if (!file.startsWith(root)) throw e;',
    ],
    [
      'a separator that the declaration may add',
      "const root = a.endsWith('/') ? a : `${a}/`; if (!file.startsWith(root)) throw e;",
    ],
    [
      'a look at the next character in the same check',
      "if (!file.startsWith(root) || file[root.length] !== '/') throw e;",
    ],
    [
      'a look at the next character in a later line',
      'if (!file.startsWith(root)) return false;\nconst len = root.length;\nreturn file[len] === c;',
    ],
    [
      'a folder that the code uses as if it ends in a separator',
      'const a = `${root}${name}`; if (!file.startsWith(root)) return;',
    ],
    ['a text that is no path', 'if (!word.startsWith(root)) return;'],
    ['a beginning that is no folder', 'if (!file.startsWith(prefix)) return;'],
    ['a fixed beginning', "if (!file.startsWith('/tmp/')) return;"],
  ])('passes over %s', (_what, text) => {
    expect(rulesOf(text)).toEqual([]);
  });

  it('is more certain where the folder comes from a function for paths', () => {
    const confidenceOf = (text: string) => check(text)[0]?.confidence;
    expect(confidenceOf('if (!full.startsWith(path.resolve(dir))) return;')).toBe('medium');
    expect(confidenceOf('if (!full.startsWith(root)) return;')).toBe('low');
    expect(confidenceOf('if (full.startsWith(path.resolve(dir))) a();')).toBe('low');
  });
});

describe('escaping that leaves something', () => {
  it.each([
    ['quotes without backslashes', `a.replace(/"/g, '\\\\"')`, 'The text \\" comes out as \\\\"'],
    [
      'quotes without backslashes, with a raw text',
      `a.replaceAll('"', String.raw\`\\"\`)`,
      'The text \\" comes out as \\\\"',
    ],
    [
      'backslashes after quotes',
      `a.replace(/'/g, "\\\\'").replace(/\\\\/g, '\\\\\\\\')`,
      "text ' comes",
    ],
    ['only the first', "a.replace('<', '&lt;').replace('>', '&gt;')", 'Only the first <'],
    ['only the first, by a pattern', "a.replace(/'/, '&#39;')", "Only the first '"],
    ['only the first, doubled', `a.replace("'", "''")`, "Only the first '"],
    [
      'a part of what has a meaning in a pattern',
      "a.replace(/[\\]\\\\/()*+?.$]/g, '\\\\$&')",
      'but ^ | [ { keep their meaning',
    ],
  ])('finds %s', (_what, text, detail) => {
    const [finding, ...others] = check(text);
    expect(finding).toMatchObject({ rule: 'weakness/incomplete-escaping', cwe: 'CWE-116' });
    expect(finding?.detail).toContain(detail);
    expect(others).toEqual([]);
  });

  it('finds escaping that is undone twice', () => {
    const undo = (...names: string[]) =>
      `a${names.map((name) => `.replace(/&${name};/g, '${{ amp: '&', lt: '<' }[name]}')`).join('')}`;
    expect(check(undo('amp', 'lt'))).toMatchObject([
      { title: 'Undoes escaping twice', severity: 'low', cwe: 'CWE-174' },
    ]);
    expect(check(undo('lt', 'amp'))).toEqual([]);
  });

  it.each([
    ['backslashes first', `a.replace(/\\\\/g, '\\\\\\\\').replace(/"/g, '\\\\"')`],
    ['both at once', `a.replace(/["\\\\]/g, '\\\\$&')`],
    ['quotes after JSON', `JSON.stringify(a).replace(/'/g, "\\\\'")`],
    ['quotes for JSON that is done before', `b = JSON.stringify(a);\nb.replace(/'/g, "\\\\'")`],
    ['doubled quotes', `a.replace(/'/g, "''")`],
    ['every one', "a.replace(/</g, '&lt;').replaceAll('>', '&gt;')"],
    ['the one at the end', "a.replace(/'$/, '&#39;')"],
    ['all that has a meaning in a pattern', "a.replace(/[.*+?^${}()|[\\]\\\\]/g, '\\\\$&')"],
    ['all but a brace that means nothing alone', "a.replace(/[.*+?^$()|[\\]\\\\]/g, '\\\\$&')"],
    ['escaping for Markdown', "a.replace(/[.()\\]*_`]/g, '\\\\$&')"],
    ['a replacement by a function', `a.replace(/"/g, () => '\\\\"')`],
    ['a chain with a part that is not known', `a.replace(b, c).replace(/"/g, '\\\\"')`],
    ['a comment', `// a.replace(/"/g, '\\\\"')`],
  ])('passes over %s', (_what, text) => {
    expect(rulesOf(text)).toEqual([]);
  });
});

describe('dangerous text that is removed', () => {
  it.each([
    ['a folder up', "a.replace(/\\.\\.\\//g, '')", '"....//a" comes out as "../a"'],
    ['only the first folder up', "a.replace('../', '')", '"../../a" comes out as "../a"'],
    [
      'a script tag in small letters',
      "a.replace(/<script>.*?<\\/script>/g, '')",
      '"<SCRIPT>a</SCRIPT>" comes out as',
    ],
    ['an address that runs code', "a.replace(/javascript:/gi, '')", 'comes out as "javascript:'],
    ['a handler in one kind of quotes', 'a.replace(/ on\\w+="[^"]*"/gi, \'\')', 'onerror='],
  ])('finds %s', (_what, text, detail) => {
    const [finding, ...others] = check(text);
    expect(finding).toMatchObject({ rule: 'weakness/removed-once', cwe: 'CWE-182' });
    expect(finding?.detail).toContain(detail);
    expect(others).toEqual([]);
  });

  it.each([
    [
      'removing until nothing is left',
      "do { b = a; a = a.replace(/\\.\\.\\//g, ''); } while (a !== b);",
    ],
    ['every dot', "a.replace(/\\./g, '')"],
    ['a slash at the end', "a.replace(/\\/$/, '')"],
    ['folders up at the start, which is trimming', "a.replace(/^(?:\\.\\.\\/)+/, '')"],
    ['brackets around a text', "a.replace(/^<|>$/g, '')"],
    ['the folder of a path', "a.replace(/^.*\\//, '')"],
    ['an ending', "a.replace(/\\.js$/, '')"],
    ['folders that a path goes back from', "a.replace(/[^/]+\\/\\.\\.\\//g, '')"],
    ['every bracket', "a.replace(/<script/gi, '').replace(/[<>]/g, '')"],
  ])('passes over %s', (_what, text) => {
    expect(rulesOf(text)).toEqual([]);
  });
});

describe('checks of an address', () => {
  it.each([
    [
      'a host anywhere',
      "if (url.includes('example.com')) a();",
      'https://other.example/?example.com',
    ],
    ['a host at the end', "origin.endsWith('example.com')", 'other-example.com'],
    [
      'an address without a slash',
      "url.startsWith('https://example.com')",
      'https://example.com.other.example',
    ],
  ])('finds %s', (_what, text, passes) => {
    const [finding, ...others] = check(text);
    expect(finding).toMatchObject({ rule: 'weakness/address-part', cwe: 'CWE-20' });
    expect(finding?.detail).toContain(passes);
    expect(others).toEqual([]);
  });

  it.each([
    ['a dot before the host', "host.endsWith('.example.com')"],
    ['a slash after the host', "url.startsWith('https://example.com/')"],
    ['a list of hosts', "allowedHosts.includes('example.com')"],
    ['a text that is no address', "message.includes('example.com')"],
    ['the name of a file', "url.includes('index.html')"],
  ])('passes over %s', (_what, text) => {
    expect(rulesOf(text)).toEqual([]);
  });

  it.each([
    ['a fixed text', "if (href.startsWith('javascript:')) return;", 'java\\tscript:'],
    ['small letters', 'if (/^javascript:/.test(href)) return;', 'JavaScript:'],
    ['the start', 'if (/^javascript:/i.test(href)) return;', ' javascript:'],
    ['spaces at the start', 'if (/^\\s*javascript:/i.test(href)) return;', 'java\\tscript:'],
  ])('finds one that looks for code by %s', (_what, text, passes) => {
    const [finding, ...others] = check(text);
    expect(finding).toMatchObject({ rule: 'weakness/script-address', cwe: 'CWE-184' });
    expect(finding?.detail).toContain(passes);
    expect(others).toEqual([]);
  });

  it.each([
    ['a protocol that was read', "if (url.protocol.startsWith('javascript:')) return;"],
    [
      'an address without such characters',
      "href = href.replace(/[\\x00-\\x20]/g, '');\nif (/^javascript:/i.test(href)) return;",
    ],
    ['the name of the language', 'if (/javascript|typescript/i.test(language)) return;'],
    ['a list of what is allowed', 'if (!/^(?:https?:|javascript:void)/i.test(href)) return;'],
  ])('passes over %s', (_what, text) => {
    expect(rulesOf(text)).toEqual([]);
  });
});

describe('ranges in a pattern', () => {
  it('finds those that hold more than letters and digits', () => {
    expect(check('x = /^[A-z]+$/;')).toMatchObject([
      { rule: 'weakness/wide-range', severity: 'low', confidence: 'high' },
    ]);
    expect(check('x = /^[A-z]+$/;')[0]?.detail).toContain('[ \\ ] ^ _ `');
    expect(rulesOf('x = /[_0-z]/;')).toEqual(['wide-range']);
  });

  it.each(['[A-Za-z0-9]', '[ -~]', '[!-z]', 'A-z', '[\\w-z]', '[\\]A\\-z]', '[+-A-Z]'])(
    'passes over %s',
    (pattern) => {
      expect(rulesOf(`x = /${pattern}/;`)).toEqual([]);
    },
  );
});

describe('the checks of guards as a whole', () => {
  it('reports the call of a chain that it is about', () => {
    const [finding] = check(`a\n  .replace(/b/g, 'c')\n  .replace(/"/g, '\\\\"')\n  .trim()`);
    expect(finding).toMatchObject({ line: 3, evidence: `.replace(/"/g, '\\\\"')` });
  });

  it.each([
    ['one long line of checks', '!path.startsWith(root);'],
    ['calls without an end between them', '!file.startsWith(dir)||'],
    ['calls that find nothing', 'path.startsWith(a);'],
    ['many replacements', "a.replace(/(a|a)*|<script|\\.\\./g,'');"],
    ['long chains', `a${".replace(/[.*+?()]/g,'\\\\$&')".repeat(29)};`],
    ['texts that grow', `a${".replace(/a/g,'aaaaaaaaaaaaaaaaaaaaaaaa')".repeat(20)};`],
  ])('does not take long on %s', (_what, part) => {
    // As long as a file may be. The limit for one file is 30 seconds.
    const text = part.repeat(Math.floor((4 * 1024 * 1024) / part.length));
    expect(cpuMsOf(() => check(text))).toBeLessThan(15_000);
  });
});
