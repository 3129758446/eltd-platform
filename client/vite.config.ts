// 为前端开发与生产构建配置同一套路径别名。
import { fileURLToPath, URL } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vite';

const apiTarget = 'http://127.0.0.1:3001';
const devHost = '127.0.0.1';
const devPort = 5174;

export default defineConfig({
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  plugins: [
    react(),
    {
      name: 'eltd-local-origin',
      configureServer(server) {
        // 浏览器页面统一使用配置的本地来源，以便恢复同一份登录会话。
        server.middlewares.use((request, response, next) => {
          if (request.headers.host !== `localhost:${devPort}` || request.method !== 'GET'
            || !request.headers.accept?.includes('text/html')) return next();
          const path = request.url?.startsWith('/') ? request.url : '/';
          response.writeHead(307, {
            Location: `http://${devHost}:${devPort}${path}`,
            'Cache-Control': 'no-store',
          }).end();
        });
      },
    },
  ],
  server: {
    host: devHost,
    port: devPort,
    strictPort: true,
    proxy: { '/health': apiTarget, '/api/v1': apiTarget },
  },
  preview: { host: '127.0.0.1', port: 4174, strictPort: true },
});
