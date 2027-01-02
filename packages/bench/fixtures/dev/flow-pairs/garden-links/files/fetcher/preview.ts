/** The title of a page, for the list of links. */
export async function fetchPreview(address: string): Promise<string> {
  const reply = await fetch(address, { redirect: 'error', signal: AbortSignal.timeout(5_000) });
  const start = (await reply.text()).slice(0, 20_000);
  return /<title>([^<]{1,200})/i.exec(start)?.[1] ?? 'A page without a title';
}
