// Port settings for the desktop launcher. Pure logic plus two small file/socket helpers, kept out of
// main.mjs so it can be unit-tested without Electron.
//
// The launcher never hard-codes a port. Defaults come from the repo's own `.env.example`, then
// the user's `.env`, then whatever the user saved in the launcher's ports screen. The backend gets
// the result as IP_* environment variables, which beat `.env` (backend/config/default.ts).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import net from 'node:net'
import path from 'node:path'

export const MIN_PORT = 1024
export const MAX_PORT = 65535

/**
 * The ports the user can change. `probe` marks the one this app listens on itself: it must be
 * free (or already ours). The others are services the app connects to, so something listening
 * there is expected, not an error.
 */
export const VISIBLE_PORTS = [
  { key: 'backendPort', env: 'IP_BACKEND_PORT', label: 'App', probe: true },
  { key: 'pistonPort', env: 'IP_PISTON_PORT', label: 'Code sandbox (Piston)', probe: false },
  { key: 'sttPort', env: 'IP_STT_PORT', label: 'Speech-to-text (whisper.cpp)', probe: false },
]

/** Never shown: the dev-server port is unused here and the TTS port is reserved. Only kept distinct. */
const HIDDEN_PORTS = [
  { key: 'frontendPort', env: 'IP_FRONTEND_PORT' },
  { key: 'ttsPort', env: 'IP_TTS_PORT' },
]

const ALL_PORTS = [...VISIBLE_PORTS, ...HIDDEN_PORTS]

/** Parses dotenv text: `KEY=value`, optional quotes, `# comment` lines and trailing ` # comments`. */
export function parseEnvText(text) {
  const out = {}
  for (const rawLine of text.split(/\r?\n/)) {
    const line = rawLine.trim()
    if (line === '' || line.startsWith('#')) continue
    const match = /^(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/.exec(line)
    if (!match) continue
    let value = match[2].trim()
    const quote = value[0]
    if ((quote === '"' || quote === "'") && value.indexOf(quote, 1) > 0) {
      value = value.slice(1, value.indexOf(quote, 1))
    } else {
      const comment = value.search(/\s#/)
      if (comment >= 0) value = value.slice(0, comment).trim()
    }
    out[match[1]] = value
  }
  return out
}

function readEnvFile(file) {
  return existsSync(file) ? parseEnvText(readFileSync(file, 'utf8')) : {}
}

/** The repo's own configuration: `.env` over `.env.example`. */
export function readRepoEnv(repoRoot) {
  return {
    ...readEnvFile(path.join(repoRoot, '.env.example')),
    ...readEnvFile(path.join(repoRoot, '.env')),
  }
}

function requiredEnv(env, name, repoRoot) {
  const value = env[name]
  if (value === undefined || value === '') {
    throw new Error(`${name} is not set in .env or .env.example under ${repoRoot}`)
  }
  return value
}

/** The five ports as the repo configures them. */
export function readPortDefaults(repoRoot) {
  const env = readRepoEnv(repoRoot)
  const ports = {}
  for (const { key, env: name } of ALL_PORTS) {
    const value = Number(requiredEnv(env, name, repoRoot))
    if (!Number.isInteger(value)) throw new Error(`${name} is not a whole number: ${env[name]}`)
    ports[key] = value
  }
  return ports
}

/** The address the backend binds to (IP_BIND_HOST), which is also where the window connects. */
export function readBindHost(repoRoot) {
  return requiredEnv(readRepoEnv(repoRoot), 'IP_BIND_HOST', repoRoot)
}

/** Returns the saved visible ports, ignoring anything that is not a whole number. */
export function readSavedPorts(file) {
  if (!existsSync(file)) return {}
  try {
    const parsed = JSON.parse(readFileSync(file, 'utf8'))
    const saved = {}
    for (const { key } of VISIBLE_PORTS) {
      if (Number.isInteger(parsed?.[key])) saved[key] = parsed[key]
    }
    return saved
  } catch {
    return {}
  }
}

export function writeSavedPorts(file, ports) {
  const toSave = {}
  for (const { key } of VISIBLE_PORTS) toSave[key] = ports[key]
  mkdirSync(path.dirname(file), { recursive: true })
  writeFileSync(file, `${JSON.stringify(toSave, null, 2)}\n`)
}

/** Defaults overlaid with what the user saved. */
export function effectivePorts(defaults, saved) {
  return { ...defaults, ...saved }
}

/**
 * Gives the hidden ports a value that cannot clash with the visible ones: their default when it is
 * free, else the next number up that is. Returns all five ports.
 */
export function withHiddenPorts(ports, defaults) {
  const used = new Set(VISIBLE_PORTS.map(({ key }) => ports[key]))
  const out = { ...ports }
  for (const { key } of HIDDEN_PORTS) {
    let candidate = defaults[key]
    while (used.has(candidate) && candidate < MAX_PORT) candidate += 1
    out[key] = candidate
    used.add(candidate)
  }
  return out
}

/** Field-level problems with the visible ports, keyed by port key. Empty object = valid. */
export function validatePorts(ports) {
  const errors = {}
  for (const { key, label } of VISIBLE_PORTS) {
    const value = ports[key]
    if (!Number.isInteger(value)) {
      errors[key] = `${label} port must be a whole number`
    } else if (value < MIN_PORT || value > MAX_PORT) {
      errors[key] = `${label} port must be between ${MIN_PORT} and ${MAX_PORT}`
    }
  }
  const seen = new Map()
  for (const { key, label } of VISIBLE_PORTS) {
    if (errors[key]) continue
    const prior = seen.get(ports[key])
    if (prior) errors[key] = `${label} port is the same as the ${prior} port`
    else seen.set(ports[key], label)
  }
  return errors
}

/** True when something accepts connections on host:port. Same probe the backend uses at startup. */
export function isPortListening(port, host, timeoutMs = 500) {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host })
    const done = (listening) => {
      socket.destroy()
      resolve(listening)
    }
    socket.setTimeout(timeoutMs, () => done(false))
    socket.once('connect', () => done(true))
    socket.once('error', () => done(false))
  })
}

/** The IP_* variables the backend reads, from a complete set of five ports. */
export function portEnv(allPorts) {
  const env = {}
  for (const { key, env: name } of ALL_PORTS) env[name] = String(allPorts[key])
  return env
}
