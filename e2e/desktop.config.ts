import { fileURLToPath } from 'node:url'
import { defineConfig } from '@playwright/test'

/**
 * The desktop launcher, driven through Electron. Separate from the browser suite because it
 * needs `npm run desktop:install` and a built frontend, and it starts the real backend.
 */
export default defineConfig({
  testDir: fileURLToPath(new URL('./desktop', import.meta.url)),
  fullyParallel: false,
  workers: 1,
  timeout: 120_000,
  expect: { timeout: 20_000 },
  reporter: [['list']],
  outputDir: fileURLToPath(new URL('../test-results/desktop', import.meta.url)),
})
