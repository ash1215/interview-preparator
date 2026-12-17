// Microphone PCM conversion (PLAN P10.2): mono Float32 at the device rate -> 16 kHz Int16 frames.
// Plain JavaScript on purpose: the AudioWorklet imports it, and the unit tests import the same file.

/** Frames are sent as `0x01` + Int16LE PCM (DESIGN §4.1). */
export const MIC_TARGET_HZ = 16000
export const MIC_FRAME_SAMPLES = 1024

/**
 * Streaming linear resampler. Feeding the same audio in one block or in many chunks gives the same
 * frames: state carries the last input sample and the fractional read position across calls.
 */
export class PcmResampler {
  constructor(inputHz, outputHz = MIC_TARGET_HZ, frameSamples = MIC_FRAME_SAMPLES) {
    this.step = inputHz / outputHz
    this.frameSamples = frameSamples
    this.pos = 0
    this.last = 0
    this.frame = new Int16Array(frameSamples)
    this.fill = 0
  }

  /** Returns the complete frames produced by this block. Each frame is a fresh buffer. */
  push(input) {
    const n = input.length
    if (n === 0) return []
    const out = []
    // Position 0 is the previous block's last sample, position k is input[k - 1].
    const at = (k) => (k === 0 ? this.last : input[k - 1])
    let p = this.pos
    while (p + 1 <= n) {
      const i = Math.floor(p)
      const a = at(i)
      const b = at(i + 1)
      this.emit(a + (b - a) * (p - i), out)
      p += this.step
    }
    this.pos = p - n
    this.last = input[n - 1]
    return out
  }

  emit(value, out) {
    const clamped = value < -1 ? -1 : value > 1 ? 1 : value
    this.frame[this.fill++] = Math.round(clamped * 32767)
    if (this.fill === this.frameSamples) {
      out.push(this.frame.slice())
      this.fill = 0
    }
  }
}
