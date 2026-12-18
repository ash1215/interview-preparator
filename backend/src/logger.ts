// Structured JSON logger (DESIGN §12). Secrets and bulky payloads are redacted by path, so a
// careless `log.info({ body })` cannot leak an API key or a whiteboard image.
import pino, { type DestinationStream, type Logger } from 'pino'
import type { Config } from '../config/default'

export type { Logger }
export type LogLevel = Config['logLevel']

export const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  // Top-level keys, and the same keys one level down (e.g. `settings.apiKeys`).
  'apiKey',
  'apiKeys',
  'api_key',
  'password',
  'token',
  'whiteboardPngBase64',
  'whiteboardImageBase64',
  'base64Data',
  '*.apiKey',
  '*.apiKeys',
  '*.api_key',
  '*.password',
  '*.token',
  '*.whiteboardPngBase64',
  '*.whiteboardImageBase64',
  '*.base64Data',
  // Candidate code, prompts and speech are private to the interview (PLAN P11.6): a careless
  // `log.info({ patch })` or `log.info({ userPrompt })` must not put them in a log file.
  'patch.files.*.content',
  '*.patch.files.*.content',
  'files.*.content',
  '*.files.*.content',
  'prompt',
  'userPrompt',
  'systemPrompt',
  '*.prompt',
  '*.userPrompt',
  '*.systemPrompt',
  'transcript',
  '*.transcript',
  'contentText',
  '*.contentText',
] as const

export function createLogger(level: LogLevel, destination?: DestinationStream): Logger {
  return pino(
    {
      level,
      name: 'backend',
      redact: { paths: [...REDACT_PATHS], censor: '[redacted]' },
    },
    destination,
  )
}
