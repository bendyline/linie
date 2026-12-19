import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { Markdown } from './markdown.tsx';

const show = (text: string) => renderToStaticMarkup(<Markdown text={text} />);

it('turns web links and images into text', () => {
  const html = show(
    [
      'Read [the *rules*](https://evil.test/a), <https://plain.test/b> or www.auto.test.',
      '![A chart](https://evil.test/i.png) and [by reference][1], even in **[bold](http://c.test)**.',
      '| A table |\n| --- |\n| [cell](javascript:alert(1)) |',
      '[1]: https://evil.test/d',
    ].join('\n\n'),
  );
  expect(html).not.toMatch(/<a\b|<img\b/);
  expect(html).toContain('</em> (https://evil.test/a)');
  expect(html).toContain('https://plain.test/b or www.auto.test');
  expect(html).not.toContain('(https://plain.test/b)');
  expect(html).toContain('A chart and by reference');
});

it('keeps the label of a link that leads nowhere', () => {
  const html = show('Known for [[Oracle 2024]](https://docs.test/a) years.');
  expect(html).toContain('Oracle 2024');
  expect(html).not.toContain('()');
});

it('joins lines that only wrap in the source, but not those in code', () => {
  const html = show('One line\ngoes *on\nhere*.\n\n```\na\nb\n```');
  expect(html).toContain('One line goes');
  expect(html).toContain('on here');
  expect(html).toMatch(/a\nb/);
});

it('leaves HTML out', () => {
  expect(show('Text <img src=x onerror=alert(1)> more\n\n<script>alert(1)</script>')).not.toMatch(
    /<img|<script|onerror/,
  );
});

it('keeps links between articles', () => {
  expect(show('See [Findings](knowledge://bendyline/linie-help/findings).')).toContain(
    'href="knowledge://bendyline/linie-help/findings"',
  );
});
