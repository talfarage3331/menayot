import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'
import { VitePWA } from 'vite-plugin-pwa'

// Deployed as a GitHub Pages *project* page at https://<user>.github.io/menayot/
// so every asset URL has to be prefixed with the repo name.
const BASE = '/menayot/'

export default defineConfig({
  base: BASE,
  // Shown in the guide, so "is my phone on the new version?" has an answer
  // anyone can read off the screen instead of a guess.
  define: {
    __BUILD_DATE__: JSON.stringify(new Date().toISOString().slice(0, 10)),
  },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      // injectManifest, not the generated worker: the service worker has to
      // receive push messages, and a generated one has nowhere to put that.
      strategies: 'injectManifest',
      srcDir: 'src',
      filename: 'sw.ts',
      registerType: 'autoUpdate',
      // Registered by src/lib/update.ts instead, which also checks for a new
      // version whenever the installed app comes back to the foreground.
      injectRegister: false,
      includeAssets: ['favicon.svg', 'apple-touch-icon.png'],
      manifest: {
        id: BASE,
        name: 'מניות — מעקב תיק השקעות',
        short_name: 'מניות',
        description: 'מעקב פשוט על תיק המניות שלך: שווי נוכחי, רווח והפסד, והתפלגות התיק.',
        lang: 'he',
        dir: 'rtl',
        start_url: BASE,
        scope: BASE,
        display: 'standalone',
        orientation: 'portrait',
        background_color: '#f4f6fa',
        theme_color: '#ffffff',
        icons: [
          { src: 'icons/icon-192.png', sizes: '192x192', type: 'image/png' },
          { src: 'icons/icon-512.png', sizes: '512x512', type: 'image/png' },
          {
            src: 'icons/icon-maskable-512.png',
            sizes: '512x512',
            type: 'image/png',
            purpose: 'maskable',
          },
        ],
      },
      injectManifest: {
        globPatterns: ['**/*.{js,css,html,svg,png,woff2}'],
      },
    }),
  ],
})
