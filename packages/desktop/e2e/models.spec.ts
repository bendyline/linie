import { mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { _electron, expect, test } from '@playwright/test';

/** The smallest GGUF that Gezel takes for a chat model. It can be added, but not run. */
function tinyModel(): Buffer {
  const u32 = (value: number) => {
    const bytes = Buffer.alloc(4);
    bytes.writeUInt32LE(value);
    return bytes;
  };
  const u64 = (value: number) => {
    const bytes = Buffer.alloc(8);
    bytes.writeBigUInt64LE(BigInt(value));
    return bytes;
  };
  const text = (value: string) =>
    Buffer.concat([u64(Buffer.byteLength(value)), Buffer.from(value)]);
  const facts: [string, string | number][] = [
    ['general.architecture', 'qwen3'],
    ['general.name', 'Own Reader'],
    ['general.file_type', 15],
    ['qwen3.context_length', 32_768],
    ['qwen3.block_count', 1],
    ['qwen3.embedding_length', 64],
    ['tokenizer.ggml.model', 'gpt2'],
    ['tokenizer.chat_template', '{% for m in messages %}{{ m.content }}{% endfor %}'],
  ];
  const header = Buffer.concat([
    ...[Buffer.from('GGUF'), u32(3), u64(1), u64(facts.length)],
    ...facts.flatMap(([key, value]) => [
      text(key),
      ...(typeof value === 'string' ? [u32(8), text(value)] : [u32(4), u32(value)]),
    ]),
    ...[text('token_embd.weight'), u32(1), u64(32), u32(12), u64(0)],
  ]);
  return Buffer.concat([header, Buffer.alloc(32 - (header.length % 32)), Buffer.alloc(4096, 7)]);
}

test('adds a model from a file, uses it and removes it', async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'linie-e2e-models-'));
  const home = join(scratch, 'home');
  const file = join(scratch, 'Own-Reader-Q4_K_M.gguf');
  await writeFile(file, tinyModel());
  const app = await _electron.launch({
    executablePath: createRequire(import.meta.url)('electron') as string,
    args: [resolve(import.meta.dirname, '..'), `--user-data-dir=${join(scratch, 'profile')}`],
    env: { ...(process.env as Record<string, string>), LINIE_HOME: home },
  });
  try {
    const page = await app.firstWindow();
    const picture = async (name: string) => {
      const folder = process.env.LINIE_SCREENSHOTS;
      if (folder) await page.screenshot({ path: join(folder, `models-${name}.png`) });
    };
    await app.evaluate(({ dialog }, path) => {
      let asked = 0;
      Object.assign(dialog, {
        // The first time, the user changes their mind.
        showOpenDialog: async () => ({ filePaths: asked++ === 0 ? [] : [path] }),
      });
    }, file);
    await page.getByRole('button', { name: 'Settings…' }).click();
    const settings = page.getByRole('dialog', { name: 'Settings' });
    await settings.getByRole('tab', { name: 'AI' }).click();
    const addModel = settings.getByRole('button', { name: 'Add model…' });
    await expect(addModel).toBeEnabled({ timeout: 25_000 });
    await addModel.click();

    const adding = page.getByRole('dialog', { name: 'Add a model' });
    await adding.getByRole('tab', { name: 'Hugging Face' }).click();
    await expect(adding.getByRole('button', { name: 'Look' })).toBeDisabled();
    await adding.getByRole('tab', { name: 'File' }).click();
    const choose = adding.getByRole('button', { name: 'Choose files…' });
    await choose.click();
    await expect(choose).toBeEnabled();
    await expect(adding.getByRole('region')).toHaveCount(0);
    await choose.click();
    const review = adding.getByRole('region', { name: /Own Reader/ });
    await expect(review).toContainText(/Passed \d+ of \d+ checks|Passed all/);
    await picture('file');
    await review.getByRole('button', { name: 'Add this model' }).click();
    await expect(adding.getByRole('status')).toContainText('is in your list of models now');
    await adding.getByRole('button', { name: 'Done' }).click();

    // The first model is used at once, and so is not offered for removal.
    const row = settings.getByRole('listitem').filter({ hasText: 'Own Reader' });
    await expect(row).toContainText('In use');
    await expect(row.getByRole('button', { name: /^Remove/ })).toHaveCount(0);
    await picture('in-use');
    const saved = async () => JSON.parse(await readFile(join(home, 'settings.json'), 'utf8'));
    expect((await saved()).model).toMatch(/^llama-cpp:local-own-reader/);

    await row.getByRole('button', { name: 'Stop using' }).click();
    await row.getByRole('button', { name: /^Remove/ }).click();
    await row.getByRole('button', { name: /^Remove/ }).click();
    await expect(row).toHaveCount(0);
    expect((await saved()).model).toBeNull();
    const models = join(home, 'gezel/engines/llama-cpp/models');
    expect((await readdir(models)).filter((name) => name.startsWith('local-'))).toEqual([]);
  } finally {
    await app.close();
    await rm(scratch, { recursive: true, force: true, maxRetries: 5 });
  }
});

