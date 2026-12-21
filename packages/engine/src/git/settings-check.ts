import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { GIT_RUNS } from '../analyzers/project-files.ts';
import { type GitSetting, readGitConfig } from './config.ts';
import { type GitLocation, readText } from './locate.ts';

/** Keys that name a program, beyond the ones the check of project files knows. */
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
    for (const setting of readGitConfig(readText(file) ?? '')) {
      if (runsProgram(setting)) found.push(setting.line);
    }
  }
  if (existsSync(join(location.common, 'objects', 'info', 'alternates'))) {
    found.push('objects/info/alternates, which reads objects of another repository');
  }
  return found.slice(0, MAX_REPORTED);
}

function runsProgram(setting: GitSetting): boolean {
  if (
    (setting.section === 'include' || setting.section === 'includeif') &&
    setting.key === 'path'
  ) {
    return true;
  }
  if (RUNNING_KEYS.has(setting.key)) return true;
  return new RegExp(GIT_RUNS.source, 'i').test(`${setting.key} = ${setting.value ?? ''}`);
}
