import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { Engine } from '@bendyline/linie-engine';
import { _electron, expect, test } from '@playwright/test';
import { makeDeck } from '../../engine/src/test-office.ts';
import { makePdf } from '../../engine/src/test-pdf.ts';

test('reads the text of a document in a process of its own, and shows where a finding is', async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'linie-e2e-documents-'));
  const home = join(scratch, 'home');
  const folder = join(scratch, 'project');
  await mkdir(folder);
  // Joined at run time, so that this file does not itself look like it holds a secret.
  const key = ['AKIA', 'Q3Z7KD2MW5XRVPSA'].join('');
  const picture = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]);
  await writeFile(
    join(folder, 'talk.pptx'),
    makeDeck(['Welcome', `Sign in with ${key}`], { 'ppt/media/image1.png': picture }),
  );
  await writeFile(
    join(folder, 'notes.pdf'),
    makePdf([{ lines: ['Welcome'] }, { lines: ['Nothing here'], outside: 'Nobody sees this' }]),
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
    // Nothing has checked the folder yet, so all of this is what the app did itself.
    await page.getByRole('button', { name: /^Scan: / }).click();
    const finding = page.getByRole('article', { name: 'Selected finding' });
    await expect(finding).toContainText('An AWS access key', { timeout: 20_000 });
    await expect(finding).toContainText('talk.pptx:5 (Slide 2)');
    await expect(finding).not.toContainText(key);

    await page.getByRole('button', { name: 'Files', exact: true }).click();
    await page.getByRole('treeitem').filter({ hasText: 'talk.pptx' }).click();
    const content = page.getByRole('region', { name: 'File content' });
    await expect(content).toContainText('This is the text that Linie read from the document');
    await expect(content).toContainText('[Slide 2]');
    await expect(content).toContainText(`Sign in with ${key}`);
    const about = page.getByRole('region', { name: 'About this file' });
    await expect(about).toContainText('Slide 2, line 5');
    await expect(about).toContainText('Its text, by the built-in checks');
    await expect(about).toContainText('1 part with a picture');

    await page.getByRole('treeitem').filter({ hasText: 'notes.pdf' }).click();
    await expect(content).toContainText('[Page 2 (outside the page)]');
    await expect(content).toContainText('Nobody sees this');
    const pictures = process.env.LINIE_SCREENSHOTS;
    if (pictures) await page.screenshot({ path: join(pictures, 'document.png') });
  } finally {
    await app.close();
    await rm(scratch, { recursive: true, force: true, maxRetries: 5 });
  }
});
