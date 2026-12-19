import { type Corpus, type Dependencies, type ScanProfile, noStages } from '@bendyline/linie';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { ScanButton, firstChoice, scanChoices } from './scan-button.tsx';

const corpus = (kind: string, scan?: ScanProfile) =>
  ({ source: { kind }, settings: { ignore: [], scan } }) as unknown as Corpus;
const packages = { stages: { ...noStages(), pending: 593 } } as Dependencies;

const names = (...args: Parameters<typeof scanChoices>) =>
  scanChoices(...args).map(({ name }) => name);

it('offers a full scan only for a project that depends on packages', () => {
  expect(names(corpus('folder'), packages)).toEqual(['Core', 'Project', 'Full', 'Checks only']);
  expect(names(corpus('folder'), null)).toEqual(['Core', 'Project', 'Checks only']);
  expect(names(corpus('website'), null)).toEqual(['Core', 'All files', 'Checks only']);
  expect(names(corpus('dependencies'), null)).toEqual(['Core', 'All files', 'Checks only']);
});

it('says what a full scan sends before it starts', () => {
  const full = scanChoices(corpus('folder'), packages).find(({ name }) => name === 'Full');
  expect(full?.text).toContain('the 593 npm packages it depends on');
  expect(full?.text).toContain('Their names go to npm and to OSV');
});

it('starts with the last choice, and else with what works', () => {
  const first = (
    scan: ScanProfile | undefined,
    hasModel: boolean,
    dependencies: Parameters<typeof scanChoices>[1] = packages,
  ) => {
    const item = corpus('folder', scan);
    return firstChoice(item, scanChoices(item, dependencies), hasModel).profile;
  };
  expect(first(undefined, true)).toBe('project');
  expect(first(undefined, false)).toBe('light');
  expect(first('core', true)).toBe('core');
  // A model that was removed does not change what the user wants.
  expect(first('core', false)).toBe('core');
  expect(first('full', true)).toBe('full');
  // Until Linie knows, it does not take the choice away. Once there are no packages, it has to.
  expect(first('full', true, undefined)).toBe('full');
  expect(first('full', true, null)).toBe('project');
});

it('shows the choice on the button, and keeps the list closed', () => {
  const item = corpus('folder', 'core');
  const choices = scanChoices(item, packages);
  const html = renderToStaticMarkup(
    <ScanButton
      choices={choices}
      chosen={firstChoice(item, choices, true)}
      onScan={() => {}}
      onChoose={() => {}}
    />,
  );
  expect(html.replace(/<[^>]+>/g, '')).toBe('Scan: Core');
  expect(html).toContain('aria-expanded="false"');
});
