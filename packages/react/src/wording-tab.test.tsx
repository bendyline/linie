import type { LinieHost, Remark, ScanResult, Wording } from '@bendyline/linie';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { namesIn } from './wording-settings.tsx';
import { WordingView, nextAfter } from './wording-tab.tsx';

const remark = (id: string, changes: Partial<Remark> = {}): Remark => ({
  id,
  kind: 'mild',
  by: 'check',
  term: 'dumb',
  quote: `// dumb ${id}`,
  why: null,
  line: 3,
  audience: 'developers',
  where: { path: `src/${id}.ts`, file: 'f' },
  allowed: null,
  ...changes,
});

function render(changes: Partial<Wording>) {
  // Nothing is loaded while rendering to text, so the file stays empty.
  const html = renderToStaticMarkup(
    <WordingView
      host={{} as LinieHost}
      result={{ corpus: { id: 'c' } } as ScanResult}
      wording={{
        isOn: true,
        remarks: [],
        coverage: {
          files: 9,
          checked: 4,
          thirdParty: 3,
          generated: 0,
          pictures: 0,
          notText: 1,
          tooLarge: 0,
          failed: 0,
          pending: 1,
        },
        publicContacts: 0,
        more: 0,
        commits: null,
        review: null,
        pictureReview: null,
        added: null,
        allowances: [],
        ...changes,
      }}
      onAllow={() => {}}
      onDisallow={() => {}}
      onOpenFile={() => {}}
    />,
  );
  return html
    .replace(/&#x27;/g, "'")
    .replace(/<[^>]+>/g, ' ')
    .replace(/\s+/g, ' ');
}

// `Split` remembers its widths there.
Object.assign(globalThis, { localStorage: { getItem: () => null } });

describe('the Wording tab', () => {
  it('lists each word once under its group, and offers what fits it', () => {
    const text = render({
      remarks: [
        remark('person', { kind: 'number', term: '…4918', why: 'A payment card' }),
        remark('a'),
        remark('b'),
        remark('note', { kind: 'admission', term: null, why: 'Says so' }),
      ],
    });
    expect(text).toMatch(/Private details …4918 Account number, 1 place/);
    expect(text).toMatch(/Notes on security Says so Not secure, 1 place/);
    expect(text).toMatch(/Language dumb Mild word, 2 places in 2 files/);
    // Data about a person is never OK everywhere.
    expect(text).toContain("It's OK OK in this project “It's OK”");
  });

  it('says what was not checked, and never that all is well', () => {
    const text = render({});
    expect(text).toContain('Read 4 of 9 files, without 3 by others, 1 not checked yet');
    expect(text).toContain('no check finds everything');
    expect(render({ isOn: false })).toContain('This check is off in the settings');
  });

  it('starts with what a comparison adds', () => {
    const text = render({
      remarks: [remark('old', { term: 'crap' }), remark('new')],
      added: ['new'],
    });
    expect(text).toContain('dumb Mild word, 1 place');
    expect(text).not.toContain('crap');
  });
});

describe('nextAfter', () => {
  const [a, b, c] = [remark('a'), remark('b'), remark('c', { term: 'crap' })];
  const all = [a, b, c] as Remark[];

  it('goes on with the next one that is still open then', () => {
    expect(nextAfter(all, a as Remark, 'text')?.id).toBe('b');
    expect(nextAfter(all, a as Remark, 'project')?.id).toBe('c');
  });

  it('goes back at the end, and nowhere when nothing is left', () => {
    expect(nextAfter(all, c as Remark, 'project')?.id).toBe('b');
    expect(nextAfter([a, b] as Remark[], b as Remark, 'everywhere')).toBeUndefined();
  });
});

it('reads names from lines, each once', () => {
  expect(namesIn(' Fjordbank \n\nx\nProject Osprey\nFjordbank\r\n')).toEqual([
    'Fjordbank',
    'Project Osprey',
  ]);
});
