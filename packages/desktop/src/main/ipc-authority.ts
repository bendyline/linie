import type { IpcMainInvokeEvent } from 'electron';
import { isTrustedRendererUrl } from './renderer-origin.ts';

/** Throw unless the call came from the main frame of Linie's own page. */
export function assertTrustedSender(
  event: Pick<IpcMainInvokeEvent, 'sender' | 'senderFrame'>,
): void {
  const frame = event.senderFrame;
  if (!frame || frame !== event.sender.mainFrame || !isTrustedRendererUrl(frame.url)) {
    throw new Error('Refused an IPC call from an untrusted frame');
  }
}
