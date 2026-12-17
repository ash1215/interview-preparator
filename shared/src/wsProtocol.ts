// Multiplexed WebSocket protocol: JSON control frames plus binary audio frames (DESIGN §4.1).
import { z } from 'zod'
import type { ErrorCode, InterviewDto, InterviewStatus, TurnDto } from './apiTypes'
import { VoiceSessionConfigSchema } from './apiTypes'
import { WorkspacePatchSchema, type WorkspaceState } from './workspace'

// ── Binary frames ────────────────────────────────────────────────────────────

/** Client -> server: `[0x01][16 kHz mono Int16LE PCM]`. */
export const FRAME_MIC = 0x01
/** Server -> client: `[0x02][uint32LE utteranceSeq][uint16LE sampleHz][Int16LE PCM]`. */
export const FRAME_TTS = 0x02

export const MIC_SAMPLE_HZ = 16_000
/** 1024 samples = 64 ms of mic audio per frame (2048 bytes of PCM). */
export const MIC_FRAME_SAMPLES = 1024
export const MIC_FRAME_BYTES = MIC_FRAME_SAMPLES * 2
export const TTS_HEADER_BYTES = 7
export const MAX_UTTERANCE_SEQ = 0xffff_ffff
export const MAX_SAMPLE_HZ = 0xffff

export type BinaryFrame =
  | { kind: 'mic'; pcm: Uint8Array }
  | { kind: 'tts'; utteranceSeq: number; sampleHz: number; pcm: Uint8Array }

function asBytes(pcm: Uint8Array | Int16Array): Uint8Array {
  return pcm instanceof Uint8Array
    ? pcm
    : new Uint8Array(pcm.buffer, pcm.byteOffset, pcm.byteLength)
}

export function encodeMicFrame(pcm: Uint8Array | Int16Array): Uint8Array {
  const bytes = asBytes(pcm)
  if (bytes.byteLength % 2 !== 0) throw new RangeError('PCM payload must be whole 16-bit samples')
  const out = new Uint8Array(1 + bytes.byteLength)
  out[0] = FRAME_MIC
  out.set(bytes, 1)
  return out
}

export function encodeTtsFrame(
  utteranceSeq: number,
  sampleHz: number,
  pcm: Uint8Array | Int16Array,
): Uint8Array {
  if (!Number.isInteger(utteranceSeq) || utteranceSeq < 0 || utteranceSeq > MAX_UTTERANCE_SEQ) {
    throw new RangeError('utteranceSeq must be a uint32')
  }
  if (!Number.isInteger(sampleHz) || sampleHz < 1 || sampleHz > MAX_SAMPLE_HZ) {
    throw new RangeError('sampleHz must be in 1..65535')
  }
  const bytes = asBytes(pcm)
  if (bytes.byteLength % 2 !== 0) throw new RangeError('PCM payload must be whole 16-bit samples')
  const out = new Uint8Array(TTS_HEADER_BYTES + bytes.byteLength)
  const view = new DataView(out.buffer)
  view.setUint8(0, FRAME_TTS)
  view.setUint32(1, utteranceSeq, true)
  view.setUint16(5, sampleHz, true)
  out.set(bytes, TTS_HEADER_BYTES)
  return out
}

/** Returns `null` for anything malformed, so a hostile peer cannot cause a throw. */
export function decodeBinaryFrame(data: Uint8Array): BinaryFrame | null {
  if (data.byteLength < 1) return null
  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const tag = view.getUint8(0)
  if (tag === FRAME_MIC) {
    const pcm = data.subarray(1)
    if (pcm.byteLength === 0 || pcm.byteLength % 2 !== 0) return null
    return { kind: 'mic', pcm }
  }
  if (tag === FRAME_TTS) {
    if (data.byteLength < TTS_HEADER_BYTES) return null
    const sampleHz = view.getUint16(5, true)
    const pcm = data.subarray(TTS_HEADER_BYTES)
    if (sampleHz === 0 || pcm.byteLength % 2 !== 0) return null
    return { kind: 'tts', utteranceSeq: view.getUint32(1, true), sampleHz, pcm }
  }
  return null
}

/** Copies PCM bytes into an aligned Int16Array (payload offsets 1 and 7 are odd). */
export function pcmBytesToInt16(pcm: Uint8Array): Int16Array {
  if (pcm.byteLength % 2 !== 0) throw new RangeError('PCM payload must be whole 16-bit samples')
  const copy = new Uint8Array(pcm.byteLength)
  copy.set(pcm)
  return new Int16Array(copy.buffer)
}

// ── JSON control frames: client -> server (validated on receipt) ─────────────

export const MAX_CHAT_CHARS = 20_000
/** Base64 length cap for one whiteboard PNG (about 7.5 MB decoded). */
export const MAX_WHITEBOARD_PNG_BASE64_CHARS = 10_000_000

