import path from 'node:path';
import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  resolve: {
    alias: {
      '@briefly/domain': path.resolve(__dirname, '../../packages/domain/src/index.ts'),
      '@briefly/api-client': path.resolve(__dirname, '../../packages/api-client/src/index.ts'),
      '@briefly/design-tokens': path.resolve(__dirname, '../../packages/design-tokens/src/index.ts'),
    },
  },
  build: {
    outDir: path.resolve(__dirname, '../../app/static/dist'),
    emptyOutDir: true,
    sourcemap: false,
  },
  server: {
    port: 5173,
    proxy: {
      '/api': 'http://127.0.0.1:8000',
      '/mcp': 'http://127.0.0.1:8000',
    },
  },
});
