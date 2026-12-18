import { readFileSync } from 'node:fs';
import { Command } from 'commander';

const manifest = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8')) as {
  version: string;
};

export function createProgram(): Command {
  return new Command('linie')
    .description('Local-first security scanner. No scan commands exist yet; see docs/roadmap.md.')
    .version(manifest.version)
    .action((_options, command: Command) => command.help());
}
