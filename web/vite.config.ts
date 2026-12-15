import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { resolve } from 'node:path';

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@core': resolve(__dirname, '../core'),
    },
  },
  worker: {
    format: 'es',
  },
  server: {
    fs: {
      allow: [resolve(__dirname, '..')],
    },
  },
});
