import { expect, it } from 'vitest';
import { DEFAULT_SETTINGS, SettingsSchema, changeSettings, withoutGezel } from './settings.ts';

it('never gives a model the name of another one', () => {
  const first = changeSettings(DEFAULT_SETTINGS, { model: 'a', modelName: 'Model A' });
  expect(first).toMatchObject({ model: 'a', modelName: 'Model A' });
  expect(changeSettings(first, { recheckDaily: false })).toMatchObject({ modelName: 'Model A' });
  expect(changeSettings(first, { model: 'b' })).toMatchObject({ model: 'b', modelName: null });
  expect(changeSettings(first, { model: null })).toMatchObject({ model: null, modelName: null });
});

it('forgets a model of Gezel without Gezel, puts no other in its place, and keeps any other choice', () => {
  const choose = (model: string) => ({
    ...changeSettings(DEFAULT_SETTINGS, { model, modelName: 'A' }),
    ...{ useGezel: true, elsewhere: { runsOn: 'cloud' as const, who: 'OpenAI' } },
  });
  expect(withoutGezel(choose('openai:a'))).toEqual(DEFAULT_SETTINGS);
  expect(withoutGezel(choose('mlx:a'))).toMatchObject({ model: 'mlx:a', useGezel: false });
});

it('reads settings from before Gezel could be connected', () => {
  const { useGezel: _, ...old } = DEFAULT_SETTINGS;
  expect(SettingsSchema.parse(old)).toEqual(DEFAULT_SETTINGS);
});
