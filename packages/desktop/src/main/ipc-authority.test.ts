import type { IpcMainInvokeEvent } from 'electron';
import { describe, expect, it } from 'vitest';
import { assertTrustedCall } from './ipc-authority.js';
import { RENDERER_URL } from './renderer-origin.js';

function call(frame: { url: string } | null, mainFrame: { url: string } | null = frame) {
  return { senderFrame: frame, sender: { mainFrame } } as unknown as IpcMainInvokeEvent;
}

describe('assertTrustedCall', () => {
  it("accepts the main frame of Linie's page", () => {
    expect(() => assertTrustedCall(call({ url: RENDERER_URL }), [], 0)).not.toThrow();
  });

  it('refuses a subframe', () => {
    const event = call({ url: RENDERER_URL }, { url: RENDERER_URL });
    expect(() => assertTrustedCall(event, [], 0)).toThrow('untrusted frame');
  });

  it('refuses another origin', () => {
    const event = call({ url: 'https://example.com/' });
    expect(() => assertTrustedCall(event, [], 0)).toThrow('untrusted frame');
  });

  it('refuses a frame that is gone', () => {
    expect(() => assertTrustedCall(call(null), [], 0)).toThrow('untrusted frame');
  });

  it('refuses extra arguments', () => {
    expect(() => assertTrustedCall(call({ url: RENDERER_URL }), ['x'], 0)).toThrow('malformed');
  });
});