const PngBase64 = z
  .string()
  .max(MAX_WHITEBOARD_PNG_BASE64_CHARS)
  .regex(/^[A-Za-z0-9+/]+={0,2}$/)
const Revision = z.number().int().nonnegative()

export const WsClientMessageSchema = z.discriminatedUnion('type', [
  z.object({
    type: z.literal('workspace.sync'),
    clientRevision: Revision,
    patch: WorkspacePatchSchema,
  }),
  z.object({
    type: z.literal('workspace.flush_ack'),
    turnId: z.string().min(1).max(100),
    clientRevision: Revision,
    patch: WorkspacePatchSchema.optional(),
    whiteboardPngBase64: PngBase64.optional(),
  }),
  z.object({
    type: z.literal('chat.send'),
    clientTurnId: z.string().min(1).max(100),
    text: z.string().trim().min(1).max(MAX_CHAT_CHARS),
    patch: WorkspacePatchSchema.optional(),
    whiteboardPngBase64: PngBase64.optional(),
  }),
  /** Stops the AI reply in flight. A partial reply is kept and marked interrupted. */
  z.object({ type: z.literal('chat.stop') }),
  /** Re-runs the AI turn when the last turn is the candidate's (after an error or a stop). */
  z.object({ type: z.literal('chat.retry') }),
  z.object({ type: z.literal('voice.configure'), config: VoiceSessionConfigSchema }),
  z.object({ type: z.literal('voice.ptt_start') }),
  z.object({
    type: z.literal('voice.ptt_commit'),
    patch: WorkspacePatchSchema.optional(),
    whiteboardPngBase64: PngBase64.optional(),
  }),
  z.object({
    type: z.literal('voice.barge_in'),
    reason: z.enum(['user_speech', 'manual_stop_button']),
  }),
  z.object({
    type: z.literal('voice.playback_status'),
    playing: z.boolean(),
    currentUtteranceSeq: z.number().int().min(0).max(MAX_UTTERANCE_SEQ).optional(),
  }),
  z.object({ type: z.literal('session.pause_resume'), action: z.enum(['pause', 'resume']) }),
])
export type WsClientMessage = z.infer<typeof WsClientMessageSchema>

// ── JSON control frames: server -> client ────────────────────────────────────

export type WsServerMessage =
  | {
      type: 'session.state'
      interview: InterviewDto
      missedTurns: TurnDto[]
      /** Partial AI reply still streaming when the client (re)connected. */
      activeStreamBuffer?: string
      /** The turn `activeStreamBuffer` belongs to; later `ai.text_delta` frames carry this id. */
      activeTurnId?: string
      serverRevision: number
      /** The live workspace, so a refreshed tab restores code, notes and the whiteboard. */
      workspace: WorkspaceState
    }
  | {
      type: 'workspace.request_flush'
      turnId: string
      needWhiteboardPng: boolean
      deadlineMs: number
    }
  | { type: 'voice.vad_status'; state: 'idle' | 'speaking' | 'thinking_hold'; speechProb?: number }
  | { type: 'voice.transcript'; interim: boolean; text: string; turnId?: string }
  | { type: 'turn.committed'; candidateTurn: TurnDto }
  | { type: 'ai.turn_start'; turnId: string; utteranceSeq: number; providerId: string }
  | { type: 'ai.text_delta'; turnId: string; delta: string }
  | { type: 'ai.tts_sentence'; turnId: string; utteranceSeq: number; spokenText: string }
  | { type: 'ai.turn_complete'; turn: TurnDto }
  | { type: 'ai.turn_interrupted'; turnId: string; partialText: string }
  | { type: 'phase.tick'; phase: string; elapsedMs: number; remainingMs: number; nudge?: string }
  /** The interview was paused or resumed (from any tab). */
  | { type: 'interview.status'; status: InterviewStatus }
  | { type: 'error'; code: ErrorCode; message: string; recoverable: boolean }

export type WsServerMessageType = WsServerMessage['type']

/** Server heartbeat interval (DESIGN §11). */
export const WS_HEARTBEAT_MS = 30_000

export type ParsedClientMessage =
  { ok: true; message: WsClientMessage } | { ok: false; error: string }

/** Parses one text frame. Never throws on malformed input. */
export function parseClientMessage(raw: string): ParsedClientMessage {
  let json: unknown
  try {
    json = JSON.parse(raw)
  } catch {
    return { ok: false, error: 'frame is not valid JSON' }
  }
  const result = WsClientMessageSchema.safeParse(json)
  if (!result.success) {
    const issue = result.error.issues[0]
    const where = issue?.path.join('.') || '(root)'
    return { ok: false, error: `${where}: ${issue?.message ?? 'invalid message'}` }
  }
  return { ok: true, message: result.data }
}
