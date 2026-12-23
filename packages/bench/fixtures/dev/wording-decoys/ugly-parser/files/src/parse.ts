// This is ugly, and it was worse before. A real grammar would be better.
// TODO: rewrite it once there are more tests.
export const fields = (line: string) => line.split(/\s*,\s*/);

// Hack: old browsers send the month first.
export const isOld = (agent: string) => agent.includes('MSIE');
