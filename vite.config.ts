import { defineConfig, type ProxyOptions } from 'vite';
import { ttnOutpoints } from './integrations/epic-fixed-invoice/ttn-evidence.mjs';
import react from '@vitejs/plugin-react';
import { nodePolyfills } from 'vite-plugin-node-polyfills';
import path from 'path';

// The test bridge is loopback-only. Its credential stays outside Vite and the renderer.
const colorTtn = process.env.VITE_COLOR_TTN === '1'
const epicTtn = process.env.VITE_EPIC_TTN === '1'
const epicEnabled = epicTtn || process.env.VITE_EPIC_LOCAL === '1'
if (epicTtn && process.env.VITE_EPIC_LOCAL === '1') throw Error('Select one EPIC network.')

// Electron can omit Origin. Allow only same-origin POSTs from this dev server.
function ttnProxy(prefix: string, port: number): ProxyOptions {
  return {
    target: 'http://127.0.0.1:' + port,
    changeOrigin: true,
    rewrite: (path) => path.slice(prefix.length),
    bypass(req, res) {
      const { host, origin } = req.headers;
      if (
        req.method !== 'POST' ||
        host !== 'localhost:5173' ||
        req.headers['sec-fetch-site'] !== 'same-origin' ||
        (origin !== undefined && origin !== 'http://localhost:5173')
      ) {
        res.statusCode = 403;
        res.end();
        return false;
      }
    },
  };
}

// https://vitejs.dev/config/
export default defineConfig({
  // Discover lazy payment dependencies before the first navigation. A Vite
  // optimizer reload can otherwise interrupt enrollment or invoice approval.
  optimizeDeps: epicEnabled || colorTtn ? {
    include: [
      ...(colorTtn ? ['@bsv/templates'] : []),
      ...(colorTtn && epicTtn ? ['@bsv/epic/profiles', '@bsv/epic/protocol'] : []),
      '@bsv/epic/core', '@bsv/epic/advanced', '@bsv/epic/overlay', '@bsv/epic/wallet',
      '@mui/material/utils', '@mui/material/Grid2', '@mui/material/Grid',
      'react-dom/server', 'date-fns', 'react-router-dom/cjs/react-router-dom.min',
    ],
  } : undefined,
  plugins: [
    ...(epicTtn ? [ttnOutpoints(5173)] : []),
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
    strictPort: epicEnabled || colorTtn,
    proxy: {
      ...(colorTtn ? {
        '^/color-ttn/(lookup|submit)$': ttnProxy('/color-ttn', 33281),
      } : {}),
      ...(colorTtn && epicTtn ? {
        '^/epic-color-ttn/(lookup|issue|settle|status)$': ttnProxy('/epic-color-ttn', 33282),
      } : {}),
      ...(epicEnabled ? {
        '/epic-overlay/': {
          target: epicTtn ? 'http://127.0.0.1:17467' : 'http://127.0.0.1:17466',
          changeOrigin: true,
          rewrite: (path: string) => path.replace(/^\/epic-overlay/, '')
        }
      } : {})
    },
    port: 5173,
  },
});
