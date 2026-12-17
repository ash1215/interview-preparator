// `GET /api/v1/health/capabilities` (PRD §8.2, DESIGN §11). Reports what this machine can run.
// Probes are cached briefly so the Settings page can poll without spawning CLIs every time.
import type {
  LocalModelCapability,
  RuntimeCapabilities,
  ProviderCapability,
  ServiceCapability,
} from '@ip/shared'
import type { Config } from '../config/default'
import { resolveExecutable } from './ai/resolveExecutable'
import { runCommand, type CommandResult } from './ai/cliRunner'
import { kokoroMissingFiles, kokoroModelRoot } from './voice/kokoroTts'
import { SileroVadProvider } from './voice/sileroVad'

export const CAPABILITY_TTL_MS = 30_000
const VERSION_TIMEOUT_MS = 5_000
const AUTH_TIMEOUT_MS = 10_000
const HTTP_TIMEOUT_MS = 2_000

export type CapabilityConfig = Pick<
  Config,
  | 'bindHost'
  | 'backendOrigin'
  | 'frontendOrigin'
  | 'pistonUrl'
  | 'sttUrl'
  | 'ttsModelDir'
  | 'vadModelPath'
  | 'claudeBin'
  | 'cursorAgentBin'
>

export interface CapabilityDeps {
  config: CapabilityConfig
  resolve?: (bin: string) => Promise<string | null>
  run?: (bin: string, args: readonly string[], timeoutMs: number) => Promise<CommandResult>
  fetch?: typeof fetch
  now?: () => number
  ttlMs?: number
}

export interface CapabilityService {
  get(options?: { refresh?: boolean }): Promise<RuntimeCapabilities>
}

interface ProviderProbe {
  id: string
  label: string
  bin: string
  envVar: string
  authArgs: readonly string[]
  /** `true`/`false` when the output says so, `null` when it cannot be read. */
  parseAuth(stdout: string): boolean | null
  loginHint: string
  /** The command that installs the CLI, shown when it is not found. */
  installCommand: string
}

function parseJsonObject(text: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(text)
    return value !== null && typeof value === 'object' ? (value as Record<string, unknown>) : null
  } catch {
    return null
  }
}

export const PROVIDER_PROBES: readonly ProviderProbe[] = [
  {
    id: 'claude-cli',
    label: 'Claude Code CLI',
    bin: 'claudeBin',
    envVar: 'IP_CLAUDE_BIN',
    authArgs: ['auth', 'status', '--json'],
    parseAuth: (out) => {
      const json = parseJsonObject(out)
      return json ? json.loggedIn === true : null
    },
    loginHint: 'Run `claude auth login` in a terminal, then refresh.',
    installCommand: 'npm install -g @anthropic-ai/claude-code',
  },
  {
    id: 'cursor-cli',
    label: 'Cursor Agent CLI',
    bin: 'cursorAgentBin',
    envVar: 'IP_CURSOR_AGENT_BIN',
    authArgs: ['status', '--format', 'json'],
    parseAuth: (out) => {
      const json = parseJsonObject(out)
      return json ? json.isAuthenticated === true : null
    },
    loginHint: 'Run `cursor-agent login` in a terminal, then refresh.',
    installCommand: 'curl https://cursor.com/install -fsS | bash',
  },
]

function firstLine(text: string): string | null {
  const line = text
    .split('\n')
    .map((l) => l.trim())
    .find((l) => l.length > 0)
  return line ?? null
}

function ttsCapability(modelDir: string): LocalModelCapability {
  const missing = kokoroMissingFiles(modelDir)
  return {
    engine: 'kokoro-js (in-process)',
    ready: missing.length === 0,
    path: kokoroModelRoot(modelDir),
    hint:
      missing.length === 0
        ? null
        : `Missing ${missing.length} model file(s). Run scripts/setup-voice.sh, or set IP_TTS_MODEL_DIR.`,
  }
}

function vadCapability(modelPath: string): LocalModelCapability {
  const ready = SileroVadProvider.isInstalled(modelPath)
  return {
    engine: 'silero-vad (onnx)',
    ready,
    path: modelPath,
    hint: ready ? null : 'Model not found. Run scripts/setup-voice.sh, or set IP_VAD_MODEL_PATH.',
  }
}

