import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import tailwindcss from '@tailwindcss/vite';

export default defineConfig(({ command, mode }) => {
  const api = loadEnv(mode, '.', 'VITE_ROTA_API_URL').VITE_ROTA_API_URL;
  const origin = new URL(api || 'https://rota-gen-api.imdceo1512.workers.dev', 'https://localhost').origin;
  return ({
  base: command === 'build' ? './' : '/',
  plugins: [react(), tailwindcss(), {
    name: 'production-content-policy',
    apply: 'build',
    transformIndexHtml() {
      return [{
        tag: 'meta',
        injectTo: 'head-prepend',
        attrs: {
          'http-equiv': 'Content-Security-Policy',
          content: "default-src 'self'; script-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; connect-src 'self' " + origin,
        },
      }];
    },
  }],
  });
});
