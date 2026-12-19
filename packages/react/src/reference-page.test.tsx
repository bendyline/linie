import type { LinieHost } from '@bendyline/linie';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { ReferencePage } from './reference-page.tsx';
import type { ReferenceControl } from './use-reference.ts';

const control: ReferenceControl = {
  state: { copy: null, canUpdate: true },
  found: undefined,
  isLooking: false,
  download: null,
  problem: null,
  look: async () => {},
  update: async () => {},
};
const show = (change: Partial<ReferenceControl>) =>
  renderToStaticMarkup(
    <ReferencePage
      host={{} as LinieHost}
      control={{ ...control, ...change }}
      articleId={null}
      onOpen={() => {}}
    />,
  );

it('offers an update only when Linie can check it', () => {
  expect(show({ state: { copy: null, canUpdate: false } })).not.toContain('<button');
  expect(show({})).toContain('Look for an update');
});

it('asks before it downloads, and says how large it is', () => {
  expect(show({ isLooking: true })).toContain('disabled');
  expect(show({ found: { version: '2026.12.2', bytes: 88_000_000 } })).toContain(
    'Get 2026.12.2 (88.0 MB)',
  );
  expect(show({ found: null })).toContain('This is the newest version.');
});

it('shows how far it is, or why it failed', () => {
  const progress = { message: 'Downloading', percent: 50, bytes: { done: 44e6, total: 88e6 } };
  expect(show({ download: progress })).toContain('44.0 MB of 88.0 MB');
  expect(show({ problem: 'github.com answered 500' })).toContain('github.com answered 500');
});
