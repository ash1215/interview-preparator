// Desktop launcher for Interview Preparator.
//
// What it is: a native window around the same app that `npm run dev` runs, started in production
// shape (the backend serves the built frontend on one port). It does not bundle the backend. The
// backend needs native modules (better-sqlite3, onnxruntime) built for the system Node, so the
// launcher runs it with that Node from the repo checkout, like `npm start` would.
//
// Before the first start it shows a ports screen; the same screen opens on a port clash and from
// the menu. See lib/ports.mjs for where the defaults come from.
import { spawn, spawnSync } from 'node:child_process'
import { createWriteStream, existsSync, mkdirSync, readFileSync } from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import process from 'node:process'
import { fileURLToPath } from 'node:url'
import {
  BrowserWindow,
  Menu,
  app,
  dialog,
  ipcMain,
  session,
  shell,
  systemPreferences,
} from 'electron'
import {
  MAX_PORT,
  MIN_PORT,
  VISIBLE_PORTS,
  effectivePorts,
  isPortListening,
  portEnv,
  readBindHost,
  readPortDefaults,
  readSavedPorts,
  validatePorts,
  withHiddenPorts,
  writeSavedPorts,
} from './lib/ports.mjs'

const HERE = path.dirname(fileURLToPath(import.meta.url))
const MIN_NODE_MAJOR = 22
const START_TIMEOUT_MS = 60_000

app.setName('Interview Preparator')
// Tests (and anyone who wants a throwaway profile) point the launcher at a scratch folder.
if (process.env.IP_DESKTOP_USER_DATA) {
  app.setPath('userData', path.resolve(process.env.IP_DESKTOP_USER_DATA))
  app.setAppLogsPath(path.join(app.getPath('userData'), 'logs'))
}

/** A packaged build records the checkout it was built from; `npm run desktop` runs inside it. */
function resolveRepoRoot() {
  const recorded = path.join(HERE, 'repo-root.json')
  if (existsSync(recorded)) return JSON.parse(readFileSync(recorded, 'utf8')).repoRoot
  return path.resolve(HERE, '..')
}

/**
 * A Finder-launched app gets a bare PATH, without Homebrew, nvm or the user's CLIs. Ask the
 * user's login shell for theirs (as their dotfiles build it) and merge in common locations.
 */
function resolvePath() {
  const fallbacks = [
    '/opt/homebrew/bin',
    '/usr/local/bin',
    '/usr/bin',
    '/bin',
    '/usr/sbin',
    '/sbin',
  ]
  const home = process.env.HOME
  if (home) fallbacks.push(path.join(home, '.local/bin'), path.join(home, '.npm-global/bin'))

  let fromShell = []
  try {
    const result = spawnSync(
      process.env.SHELL || '/bin/zsh',
      ['-ilc', 'printf "__IP_PATH__%s__IP_END__" "$PATH"'],
      { encoding: 'utf8', timeout: 5000 },
    )
    const match = /__IP_PATH__(.*)__IP_END__/s.exec(result.stdout ?? '')
    if (match?.[1]) fromShell = match[1].split(':').filter(Boolean)
  } catch {
    // fall back to the common locations
  }
  return [...new Set([...fromShell, ...(process.env.PATH ?? '').split(':'), ...fallbacks])]
    .filter(Boolean)
    .join(':')
}

/** Finds `node` on `searchPath` and returns its path with the major version, or null. */
function findNode(searchPath) {
  const which = spawnSync('/usr/bin/which', ['node'], {
    encoding: 'utf8',
    env: { PATH: searchPath },
  })
  const bin = which.status === 0 ? which.stdout.trim() : ''
  if (!bin) return null
  const version = spawnSync(bin, ['-p', 'process.versions.node'], { encoding: 'utf8' })
  const major = Number.parseInt(version.stdout ?? '', 10)
  return Number.isInteger(major) ? { bin, major } : null
}

const repoRoot = resolveRepoRoot()
const frontendDist = path.join(repoRoot, 'frontend', 'dist')
const settingsFile = path.join(app.getPath('userData'), 'ports.json')

