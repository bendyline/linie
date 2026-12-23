import { execFile } from 'node:child_process';
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { Engine } from '@bendyline/linie-engine';
import { _electron, expect, test } from '@playwright/test';

test('lists wording apart from findings, and forgets what is OK', async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'linie-e2e-wording-'));
  const home = join(scratch, 'home');
  const folder = join(scratch, 'project');
  await mkdir(folder);
  await writeFile(
    join(folder, 'a.js'),
    '// a dumb idea\n// dumb again\neval(input); // ask greta.olsen@fjordbank.no\n',
  );
  const engine = new Engine({ home });
  engine.addFolder(folder);
  await engine.close();

  const app = await _electron.launch({
    executablePath: createRequire(import.meta.url)('electron') as string,
    args: [resolve(import.meta.dirname, '..'), `--user-data-dir=${join(scratch, 'profile')}`],
    env: { ...(process.env as Record<string, string>), LINIE_HOME: home },
  });
  try {
    const page = await app.firstWindow();
    await page
      .getByRole('navigation', { name: 'What Linie checks' })
      .getByRole('button', { name: /^project/ })
      .click();
    // With the workers from the bundle, one of which would be missing if nobody listed it there.
    await page.getByRole('button', { name: 'Scan: Checks only' }).click();
    const findings = page.getByRole('list', { name: 'Findings' });
    await expect(findings.getByRole('button')).toHaveCount(1);

    await page.getByRole('button', { name: 'Wording', exact: true }).click();
    const list = page.getByRole('list', { name: 'Wording' });
    await expect(list.getByRole('button')).toHaveCount(2);
    await expect(list).toContainText('Private details');
    await expect(list).toContainText('greta.olsen@fjordbank.no');
    await expect(list).toContainText('Mild word, 2 places');
    await expect(page.locator('.linie-status')).toContainText('Read 1 of 1 file');
    await expect(page.getByRole('region', { name: 'File content' })).toContainText('a.js');
    const pictures = process.env.LINIE_SCREENSHOTS;
    for (const colorScheme of pictures ? (['light', 'dark'] as const) : []) {
      await page.emulateMedia({ colorScheme });
      await page.screenshot({ path: join(pictures as string, `wording-${colorScheme}.png`) });
    }
    await page.emulateMedia({ colorScheme: null });

    // Each press goes on to the next one, and the button keeps the focus.
    const text = page.getByRole('article', { name: 'Selected text' });
    await text.getByRole('button', { name: "It's OK" }).click();
    await expect(text).toContainText('// a dumb idea');
    await text.getByRole('button', { name: 'OK in this project' }).press('Enter');
    await expect(page.getByText('Nothing to look at here.')).toBeVisible();

    await page.getByRole('checkbox', { name: 'Reviewed and excluded items' }).check();
    const allowed = page.getByRole('list', { name: 'Reviewed and excluded items' });
    await expect(allowed).toContainText('In this project, 2 places here');
    await allowed.getByRole('button', { name: 'Show again' }).first().click();
    await expect(allowed.getByRole('listitem')).toHaveCount(1);
    await page.getByRole('checkbox', { name: 'Reviewed and excluded items' }).uncheck();
    await expect(list.getByRole('button')).toHaveCount(1);

    // None of this is about security.
    await page.getByRole('button', { name: 'Findings', exact: true }).click();
    await expect(findings.getByRole('button')).toHaveCount(1);

    await page.getByRole('button', { name: 'Settings…' }).click();
    const settings = page.getByRole('dialog', { name: 'Settings' });
    await settings.getByLabel('Names to look for, one on each line').fill('Fjordbank\nFjordbank');
    if (pictures) await page.screenshot({ path: join(pictures, 'wording-settings.png') });
    const look = settings.getByRole('checkbox', { name: 'Have the model look at pictures too' });
    await expect(look).not.toBeChecked();
    await look.check();
    await settings.getByRole('button', { name: 'Done' }).click();
    const saved = async () => JSON.parse(await readFile(join(home, 'settings.json'), 'utf8'));
    await expect.poll(async () => (await saved()).privateNames).toEqual(['Fjordbank']);
    expect(await saved()).toMatchObject({ reviewPictures: true, reviewWording: false });
  } finally {
    await app.close();
    await rm(scratch, { recursive: true, force: true, maxRetries: 5 });
  }
});

