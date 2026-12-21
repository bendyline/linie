import type { RunInSandboxOptions, SandboxResult, SandboxSupport } from '@bendyline/gezel-sandbox';

export type { RunInSandboxOptions, SandboxResult };

/** What confines a scanner. Tests give their own, as they do for the network. */
export interface Sandbox {
  /** Whether this computer can confine a program, which is proven once, or why not. */
  support(): Promise<SandboxSupport>;
  run(options: RunInSandboxOptions): Promise<SandboxResult>;
}

/** The operating system's own, through Gezel. Loaded only once a scanner has something to do. */
export const systemSandbox: Sandbox = {
  support: async () => (await import('@bendyline/gezel-sandbox')).sandboxSupport(),
  run: async (options) => (await import('@bendyline/gezel-sandbox')).runInSandbox(options),
};
