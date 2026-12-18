// Single source of truth for ports, hosts and paths (DESIGN §2.3).
// Reads the repo-root `.env` by absolute path, so the result never depends on process.cwd().
// Precedence: real shell environment > `.env` file > defaults below.
import { existsSync, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import dotenv from 'dotenv'
import { z } from 'zod'

export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..')
export const DEFAULT_ENV_FILE = path.join(REPO_ROOT, '.env')
export const DEFAULT_PROBLEMS_DIR = path.join(REPO_ROOT, 'backend', 'content', 'problems')
export const DEFAULT_LLD_PROBLEMS_DIR = path.join(REPO_ROOT, 'backend', 'content', 'lld-problems')
export const DEFAULT_HLD_PROBLEMS_DIR = path.join(REPO_ROOT, 'backend', 'content', 'hld-problems')
/**
 * Vocabulary seeded into every STT request (DESIGN §9.1). Generic on purpose: the Phase 10 spike
 * measured it on whisper.cpp base.en (glossary WER 0.093 vs 0.111 without). Set IP_STT_PROMPT=off to disable.
 */
export const DEFAULT_STT_PROMPT =
  'Software engineering interview. Vocabulary: Big-O, LRU cache, binary search tree, Kubernetes, OAuth, JWT, TCP, DNS, load balancer, microservices, mutex, semaphore, deadlock, thread pool, Postgres, Docker.'

const port = z.coerce.number().int().min(1024, 'must be >= 1024').max(65535, 'must be <= 65535')

const PORT_KEYS = [
  'IP_BACKEND_PORT',
  'IP_FRONTEND_PORT',
  'IP_PISTON_PORT',
  'IP_STT_PORT',
  'IP_TTS_PORT',
] as const

const EnvSchema = z
  .object({
    IP_BIND_HOST: z.string().min(1).default('127.0.0.1'),
    IP_BACKEND_PORT: port.default(5001),
    IP_FRONTEND_PORT: port.default(5002),
    IP_PISTON_PORT: port.default(5003),
    IP_STT_PORT: port.default(5004),
    IP_TTS_PORT: port.default(5005),
    IP_PISTON_URL: z.string().url().optional(),
    IP_STT_URL: z.string().url().optional(),
    IP_TTS_URL: z.string().url().optional(),
    IP_DATA_DIR: z.string().min(1).optional(),
    // Folder of problem folders to seed (default: the bundled bank, backend/content/problems).
    IP_PROBLEMS_DIR: z.string().min(1).optional(),
    IP_LLD_PROBLEMS_DIR: z.string().min(1).optional(),
    IP_HLD_PROBLEMS_DIR: z.string().min(1).optional(),
    // Model files for the voice pipeline (DESIGN §9). Missing files disable that stage, not the app.
    // Default: <IP_DATA_DIR>/models. Kokoro lives in <dir>/onnx-community/Kokoro-82M-v1.0-ONNX.
    IP_TTS_MODEL_DIR: z.string().min(1).optional(),
    IP_VAD_MODEL_PATH: z.string().min(1).optional(),
    IP_STT_PROMPT: z.string().max(2000).optional(),
    // A built frontend (frontend/dist). When set, the backend also serves the UI on its own port,
    // which is how the desktop app runs. Unset in development: Vite serves the UI instead.
    IP_FRONTEND_DIST: z.string().min(1).optional(),
    IP_CLAUDE_BIN: z.string().min(1).default('claude'),
    IP_CURSOR_AGENT_BIN: z.string().min(1).default('cursor-agent'),
    // `local` runs candidate code in a child process of the backend: weaker isolation, opt-in only.
    IP_CODE_RUNNER: z.enum(['piston', 'local']).default('piston'),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
  })
  .superRefine((env, ctx) => {
    // Two services on one port is always a mistake; fail before anything binds.
    const seen = new Map<number, string>()
    for (const key of PORT_KEYS) {
      const value = env[key]
      const prior = seen.get(value)
      if (prior) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: [key],
          message: `${key} and ${prior} are both set to ${value}; each service needs its own port`,
        })
      } else {
        seen.set(value, key)
      }
    }
  })

export interface Config {
  bindHost: string
  backendPort: number
  frontendPort: number
  pistonPort: number
  sttPort: number
  ttsPort: number
  /** Derived: IP_PISTON_URL, or http://<bindHost>:<pistonPort>. */
  pistonUrl: string
  sttUrl: string
  ttsUrl: string
  backendOrigin: string
  frontendOrigin: string
  /** Origins allowed for REST and the WebSocket handshake (CSWSH guard, DESIGN §11). */
  allowedOrigins: string[]
  dataDir: string
  /** Folder of problem folders seeded into the database at startup. */
  problemsDir: string
  lldProblemsDir: string
  hldProblemsDir: string
  claudeBin: string
  cursorAgentBin: string
  /** Which sandbox runs candidate code (DESIGN §8). */
  codeRunner: 'piston' | 'local'
  /** Folder that holds the in-process TTS model (see `kokoroModelRoot`). */
  ttsModelDir: string
  /** Silero VAD model file (ONNX). */
  vadModelPath: string
  /** Folder of the built frontend to serve from the backend port; `undefined` = API only. */
  frontendDist: string | undefined
  /** Vocabulary prompt for STT. `undefined` when disabled with `IP_STT_PROMPT=off`. */
  sttPrompt: string | undefined
  logLevel: z.infer<typeof EnvSchema>['LOG_LEVEL']
}

