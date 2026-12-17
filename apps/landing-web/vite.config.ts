import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'

// The TRAFFIX front door: served at / in a deployment, on port 5175 locally.
export default defineConfig({
  plugins: [react()],
  server: {
    host: '0.0.0.0',
    port: 5175,
    strictPort: true,
    proxy: {
      '/api': 'http://127.0.0.1:8000',
    },
  },
})
