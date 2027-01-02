/** The small picture of a shop, as text that fits in a table. */
export async function fetchIcon(address: string): Promise<string> {
  const page = await fetch(new URL('/favicon.ico', address), {
    redirect: 'error',
    signal: AbortSignal.timeout(5_000),
  });
  return Buffer.from(await page.arrayBuffer()).toString('base64').slice(0, 40_000);
}
