// AudioWorklet: microphone -> 16 kHz Int16 frames, posted to the main thread (PLAN P10.2).
// Loaded with audioContext.audioWorklet.addModule('/audio/mic-pcm-processor.js').
import { PcmResampler } from './pcm-core.js'

class MicPcmProcessor extends AudioWorkletProcessor {
  constructor() {
    super()
    // `sampleRate` is the global of the worklet scope: the device rate (44.1 or 48 kHz typically).
    this.resampler = new PcmResampler(sampleRate)
  }

  process(inputs) {
    const channel = inputs[0]?.[0]
    if (!channel || channel.length === 0) return true
    for (const frame of this.resampler.push(channel)) {
      // Transfer, do not copy: each frame is a fresh buffer.
      this.port.postMessage(frame.buffer, [frame.buffer])
    }
    return true
  }
}

registerProcessor('mic-pcm', MicPcmProcessor)
