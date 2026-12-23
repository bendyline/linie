import type { Corpus, GitState, LinieHost } from '@bendyline/linie';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { GitTab, type GitTabProps } from './git-tab.tsx';

const corpus = { id: 'c', name: 'app', source: { kind: 'folder', path: '/app' } } as Corpus;
const STATE: GitState = {
  branch: 'topic',
  head: 'a'.repeat(40),
  base: 'main',
  branches: [
    { name: 'topic', remote: false, commit: 'a'.repeat(40) },
    { name: 'main', remote: false, commit: 'b'.repeat(40) },
  ],
  github: { host: 'github.com', owner: 'o', repo: 'r' },
  readBy: 'linie',
  problem: null,
  runs: [],
};

function render(change: Partial<GitTabProps>, git: Partial<GitState> = {}) {
  const asked: string[] = [];
  const host = new Proxy({} as LinieHost, {
    get: (_target, name) => () => {
      asked.push(String(name));
      return new Promise(() => {});
    },
  });
  const html = renderToStaticMarkup(
    <GitTab
      host={host}
      corpus={corpus}
      git={{ ...STATE, ...git }}
      parts={[]}
      isConnected={false}
      attempt={async () => {}}
      onOpen={() => {}}
      onAdded={async () => {}}
      onChanged={() => {}}
      onSettingsChanged={async () => {}}
      {...change}
    />,
  );
  return { text: html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' '), html, asked };
}

it('offers to compare the branch with its base, and to check work not committed', () => {
  const { text } = render({});
  expect(text).toContain('topic is checked out, at commit aaaaaaa.');
  expect(text).toContain('Compare with main');
  expect(text).toContain('Check all changes');
  expect(text).toContain('Check staged changes');
});

it('asks GitHub for nothing before the user connects it', () => {
  const { text, asked } = render({});
  expect(text).toContain('This repository is o/r.');
  expect(text).toContain('Connect GitHub…');
  expect(asked).toEqual([]);
});

it('says when the repository is not on GitHub', () => {
  const { text } = render({ isConnected: true }, { github: null });
  expect(text).toContain('name no repository on GitHub');
  expect(text).not.toContain('Connect GitHub');
});

it('offers git for a repository that Linie cannot read, unless its settings start a program', () => {
  const unreadable = { readBy: null, problem: 'It names objects with SHA-256.' } as const;
  expect(render({}, unreadable).text).toContain('Let git read it…');
  const { text } = render({}, { ...unreadable, runs: ['core.fsmonitor = ./watch'] });
  expect(text).not.toContain('Let git read it');
  expect(text).toContain('core.fsmonitor = ./watch');
});

it('shows what a branch name hides', () => {
  const { html } = render({}, { branch: 'topic\u202eevil' });
  expect(html).not.toContain('\u202e');
});
