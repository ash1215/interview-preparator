// Microphone capture (PLAN P10.3): getUserMedia with voice-friendly constraints, the mic-pcm
// AudioWorklet (P10.2), and permission or device errors turned into messages a user can act on.

export type MicErrorCode = 'permission_denied' | 'no_device' | 'busy' | 'unsupported' | 'failed'

export const MIC_MESSAGES: Record<MicErrorCode, string> = {
  permission_denied:
    'Microphone access is blocked. Allow it for this site in the browser’s site settings, then turn voice on again.',
  no_device: 'No microphone was found. Connect one, or choose another in the voice settings.',
  busy: 'The microphone is in use by another application. Close it, then turn voice on again.',
  unsupported: 'This browser cannot capture microphone audio for voice. Try Chrome or Edge.',
  failed: 'The microphone could not be started.',
}

export class MicError extends Error {
  constructor(readonly code: MicErrorCode) {
    super(MIC_MESSAGES[code])
    this.name = 'MicError'
  }
}

/** Maps a `getUserMedia` / audio setup failure to a `MicError`. */
export function toMicError(err: unknown): MicError {
  if (err instanceof MicError) return err
  const name = typeof err === 'object' && err !== null && 'name' in err ? String(err.name) : ''
  switch (name) {
    case 'NotAllowedError':
    case 'SecurityError':
      return new MicError('permission_denied')
    case 'NotFoundError':
    case 'OverconstrainedError':
      return new MicError('no_device')
    case 'NotReadableError':
    case 'AbortError':
      return new MicError('busy')
    default:
      return new MicError('failed')
  }
}

export interface MicCapture {
  /** The device's name, once the browser reveals it (after permission). */
  readonly deviceLabel: string
  stop(): void
}

export interface MicStartOptions {
  deviceId?: string
  /** Called with 1024-sample, 16 kHz Int16 frames. */
  onFrame(pcm: Int16Array): void
}

/** The audio input devices, for the settings picker. Labels are empty until permission is given. */
export async function listMicrophones(): Promise<{ deviceId: string; label: string }[]> {
  if (!navigator.mediaDevices?.enumerateDevices) return []
  const devices = await navigator.mediaDevices.enumerateDevices()
  return devices
    .filter((d) => d.kind === 'audioinput')
    .map((d) => ({ deviceId: d.deviceId, label: d.label }))
}

/**
 * Starts the microphone. Call from a user gesture: browsers only let an AudioContext run after one.
 * Echo cancellation stays on, so the assistant's own voice is not picked up as the candidate.
 */
export async function startMic(options: MicStartOptions): Promise<MicCapture> {
  if (
    !navigator.mediaDevices?.getUserMedia ||
    typeof AudioContext === 'undefined' ||
    typeof AudioWorkletNode === 'undefined'
  ) {
    throw new MicError('unsupported')
  }

  let stream: MediaStream
  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
        ...(options.deviceId ? { deviceId: { exact: options.deviceId } } : {}),
      },
    })
  } catch (err) {
    throw toMicError(err)
  }

  let context: AudioContext
  try {
    context = new AudioContext()
    await context.audioWorklet.addModule('/audio/mic-pcm-processor.js')
  } catch {
    stream.getTracks().forEach((t) => t.stop())
    throw new MicError('failed')
  }

  const source = context.createMediaStreamSource(stream)
  const node = new AudioWorkletNode(context, 'mic-pcm', { outputChannelCount: [1] })
  // The worklet only runs while it is connected towards the output. A muted gain keeps it running
  // without playing the microphone back to the candidate.
  const mute = context.createGain()
  mute.gain.value = 0
  node.port.onmessage = (event: MessageEvent<ArrayBuffer>) => {
    options.onFrame(new Int16Array(event.data))
  }
  source.connect(node)
  node.connect(mute)
  mute.connect(context.destination)

  const track = stream.getAudioTracks()[0]
  return {
    deviceLabel: track?.label ?? '',
    stop() {
      node.port.onmessage = null
      source.disconnect()
      node.disconnect()
      mute.disconnect()
      stream.getTracks().forEach((t) => t.stop())
      void context.close()
    },
  }
}
