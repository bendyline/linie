import { gitleaks } from './gitleaks.ts';
import type { Scanner } from './scanner.ts';

/** Every scanner of others that Linie knows, each in the one version that it was tried with. */
export const KNOWN_SCANNERS: readonly Scanner[] = [gitleaks];

export { deleteScanner, installScanner, scannerProblem } from './install.ts';
export {
  ScannerTally,
  anyScannerResult,
  scannerAnalyzers,
  scannerFindings,
  scannerResult,
} from './results.ts';
export { type ScannerSetup, runScanners } from './run-scanners.ts';
export { type Sandbox, systemSandbox } from './sandbox.ts';
export { type Scanner, scannerDownload } from './scanner.ts';
