import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import { nodePolyfills } from 'vite-plugin-node-polyfills';
import path from 'path';

// https://vitejs.dev/config/
export default defineConfig({
  plugins: [
    react(),
    // Polyfill Node globals (Buffer, process, global, etc.) for
    // dependencies that reference them in the browser.
    nodePolyfills({
      globals: { Buffer: true, global: true, process: true },
      protocolImports: true,
    }),
  ],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
      'node:crypto': path.resolve(__dirname, './src/node-crypto-shim.ts'),
    },
  },
  base: './',
  build: {
    outDir: 'dist',
    emptyOutDir: true,
    // Some CommonJS dependencies mix require() with ES module syntax.
    commonjsOptions: {
      transformMixedEsModules: true,
    },
  },
  server: {
    strictPort: process.env.VITE_EPIC_LOCAL === '1',
    proxy: process.env.VITE_EPIC_LOCAL === '1' ? {
      '/epic-overlay/': {
        target: 'http://127.0.0.1:17466', changeOrigin: true,
        rewrite: (path: string) => path.replace(/^\/epic-overlay/, '')
      }
    } : undefined,
    port: 5173,
  },
});
