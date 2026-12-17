// Waits for the browser to flush un-synced editor state before a turn is assembled (DESIGN §7.1).
// The server asks with `workspace.request_flush` and waits for `workspace.flush_ack`. After the
// deadline it gives up and uses the last synced state (Tier 1), so a slow tab never blocks a turn.
import { randomUUID } from 'node:crypto'
import type { WorkspacePatch, WsServerMessage } from '@ip/shared'
import type { Scheduler } from '../util/scheduler'
import type { LiveWorkspaceCache } from './liveWorkspaceCache'
import { WorkspacePatchError } from './workspaceMerge'

export const FLUSH_TIMEOUT_MS = 250

export interface FlushAck {
  turnId: string
  patch?: WorkspacePatch
  whiteboardPngBase64?: string
}

export interface FlushResult {
  /** `false` when the deadline passed first. */
  acked: boolean
  /** Set when the acknowledged patch broke a workspace limit and was ignored. */
  patchError?: string
  whiteboardPngBase64?: string
}

interface Pending {
  interviewId: string
  timer: unknown
  resolve: (result: FlushResult) => void
}

export interface FlushBarrierDeps {
  cache: LiveWorkspaceCache
  scheduler: Scheduler
  timeoutMs?: number
  newId?: () => string
}

export class FlushBarrier {
  private readonly pending = new Map<string, Pending>()
  private readonly timeoutMs: number
  private readonly newId: () => string

  constructor(private readonly deps: FlushBarrierDeps) {
    this.timeoutMs = deps.timeoutMs ?? FLUSH_TIMEOUT_MS
    this.newId = deps.newId ?? randomUUID
  }

  request(
    interviewId: string,
    send: (message: WsServerMessage) => void,
    options: { needWhiteboardPng?: boolean } = {},
  ): Promise<FlushResult> {
    const turnId = this.newId()
    return new Promise<FlushResult>((resolve) => {
      const timer = this.deps.scheduler.set(() => {
        this.pending.delete(turnId)
        resolve({ acked: false })
      }, this.timeoutMs)
      this.pending.set(turnId, { interviewId, timer, resolve })
      send({
        type: 'workspace.request_flush',
        turnId,
        needWhiteboardPng: options.needWhiteboardPng ?? false,
        deadlineMs: this.timeoutMs,
      })
    })
  }

  /**
   * Completes a pending flush. Returns `false` for an unknown or late turn id, and for an ack that
   * comes from a different interview than the one that asked.
   */
  acknowledge(interviewId: string, ack: FlushAck): boolean {
    const pending = this.pending.get(ack.turnId)
    if (!pending || pending.interviewId !== interviewId) return false
    this.pending.delete(ack.turnId)
    this.deps.scheduler.clear(pending.timer)

    const result: FlushResult = { acked: true }
    if (ack.patch) {
      try {
        this.deps.cache.applyPatch(interviewId, ack.patch)
      } catch (err) {
        if (!(err instanceof WorkspacePatchError)) throw err
        result.patchError = err.message
      }
    }
    if (ack.whiteboardPngBase64) result.whiteboardPngBase64 = ack.whiteboardPngBase64
    pending.resolve(result)
    return true
  }

  /** Resolves every pending flush for the interview as not acknowledged. */
  cancel(interviewId: string): void {
    for (const [turnId, pending] of this.pending) {
      if (pending.interviewId !== interviewId) continue
      this.pending.delete(turnId)
      this.deps.scheduler.clear(pending.timer)
      pending.resolve({ acked: false })
    }
  }

  pendingCount(): number {
    return this.pending.size
  }
}
