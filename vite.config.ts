/// <reference types="vitest/config" />
import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';
import { VitePWA } from 'vite-plugin-pwa';

const isTauri = !!process.env.TAURI_ENV_PLATFORM;

export default defineConfig({
  // Relative base so the static build works from any sub-path and inside Tauri.
  base: './',
  clearScreen: false,
  server: { port: 5173, strictPort: true },
  envPrefix: ['VITE_', 'TAURI_ENV_'],
  worker: { format: 'es' },
  // These are only imported from the geometry worker, so Vite would otherwise discover them on
  // the first import and force a full page reload in the middle of it.
  optimizeDeps: { include: ['fflate', 'occt-import-js'] },
  build: {
    target: 'es2022',
    sourcemap: false,
    chunkSizeWarningLimit: 2500,
  },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      // The service worker is pointless inside the desktop shell; virtual modules stay as no-ops.
      disable: isTauri,
      registerType: 'prompt',
      injectRegister: false,
      includeAssets: ['favicon.svg', 'icon-192.png', 'icon-512.png', 'oauth-callback.html'],
      manifest: {
        name: 'PrintQuote: 3D Print Pricing',
        short_name: 'PrintQuote',
        description: 'Estimate, price and quote 3D prints entirely in your browser.',
        theme_color: '#0f766e',
        background_color: '#0b1220',
        display: 'standalone',
        start_url: './',
        scope: './',
        icons: [
          { src: 'icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png' },
          { src: 'icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
        file_handlers: [
          {
            action: './',
            accept: {
              'model/stl': ['.stl'],
              'model/3mf': ['.3mf'],
              'model/obj': ['.obj'],
              'model/step': ['.step', '.stp'],
            },
          },
        ],
      },
      workbox: {
        globPatterns: ['**/*.{js,css,html,svg,png,wasm,woff2}'],
        // The STEP kernel (OpenCascade WASM) is large; precache it so STEP works offline.
        maximumFileSizeToCacheInBytes: 20 * 1024 * 1024,
        navigateFallbackDenylist: [/oauth-callback\.html$/],
      },
    }),
  ],
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts'],
  },
});
