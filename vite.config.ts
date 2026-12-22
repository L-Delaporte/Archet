import tailwindcss from '@tailwindcss/vite';
import react from '@vitejs/plugin-react';
import path from 'path';
import {defineConfig} from 'vite';
import {VitePWA} from 'vite-plugin-pwa';
import {pdfjsAssets} from './pdfjsAssets';

// Chemin de publication : « / » en local, « /Archet/ » sur GitHub Pages
// (fixé par le workflow .github/workflows/pages.yml via BASE_PATH).
const base = process.env.BASE_PATH || '/';

export default defineConfig(() => {
  return {
    base,
    plugins: [
      react(),
      tailwindcss(),
      pdfjsAssets(),
      VitePWA({
        // « prompt » : la nouvelle version attend que l'app soit libre (src/services/appUpdate.ts).
        registerType: 'prompt',
        includeAssets: ['icon.svg', 'apple-touch-icon.png', 'pwa-192x192.png', 'pwa-512x512.png', 'pwa-maskable-512x512.png'],
        manifest: {
          // Chemins relatifs au manifeste : l'app s'installe aussi bien à la
          // racine qu'à /Archet/ sur GitHub Pages.
          id: './',
          name: "L'Archet — Compagnon de Violon",
          short_name: "L'Archet",
          description:
            'Apprendre et travailler le violon pas à pas : l’app écoute votre jeu et vous guide du premier coup d’archet jusqu’aux morceaux.',
          theme_color: '#F9F6F0',
          background_color: '#F9F6F0',
          display: 'standalone',
          start_url: './',
          scope: './',
          lang: 'fr',
          icons: [
            {
              src: 'pwa-192x192.png',
              sizes: '192x192',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: 'pwa-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'any',
            },
            {
              src: 'pwa-maskable-512x512.png',
              sizes: '512x512',
              type: 'image/png',
              purpose: 'maskable',
            },
          ],
        },
        workbox: {
          maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
          navigateFallbackDenylist: [/^\/api\//, /confidentialite\.html$/],
          globPatterns: ['**/*.{js,mjs,css,html,ico,png,svg,woff,woff2,jpg,webp,wasm}'],
          // Lecteur de partitions (≈ 20 Mo) : téléchargé à la première conversion seulement,
          // puis gardé pour marcher hors ligne.
          globIgnores: ['**/ort-wasm-*'],
          runtimeCaching: [
            {
              urlPattern: /\/assets\/(ort-wasm-|portees-)[^/]+\.(wasm|onnx)$/,
              handler: 'CacheFirst',
              options: {
                cacheName: 'lecteur-partitions',
                expiration: {maxEntries: 4},
                cacheableResponse: {statuses: [200]},
              },
            },
          ],
          // Les aperçus de PR sont publiés sous <base>pr-N/ avec leur propre
          // service worker : celui de l'app principale ne doit pas leur
          // servir sa page index.html.
          navigateFallbackAllowlist: [new RegExp(`^${base}(?!pr-\\d+/)`)],
        },
        devOptions: {
          enabled: true,
          type: 'module',
        },
      }),
    ],
    // Le lecteur de partitions tourne dans un worker qui importe des modules.
    worker: {format: 'es' as const},
    resolve: {
      alias: {
        '@': path.resolve(__dirname, '.'),
      },
    },
    server: {
      // HMR is disabled in AI Studio via DISABLE_HMR env var.
      // Do not modify—file watching is disabled to prevent flickering during agent edits.
      hmr: process.env.DISABLE_HMR !== 'true',
      // Disable file watching when DISABLE_HMR is true to save CPU during agent edits.
      watch: process.env.DISABLE_HMR === 'true' ? null : {},
    },
  };
});
