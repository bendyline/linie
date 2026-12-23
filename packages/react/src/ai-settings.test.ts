import { DEFAULT_SETTINGS, type SettingsChanges, changeSettings } from '@bendyline/linie';
import { expect, it } from 'vitest';
import { whileClosed } from './ai-settings.tsx';

const chosen = (...changes: SettingsChanges[]) => changes.reduce(changeSettings, DEFAULT_SETTINGS);
const own = { model: 'mlx:a', modelName: 'Own' };
const cloud = { model: 'openai:gpt-9', modelName: 'GPT 9' };

it('says that nothing reads files while Gezel is closed, when the chosen model needs it', () => {
  // Whatever was chosen before, because no other model takes over.
  for (const settings of [chosen(cloud), chosen(own, cloud)]) {
    expect(whileClosed(settings)).toContain(
      'GPT 9 runs only through Gezel. While Gezel is closed, no model reads files',
    );
  }
});

it('says nothing about it for any other choice', () => {
  for (const settings of [DEFAULT_SETTINGS, chosen(own), chosen(cloud, own)]) {
    expect(whileClosed(settings)).toBeNull();
  }
});