/** Mutable launcher state. `owned` is the backend child this process started, if any. */
const state = {
  searchPath: '',
  nodeBin: '',
  host: '',
  defaults: /** @type {Record<string, number>} */ ({}),
  ports: /** @type {Record<string, number>} */ ({}),
  owned: /** @type {import('node:child_process').ChildProcess | null} */ (null),
  stopping: false,
  logTail: /** @type {string[]} */ ([]),
  log: /** @type {(text: string) => void} */ (() => undefined),
  appOrigin: '',
  mainWindow: /** @type {BrowserWindow | null} */ (null),
  portsWindow: /** @type {BrowserWindow | null} */ (null),
  portsNotice: '',
}

function appUrl(ports = state.ports) {
  return `http://${state.host}:${ports.backendPort}`
}

function request(url, handle) {
  return new Promise((resolve) => {
    const req = http.get(url, (res) => {
      res.resume()
      resolve(handle(res))
    })
    req.on('error', () => resolve(false))
    req.setTimeout(1500, () => {
      req.destroy()
      resolve(false)
    })
  })
}

const isHealthy = (base) => request(`${base}/api/v1/health`, (res) => res.statusCode === 200)

/** True when `base` serves the UI. A bare `npm run dev` backend answers the API but not `/`. */
const servesApp = (base) =>
  request(
    `${base}/`,
    (res) => res.statusCode === 200 && String(res.headers['content-type']).includes('text/html'),
  )

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

function startBackend(allPorts) {
  state.logTail = []
  state.stopping = false
  const child = spawn(state.nodeBin, ['--import', 'tsx', 'src/server.ts'], {
    cwd: path.join(repoRoot, 'backend'),
    env: {
      ...process.env,
      PATH: state.searchPath,
      ...portEnv(allPorts),
      IP_FRONTEND_DIST: frontendDist,
    },
  })
  const onData = (chunk) => {
    const text = chunk.toString()
    state.log(text)
    state.logTail.push(...text.split('\n').filter(Boolean))
    state.logTail = state.logTail.slice(-8)
  }
  child.stdout.on('data', onData)
  child.stderr.on('data', onData)
  child.once('exit', (code, signal) => {
    if (state.owned === child) state.owned = null
    if (!state.stopping) {
      state.log(`\n[launcher] backend exited (code ${code}, signal ${signal})\n`)
      if (state.mainWindow) {
        dialog.showErrorBox(
          'The app stopped',
          `The backend exited unexpectedly (code ${code}).\n\n${state.logTail.join('\n')}`,
        )
      }
    }
  })
  state.owned = child
  return child
}

async function stopOwnedBackend() {
  const child = state.owned
  if (!child) return
  state.stopping = true
  const exited = new Promise((resolve) => child.once('exit', resolve))
  child.kill('SIGTERM')
  const killTimer = setTimeout(() => child.kill('SIGKILL'), 5000)
  await exited
  clearTimeout(killTimer)
  state.owned = null
}

/**
 * Makes sure the app answers on `ports.backendPort`: reuses a running copy, or starts one.
 * Returns `{ ok: true }` or `{ ok: false, errors?, message }` for the ports screen to show.
 */
async function launch(ports) {
  const allPorts = withHiddenPorts(ports, state.defaults)
  const base = appUrl(ports)

  if (await isPortListening(ports.backendPort, state.host)) {
    if (await servesApp(base)) return { ok: true }
    const message =
      `Port ${ports.backendPort} is already used by something else (for example the backend of ` +
      '`npm run dev`, which does not serve the app). Pick another port or stop that program.'
    return { ok: false, errors: { backendPort: message }, message: '' }
  }

  const child = startBackend(allPorts)
  const deadline = Date.now() + START_TIMEOUT_MS
  while (Date.now() < deadline) {
    if (child.exitCode !== null) {
      return {
        ok: false,
        message: `The app stopped while starting (exit code ${child.exitCode}).\n${state.logTail.join('\n')}`,
      }
    }
    if (await isHealthy(base)) return { ok: true }
    await sleep(400)
  }
  await stopOwnedBackend()
  return {
    ok: false,
    message: `The app did not answer within ${START_TIMEOUT_MS / 1000}s.\n${state.logTail.join('\n')}`,
  }
}