export function createCapabilityService(deps: CapabilityDeps): CapabilityService {
  const resolve = deps.resolve ?? ((bin: string) => resolveExecutable(bin))
  const run = deps.run ?? runCommand
  const fetchFn = deps.fetch ?? fetch
  const now = deps.now ?? Date.now
  const ttl = deps.ttlMs ?? CAPABILITY_TTL_MS
  const { config } = deps

  async function probeProvider(probe: ProviderProbe): Promise<ProviderCapability> {
    const bin = config[probe.bin as 'claudeBin' | 'cursorAgentBin']
    const base = { id: probe.id, label: probe.label }
    let path: string | null
    try {
      path = await resolve(bin)
    } catch (err) {
      return {
        ...base,
        available: false,
        path: null,
        version: null,
        authenticated: null,
        hint: `${(err as Error).message}. Check ${probe.envVar} in .env.`,
      }
    }
    if (path === null) {
      return {
        ...base,
        available: false,
        path: null,
        version: null,
        authenticated: null,
        hint: `"${bin}" was not found in your login shell or PATH. Install it with \`${probe.installCommand}\`, or set ${probe.envVar} in .env.`,
      }
    }

    const version = await run(path, ['--version'], VERSION_TIMEOUT_MS)
    const versionLine = version.exitCode === 0 ? firstLine(version.stdout) : null
    if (versionLine === null) {
      return {
        ...base,
        available: false,
        path,
        version: null,
        authenticated: null,
        hint: `"${path} --version" failed${version.timedOut ? ' (timed out)' : ''}.`,
      }
    }

    const auth = await run(path, probe.authArgs, AUTH_TIMEOUT_MS)
    const authenticated =
      auth.exitCode === 0 && !auth.timedOut ? probe.parseAuth(auth.stdout) : null
    return {
      ...base,
      available: true,
      path,
      version: versionLine,
      authenticated,
      hint: authenticated === false ? probe.loginHint : null,
    }
  }

  /** Any HTTP response means the service is up, even a 404. Only network failure is "down". */
  async function probeHttp(url: string): Promise<{ reachable: boolean; body?: unknown }> {
    try {
      const res = await fetchFn(url, { signal: AbortSignal.timeout(HTTP_TIMEOUT_MS) })
      let body: unknown
      try {
        body = await res.json()
      } catch {
        body = undefined
      }
      return { reachable: true, body }
    } catch {
      return { reachable: false }
    }
  }

  async function compute(): Promise<RuntimeCapabilities> {
    const [providers, sandbox, stt] = await Promise.all([
      Promise.all(PROVIDER_PROBES.map(probeProvider)),
      // Piston lists its installed runtimes at this endpoint.
      probeHttp(new URL('/api/v2/runtimes', config.pistonUrl).toString()),
      probeHttp(config.sttUrl),
    ])

    const service = (url: string, reachable: boolean): ServiceCapability => ({ url, reachable })
    return {
      checkedAt: now(),
      providers,
      sandbox: {
        ...service(config.pistonUrl, sandbox.reachable),
        runtimeCount: Array.isArray(sandbox.body) ? sandbox.body.length : null,
      },
      stt: service(config.sttUrl, stt.reachable),
      // TTS and VAD run in-process: they are "ready" when their model files are present.
      tts: ttsCapability(config.ttsModelDir),
      vad: vadCapability(config.vadModelPath),
      endpoints: {
        bindHost: config.bindHost,
        backend: config.backendOrigin,
        frontend: config.frontendOrigin,
        piston: config.pistonUrl,
        stt: config.sttUrl,
      },
    }
  }

  let cached: { value: RuntimeCapabilities; expiresAt: number } | undefined
  let inFlight: Promise<RuntimeCapabilities> | undefined

  return {
    async get({ refresh = false } = {}) {
      if (!refresh && cached && cached.expiresAt > now()) return cached.value
      if (!refresh && inFlight) return inFlight
      const pending = compute()
        .then((value) => {
          cached = { value, expiresAt: now() + ttl }
          return value
        })
        .finally(() => {
          if (inFlight === pending) inFlight = undefined
        })
      inFlight = pending
      return pending
    },
  }
}
