// Main-thread side of the Kokoro worker (see kokoroWorker.ts). Same contract as `KokoroOnnxTts`, so the
// speech queue does not know the model runs elsewhere. The worker starts on the first sentence and is
// restarted on the next one if it dies; a sentence in flight then fails with TTS_UNAVAILABLE.
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { Worker } from 'node:worker_threads'
import { KOKORO_SAMPLE_HZ } from './kokoroTts'
import type { WorkerRequest, WorkerResponse } from './kokoroWorker'
import { VoiceError, type TtsOptions, type TtsProvider } from './types'

interface Pending {
  resolve(pcm: Int16Array): void
  reject(err: Error): void
}

const EMPTY = new Int16Array(0)

export class KokoroWorkerTts implements TtsProvider {
  readonly id = 'kokoro-onnx'
  readonly sampleHz = KOKORO_SAMPLE_HZ
  private worker: Worker | undefined
  private nextId = 1
  private readonly pending = new Map<number, Pending>()

  /**
   * `execArgv` reaches the worker. Unset, the worker inherits this process's flags, which is what makes
   * the `.ts` entry loadable under `tsx`. Tests running under vitest pass `['--import', 'tsx']`.
   */
  constructor(
    private readonly modelDir: string,
    private readonly execArgv?: string[],
  ) {}

  async synthesize(text: string, options: TtsOptions): Promise<Int16Array> {
    const { signal } = options
    if (signal?.aborted) return EMPTY
    const worker = this.ensureWorker()
    const id = this.nextId++
    const reply = new Promise<Int16Array>((resolve, reject) =>
      this.pending.set(id, { resolve, reject }),
    )
    const request: WorkerRequest = {
      kind: 'synth',
      id,
      text,
      voiceId: options.voiceId,
      speed: options.speed,
    }
    worker.postMessage(request)
    if (!signal) return reply

    // Barge-in: stop waiting, tell the worker to skip the sentence if it has not started, and drop the
    // result if it has. The caller gets an empty clip, exactly as `KokoroOnnxTts` returns when aborted.
    let onAbort: () => void = () => undefined
    const abandoned = new Promise<Int16Array>((resolve) => {
      onAbort = (): void => {
        this.pending.delete(id)
        this.worker?.postMessage({ kind: 'cancel', id } satisfies WorkerRequest)
        resolve(EMPTY)
      }
      signal.addEventListener('abort', onAbort, { once: true })
    })
    try {
      const pcm = await Promise.race([reply, abandoned])
      return signal.aborted ? EMPTY : pcm
    } finally {
      signal.removeEventListener('abort', onAbort)
    }
  }

  /**
   * Lets the worker finish the sentence it is on, drops the rest, and waits for it to exit. Terminating
   * it mid-inference aborts the process in native code, so this never calls `terminate()`.
   */
  async dispose(): Promise<void> {
    const worker = this.worker
    if (!worker) return
    const exited = new Promise<void>((resolve) => worker.once('exit', () => resolve()))
    this.fail(worker, new Error('shutting down'))
    worker.postMessage({ kind: 'close' } satisfies WorkerRequest)
    await exited
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker
    const worker = new Worker(workerEntry(), {
      workerData: { modelDir: this.modelDir },
      ...(this.execArgv ? { execArgv: this.execArgv } : {}),
    })
    worker.on('message', (msg: WorkerResponse) => this.onReply(msg))
    worker.on('error', (err: Error) => this.fail(worker, err))
    worker.on('exit', (code: number) => this.fail(worker, new Error(`exit code ${code}`)))
    // Left ref'd on purpose: a sentence in flight must keep the process alive. `dispose()` ends it.
    this.worker = worker
    return worker
  }

  private onReply(msg: WorkerResponse): void {
    const waiting = this.pending.get(msg.id)
    if (!waiting) return // abandoned by barge-in
    this.pending.delete(msg.id)
    if (msg.ok) waiting.resolve(msg.pcm)
    else waiting.reject(new VoiceError(msg.code, msg.message))
  }

  private fail(worker: Worker, err: Error): void {
    if (this.worker !== worker) return // already replaced, or the 'exit' after an 'error'
    this.worker = undefined
    for (const waiting of this.pending.values()) {
      waiting.reject(new VoiceError('TTS_UNAVAILABLE', `the voice worker stopped: ${err.message}`))
    }
    this.pending.clear()
  }
}

/** The worker entry next to this file: `.ts` under tsx, `.js` once compiled. */
function workerEntry(): URL {
  const ext = path.extname(fileURLToPath(import.meta.url))
  return new URL(`./kokoroWorker${ext}`, import.meta.url)
}
