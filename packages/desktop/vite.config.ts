import react from '@vitejs/plugin-react';
import { defaultClientConditions, defineConfig } from 'vite';

export default defineConfig({
  root: 'src/renderer',
  plugins: [react()],
  resolve: {
    conditions: ['@bendyline/source', ...defaultClientConditions],
    // One copy of each, whichever package asks.
    dedupe: ['react', 'react-dom', 'monaco-editor'],
  },
  build: {
    outDir: '../../dist/renderer',
    emptyOutDir: true,
    target: 'chrome140',
    // Inlined assets would need a looser content policy.
    assetsInlineLimit: 0,
  },
});
