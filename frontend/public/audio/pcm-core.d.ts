export const MIC_TARGET_HZ: number
export const MIC_FRAME_SAMPLES: number

export class PcmResampler {
  constructor(inputHz: number, outputHz?: number, frameSamples?: number)
  push(input: Float32Array): Int16Array[]
}
