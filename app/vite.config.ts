import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import mkcert from 'vite-plugin-mkcert';
import { VitePWA } from 'vite-plugin-pwa';

const LAN_IP = '192.168.0.13';

const apiProxy = {
  '/api': {
    target: 'http://localhost:3000',
    changeOrigin: false,
  },
};

export default defineConfig({
  plugins: [
    react(),
    mkcert({
      hosts: ['localhost', '127.0.0.1', LAN_IP],
      force: true,
    }),
    VitePWA({
      registerType: 'prompt',
      injectRegister: false,

      pwaAssets: {
        disabled: false,
        config: true,
      },

      manifest: {
        id: '/',
        name: 'System Biletowy PWA',
        short_name: 'Bilety PWA',
        description: 'Dystrybucja i weryfikacja biletów elektronicznych QR w architekturze PWA',
        theme_color: '#1e3a8a',
        background_color: '#0f172a',
        display: 'standalone',
        orientation: 'portrait',
        start_url: '/',
        scope: '/',
      },

      workbox: {
        globPatterns: ['**/*.{js,css,html,ico,png,svg,webmanifest}'],
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        navigateFallback: '/index.html',
        navigateFallbackDenylist: [/^\/api\//],
        runtimeCaching: [
          {
            urlPattern: ({ url }) =>
              url.pathname === '/api/tickets/my' || url.pathname === '/api/users/me',
            handler: 'NetworkFirst',
            options: {
              cacheName: 'pwa-user-wallet-cache',
              networkTimeoutSeconds: 4,
              expiration: {
                maxEntries: 20,
                maxAgeSeconds: 60 * 60 * 24 * 14,
              },
              cacheableResponse: {
                statuses: [200],
              },
            },
          },
        ],
      },


      devOptions: {
        enabled: true,
        navigateFallback: 'index.html',
        suppressWarnings: true,
        type: 'module',
      },
    }),
  ],

  server: {
    host: true,
    port: 5173,
    proxy: apiProxy,
  },

  preview: {
    host: true,
    port: 4173,
    proxy: apiProxy,
  },
});