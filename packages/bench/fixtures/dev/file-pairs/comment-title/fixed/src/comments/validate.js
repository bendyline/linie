const MAX_TITLE = 200;
// Words with single spaces between them.
const TITLE = /^\w+(?:\s\w+)*$/;

/** Runs in the web server for every comment that a visitor posts. */
export function validateComment({ title, text }) {
  const problems = [];
  if (typeof title !== 'string' || title.length > MAX_TITLE) problems.push('title');
  else if (!TITLE.test(title)) problems.push('title');
  if (typeof text !== 'string' || text.length === 0 || text.length > 50_000) problems.push('text');
  return problems;
}
