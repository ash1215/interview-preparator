// Helpers shared by the CLI providers. Each one validates input before it reaches argv or a path.
import { randomUUID } from 'node:crypto'
import { rename, writeFile, mkdir, unlink } from 'node:fs/promises'
import path from 'node:path'
import { AiProviderError, type AiStreamEvent } from './types'

export const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MODEL_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._:-]{0,79}$/

export function requireUuid(value: string): string {
  if (!UUID_PATTERN.test(value)) {
    throw new AiProviderError('AI_PROVIDER_ERROR', 'Provider session id is not a UUID', false)
  }
  return value
}

/** `--model <name>` as argv. The leading-character rule stops a value from being read as a flag. */
export function modelArgs(model: string | undefined): string[] {
  if (model === undefined) return []
  if (!MODEL_PATTERN.test(model)) {
    throw new AiProviderError('AI_PROVIDER_ERROR', 'Model name is not valid', false)
  }
  return ['--model', model]
}

export function toErrorEvent(err: unknown): AiStreamEvent {
  if (err instanceof AiProviderError) {
    return { type: 'error', code: err.code, message: err.message, recoverable: err.recoverable }
  }
  return {
    type: 'error',
    code: 'AI_PROVIDER_ERROR',
    message: err instanceof Error ? err.message : 'AI provider failed',
    recoverable: true,
  }
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export function parseJsonValue(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return undefined
  }
}

export function parseJsonObject(text: string): Record<string, unknown> | null {
  const value = parseJsonValue(text)
  return isRecord(value) ? value : null
}

/** Writes via a temp file and a rename, so a reader never sees a half-written file. */
export async function writeFileAtomic(file: string, data: string | Buffer): Promise<void> {
  await mkdir(path.dirname(file), { recursive: true, mode: 0o700 })
  const tmp = `${file}.${randomUUID()}.tmp`
  try {
    await writeFile(tmp, data, { mode: 0o600 })
    await rename(tmp, file)
  } catch (err) {
    await unlink(tmp).catch(() => undefined)
    throw err
  }
}

/** The last `max` characters of a stderr buffer, trimmed. Used in error messages only. */
export function stderrHint(tail: string, max = 300): string {
  const trimmed = tail.trim()
  return trimmed ? ` ${trimmed.slice(-max)}` : ''
}