/** 70 by 70 points of one color, as an app other than Linie wrote them. */
const PICTURES = {
  png: 'iVBORw0KGgoAAAANSUhEUgAAAEYAAABGCAIAAAD+THXTAAAAAXNSR0IArs4c6QAAAERlWElmTU0AKgAAAAgAAYdpAAQAAAABAAAAGgAAAAAAA6ABAAMAAAABAAEAAKACAAQAAAABAAAARqADAAQAAAABAAAARgAAAABuJQAYAAAByWlUWHRYTUw6Y29tLmFkb2JlLnhtcAAAAAAAPHg6eG1wbWV0YSB4bWxuczp4PSJhZG9iZTpuczptZXRhLyIgeDp4bXB0az0iWE1QIENvcmUgNi4wLjAiPgogICA8cmRmOlJERiB4bWxuczpyZGY9Imh0dHA6Ly93d3cudzMub3JnLzE5OTkvMDIvMjItcmRmLXN5bnRheC1ucyMiPgogICAgICA8cmRmOkRlc2NyaXB0aW9uIHJkZjphYm91dD0iIgogICAgICAgICAgICB4bWxuczpleGlmPSJodHRwOi8vbnMuYWRvYmUuY29tL2V4aWYvMS4wLyI+CiAgICAgICAgIDxleGlmOkNvbG9yU3BhY2U+MTwvZXhpZjpDb2xvclNwYWNlPgogICAgICAgICA8ZXhpZjpQaXhlbFhEaW1lbnNpb24+NzA8L2V4aWY6UGl4ZWxYRGltZW5zaW9uPgogICAgICAgICA8ZXhpZjpQaXhlbFlEaW1lbnNpb24+NzA8L2V4aWY6UGl4ZWxZRGltZW5zaW9uPgogICAgICA8L3JkZjpEZXNjcmlwdGlvbj4KICAgPC9yZGY6UkRGPgo8L3g6eG1wbWV0YT4Kx38odwAAAMdJREFUaAXtksEJwDAMxJruP44HLBlBL1GjvA+EpZyZeXa9d9c595pO+kPTKlVJMdDHU7RDaJWgMGVeJUU7hFYJClPmVVK0Q2iVoDBlXiVFO4RWCQpT5lVStENolaAwZV4lRTuEVgkKU+ZVUrRDaJWgMGVeJUU7hFYJClPmVVK0Q2iVoDBlXiVFO4RWCQpT5lVStENolaAwZV4lRTuEVgkKU+ZVUrRDaJWgMGVeJUU7hFYJClPmVVK0Q2iVoDBlXiVFO4QurPQBt6UCqBiMy1QAAAAASUVORK5CYII=',
  jpeg: '/9j/4AAQSkZJRgABAQAASABIAAD/4QBMRXhpZgAATU0AKgAAAAgAAYdpAAQAAAABAAAAGgAAAAAAA6ABAAMAAAABAAEAAKACAAQAAAABAAAARqADAAQAAAABAAAARgAAAAD/7QA4UGhvdG9zaG9wIDMuMAA4QklNBAQAAAAAAAA4QklNBCUAAAAAABDUHYzZjwCyBOmACZjs+EJ+/8AAEQgARgBGAwEiAAIRAQMRAf/EAB8AAAEFAQEBAQEBAAAAAAAAAAABAgMEBQYHCAkKC//EALUQAAIBAwMCBAMFBQQEAAABfQECAwAEEQUSITFBBhNRYQcicRQygZGhCCNCscEVUtHwJDNicoIJChYXGBkaJSYnKCkqNDU2Nzg5OkNERUZHSElKU1RVVldYWVpjZGVmZ2hpanN0dXZ3eHl6g4SFhoeIiYqSk5SVlpeYmZqio6Slpqeoqaqys7S1tre4ubrCw8TFxsfIycrS09TV1tfY2drh4uPk5ebn6Onq8fLz9PX29/j5+v/EAB8BAAMBAQEBAQEBAQEAAAAAAAABAgMEBQYHCAkKC//EALURAAIBAgQEAwQHBQQEAAECdwABAgMRBAUhMQYSQVEHYXETIjKBCBRCkaGxwQkjM1LwFWJy0QoWJDThJfEXGBkaJicoKSo1Njc4OTpDREVGR0hJSlNUVVZXWFlaY2RlZmdoaWpzdHV2d3h5eoKDhIWGh4iJipKTlJWWl5iZmqKjpKWmp6ipqrKztLW2t7i5usLDxMXGx8jJytLT1NXW19jZ2uLj5OXm5+jp6vLz9PX29/j5+v/bAEMAGxsbGxsbLxsbL0IvLy9CWUJCQkJZcFlZWVlZcIhwcHBwcHCIiIiIiIiIiKOjo6Ojo76+vr6+1dXV1dXV1dXV1f/bAEMBISMjNjI2XTIyXd+XfJff39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f39/f3//dAAQABf/aAAwDAQACEQMRAD8Av0UUUAFFFFABRRRQAUUUUAFFFFAH/9C/RRRQAUUUUAFFFFABRRRQAUUUUAf/0b9FFFABRRRQAUUUUAFFFFABRRRQB//Sv0UUUAFFFFABRRRQAUUUUAFFFFAH/9O/RRRQAUUUUAFFFFABRRRQAUUUUAf/2Q==',
};

/**
 * Runs in Electron as the app does, because both ends of the channel need the same V8. Prints what
 * became of each picture.
 */
const REDRAW = `
const { fork } = require('node:child_process');
const [worker, pictures] = process.argv.slice(1);
const execArgv = ['--permission', '--allow-fs-read=*', '--allow-worker'];
const child = fork(worker, ['2000'], { execArgv, serialization: 'advanced' });
const jobs = Object.entries(JSON.parse(pictures));
const next = () => {
  const job = jobs.shift();
  if (!job) return child.kill();
  child.once('message', ({ response, error }) => {
    const start = response?.png && Buffer.from(response.png).toString('latin1', 1, 4);
    console.log(job[0], response?.status ?? error, start);
    next();
  });
  child.send({ id: 1, request: { content: Buffer.from(job[1], 'base64') } });
};
next();
`;

test('can redraw pictures with what is in the bundle', async () => {
  // As the app starts it for a model, which this test has none of.
  const worker = resolve(import.meta.dirname, '../dist/main/pictures/worker.js');
  const { stdout } = await promisify(execFile)(
    createRequire(import.meta.url)('electron') as string,
    ['-e', REDRAW, worker, JSON.stringify(PICTURES)],
    { env: { ELECTRON_RUN_AS_NODE: '1' }, timeout: 20_000 },
  );
  expect(stdout.trim().split('\n')).toEqual(
    Object.keys(PICTURES).map((name) => `${name} drawn PNG`),
  );
});
