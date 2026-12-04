import { defineConfig } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig({
  root: 'simulation',
  envDir: false,
  plugins: [react()],
  resolve: { alias: { 'npm:pdf-lib@1.17.1': 'pdf-lib' } },
  server: {
    host: '127.0.0.1', port: 5180, strictPort: true,
    headers: {
      'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; connect-src 'self' ws://127.0.0.1:5180; img-src 'self' data:; frame-src 'self' blob:; object-src 'none'; form-action 'none'; base-uri 'self'",
    },
  },
});
