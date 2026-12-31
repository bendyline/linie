/** A copy of a page, which its member can read once the shop has taken it down. */
export async function keepPage(address: string): Promise<string> {
  const page = await fetch(address, { redirect: 'error', signal: AbortSignal.timeout(20_000) });
  if (!page.ok) return '';
  return (await page.text()).slice(0, 500_000);
}