function visiblePorts(all) {
  return Object.fromEntries(VISIBLE_PORTS.map(({ key }) => [key, all[key]]))
}

function openMainWindow() {
  const url = appUrl()
  state.appOrigin = new URL(url).origin
  if (state.mainWindow) {
    void state.mainWindow.loadURL(url)
    state.mainWindow.focus()
    return
  }
  const win = new BrowserWindow({
    width: 1400,
    height: 900,
    title: 'Interview Preparator',
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true },
  })
  win.webContents.setWindowOpenHandler(({ url: target }) => {
    if (/^https:\/\//.test(target)) void shell.openExternal(target)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (event, target) => {
    if (new URL(target).origin !== state.appOrigin) event.preventDefault()
  })
  win.on('closed', () => {
    state.mainWindow = null
  })
  state.mainWindow = win
  void win.loadURL(url)
}

/** Shows the ports screen. `notice` says why it is open. */
function showPortsWindow(notice) {
  state.portsNotice = notice
  if (state.portsWindow) {
    state.portsWindow.focus()
    return
  }
  const win = new BrowserWindow({
    width: 580,
    height: 600,
    useContentSize: true,
    title: 'Ports and services',
    show: false, // shown once painted, so there is no flash of the wrong colours
    resizable: false,
    minimizable: false,
    maximizable: false,
    parent: state.mainWindow ?? undefined,
    modal: Boolean(state.mainWindow),
    webPreferences: {
      preload: path.join(HERE, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  })
  win.setMenuBarVisibility(false)
  win.once('ready-to-show', () => win.show())
  win.on('closed', () => {
    state.portsWindow = null
  })
  state.portsWindow = win
  void win.loadFile(path.join(HERE, 'renderer', 'ports.html'))
}

function fromPortsWindow(event) {
  return state.portsWindow !== null && event.sender === state.portsWindow.webContents
}

function registerIpc() {
  ipcMain.handle('ports:load', (event) => {
    if (!fromPortsWindow(event)) return null
    return {
      fields: VISIBLE_PORTS.map(({ key, env, label, probe }) => ({
        key,
        env,
        label,
        // Services the app connects to rather than starts: the screen shows whether they answer.
        isService: !probe,
      })),
      ports: visiblePorts(state.ports),
      defaults: visiblePorts(state.defaults),
      min: MIN_PORT,
      max: MAX_PORT,
      notice: state.portsNotice,
      running: state.mainWindow !== null,
    }
  })

  // Whether something accepts connections on a port. Used for the service fields only.
  ipcMain.handle('ports:probe', (event, port) => {
    if (!fromPortsWindow(event)) return null
    if (!Number.isInteger(port) || port < MIN_PORT || port > MAX_PORT) return null
    return isPortListening(port, state.host)
  })

  ipcMain.handle('ports:start', async (event, input) => {
    if (!fromPortsWindow(event)) return { ok: false, message: 'Not allowed' }
    const ports = Object.fromEntries(
      VISIBLE_PORTS.map(({ key }) => [
        key,
        typeof input?.[key] === 'number' ? input[key] : Number.NaN,
      ]),
    )
    const errors = validatePorts(ports)
    if (Object.keys(errors).length > 0) return { ok: false, errors, message: '' }

    await stopOwnedBackend()
    const result = await launch(ports)
    if (!result.ok) {
      // Keep the window that is open working: bring the previous configuration back up.
      if (state.mainWindow) await launch(state.ports)
      return result
    }

    state.ports = effectivePorts(state.ports, ports)
    writeSavedPorts(settingsFile, state.ports)
    openMainWindow()
    state.portsWindow?.close()
    return { ok: true }
  })

  ipcMain.handle('ports:cancel', (event) => {
    if (fromPortsWindow(event)) state.portsWindow?.close()
  })
}

function buildMenu() {
  const template = [
    {
      label: app.name,
      submenu: [
        { role: 'about' },
        { type: 'separator' },
        {
          label: 'Ports and services…',
          accelerator: 'CmdOrCtrl+,',
          click: () => showPortsWindow('Change a port and the app restarts with it.'),
        },
        {
          label: 'Show backend log',
          click: () => shell.showItemInFolder(path.join(app.getPath('logs'), 'backend.log')),
        },
        { type: 'separator' },
        { role: 'hide' },
        { role: 'hideOthers' },
        { role: 'unhide' },
        { type: 'separator' },
        { role: 'quit' },
      ],
    },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        { role: 'reload' },
        { role: 'toggleDevTools' },
        { type: 'separator' },
        { role: 'resetZoom' },
        { role: 'zoomIn' },
        { role: 'zoomOut' },
        { role: 'togglefullscreen' },
      ],
    },
    { role: 'windowMenu' },
  ]
  Menu.setApplicationMenu(Menu.buildFromTemplate(template))
}

