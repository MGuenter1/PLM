import { defineConfig } from 'vite';

// Eigenständiger Ordner mit relativen Pfaden, damit die Testseite sich als Artifact veröffentlichen lässt.
export default defineConfig({
  root: import.meta.dirname, base: './',
  define: { __STAND__: JSON.stringify(process.env.STAND ?? 'Entwicklung') },
  build: { outDir: '../dist/bench', emptyOutDir: true, minify: false, target: 'es2023', modulePreload: false, chunkSizeWarningLimit: 3000, rollupOptions: { output: { entryFileNames: 'assets/[name].js', chunkFileNames: 'assets/[name].js', assetFileNames: 'assets/[name][extname]' } } },
  worker: { format: 'es', rollupOptions: { output: { entryFileNames: 'assets/[name].js' } } },
});
