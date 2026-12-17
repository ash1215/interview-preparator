// Hands-free turn detection (DESIGN §9.3, PLAN P10.11–P10.13). A pure state machine over VAD
// probabilities, one per 512-sample window (32 ms). It never reads audio and never sleeps: time is
// counted in windows, so tests drive it with synthetic probability sequences.
//
//   idle ──speech──▶ speaking ──quiet──▶ thinking_hold ──silence ≥ target──▶ decide_due
//                       ▲                     │   ▲                          │
//                       └──── speech ─────────┘   └──── decide(...) ◀────────┘
//
// The owner runs the STT and the workspace flush on `decide_due` and reports back with
// `decide(generation, incomplete)`. Speech that resumes before the answer is stale and ignored, so a
// thinking pause never splits one answer into two turns. A monologue longer than the maximum is cut
// into two turns at once (`split`), which needs no answer.
import { VAD_WINDOW_MS } from './types'

export interface VadThresholds {
  /** Probability at or above which a window counts as speech. */
  enter: number
  /** Probability below which a window counts as silence while speaking. */
  exit: number
  /** Consecutive speech windows needed to start (or resume) an utterance. */
  confirmWindows: number
}

/** Used while the candidate's mic is not competing with AI speech. */
export const SPEECH_THRESHOLDS: VadThresholds = { enter: 0.5, exit: 0.35, confirmWindows: 2 }
/** Raised while the AI is speaking through the speakers, so the echo does not count as speech. */
export const ECHO_THRESHOLDS: VadThresholds = { enter: 0.78, exit: 0.35, confirmWindows: 5 }

/** An utterance with less speech than this is noise (a click, a cough). */
export const MIN_SPEECH_MS = 200
/** An utterance is cut at this length, so one answer never grows without bound. */
export const MAX_UTTERANCE_MS = 60_000
/** Extra hold granted once when the transcript looks unfinished ("...because"). */
export const INCOMPLETE_EXTENSION_MS = 650

export type DetectorState = 'idle' | 'speaking' | 'thinking_hold'

export type DetectorEvent =
  | { type: 'speech_start'; bargeIn: boolean }
  | { type: 'speech_resume' }
  | { type: 'decide_due'; generation: number }
  /** The utterance reached the maximum length and was cut here. The detector is idle again. */
  | { type: 'split' }

/** `extend`: keep listening for the rest of the answer. `commit`: submit. `noise`: drop it. */
export type Decision = 'extend' | 'commit' | 'noise'

export class TurnDetector {
  private state: DetectorState = 'idle'
  private speechRun = 0
  private speechMs = 0
  private utteranceMs = 0
  private holdMs = 0
  private holdTargetMs: number
  private extended = false
  private awaiting = false
  private generation = 0

  constructor(private readonly silenceMs: number) {
    this.holdTargetMs = silenceMs
  }

  get current(): DetectorState {
    return this.state
  }

  /** Feeds one window's speech probability. `playing`: the AI voice is coming out of the speakers. */
  step(probability: number, playing: boolean): DetectorEvent[] {
    const thresholds = playing ? ECHO_THRESHOLDS : SPEECH_THRESHOLDS
    if (this.state === 'idle') return this.idle(probability, thresholds, playing)
    if (this.state === 'speaking') return this.speaking(probability, thresholds)
    return this.hold(probability, thresholds)
  }

  /**
   * The answer to a `decide_due`. Returns `null` when the answer is stale (speech resumed, or the
   * utterance was already decided), so the caller must drop its result.
   */
  decide(generation: number, incomplete: boolean): Decision | null {
    if (!this.awaiting || generation !== this.generation) return null
    this.awaiting = false
    if (incomplete && !this.extended) {
      this.extended = true
      this.holdTargetMs = this.holdMs + INCOMPLETE_EXTENSION_MS
      return 'extend'
    }
    const result: Decision = this.speechMs < MIN_SPEECH_MS ? 'noise' : 'commit'
    this.reset()
    return result
  }

  /** Forgets the utterance (a stop, or the owner gave up). Stale answers are rejected afterwards. */
  reset(): void {
    this.state = 'idle'
    this.speechRun = 0
    this.speechMs = 0
    this.utteranceMs = 0
    this.holdMs = 0
    this.holdTargetMs = this.silenceMs
    this.extended = false
    this.awaiting = false
    this.generation++
  }

  private idle(probability: number, t: VadThresholds, playing: boolean): DetectorEvent[] {
    this.speechRun = probability >= t.enter ? this.speechRun + 1 : 0
    if (this.speechRun < t.confirmWindows) return []
    this.state = 'speaking'
    this.speechMs = this.speechRun * VAD_WINDOW_MS
    this.utteranceMs = this.speechMs
    this.speechRun = 0
    return [{ type: 'speech_start', bargeIn: playing }]
  }

  private speaking(probability: number, t: VadThresholds): DetectorEvent[] {
    this.utteranceMs += VAD_WINDOW_MS
    if (probability >= SPEECH_THRESHOLDS.exit) {
      this.speechMs += VAD_WINDOW_MS
      return this.atMaxLength()
    }
    // First quiet window: the candidate may just be thinking.
    this.state = 'thinking_hold'
    this.holdMs = 0
    this.holdTargetMs = this.silenceMs
    this.extended = false
    this.speechRun = 0
    return this.holdWindow(probability, t)
  }

  private hold(probability: number, t: VadThresholds): DetectorEvent[] {
    this.utteranceMs += VAD_WINDOW_MS
    return this.holdWindow(probability, t)
  }

  private holdWindow(probability: number, t: VadThresholds): DetectorEvent[] {
    this.speechRun = probability >= t.enter ? this.speechRun + 1 : 0
    if (this.speechRun >= t.confirmWindows) {
      // Speech again: the same utterance goes on, and any decision still in flight is stale.
      this.state = 'speaking'
      this.speechMs += this.speechRun * VAD_WINDOW_MS
      this.speechRun = 0
      this.holdMs = 0
      this.awaiting = false
      this.generation++
      return [{ type: 'speech_resume' }]
    }
    if (this.awaiting) return []
    const split = this.atMaxLength()
    if (split.length > 0) return split
    this.holdMs += VAD_WINDOW_MS
    if (this.holdMs >= this.holdTargetMs) {
      this.awaiting = true
      return [{ type: 'decide_due', generation: this.generation }]
    }
    return []
  }

  private atMaxLength(): DetectorEvent[] {
    if (this.utteranceMs < MAX_UTTERANCE_MS) return []
    this.reset()
    return [{ type: 'split' }]
  }
}

const INCOMPLETE_ENDINGS =
  /\b(and|or|but|because|so|if|when|where|with|like|for|to|the|a|an|of|that|which|than|then|is|are|uh|um|hmm)$/i

/** True when the transcript stops mid-thought, so the candidate probably has more to say. */
export function looksIncomplete(text: string): boolean {
  const trimmed = text
    .trim()
    .replace(/[.?!,;:…]+$/, '')
    .trim()
  if (trimmed === '') return false
  return INCOMPLETE_ENDINGS.test(trimmed)
}
