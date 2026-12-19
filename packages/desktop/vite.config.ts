import { readdir, rm } from 'node:fs/promises';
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

export default defineConfig({
  root: 'src/renderer',
  plugins: [react(), deleteOldAssets()],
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
