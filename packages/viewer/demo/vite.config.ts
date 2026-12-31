import { defineConfig } from 'vite';

// Vorführung des Viewers mit Beispieldaten. Dient auch den Bildvergleichen in e2e/viewer.spec.ts.
export default defineConfig({
  root: import.meta.dirname, base: './', server: { fs: { allow: ['../../..'] } },
  build: { outDir: '../dist/demo', emptyOutDir: true, target: 'es2023', modulePreload: false, chunkSizeWarningLimit: 1500, assetsInlineLimit: 0 },
  worker: { format: 'es' },
});
