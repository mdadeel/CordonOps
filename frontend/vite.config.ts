import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// The dev server listens on localhost only by default. To expose it on the LAN or
// behind a sandbox preview proxy, opt in explicitly, for example:
//   CONSOLE_DEV_HOST=0.0.0.0 CONSOLE_DEV_ALLOWED_HOSTS=.e2b.app npm run dev
const devHost = process.env.CONSOLE_DEV_HOST || 'localhost'
const extraAllowedHosts = (process.env.CONSOLE_DEV_ALLOWED_HOSTS ?? '')
  .split(',')
  .map((h) => h.trim())
  .filter(Boolean)

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: devHost,
    allowedHosts: ['localhost', ...extraAllowedHosts],
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8001',
        changeOrigin: true,
      },
      '/ready': {
        target: 'http://127.0.0.1:8001',
        changeOrigin: true,
      },
      '/health': {
        target: 'http://127.0.0.1:8001',
        changeOrigin: true,
      },
    },
  },
})
