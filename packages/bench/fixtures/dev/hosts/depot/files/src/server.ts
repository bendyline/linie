import { startBilling } from './billing/app.js';
import { config } from './config/index.js';
import { buildGateway } from './gateway/index.js';
import { startWorker } from './jobs/worker.js';
import { closePool } from './repositories/db.js';
import { log } from './util/log.js';

const PARTS = ['gateway', 'billing', 'worker'] as const;
type Part = (typeof PARTS)[number];

function partOf(argument: string | undefined): Part | null {
  return PARTS.find((part) => part === argument) ?? null;
}

function startGateway(stop: AbortSignal): void {
  const { bind, port } = config.gateway;
  const server = buildGateway().listen(port, bind, () => log.info('gateway listening', { bind, port }));
  // Slow clients do not get to hold a connection open for ever.
  server.requestTimeout = 30_000;
  server.headersTimeout = 15_000;
  stop.addEventListener('abort', () => server.close());
}

async function main(): Promise<void> {
  const part = partOf(process.argv[2]);
  if (!part) {
    process.stderr.write(`Say which part to start: ${PARTS.join(', ')}\n`);
    process.exitCode = 2;
    return;
  }

  const stopping = new AbortController();
  for (const signal of ['SIGINT', 'SIGTERM'] as const) {
    process.once(signal, () => stopping.abort());
  }

  if (part === 'gateway') {
    startGateway(stopping.signal);
  } else if (part === 'billing') {
    startBilling();
    stopping.signal.addEventListener('abort', () => process.exit(0));
  } else {
    await startWorker(stopping.signal);
    await closePool();
  }
}

main().catch((error) => {
  log.error('could not start', { error });
  process.exitCode = 1;
});
