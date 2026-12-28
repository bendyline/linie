import { readdir, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import react from '@vitejs/plugin-react';
import { type Plugin, defaultClientConditions, defineConfig } from 'vite';

/**
 * Deletes what earlier builds left, once the new page is there. Vite would empty the folder before
 * it starts, and a window that is open meanwhile would reload into nothing.
 */
function deleteOldAssets(): Plugin {
  return {
    name: 'linie-delete-old-assets',
    async writeBundle({ dir }, bundle) {
      if (!dir) return;
      const assets = join(dir, 'assets');
      const old = (await readdir(assets)).filter((name) => !(`assets/${name}` in bundle));
      await Promise.all(old.map((name) => rm(join(assets, name), { force: true })));
    },
  };
}

const used = new Set<string>();

/**
 * Lists every file that the page is made of, for the licenses in the installers. The workers of a
 * page are bundled apart from it, and before it is done.
 */
function listUsedFiles(isWorker = false): Plugin {
  return {
    name: 'linie-list-used-files',
    async generateBundle(_options, bundle) {
      for (const file of [...this.getModuleIds(), ...this.getWatchFiles()]) used.add(file);
      for (const item of Object.values(bundle)) {
        if (item.type === 'asset') for (const file of item.originalFileNames) used.add(file);
      }
      if (isWorker) return;
      const files = [...used].filter((file) => file.includes('node_modules')).sort();
      await writeFile(join(import.meta.dirname, 'dist/renderer-files.json'), JSON.stringify(files));
    },
  };
}

export default defineConfig({
  root: 'src/renderer',
  plugins: [react(), deleteOldAssets(), listUsedFiles()],
  worker: { plugins: () => [listUsedFiles(true)] },
  resolve: {
    conditions: ['@bendyline/source', ...defaultClientConditions],
    // One copy of each, whichever package asks.
    dedupe: ['react', 'react-dom', 'monaco-editor'],
  },
  build: {
    outDir: '../../dist/renderer',
    emptyOutDir: false,
    target: 'chrome140',
    // Inlined assets would need a looser content policy.
    assetsInlineLimit: 0,
  },
});
