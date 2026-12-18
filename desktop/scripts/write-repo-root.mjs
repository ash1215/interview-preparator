// Records which checkout a packaged app runs from. The app does not bundle the backend (its native
// modules are built for the system Node), so it needs to know where the repo is. Run by
// `npm run desktop:build`, which packages into desktop/dist.
import { writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const desktopDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const repoRoot = path.resolve(desktopDir, '..')
writeFileSync(path.join(desktopDir, 'repo-root.json'), `${JSON.stringify({ repoRoot }, null, 2)}\n`)
console.log(`Recorded repo root: ${repoRoot}`)
