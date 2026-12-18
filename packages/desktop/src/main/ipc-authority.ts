import type { IpcMainInvokeEvent } from 'electron';
import { isTrustedRendererUrl } from './renderer-origin.js';

/** Throw unless the call came from the main frame of Linie's own page, with the expected arguments. */
export function assertTrustedCall(
  event: Pick<IpcMainInvokeEvent, 'sender' | 'senderFrame'>,
  args: readonly unknown[],
  expectedArguments: number,
): void {
  const frame = event.senderFrame;
  if (!frame || frame !== event.sender.mainFrame || !isTrustedRendererUrl(frame.url)) {
    throw new Error('Refused an IPC call from an untrusted frame');
  }
  if (args.length !== expectedArguments) throw new Error('Refused a malformed IPC call');
}
