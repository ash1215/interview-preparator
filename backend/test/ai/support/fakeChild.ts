// A stand-in for a spawned CLI. Its stdout is driven by the test, so no real process runs and no
// timing is involved. `onStdin` runs for each write, which lets a fixture replay in response.
import { readFileSync } from 'node:fs'
import { EventEmitter, once } from 'node:events'
import { PassThrough, Writable } from 'node:stream'
import type { SpawnedChild } from '../../../src/ai/types'

const FIXTURE_DIR = new URL('../../../src/ai/__fixtures__/', import.meta.url)

export function fixtureLines(name: string): string[] {
  return readFileSync(new URL(name, FIXTURE_DIR), 'utf8')
    .split('\n')
    .filter((line) => line.trim().length > 0)
}

export function fixtureText(name: string): string {
  return readFileSync(new URL(name, FIXTURE_DIR), 'utf8')
}

let nextPid = 50_000
const liveByPid = new Map<number, FakeChild>()

/**
 * Stands in for `process.kill(-pid, signal)`. Tests must pass this to every provider. Without it,
 * the default would signal a real process group that happens to share the fake pid.
 * An unknown pid throws, so a missed override fails the test instead of signalling anything.
 */
export function fakeKillGroup(pid: number, signal: NodeJS.Signals): void {
  const child = liveByPid.get(pid)
  if (!child) throw new Error(`fakeKillGroup: no fake child with pid ${pid}`)
  void child.exit(null, signal)
}

export class FakeChild extends EventEmitter implements SpawnedChild {
  readonly pid: number
  exitCode: number | null = null
  signalCode: NodeJS.Signals | null = null
  readonly stdout = new PassThrough()
  readonly stderr = new PassThrough()
  readonly stdin: Writable
  /** Everything written to stdin, in order. */
  readonly written: string[] = []
  stdinEnded = false
  readonly signalsReceived: Array<NodeJS.Signals | number> = []
  /** Called with each stdin chunk. The test may write to stdout from here. */
  onStdin: ((chunk: string, child: FakeChild) => void) | undefined
  /** When set, `kill()` exits the child with that signal. Models a well-behaved CLI. */
  exitOnKill: NodeJS.Signals | null = 'SIGTERM'

  constructor() {
    super()
    this.pid = nextPid
    nextPid += 1
    liveByPid.set(this.pid, this)
    this.stdin = new Writable({
      write: (chunk: Buffer, _encoding, callback) => {
        const text = chunk.toString('utf8')
        this.written.push(text)
        this.onStdin?.(text, this)
        callback()
      },
      final: (callback) => {
        this.stdinEnded = true
        callback()
      },
    })
    this.stdin.on('error', () => undefined)
  }

  get alive(): boolean {
    return this.exitCode === null && this.signalCode === null
  }

  writeStdout(line: string): void {
    this.stdout.write(`${line}\n`)
  }

  kill(signal: NodeJS.Signals | number = 'SIGTERM'): boolean {
    this.signalsReceived.push(signal)
    if (this.alive && this.exitOnKill !== null) {
      void this.exit(null, this.exitOnKill)
    }
    return true
  }

  /** Ends the process. Resolves after `close`, the point a real child is fully done. */
  exit(code: number | null, signal: NodeJS.Signals | null = null): Promise<void> {
    if (!this.alive) return Promise.resolve()
    this.exitCode = code
    this.signalCode = signal
    this.emit('exit', code, signal)
    const ended = Promise.all([once(this.stdout, 'end'), once(this.stderr, 'end')])
    this.stdout.end()
    this.stderr.end()
    return ended.then(() => {
      this.emit('close', code, signal)
    })
  }
}

export interface SpawnRecord {
  command: string
  args: readonly string[]
  cwd: string
  child: FakeChild
}

/** A spawn function that records each call and hands out `FakeChild`s configured by `setup`. */
export function fakeSpawn(setup: (child: FakeChild, index: number) => void = () => undefined): {
  spawn: (command: string, args: readonly string[], options: { cwd: string }) => SpawnedChild
  calls: SpawnRecord[]
  /** Resolves once `count` processes have been spawned. Event-driven, so it never times out early under load. */
  whenSpawned: (count?: number) => Promise<void>
} {
  const calls: SpawnRecord[] = []
  const waiters: Array<{ count: number; resolve: () => void }> = []
  return {
    calls,
    whenSpawned: (count = 1) =>
      calls.length >= count
        ? Promise.resolve()
        : new Promise<void>((resolve) => waiters.push({ count, resolve })),
    spawn: (command, args, options) => {
      const child = new FakeChild()
      setup(child, calls.length)
      calls.push({ command, args: [...args], cwd: options.cwd, child })
      for (const waiter of waiters.filter((w) => calls.length >= w.count)) waiter.resolve()
      return child
    },
  }
}
