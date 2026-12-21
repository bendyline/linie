// Without this, a visitor could put a script in their name, and it would run for everyone who
// sees it. That was how the attack in the article worked.
export const escape = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;');
