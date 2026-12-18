import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

// In Docker the API is reachable as http://api:3000; when running Vite directly
// on your machine it's http://localhost:3000.
const apiTarget = process.env.VITE_API_PROXY_TARGET || 'http://localhost:3000';

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    port: 5173,
    // The browser only ever talks to this one origin. Vite forwards /api/* to
    // the backend, so there are no CORS issues and n8n is never exposed.
    proxy: {
      '/api': { target: apiTarget, changeOrigin: true },
    },
  },
});
