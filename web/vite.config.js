import { defineConfig } from 'vite'
import { svelte } from '@sveltejs/vite-plugin-svelte'

export default defineConfig({
  plugins: [svelte()],
  // Served under /admin; the user app owns /.
  base: '/admin/',
  server: {
    proxy: {
      '/api': `http://localhost:${process.env.SERVER_PORT ?? 8080}`,
    },
  },
  // Unit tests (npm test) cover the plain modules in src/lib.
  test: { include: ['src/**/*.test.js'] },
})
