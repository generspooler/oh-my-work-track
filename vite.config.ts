import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { PORT } from './server/config.ts';

export default defineConfig({
  root: 'web',
  plugins: [react()],
  build: {
    outDir: '../dist',
    emptyOutDir: true,
  },
  server: {
    port: 5173,
    proxy: {
      '/api': `http://127.0.0.1:${PORT}`,
    },
  },
});
