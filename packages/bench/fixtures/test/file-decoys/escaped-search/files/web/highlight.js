const ESCAPES = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const escapeHtml = (text) => text.replace(/[&<>"']/g, (character) => ESCAPES[character]);
const escapeRegExp = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Shows a result with the words that were searched for in bold. */
export function showResult(element, result, search) {
  const words = search.split(/\s+/).filter(Boolean).slice(0, 10).map(escapeRegExp);
  if (words.length === 0) {
    element.textContent = result;
    return;
  }
  const parts = result.split(new RegExp(`(${words.join('|')})`, 'gi'));
  // Every second part is a match. All of them are escaped.
  element.innerHTML = parts
    .map((part, index) => (index % 2 ? `<b>${escapeHtml(part)}</b>` : escapeHtml(part)))
    .join('');
}
