import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { LinieShell } from './index.js';

it('shows the app name and version', () => {
  const html = renderToStaticMarkup(<LinieShell appInfo={{ name: 'Linie', version: '1.2.3' }} />);
  expect(html).toContain('<h1>Linie</h1>');
  expect(html).toContain('1.2.3');
});
