import { existsSync } from 'node:fs'
import path from 'node:path'
import express from 'express'

/**
 * Serves the built frontend from the backend port (the desktop app's mode). Anything under
 * `/api` or `/ws` is never answered here; every other GET that is not a real file gets
 * `index.html`, so the client-side router can resolve deep links and reloads.
 */
export function mountFrontend(app: express.Express, distDir: string): void {
  const indexFile = path.join(distDir, 'index.html')
  if (!existsSync(indexFile)) {
    throw new Error(
      `IP_FRONTEND_DIST has no index.html: ${distDir} (run npm run build -w @ip/frontend)`,
    )
  }
  app.use(express.static(distDir, { index: false, dotfiles: 'ignore' }))
  app.get(/^\/(?!api(?:\/|$)|ws(?:\/|$)).*/, (_req, res) => {
    res.sendFile(indexFile)
  })
}
