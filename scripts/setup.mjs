#!/usr/bin/env node
// One-command first run (PLAN P12.4): `npm run setup`.
//
//   1. Checks Node is new enough (package.json "engines").
//   2. Creates .env from .env.example if there is none.
//   3. Installs dependencies (`npm install`).
//   4. Reports what the AI interviewers, the code sandbox and voice need. Missing pieces are not
//      fatal: the app says what is unavailable and why.
//
// `npm run setup -- --check` only reports; it writes nothing and installs nothing.
// `npm run setup -- --ports` asks for each port and writes the answers to .env, nothing else.
// Nothing here needs sudo or an admin install (IT restricts those; see README).
import { spawnSync } from 'node:child_process'
import process from 'node:process'
import { existsSync, copyFileSync, readFileSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import net from 'node:net'
import path from 'node:path'
import readline from 'node:readline'
import { fileURLToPath, pathToFileURL } from 'node:url'

export const MIN_NODE_MAJOR = 22

/** True when `version` (e.g. "22.4.0" or "v26.5.0") is at least the minimum major. */
export function nodeVersionOk(version, minMajor = MIN_NODE_MAJOR) {
  const major = Number.parseInt(String(version).replace(/^v/, '').split('.')[0] ?? '', 10)
  return Number.isInteger(major) && major >= minMajor
}

/** What to do with .env: create it from the example, or leave it alone. */
export function envAction({ envExists, exampleExists }) {
  if (envExists) return 'keep'
  if (!exampleExists) return 'missing-example'
  return 'create'
}

/** The value of `key` in a dotenv file, or undefined. Only what setup needs: plain KEY=value lines. */
export function readEnvValue(text, key) {
  for (const line of text.split('\n')) {
    const match = /^\s*([A-Z0-9_]+)\s*=\s*(.*?)\s*$/.exec(line)
    if (!match || match[1] !== key) continue
    const quoted = /^(["'])(.*?)\1/.exec(match[2])
    const value = quoted ? quoted[2] : match[2].replace(/(^|\s+)#.*$/, '').trim()
    return value || undefined
  }
  return undefined
}

/** The ports `--ports` asks about, in the order they appear in .env. */
export const PORT_VARS = [
  {
    name: 'IP_BACKEND_PORT',
    label: 'Backend (REST + WebSocket; the desktop app serves the UI here too)',
  },
  { name: 'IP_FRONTEND_PORT', label: 'Frontend dev server (the URL you open with `npm run dev`)' },
  { name: 'IP_PISTON_PORT', label: 'Code sandbox (Piston, Docker)' },
  { name: 'IP_STT_PORT', label: 'Speech-to-text server (whisper.cpp)' },
  { name: 'IP_TTS_PORT', label: 'Text-to-speech (reserved, runs in-process)' },
]

/**
 * Returns `text` with `KEY` set to `value`: edits the existing line in place (keeping its trailing
 * comment), or appends one. Commented-out lines such as `# KEY=1` are not touched.
 */
export function setEnvValue(text, key, value) {
  const line = new RegExp(`^(\\s*${key}\\s*=\\s*)([^#\\s]*)(.*)$`, 'm')
  if (line.test(text))
    return text.replace(line, (_all, head, _old, tail) => `${head}${value}${tail}`)
  const base = text === '' || text.endsWith('\n') ? text : `${text}\n`
  return `${base}${key}=${value}\n`
}

/** Problems with a set of `{ IP_*_PORT: number }` values, as readable lines. Empty = fine. */
export function portProblems(values) {
  const problems = []
  const seen = new Map()
  for (const { name } of PORT_VARS) {
    const value = values[name]
    if (!Number.isInteger(value) || value < 1024 || value > 65535) {
      problems.push(`${name} must be a whole number from 1024 to 65535.`)
      continue
    }
    const prior = seen.get(value)
    if (prior)
      problems.push(`${name} and ${prior} are both ${value}; each service needs its own port.`)
    else seen.set(value, name)
  }
  return problems
}

/** True when something already accepts connections on host:port. */
function portInUse(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const socket = net.connect({ port, host })
    socket.setTimeout(500, () => (socket.destroy(), resolve(false)))
    socket.once('connect', () => (socket.destroy(), resolve(true)))
    socket.once('error', () => resolve(false))
  })
}

/** Asks for each port (Enter keeps the current one) and writes the answers to .env. */
async function configurePorts(root) {
  const envPath = path.join(root, '.env')
  const examplePath = path.join(root, '.env.example')
  if (!existsSync(envPath)) {
    if (!existsSync(examplePath)) {
      say('! .env.example is missing from the repository. Re-clone it.')
      return 1
    }
    copyFileSync(examplePath, envPath)
    say('Created .env from .env.example.')
  }
  const original = readFileSync(envPath, 'utf8')
  const example = readFileSync(examplePath, 'utf8')
  const current = Object.fromEntries(
    PORT_VARS.map(({ name }) => [
      name,
      Number(readEnvValue(original, name) ?? readEnvValue(example, name)),
    ]),
  )

  say('Ports (press Enter to keep the value in brackets). Written to .env.')
  // Lines are queued rather than read with rl.question, so piped input is not lost between prompts.
  const rl = readline.createInterface({ input: process.stdin })
  const queued = []
  const waiting = []
  rl.on('line', (line) => (waiting.length > 0 ? waiting.shift()(line) : queued.push(line)))
  rl.on('close', () => waiting.splice(0).forEach((resolve) => resolve(null)))
  const ask = (prompt) => {
    process.stdout.write(prompt)
    return queued.length > 0
      ? Promise.resolve(queued.shift())
      : new Promise((resolve) => waiting.push(resolve))
  }
  try {
    for (;;) {
      const chosen = {}
      for (const { name, label } of PORT_VARS) {
        const reply = await ask(`  ${label}\n  ${name} [${current[name]}]: `)
        if (reply === null) {
          say('\nInput ended before every port was answered; .env was not changed.')
          return 1
        }
        const answer = reply.trim()
        chosen[name] = answer === '' ? current[name] : Number(answer)
      }
      const problems = portProblems(chosen)
      if (problems.length > 0) {
        for (const problem of problems) say(`! ${problem}`)
        say('Try again.')
        continue
      }
      let updated = original
      for (const { name } of PORT_VARS) updated = setEnvValue(updated, name, chosen[name])
      writeFileSync(envPath, updated)
      say('✓ Saved to .env.')
      // Only the backend and frontend ports are bound by this app; the others are services it talks to.
      for (const name of ['IP_BACKEND_PORT', 'IP_FRONTEND_PORT']) {
        if (await portInUse(chosen[name])) {
          say(
            `! Something is already listening on ${name}=${chosen[name]}; stop it before starting the app.`,
          )
        }
      }
      say('The desktop app has its own ports screen; this sets the defaults it starts from.')
      return 0
    }
  } finally {
    rl.close()
  }
}

/** Expands a leading ~ the way the backend does. */
export function expandHome(p, home = homedir()) {
  if (p === '~') return home
  if (p.startsWith('~/')) return path.join(home, p.slice(2))
  return p
}

/** Reads the JSON a CLI prints for its sign-in state. `null` when it cannot be read. */
export function parseClaudeAuth(stdout) {
  return flag(stdout, 'loggedIn')
}

export function parseCursorAuth(stdout) {
  return flag(stdout, 'isAuthenticated')
}

/** The boolean `key` of a JSON object, or null when the text is not an object with that boolean. */
function flag(text, key) {
  const value = parseJson(text)
  return value && typeof value[key] === 'boolean' ? value[key] : null
}

function parseJson(text) {
  try {
    const value = JSON.parse(text)
    return value !== null && typeof value === 'object' && !Array.isArray(value) ? value : null
  } catch {
    return null
  }
}

function run(command, args, timeoutMs = 15_000) {
  const result = spawnSync(command, args, { encoding: 'utf8', timeout: timeoutMs })
  return {
    ok: result.status === 0 && !result.error,
    stdout: result.stdout ?? '',
  }
}

/** The executable's path, or null when it is not on PATH. */
function onPath(bin) {
  const result = spawnSync('/bin/sh', ['-c', `command -v ${bin}`], { encoding: 'utf8' })
  return result.status === 0 ? result.stdout.trim() || null : null
}

/** Each check returns a line for the summary. Only Node and npm can fail the run. */
function checkCli({ name, bin, authArgs, parseAuth, loginHint, installHint }) {
  if (!onPath(bin)) return { status: 'warn', text: `${name}: not found. ${installHint}` }
  const auth = run(bin, authArgs)
  const signedIn = auth.ok ? parseAuth(auth.stdout) : null
  if (signedIn === true) return { status: 'ok', text: `${name}: installed and signed in.` }
  return { status: 'warn', text: `${name}: installed, not signed in. ${loginHint}` }
}

function checkDocker() {
  if (!onPath('docker')) {
    return {
      status: 'warn',
      text: 'Docker: not found. DSA and LLD Run buttons need it (Colima works without an admin install; see README).',
    }
  }
  if (!run('docker', ['info']).ok) {
    return {
      status: 'warn',
      text: 'Docker: installed but not running. Start it, then re-run setup.',
    }
  }
  return { status: 'ok', text: 'Docker: running.' }
}

function checkVoice(dataDir) {
  const model = path.join(dataDir, 'models', 'whisper', 'ggml-base.en.bin')
  const haveModel = existsSync(model)
  const haveServer = onPath('whisper-server') !== null
  if (haveModel && haveServer)
    return { status: 'ok', text: 'Voice: models and speech server present.' }
  return {
    status: 'info',
    text: 'Voice is optional. For it: scripts/setup-voice.sh, then brew install whisper-cpp (see README).',
  }
}

function say(line = '') {
  process.stdout.write(`${line}\n`)
}

const MARK = { ok: '✓', warn: '!', info: '·' }

async function main(argv) {
  const checkOnly = argv.includes('--check')
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
  if (argv.includes('--ports')) return configurePorts(root)
  const envPath = path.join(root, '.env')
  const examplePath = path.join(root, '.env.example')

  say(
    checkOnly
      ? 'Checking this machine (nothing will be changed)…'
      : 'Setting up interview-preparator…',
  )

  if (!nodeVersionOk(process.versions.node)) {
    say(
      `! Node ${process.versions.node} is too old. Install Node ${MIN_NODE_MAJOR} or newer, then re-run.`,
    )
    return 1
  }
  say(`✓ Node ${process.versions.node}`)

  const action = envAction({
    envExists: existsSync(envPath),
    exampleExists: existsSync(examplePath),
  })
  if (action === 'missing-example') {
    say('! .env.example is missing from the repository. Re-clone it.')
    return 1
  }
  if (action === 'create' && !checkOnly) {
    copyFileSync(examplePath, envPath)
    say('✓ Created .env from .env.example (edit it to change ports or paths).')
  } else if (action === 'create') {
    say('· .env is missing; setup would create it from .env.example.')
  } else {
    say('✓ .env is present.')
  }

  if (!checkOnly) {
    say('')
    say('Installing dependencies…')
    const install = spawnSync('npm', ['install'], { cwd: root, stdio: 'inherit' })
    if (install.status !== 0) {
      say('! npm install failed. The output above says why. Fix it and run setup again.')
      return 1
    }
  }

  const envText = existsSync(envPath) ? readFileSync(envPath, 'utf8') : ''
  const configured = process.env.IP_DATA_DIR || readEnvValue(envText, 'IP_DATA_DIR')
  const dataDir = configured
    ? expandHome(configured)
    : path.join(homedir(), '.interview-preparator')
  const lines = [
    checkCli({
      name: 'Claude Code CLI',
      bin: 'claude',
      authArgs: ['auth', 'status', '--json'],
      parseAuth: parseClaudeAuth,
      loginHint: 'Run `claude auth login`, then reload the app.',
      installHint: 'Install with `npm install -g @anthropic-ai/claude-code`.',
    }),
    checkCli({
      name: 'Cursor Agent CLI',
      bin: 'cursor-agent',
      authArgs: ['status', '--format', 'json'],
      parseAuth: parseCursorAuth,
      loginHint: 'Run `cursor-agent login`, then reload the app.',
      installHint: 'Install with `curl https://cursor.com/install -fsS | bash`.',
    }),
    checkDocker(),
    checkVoice(dataDir),
  ]
  say('')
  say('What this machine can run:')
  for (const line of lines) say(`  ${MARK[line.status]} ${line.text}`)

  const haveAi = lines.slice(0, 2).some((l) => l.status === 'ok')
  say('')
  if (!haveAi) {
    say(
      'You need at least one AI CLI signed in to run an interview. Set it up above, then re-run setup.',
    )
  }
  say(
    checkOnly
      ? 'Re-run without --check to install.'
      : 'Next: npm run dev, then open the frontend URL it prints.',
  )
  return 0
}

const isMain = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href
if (isMain) process.exitCode = await main(process.argv.slice(2))
