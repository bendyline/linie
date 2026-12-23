/**
 * The milliseconds that the processor spends on work in this thread, for tests that hostile text
 * does not stall it. The time that passes depends on what else the computer does.
 */
export function cpuMsOf(work: () => void): number {
  const started = process.threadCpuUsage();
  work();
  const { user, system } = process.threadCpuUsage(started);
  return (user + system) / 1000;
}
