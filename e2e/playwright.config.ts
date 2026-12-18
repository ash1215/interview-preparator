// Playwright suite (PLAN P12.1, DESIGN §13). It starts its own stack on the 5101+ port block, so it
// runs next to a developer's live instance on 5001–5005. The backend is the scripted one in
// e2e/server.ts; the frontend is the normal Vite dev server, proxying to it.
import { fileURLToPath } from 'node:url'
import { defineConfig, devices } from '@playwright/test'

// The repo root: the stack's commands (npm workspaces, e2e/server.ts) run from there.
const ROOT = fileURLToPath(new URL('..', import.meta.url))

const BACKEND_PORT = 5101
const FRONTEND_PORT = 5102

const stackEnv = {
  IP_BIND_HOST: '127.0.0.1',
  IP_BACKEND_PORT: String(BACKEND_PORT),
  IP_FRONTEND_PORT: String(FRONTEND_PORT),
  IP_PISTON_PORT: '5103',
  IP_STT_PORT: '5104',
  IP_TTS_PORT: '5105',
  LOG_LEVEL: 'warn',
}

export default defineConfig({
  testDir: './tests',
  // One backend and one database for the whole run. Tests create their own interviews, so they
  // stay independent, but they run one at a time to keep the mock turn order readable in failures.
  workers: 1,
  fullyParallel: false,
  retries: process.env.CI ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 10_000 },
  reporter: [['list'], ['html', { open: 'never', outputFolder: 'playwright-report' }]],
  outputDir: 'test-results',
  use: {
    baseURL: `http://127.0.0.1:${FRONTEND_PORT}`,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [{ name: 'chromium', use: { ...devices['Desktop Chrome'] } }],
  webServer: [
    {
      command: 'npx tsx e2e/server.ts',
      cwd: ROOT,
      url: `http://127.0.0.1:${BACKEND_PORT}/api/v1/interviews`,
      env: stackEnv,
      reuseExistingServer: false,
      stdout: 'ignore',
      stderr: 'pipe',
      timeout: 60_000,
    },
    {
      command: 'npm run dev -w @ip/frontend',
      cwd: ROOT,
      url: `http://127.0.0.1:${FRONTEND_PORT}/`,
      env: stackEnv,
      reuseExistingServer: false,
      stdout: 'ignore',
      stderr: 'pipe',
      timeout: 60_000,
    },
  ],
})
