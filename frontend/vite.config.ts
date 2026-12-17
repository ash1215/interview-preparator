import { cpSync, existsSync, statSync, createReadStream } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'
import react from '@vitejs/plugin-react'
import { defineConfig, type Plugin } from 'vite'
// Same loader as the backend, so ports come from the one repo-root .env (DESIGN §2.3).
import { loadConfig } from '../backend/config/default'

const cfg = loadConfig()
const backendHttp = cfg.backendOrigin
const backendWs = backendHttp.replace(/^http/, 'ws')

// Excalidraw loads its fonts at run time. By default it asks a public CDN; the app should work
// offline, so the fonts are served from the installed package instead (dev) and copied into the
// build. The URL prefix matches `EXCALIDRAW_ASSET_BASE` in `src/whiteboard/excalidrawBoard.tsx`.
const ASSET_URL = '/excalidraw-assets/'
function excalidrawAssets(): Plugin {
  const require = createRequire(import.meta.url)
  const prod = path.join(path.dirname(require.resolve('@excalidraw/excalidraw')), '')
  const fonts = path.join(prod, 'fonts')
  const types: Record<string, string> = {
    '.woff2': 'font/woff2',
    '.woff': 'font/woff',
    '.ttf': 'font/ttf',
  }
  return {
    name: 'excalidraw-assets',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const url = (req.url ?? '').split('?')[0] ?? ''
        if (!url.startsWith(`${ASSET_URL}fonts/`)) return next()
        const file = path.join(fonts, decodeURIComponent(url.slice(`${ASSET_URL}fonts/`.length)))
        // Never serve anything outside the fonts folder.
        if (!file.startsWith(fonts + path.sep) || !existsSync(file) || !statSync(file).isFile()) {
          res.statusCode = 404
          res.end()
          return
        }
        res.setHeader('Content-Type', types[path.extname(file)] ?? 'application/octet-stream')
        createReadStream(file).pipe(res)
      })
    },
    closeBundle() {
      cpSync(fonts, path.resolve(__dirname, 'dist', ASSET_URL.slice(1), 'fonts'), {
        recursive: true,
      })
    },
  }
}

export default defineConfig({
  plugins: [react(), excalidrawAssets()],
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
