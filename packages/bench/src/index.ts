export interface BenchPack {
  id: string;
  version: number;
  tasks: readonly BenchTask[];
}

export interface BenchTask {
  id: string;
}

/** The security review benchmark. Its first tasks arrive with AI file review (M4). */
export const secbench: BenchPack = { id: 'secbench', version: 0, tasks: [] };
