// Safe NDJSON reader for CLI stdout (DESIGN §6.1).
// - StringDecoder keeps multi-byte UTF-8 characters whole when a pipe chunk splits them.
// - Lines are capped, so runaway output cannot exhaust memory.
// - Non-JSON lines are reported and skipped instead of ending the turn.
import { StringDecoder } from 'node:string_decoder'

export const MAX_LINE_BYTES = 16 * 1024 * 1024

export class NdjsonLineTooLongError extends Error {
  constructor(readonly limitBytes: number) {
    super(`NDJSON line exceeded ${limitBytes} bytes`)
    this.name = 'NdjsonLineTooLongError'
  }
}

export interface NdjsonReaderOptions {
  maxLineBytes?: number
  /** Called with a truncated copy of a line that was not JSON. */
  onMalformed?: (preview: string) => void
}

export class NdjsonLineReader {
  private readonly decoder = new StringDecoder('utf8')
  private readonly maxLineBytes: number
  private pending = ''
  private pendingBytes = 0
  private failure: NdjsonLineTooLongError | null = null

  constructor(
    private readonly onValue: (value: unknown) => void,
    private readonly options: NdjsonReaderOptions = {},
  ) {
    this.maxLineBytes = options.maxLineBytes ?? MAX_LINE_BYTES
  }

  /** Set once a line exceeds the cap. The reader then ignores further input. */
  get error(): NdjsonLineTooLongError | null {
    return this.failure
  }

  push(chunk: Buffer | string): void {
    if (this.failure) return
    this.consume(typeof chunk === 'string' ? chunk : this.decoder.write(chunk))
  }

  /** Flushes a final line that had no trailing newline. */
  end(): void {
    if (this.failure) return
    this.consume(this.decoder.end())
    this.flushLine()
  }

  private consume(text: string): void {
    let start = 0
    for (;;) {
      const newline = text.indexOf('\n', start)
      if (newline === -1) {
        this.append(text.slice(start))
        return
      }
      this.append(text.slice(start, newline))
      this.flushLine()
      if (this.failure) return
      start = newline + 1
    }
  }

  private append(segment: string): void {
    if (!segment || this.failure) return
    this.pending += segment
    this.pendingBytes += Buffer.byteLength(segment, 'utf8')
    if (this.pendingBytes > this.maxLineBytes) {
      this.failure = new NdjsonLineTooLongError(this.maxLineBytes)
      this.pending = ''
      this.pendingBytes = 0
    }
  }

  private flushLine(): void {
    const line = this.pending.trim()
    this.pending = ''
    this.pendingBytes = 0
    if (!line) return
    let value: unknown
    try {
      value = JSON.parse(line)
    } catch {
      this.options.onMalformed?.(line.slice(0, 200))
      return
    }
    this.onValue(value)
  }
}