test('asks before files go to a model that is not on this computer', async () => {
  const scratch = await mkdtemp(join(tmpdir(), 'linie-e2e-elsewhere-'));
  const home = join(scratch, 'home');
  // As if it was added before, so that this needs no command line and no sign-in.
  await mkdir(join(home, 'gezel'), { recursive: true });
  await writeFile(
    join(home, 'gezel', 'command-line-models.json'),
    JSON.stringify({ models: [{ cli: 'codex-cli', id: 'gpt-x', name: 'GPT X' }] }),
  );
  const app = await _electron.launch({
    executablePath: createRequire(import.meta.url)('electron') as string,
    args: [resolve(import.meta.dirname, '..'), `--user-data-dir=${join(scratch, 'profile')}`],
    // Nothing to find, whatever is installed on the computer that runs this.
    env: {
      ...(process.env as Record<string, string>),
      ...{ LINIE_HOME: home, PATH: '', Path: '' },
      ...{ APPDATA: scratch, USERPROFILE: scratch, HOME: scratch },
    },
  });
  try {
    const page = await app.firstWindow();
    const picture = async (name: string) => {
      const folder = process.env.LINIE_SCREENSHOTS;
      if (folder) await page.screenshot({ path: join(folder, `elsewhere-${name}.png`) });
    };
    await app.evaluate(({ dialog }) => {
      const asked: string[] = [];
      Object.assign(globalThis, { asked });
      Object.assign(dialog, {
        // The first time, the user does not want it.
        showMessageBox: async (_window: unknown, { message }: { message: string }) => ({
          response: asked.push(message) === 1 ? 1 : 0,
        }),
      });
    });
    const asked = () => app.evaluate(() => Reflect.get(globalThis, 'asked') as string[]);
    const saved = async () => JSON.parse(await readFile(join(home, 'settings.json'), 'utf8'));
    const mark = page.getByRole('button', { name: 'Files go to OpenAI' });

    await page.getByRole('button', { name: 'Settings…' }).click();
    const settings = page.getByRole('dialog', { name: 'Settings' });
    await settings.getByRole('tab', { name: 'AI' }).click();
    await expect(settings).toContainText('Nothing leaves this computer, unless');
    const row = settings.getByRole('listitem').filter({ hasText: 'GPT X' });
    await expect(row).toContainText('Codex · Runs in the cloud', { timeout: 25_000 });
    await settings.getByRole('radio', { name: /Whenever/ }).click();

    await row.getByRole('button', { name: 'Use GPT X' }).click();
    await expect.poll(asked).toEqual(['Send your files to OpenAI?']);
    await expect(row.getByRole('button', { name: 'Use GPT X' })).toBeVisible();
    await expect(mark).toHaveCount(0);
    expect(await saved()).toMatchObject({ model: null, elsewhere: null });
    // The page cannot decide this by itself, whatever it claims.
    const claimed = { model: 'codex-cli:gpt-x', elsewhere: { runsOn: 'cloud', who: 'me' } };
    const answer = await page.evaluate(
      (changes) =>
        Reflect.get(globalThis, 'linieHost')
          .changeSettings(changes)
          .then(
            () => 'changed',
            () => 'refused',
          ),
      claimed,
    );
    expect(answer).toBe('refused');

    await row.getByRole('button', { name: 'Use GPT X' }).click();
    await expect(row).toContainText('In use');
    expect(await saved()).toMatchObject({
      ...{ model: 'codex-cli:gpt-x', modelName: 'GPT X', reviewWhen: 'never' },
      elsewhere: { runsOn: 'cloud', who: 'OpenAI' },
    });
    await expect(settings).toContainText('The files it reads are sent to OpenAI.');
    await expect(settings.getByRole('radio', { name: 'Only when I ask' })).toBeChecked();
    await picture('in-use');

    await settings.getByRole('button', { name: 'Add model…' }).click();
    const adding = page.getByRole('dialog', { name: 'Add a model' });
    await adding.getByRole('tab', { name: 'Command lines' }).click();
    const found = adding.getByRole('listitem');
    await expect(found.filter({ hasText: 'Claude Code' })).toContainText('is not installed');
    // Gezel also looks in /usr/local/bin and /opt/homebrew/bin, which an empty
    // PATH does not hide, so Codex may be found there, without a sign-in.
    await expect(found.filter({ hasText: 'Codex' })).toContainText(
      /is not installed|You are not signed in to Codex/,
    );
    await picture('command-lines');
    await adding.getByRole('button', { name: 'Done' }).click();
    await settings.getByRole('button', { name: 'Done' }).click();

    // Always in view, and it leads to where one can change it.
    await expect(mark).toBeVisible();
    await picture('title-bar');
    await mark.click();
    await row.getByRole('button', { name: 'Stop using' }).click();
    await expect(mark).toHaveCount(0);
    expect(await saved()).toMatchObject({ model: null, elsewhere: null });
  } finally {
    await app.close();
    await rm(scratch, { recursive: true, force: true, maxRetries: 5 });
  }
});
