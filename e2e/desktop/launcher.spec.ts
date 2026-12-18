import { mkdtempSync, rmSync } from 'node:fs'
import http from 'node:http'
import net, { type AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from '@playwright/test'

const DESKTOP_DIR = fileURLToPath(new URL('../../desktop', import.meta.url))
const ELECTRON_BIN = path.join(
  DESKTOP_DIR,
  'node_modules/electron/dist/Electron.app/Contents/MacOS/Electron',
)

async function freePorts(count: number): Promise<number[]> {
  const servers = Array.from({ length: count }, () => net.createServer())
  await Promise.all(servers.map((s) => new Promise<void>((r) => s.listen(0, '127.0.0.1', r))))
  const ports = servers.map((s) => (s.address() as AddressInfo).port)
  await Promise.all(servers.map((s) => new Promise<void>((r) => s.close(() => r()))))
  return ports
}

function isListening(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host: '127.0.0.1' })
    socket.once('connect', () => (socket.destroy(), resolve(true)))
    socket.once('error', () => resolve(false))
  })
}

let scratch: string
let apps: ElectronApplication[] = []

test.beforeEach(() => {
  scratch = mkdtempSync(path.join(tmpdir(), 'ip-desktop-e2e-'))
  apps = []
})
test.afterEach(async () => {
  await Promise.all(apps.map((a) => a.close().catch(() => undefined)))
  rmSync(scratch, { recursive: true, force: true })
})

async function launch(): Promise<ElectronApplication> {
  const app = await electron.launch({
    executablePath: ELECTRON_BIN,
    args: [DESKTOP_DIR],
    env: {
      ...process.env,
      IP_DESKTOP_USER_DATA: path.join(scratch, 'user-data'),
      IP_DATA_DIR: path.join(scratch, 'data'),
      LOG_LEVEL: 'warn',
    },
  })
  apps.push(app)
  return app
}

/** The window whose page matches `titlePart`, waiting for it to appear. */
async function windowTitled(app: ElectronApplication, titlePart: string): Promise<Page> {
  const deadline = Date.now() + 30_000
  while (Date.now() < deadline) {
    for (const page of app.windows()) {
      if ((await page.title().catch(() => '')).includes(titlePart)) return page
    }
    await new Promise((r) => setTimeout(r, 200))
  }
  throw new Error(`No window titled "${titlePart}"`)
}

async function fillPorts(page: Page, ports: { app: number; piston: number; stt: number }) {
  await page.getByLabel('App', { exact: true }).fill(String(ports.app))
  await page.getByLabel('Code sandbox (Piston)').fill(String(ports.piston))
  await page.getByLabel('Speech-to-text (whisper.cpp)').fill(String(ports.stt))
}

