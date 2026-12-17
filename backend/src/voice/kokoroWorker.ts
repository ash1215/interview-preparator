// Kokoro in a worker thread (PLAN P10.9 follow-up, found in the P10 gate). kokoro-js holds the Node
// main thread for the whole of a sentence (about 3.4 s for a 9 s sentence, measured), so mic frames and
// VAD scoring stall during every reply and barge-in is delayed by that much. This entry runs the model
// on its own thread; the main thread talks to it through `KokoroWorkerTts`.
import { parentPort, workerData, type MessagePort } from 'node:worker_threads'
import { KokoroOnnxTts } from './kokoroTts'
import { VoiceError } from './types'

export type WorkerRequest =
  | { kind: 'synth'; id: number; text: string; voiceId: string; speed: number }
  /** The sentence was abandoned (barge-in). Skipped if it has not started yet. */
  | { kind: 'cancel'; id: number }
  /** Shutdown: skip what is queued, finish the sentence in progress, then exit. */
  | { kind: 'close' }

export type WorkerResponse =
  | { id: number; ok: true; pcm: Int16Array }
  | { id: number; ok: false; code: 'TTS_UNAVAILABLE'; message: string }

if (!parentPort) throw new Error('kokoroWorker must run in a worker thread')
const port: MessagePort = parentPort

const { modelDir } = workerData as { modelDir: string }
const tts = new KokoroOnnxTts(modelDir)
const cancelled = new Set<number>()
let closing = false
// One sentence at a time: the model is single-threaded and replies must come back in order.
let chain: Promise<void> = Promise.resolve()

port.on('message', (req: WorkerRequest) => {
  if (req.kind === 'cancel') {
    cancelled.add(req.id)
    return
  }
  if (req.kind === 'close') {
    // Terminating mid-inference aborts the process in native code, so let the current sentence finish.
    closing = true
    chain = chain.then(() => port.close())
    return
  }
  chain = chain.then(() => synthesize(req))
})

async function synthesize(req: Extract<WorkerRequest, { kind: 'synth' }>): Promise<void> {
  if (closing || cancelled.delete(req.id)) {
    port.postMessage({ id: req.id, ok: true, pcm: new Int16Array(0) } satisfies WorkerResponse)
    return
  }
  try {
    const pcm = await tts.synthesize(req.text, { voiceId: req.voiceId, speed: req.speed })
    // Transfer the samples instead of copying them; a view on a shared buffer is copied as usual.
    const transfer = pcm.buffer instanceof ArrayBuffer ? [pcm.buffer] : []
    port.postMessage({ id: req.id, ok: true, pcm } satisfies WorkerResponse, transfer)
  } catch (err) {
    const message = err instanceof VoiceError ? err.message : String(err)
    port.postMessage({
      id: req.id,
      ok: false,
      code: 'TTS_UNAVAILABLE',
      message,
    } satisfies WorkerResponse)
  } finally {
    cancelled.delete(req.id) // a cancel that arrived while this sentence was running
  }
}
