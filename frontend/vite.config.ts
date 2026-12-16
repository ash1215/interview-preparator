import react from '@vitejs/plugin-react'
import { defineConfig } from 'vite'
// Same loader as the backend, so ports come from the one repo-root .env (DESIGN §2.3).
import { loadConfig } from '../backend/config/default'

const cfg = loadConfig()
const backendHttp = cfg.backendOrigin
const backendWs = backendHttp.replace(/^http/, 'ws')

export default defineConfig({
  plugins: [react()],
  server: {
    host: cfg.bindHost,
    port: cfg.frontendPort,
    // Vite would otherwise silently move to the next free port and break the origin allow-list.
    strictPort: true,
    proxy: {
      '/api': { target: backendHttp, changeOrigin: false },
      '/ws': { target: backendWs, ws: true, changeOrigin: false },
    },
  },
})
