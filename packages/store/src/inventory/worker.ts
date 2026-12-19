import { serveWorker } from '../worker-pool.ts';
import { readFolder } from './read-folder.ts';

serveWorker(readFolder);
