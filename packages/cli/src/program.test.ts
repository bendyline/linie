import { describe, expect, it } from 'vitest';
import manifest from '../package.json' with { type: 'json' };
import { createProgram } from './index.js';

function run(...args: string[]): { output: string; exitCode: number } {
  let output = '';
  const program = createProgram()
    .exitOverride()
    .configureOutput({
      writeOut: (text) => {
        output += text;
      },
      writeErr: (text) => {
        output += text;
      },
    });
  try {
    program.parse(args, { from: 'user' });
    return { output, exitCode: 0 };
  } catch (error) {
    return { output, exitCode: (error as { exitCode: number }).exitCode };
  }
}

describe('linie', () => {
  it('prints the package version', () => {
    expect(run('--version')).toEqual({ output: `${manifest.version}\n`, exitCode: 0 });
  });

  it('prints help', () => {
    const { output, exitCode } = run('--help');
    expect(output).toContain('Usage: linie');
    expect(exitCode).toBe(0);
  });

  it('fails on an unknown option', () => {
    expect(run('--nope').exitCode).toBe(1);
  });
});
