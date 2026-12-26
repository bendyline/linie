import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { gitSettings, isInclude, runsProgram } from '../analyzers/git-config.ts';
import { type GitLocation, readText } from './locate.ts';

/** Keys that can lead to a program. Here no value of theirs counts as harmless. */
const RUNNING_KEYS = new Set([
  'driver',
  'command',
  'cmd',
  'alternaterefscommand',
  'packobjectshook',
  'uploadpack',
  'receivepack',
  'vcs',
]);

const MAX_REPORTED = 20;

/**
 * Settings of a repository that would make git start a program, or read settings or objects from
 * somewhere else. Linie reads them itself, so `git` does not run where there are any.
 */
export function settingsThatRun(location: GitLocation): string[] {
  const files = new Set([
    join(location.common, 'config'),
    join(location.common, 'config.worktree'),
    join(location.folder, 'config.worktree'),
  ]);
  const found: string[] = [];
  for (const file of files) {
    const text = readText(file);
    if (text === null && existsSync(file)) found.push(`${file}, which Linie cannot read`);
    for (const setting of gitSettings(text ?? '')) {
      if (isInclude(setting) || RUNNING_KEYS.has(setting.key) || runsProgram(setting)) {
        found.push(setting.line);
      }
      if (found.length >= MAX_REPORTED) return found;
    }
  }
  if (existsSync(join(location.common, 'objects', 'info', 'alternates'))) {
    found.push('objects/info/alternates, which reads objects of another repository');
  }
  return found;
}
