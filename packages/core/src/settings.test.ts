import { expect, it } from 'vitest';
import { DEFAULT_SETTINGS, changeSettings } from './settings.ts';

it('never gives a model the name of another one', () => {
  const first = changeSettings(DEFAULT_SETTINGS, { model: 'a', modelName: 'Model A' });
  expect(first).toMatchObject({ model: 'a', modelName: 'Model A' });
  expect(changeSettings(first, { recheckDaily: false })).toMatchObject({ modelName: 'Model A' });
  expect(changeSettings(first, { model: 'b' })).toMatchObject({ model: 'b', modelName: null });
  expect(changeSettings(first, { model: null })).toMatchObject({ model: null, modelName: null });
});