test('asks for ports before the first start, rejects bad ones, then runs the app on the chosen port', async () => {
  const [appPort, pistonPort, sttPort, takenPort] = await freePorts(4)
  const app = await launch()
  const ports = await windowTitled(app, 'Ports and services')

  // Nothing has been started yet: the app port is still closed.
  expect(await isListening(appPort!)).toBe(false)
  await expect(ports.getByRole('status')).toContainText('First start')

  // Defaults come from the repo's .env.example, never from the launcher itself.
  await expect(ports.getByLabel('App', { exact: true })).toHaveValue(/^\d{4,5}$/)

  // Two services on one port.
  await fillPorts(ports, { app: appPort!, piston: appPort!, stt: sttPort! })
  await ports.getByRole('button', { name: 'Save and start' }).click()
  await expect(ports.getByRole('alert').filter({ hasText: 'same as the App port' })).toBeVisible()

  // A port that something else already holds.
  const blocker = http.createServer((_req, res) => res.end('{}'))
  await new Promise<void>((r) => blocker.listen(takenPort!, '127.0.0.1', r))
  try {
    await fillPorts(ports, { app: takenPort!, piston: pistonPort!, stt: sttPort! })
    await ports.getByRole('button', { name: 'Save and start' }).click()
    await expect(
      ports.getByRole('alert').filter({ hasText: 'already used by something else' }),
    ).toBeVisible()

    // A service field says whether anything answers on its port, before anything is saved.
    const piston = ports.getByLabel('Code sandbox (Piston)')
    await piston.fill(String(takenPort!))
    await expect(ports.getByText('Something is answering on this port.')).toBeVisible()
    await piston.fill(String(pistonPort!))
    await expect(ports.getByText('Nothing is listening on this port yet.').first()).toBeVisible()
  } finally {
    await new Promise<void>((r) => blocker.close(() => r()))
  }

  // A good choice starts the real backend on that port and opens the app in a window.
  await fillPorts(ports, { app: appPort!, piston: pistonPort!, stt: sttPort! })
  await ports.getByRole('button', { name: 'Save and start' }).click()
  const main = await windowTitled(app, 'Interview Preparator')
  await expect(main.getByRole('heading', { name: /interview/i }).first()).toBeVisible()
  expect(main.url()).toBe(`http://127.0.0.1:${appPort}/`)

  // Deep links and reloads work because the backend falls back to the page.
  await main.goto(`http://127.0.0.1:${appPort}/no/such/route`)
  await expect(main.getByRole('heading').first()).toBeVisible()

  // Quitting stops the backend this launcher started.
  await app.close()
  await expect.poll(() => isListening(appPort!), { timeout: 15_000 }).toBe(false)
})

test('remembers the ports: the second start goes straight to the app', async () => {
  const [appPort, pistonPort, sttPort] = await freePorts(3)
  const first = await launch()
  const ports = await windowTitled(first, 'Ports and services')
  await fillPorts(ports, { app: appPort!, piston: pistonPort!, stt: sttPort! })
  await ports.getByRole('button', { name: 'Save and start' }).click()
  await windowTitled(first, 'Interview Preparator')
  await first.close()
  await expect.poll(() => isListening(appPort!), { timeout: 15_000 }).toBe(false)

  const second = await launch()
  const main = await windowTitled(second, 'Interview Preparator')
  expect(main.url()).toBe(`http://127.0.0.1:${appPort}/`)
  expect(second.windows().some((w) => w.url().endsWith('ports.html'))).toBe(false)
})

test('changing the app port from the menu restarts the app on the new port', async () => {
  const [firstPort, secondPort, pistonPort, sttPort] = await freePorts(4)
  const app = await launch()
  const first = await windowTitled(app, 'Ports and services')
  await fillPorts(first, { app: firstPort!, piston: pistonPort!, stt: sttPort! })
  await first.getByRole('button', { name: 'Save and start' }).click()
  const main = await windowTitled(app, 'Interview Preparator')
  expect(main.url()).toBe(`http://127.0.0.1:${firstPort}/`)

  await app.evaluate(({ Menu }) => {
    interface Item {
      label: string
      submenu?: { items: Item[] }
      click(): void
    }
    const find = (items: Item[]): Item | undefined => {
      for (const item of items) {
        if (item.label === 'Ports and services…') return item
        const inner = item.submenu ? find(item.submenu.items) : undefined
        if (inner) return inner
      }
      return undefined
    }
    find(Menu.getApplicationMenu()!.items)!.click()
  })
  const again = await windowTitled(app, 'Ports and services')
  await expect(again.getByLabel('App', { exact: true })).toHaveValue(String(firstPort))
  await expect(again.getByRole('button', { name: 'Save and restart' })).toBeVisible()

  await fillPorts(again, { app: secondPort!, piston: pistonPort!, stt: sttPort! })
  await again.getByRole('button', { name: 'Save and restart' }).click()

  await expect.poll(() => main.url(), { timeout: 60_000 }).toBe(`http://127.0.0.1:${secondPort}/`)
  await expect(main.getByRole('heading').first()).toBeVisible()
  expect(await isListening(firstPort!)).toBe(false)
})
