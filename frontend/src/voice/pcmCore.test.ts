// Microphone conversion (PLAN P10.2): 16 kHz Int16 frames of 1024 samples, chunk-independent.
import { describe, expect, it } from 'vitest'
import { PcmResampler } from '../../public/audio/pcm-core.js'

function sine(length: number, hz: number, rate: number, amplitude = 0.5): Float32Array {
  const out = new Float32Array(length)
  for (let i = 0; i < length; i++) out[i] = amplitude * Math.sin((2 * Math.PI * hz * i) / rate)
  return out
}

function concat(frames: Int16Array[]): Int16Array {
  const total = frames.reduce((n, f) => n + f.length, 0)
  const out = new Int16Array(total)
  let at = 0
  for (const f of frames) {
    out.set(f, at)
    at += f.length
  }
  return out
}

describe('PcmResampler', () => {
  it('turns 48 kHz into 16 kHz frames of 1024 samples', () => {
    const resampler = new PcmResampler(48000)
    const frames = resampler.push(sine(48000, 440, 48000)) // one second
    expect(frames.length).toBe(15) // 16000 samples make 15 full frames and a partial one
    for (const f of frames) expect(f.length).toBe(1024)
  })

  it('handles 44.1 kHz input and keeps the tone at the same level', () => {
    const resampler = new PcmResampler(44100)
    const pcm = concat(resampler.push(sine(44100, 300, 44100, 0.5)))
    const peak = pcm.reduce((m, v) => Math.max(m, Math.abs(v)), 0)
    expect(peak).toBeGreaterThan(0.45 * 32767)
    expect(peak).toBeLessThan(0.55 * 32767)
  })

  it('gives the same frames however the audio is chunked', () => {
    const input = sine(48000, 523, 48000, 0.8)
    const whole = concat(new PcmResampler(48000).push(input))

    const chunked = new PcmResampler(48000)
    const pieces: Int16Array[] = []
    for (let at = 0; at < input.length; at += 128) {
      pieces.push(...chunked.push(input.subarray(at, Math.min(at + 128, input.length))))
    }
    const streamed = concat(pieces)

    expect(streamed.length).toBe(whole.length)
    expect(streamed).toEqual(whole)
  })

  it('clamps samples outside the [-1, 1] range', () => {
    const resampler = new PcmResampler(16000, 16000, 4)
    const frames = resampler.push(Float32Array.from([2, -2, 0.5, -0.5]))
    const values = Array.from(frames[0] ?? [])
    expect(values.length).toBe(4)
    expect(Math.max(...values)).toBe(32767)
    expect(Math.min(...values)).toBe(-32767)
  })

  it('returns nothing for an empty block', () => {
    expect(new PcmResampler(48000).push(new Float32Array(0))).toEqual([])
  })
})
