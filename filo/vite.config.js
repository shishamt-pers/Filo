import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), '');
  const apiPort = Number(env.API_PORT || env.PORT || 3001);
  const workerPort = Number(env.WORKER_PORT || 8787);
  const workerHttp = `http://127.0.0.1:${workerPort}`;

  return {
    plugins: [react()],
    server: {
      proxy: {
        '/api': { target: `http://127.0.0.1:${apiPort}`, changeOrigin: true },
        '/ws': {
          target: `ws://127.0.0.1:${workerPort}`,
          ws: true,
          changeOrigin: true,
          configure(proxy) {
            proxy.on('proxyReqWs', (proxyReq) => {
              proxyReq.setHeader('origin', env.ALLOWED_ORIGIN || 'http://localhost:5173');
            });
          },
        },
        '/recording': { target: workerHttp, changeOrigin: true },
      },
    },
  };
});
