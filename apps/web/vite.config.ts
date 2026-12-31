import { defineConfig } from 'vite';

const server = process.env.PLM_SERVER ?? 'http://127.0.0.1:3000';
export default defineConfig({
  root: import.meta.dirname,
  // „use client“ betrifft nur Server-Komponenten von React, die es hier nicht gibt
  build: { target: 'es2024', rolldownOptions: { onwarn: (warning, show) => { if (warning.code !== 'MODULE_LEVEL_DIRECTIVE') show(warning); } } },
  server: { port: 5173, proxy: { '/api': server, '/auth': server } },
});
