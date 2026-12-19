import { type BrowserWindow, shell } from 'electron';

const MAX_LENGTH = 2048;

function parseWebAddress(value: string): string | null {
  if (value.length > MAX_LENGTH || !URL.canParse(value)) return null;
  const url = new URL(value);
  if (url.protocol !== 'https:' && url.protocol !== 'http:') return null;
  if (url.username || url.password) return null;
  return url.href;
}

/** Links open in the user's browser. Nothing opens inside the app. */
export function handleLinks(window: BrowserWindow): void {
  window.webContents.setWindowOpenHandler(({ url }) => {
    const address = parseWebAddress(url);
    if (address) void shell.openExternal(address);
    return { action: 'deny' };
  });
}