/** Microphone for voice interviews, for the app's own origin only. */
function allowMicrophoneForApp() {
  const isApp = (url) => {
    try {
      return new URL(url).origin === state.appOrigin
    } catch {
      return false
    }
  }
  session.defaultSession.setPermissionCheckHandler(
    (_wc, permission, origin) => permission === 'media' && isApp(origin),
  )
  session.defaultSession.setPermissionRequestHandler(async (_wc, permission, callback, details) => {
    if (permission !== 'media' || !isApp(details.requestingUrl)) return callback(false)
    if (process.platform === 'darwin') {
      callback(await systemPreferences.askForMediaAccess('microphone'))
    } else {
      callback(true)
    }
  })
}

function fatal(title, message) {
  dialog.showErrorBox(title, message)
  app.quit()
}

async function main() {
  state.searchPath = resolvePath()

  const node = findNode(state.searchPath)
  if (!node || node.major < MIN_NODE_MAJOR) {
    return fatal(
      `Node ${MIN_NODE_MAJOR} or newer is required`,
      `${node ? `Found Node ${node.major}.` : 'Node was not found.'} Searched: ${state.searchPath}\n\n` +
        'Install Node (for example with nvm or Homebrew) and start the app again.',
    )
  }
  state.nodeBin = node.bin

  if (!existsSync(path.join(repoRoot, 'node_modules', 'tsx'))) {
    return fatal(
      'Dependencies are not installed',
      `Run "npm run setup" in ${repoRoot}, then start the app again.`,
    )
  }
  if (!existsSync(path.join(frontendDist, 'index.html'))) {
    return fatal(
      'The frontend is not built',
      `Run "npm run build -w @ip/frontend" in ${repoRoot} (or start with "npm run desktop"), then try again.`,
    )
  }

  try {
    state.defaults = readPortDefaults(repoRoot)
    state.host = readBindHost(repoRoot)
  } catch (error) {
    return fatal('Configuration problem', error.message)
  }
  state.ports = visiblePorts(effectivePorts(state.defaults, readSavedPorts(settingsFile)))

  const logDir = app.getPath('logs')
  mkdirSync(logDir, { recursive: true })
  const logStream = createWriteStream(path.join(logDir, 'backend.log'), { flags: 'a' })
  state.log = (text) => logStream.write(text)

  registerIpc()
  buildMenu()
  allowMicrophoneForApp()

  const firstRun = !existsSync(settingsFile)
  if (firstRun) {
    showPortsWindow(
      'First start: check the ports below. They can be changed later from the app menu.',
    )
    return
  }
  const result = await launch(state.ports)
  if (result.ok) {
    openMainWindow()
    return
  }
  showPortsWindow(result.errors?.backendPort ?? result.message)
}

if (!app.requestSingleInstanceLock()) {
  app.quit()
} else {
  app.on('second-instance', () => {
    const win = state.portsWindow ?? state.mainWindow
    if (win) {
      if (win.isMinimized()) win.restore()
      win.focus()
    }
  })
  void app.whenReady().then(main)
}

app.on('window-all-closed', () => {
  app.quit()
})

// Stop the backend we started before exiting; one we merely found already running is left alone.
let quitting = false
app.on('before-quit', (event) => {
  if (quitting || !state.owned) return
  event.preventDefault()
  quitting = true
  void stopOwnedBackend().finally(() => app.quit())
})