export class ConfigError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ConfigError'
  }
}

function expandHome(p: string): string {
  if (p === '~') return homedir()
  if (p.startsWith('~/')) return path.join(homedir(), p.slice(2))
  return p
}

export interface LoadConfigOptions {
  /** Environment to read. Defaults to process.env. Shell values win over the file. */
  env?: NodeJS.ProcessEnv
  /** Path to the dotenv file. Defaults to <repo>/.env. Pass `false` to ignore files. */
  envFile?: string | false
}

/** Parses the env file if it exists. Missing file is not an error: defaults apply. */
function readEnvFile(file: string | false): Record<string, string> {
  if (file === false || !existsSync(file)) return {}
  return dotenv.parse(readFileSync(file))
}

/**
 * Builds a validated Config. Empty strings are treated as unset, so `IP_STT_PORT=` in
 * `.env` falls back to the default instead of failing.
 */
export function loadConfig(options: LoadConfigOptions = {}): Config {
  const shellEnv = options.env ?? process.env
  const fileEnv = readEnvFile(options.envFile ?? DEFAULT_ENV_FILE)

  const merged: Record<string, string | undefined> = { ...fileEnv }
  for (const [key, value] of Object.entries(shellEnv)) {
    if (value !== undefined) merged[key] = value
  }
  const relevant: Record<string, string> = {}
  for (const [key, value] of Object.entries(merged)) {
    if (key.startsWith('IP_') || key === 'LOG_LEVEL') {
      if (value !== undefined && value.trim() !== '') relevant[key] = value.trim()
    }
  }

  const parsed = EnvSchema.safeParse(relevant)
  if (!parsed.success) {
    const lines = parsed.error.issues.map(
      (issue) => `  - ${issue.path.join('.') || '(root)'}: ${issue.message}`,
    )
    throw new ConfigError(`Invalid configuration (.env or shell environment):\n${lines.join('\n')}`)
  }
  const env = parsed.data

  const host = env.IP_BIND_HOST
  const dataDir = path.resolve(expandHome(env.IP_DATA_DIR ?? '~/.interview-preparator'))
  const origin = (port: number) => `http://${host}:${port}`
  const frontendOrigin = origin(env.IP_FRONTEND_PORT)

  return {
    bindHost: host,
    backendPort: env.IP_BACKEND_PORT,
    frontendPort: env.IP_FRONTEND_PORT,
    pistonPort: env.IP_PISTON_PORT,
    sttPort: env.IP_STT_PORT,
    ttsPort: env.IP_TTS_PORT,
    pistonUrl: env.IP_PISTON_URL ?? origin(env.IP_PISTON_PORT),
    sttUrl: env.IP_STT_URL ?? origin(env.IP_STT_PORT),
    ttsUrl: env.IP_TTS_URL ?? origin(env.IP_TTS_PORT),
    backendOrigin: origin(env.IP_BACKEND_PORT),
    frontendOrigin,
    allowedOrigins: [
      ...new Set([
        frontendOrigin,
        `http://localhost:${env.IP_FRONTEND_PORT}`,
        origin(env.IP_BACKEND_PORT),
      ]),
    ],
    dataDir,
    problemsDir: env.IP_PROBLEMS_DIR
      ? path.resolve(expandHome(env.IP_PROBLEMS_DIR))
      : DEFAULT_PROBLEMS_DIR,
    lldProblemsDir: env.IP_LLD_PROBLEMS_DIR
      ? path.resolve(expandHome(env.IP_LLD_PROBLEMS_DIR))
      : DEFAULT_LLD_PROBLEMS_DIR,
    hldProblemsDir: env.IP_HLD_PROBLEMS_DIR
      ? path.resolve(expandHome(env.IP_HLD_PROBLEMS_DIR))
      : DEFAULT_HLD_PROBLEMS_DIR,
    claudeBin: env.IP_CLAUDE_BIN,
    cursorAgentBin: env.IP_CURSOR_AGENT_BIN,
    codeRunner: env.IP_CODE_RUNNER,
    ttsModelDir: env.IP_TTS_MODEL_DIR
      ? path.resolve(expandHome(env.IP_TTS_MODEL_DIR))
      : path.join(dataDir, 'models'),
    vadModelPath: env.IP_VAD_MODEL_PATH
      ? path.resolve(expandHome(env.IP_VAD_MODEL_PATH))
      : path.join(dataDir, 'models', 'silero_vad.onnx'),
    frontendDist: env.IP_FRONTEND_DIST ? path.resolve(expandHome(env.IP_FRONTEND_DIST)) : undefined,
    sttPrompt: env.IP_STT_PROMPT === 'off' ? undefined : (env.IP_STT_PROMPT ?? DEFAULT_STT_PROMPT),
    logLevel: env.LOG_LEVEL,
  }
}

let cached: Config | undefined

/** Process-wide config, loaded once from the repo-root `.env` and the shell environment. */
export function getConfig(): Config {
  cached ??= loadConfig()
  return cached
}
