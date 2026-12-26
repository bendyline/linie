import type { CorpusSummary, LinieHost } from '@bendyline/linie';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { LinieApp } from './app.tsx';
import { CorpusView } from './corpus-view.tsx';

/** Nothing has an answer yet, as when the app has just started. */
const host = new Proxy({} as LinieHost, { get: () => () => new Promise(() => {}) });

const count = (html: string, part: string) => html.split(part).length - 1;

it('shows an outline in the sidebar and on the page until it knows what there is', () => {
  const html = renderToStaticMarkup(
    <LinieApp host={host} appInfo={{ name: 'Linie', version: '1.0.0' }} />,
  );
  const at = html.indexOf('<main');
  expect(count(html.slice(0, at), 'linie-ghost')).toBe(3);
  expect(count(html.slice(at), 'linie-ghost')).toBe(6);
  expect(html.slice(at)).toContain('Loading…');
  expect(html).not.toContain('Nothing to check yet');
});

describe('a project whose result is not there yet', () => {
  const render = (files: number | null, path?: string) =>
    renderToStaticMarkup(
      <CorpusView
        host={host}
        summary={
          {
            corpus: {
              id: 'c',
              name: 'app',
              source: { kind: 'folder', path: '/app' },
              settings: {},
            },
            files,
            scan: null,
          } as CorpusSummary
        }
        target={{ corpusId: 'c', ...(path ? { path } : {}) }}
        progress={null}
        partProgress={null}
        comparisons={[]}
        isGitHubConnected={false}
        failure={null}
        attempt={async () => {}}
        hasModel={false}
        model={null}
        onChooseModel={() => {}}
        onOpen={() => {}}
        onAdded={async () => {}}
        onSettingsChanged={async () => {}}
        onRemoved={() => {}}
      />,
    );

  it('does not say that it was never checked', () => {
    const html = render(5);
    expect(html).not.toContain('Not checked yet');
    expect(html).toContain('Loading…');
    expect(count(html, 'linie-ghost')).toBe(3);
    // The wall will have a block for each of so few files, and its outline has as many.
    expect(count(html, 'linie-wall-pending')).toBe(5);
  });

  it('has the outline of a wall only where a wall will be', () => {
    const html = render(5, 'src/a.ts');
    expect(html).toContain('Loading…');
    expect(html).not.toContain('linie-wall-pending');
    expect(render(0)).not.toContain('linie-wall-pending');
  });

  it('says at once when it was never checked', () => {
    const html = render(null);
    expect(html).toContain('Not checked yet');
    expect(html).not.toContain('Loading…');
    expect(html).not.toContain('linie-ghost');
  });
});
