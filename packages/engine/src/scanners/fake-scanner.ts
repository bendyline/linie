import { createHash } from 'node:crypto';
import { existsSync } from 'node:fs';
import { readFile, readdir, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { makeTar } from '../npm/fake-registry.ts';
import { gitleaks } from './gitleaks.ts';
import type { RunInSandboxOptions, Sandbox, SandboxResult } from './sandbox.ts';
import type { Scanner } from './scanner.ts';

const sha256 = (content: Buffer) => createHash('sha256').update(content).digest('hex');
const EXITED = { outcome: 'exited', signal: null, stdout: '', stderr: '', durationMs: 1 } as const;
/** Its own kind of secret, and one that Linie knows too. */
const SECRET = /fake_[a-z0-9]{12}|AKIA[A-Z2-7]{16}/g;

/** One start of the scanner, with the copies it was given. */
export interface FakeRun {
  options: RunInSandboxOptions;
  files: Record<string, string>;
}

/**
 * Gitleaks as Linie knows it, for tests: a download, and a sandbox that starts no program. It
 * finds every `fake_` with twelve letters or digits, and keys of AWS. As the real one can, it skips a file
 * without a word: one with `UNREAD` in it. It fails on a file with `CRASH` in it.
 */
export class FakeScanner {
  readonly #program = Buffer.from('not a program');
  readonly archive = makeTar([
    { name: 'LICENSE', content: 'MIT' },
    { name: 'gitleaks', content: this.#program },
  ]);
  readonly requests: string[] = [];
  readonly runs: FakeRun[] = [];
  /** Why this computer has no sandbox, or null when it has one. */
  refuses: string | null = null;
  /** It fails whatever it is given. */
  isBroken = false;

  readonly scanner: Scanner = {
    ...gitleaks,
    downloads: {
      [`${process.platform}-${process.arch}`]: {
        url: 'https://github.com/gitleaks/gitleaks/releases/download/v0/fake.tar.gz',
        bytes: this.archive.length,
        sha256: sha256(this.archive),
        program: 'gitleaks',
        programSha256: sha256(this.#program),
      },
    },
  };

  /** GitHub, which keeps the files of a release on another server. */
  fetch: typeof fetch = async (input) => {
    const url = String(input);
    this.requests.push(url);
    if (new URL(url).host !== 'github.com') return new Response(new Uint8Array(this.archive));
    const location = 'https://release-assets.githubusercontent.com/fake';
    return new Response(null, { status: 302, headers: { location } });
  };

  readonly sandbox: Sandbox = {
    support: async () =>
      this.refuses === null
        ? { supported: true, boundary: 'macos-seatbelt' }
        : { supported: false, reason: this.refuses },
    run: (options) => this.#run(options),
  };

  async #run(options: RunInSandboxOptions): Promise<SandboxResult> {
    const { args = [], cwd = '' } = options;
    const after = (name: string) => args[args.indexOf(name) + 1] as string;
    if (!existsSync(options.program)) throw new Error('There is no such program');
    const files: Record<string, string> = {};
    for (const name of await readdir(cwd)) files[name] = await readFile(join(cwd, name), 'utf8');
    this.runs.push({ options, files });

    const ended = { ...EXITED, boundary: 'macos-seatbelt' } as const;
    const texts = Object.values(files);
    if (this.isBroken || texts.some((text) => text.includes('CRASH'))) {
      return { ...ended, exitCode: 1 };
    }
    const mark = /linie-[0-9a-f]{32}/.exec(await readFile(after('--config'), 'utf8'))?.[0] ?? '';
    const found = Object.entries(files)
      .filter(([, text]) => !text.includes('UNREAD'))
      .flatMap(([File, text]) =>
        text.split('\n').flatMap((line, index) => {
          const at = { StartLine: index + 1, File };
          return [
            ...(line === mark ? [{ RuleID: 'linie-mark', Match: mark, Secret: mark, ...at }] : []),
            ...[...line.matchAll(SECRET)].map(([Secret]) => ({
              ...{ RuleID: 'fake-token', Match: line, Secret, ...at },
            })),
          ];
        }),
      );
    await writeFile(after('--report-path'), JSON.stringify(found));
    return { ...ended, exitCode: 0 };
  }
}
