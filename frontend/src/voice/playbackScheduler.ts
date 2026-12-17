// Gapless playback of the assistant's speech (PLAN P10.4). Each TTS sentence arrives as PCM tagged
// with its utterance number; sentences are scheduled back to back on the audio clock. A barge-in
// stops what is playing and drops every later frame of that utterance, so a late frame can never
// bring the interrupted reply back.

/** What the scheduler needs from an AudioContext. The tests give a fake. */
export type AudioOutput = Pick<
  AudioContext,
  'currentTime' | 'destination' | 'createBuffer' | 'createBufferSource'
> & {
  resume?: () => Promise<void>
  close?: () => Promise<void>
}

/** Scheduled slightly ahead so the first samples of a sentence are not clipped. */
const LEAD_S = 0.03

export class PcmPlaybackScheduler {
  private nextTime = 0
  private readonly active = new Map<AudioBufferSourceNode, number>()
  /** Highest utterance number seen (from `ai.turn_start` or a frame). */
  private latestSeq = -1
  /** Frames below this utterance number are stale and dropped. */
  private floorSeq = 0
  private readonly listeners = new Set<(playing: boolean) => void>()
  /** What listeners were last told; they hear only real changes. */
  private reported = false

  constructor(private readonly output: AudioOutput) {}

  get playing(): boolean {
    return this.active.size > 0
  }

  /** The utterance now playing (the highest one still sounding), or `undefined` when silent. */
  get currentUtteranceSeq(): number | undefined {
    let current: number | undefined
    for (const seq of this.active.values())
      current = current === undefined ? seq : Math.max(current, seq)
    return current
  }

  /** Called when a turn starts, so a barge-in that comes before its first audio still drops it. */
  noteUtterance(seq: number): void {
    this.latestSeq = Math.max(this.latestSeq, seq)
  }

  /** Browsers start an AudioContext suspended; call this from a user gesture. */
  async resume(): Promise<void> {
    await this.output.resume?.()
  }

  /** Schedules one sentence. Returns `false` when the frame is stale or empty. */
  enqueue(seq: number, sampleHz: number, pcm: Int16Array): boolean {
    if (seq < this.floorSeq || pcm.length === 0 || sampleHz <= 0) return false
    this.noteUtterance(seq)

    const buffer = this.output.createBuffer(1, pcm.length, sampleHz)
    const data = buffer.getChannelData(0)
    for (let i = 0; i < pcm.length; i++) data[i] = (pcm[i] ?? 0) / 32768

    const source = this.output.createBufferSource()
    source.buffer = buffer
    source.connect(this.output.destination)
    const startAt = Math.max(this.output.currentTime + LEAD_S, this.nextTime)
    source.onended = () => {
      if (this.active.delete(source)) this.emit()
    }
    this.active.set(source, seq)
    source.start(startAt)
    this.nextTime = startAt + buffer.duration
    this.emit()
    return true
  }

  /** Stops everything now and drops the utterance being played, and any late frames of it. */
  flushForBargeIn(): void {
    const sources = [...this.active.keys()]
    this.active.clear()
    for (const source of sources) {
      source.onended = null
      try {
        source.stop()
      } catch {
        // Already stopped.
      }
      source.disconnect()
    }
    this.nextTime = 0
    this.floorSeq = Math.max(this.floorSeq, this.latestSeq + 1)
    this.emit()
  }

  /** Notified with `playing` whenever it changes. Returns an unsubscribe. */
  onChange(listener: (playing: boolean) => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  async dispose(): Promise<void> {
    this.flushForBargeIn()
    this.listeners.clear()
    await this.output.close?.()
  }

  private emit(): void {
    const playing = this.playing
    if (playing === this.reported) return
    this.reported = playing
    for (const listener of this.listeners) listener(playing)
  }
}
