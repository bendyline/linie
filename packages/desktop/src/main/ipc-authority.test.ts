import type { IpcMainInvokeEvent } from 'electron';
import { describe, expect, it } from 'vitest';
import { assertTrustedSender } from './ipc-authority.ts';
import { RENDERER_URL } from './renderer-origin.ts';

function call(frame: { url: string } | null, mainFrame: { url: string } | null = frame) {
  return { senderFrame: frame, sender: { mainFrame } } as unknown as IpcMainInvokeEvent;
}

describe('assertTrustedSender', () => {
  it("accepts the main frame of Linie's page", () => {
    expect(() => assertTrustedSender(call({ url: RENDERER_URL }))).not.toThrow();
  });

  it('refuses a subframe', () => {
    const event = call({ url: RENDERER_URL }, { url: RENDERER_URL });
    expect(() => assertTrustedSender(event)).toThrow('untrusted frame');
  });

  it('refuses another origin', () => {
    const event = call({ url: 'https://example.com/' });
    expect(() => assertTrustedSender(event)).toThrow('untrusted frame');
  });

  it('refuses a frame that is gone', () => {
    expect(() => assertTrustedSender(call(null))).toThrow('untrusted frame');
  });
});
