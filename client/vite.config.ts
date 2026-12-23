import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const apiTarget = 'http://127.0.0.1:3001';

export default defineConfig({
  plugins: [react()],
  server: {
    host: '127.0.0.1',
    port: 5174,
    strictPort: true,
    proxy: { '/health': apiTarget, '/api/v1': apiTarget },
  },
  preview: { host: '127.0.0.1', port: 4174, strictPort: true },
});
