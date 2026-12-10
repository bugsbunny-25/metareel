import { defineConfig } from 'vite'
import { svelte } from '@sveltejs/vite-plugin-svelte'

// The user app is served at `/`; the admin console lives at /admin.
export default defineConfig({
  plugins: [svelte()],
  base: '/',
  server: {
    port: 5174,
    proxy: {
      '/api': `http://localhost:${process.env.SERVER_PORT ?? 8080}`,
    },
  },
  // Unit tests (npm test) cover the client-side state modules (*.svelte.js); they run in
  // Node with Svelte's browser build, so runes and SvelteMap behave as in the app.
  resolve: process.env.VITEST ? { conditions: ['browser'] } : undefined,
  test: { include: ['src/**/*.test.js'] },
})
