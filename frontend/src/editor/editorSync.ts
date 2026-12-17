// Keeps the server's copy of the candidate's code up to date without making the editor a
// controlled component. The editor owns the text; this reads it when it is time to send.
//
// - A change schedules one `workspace.sync` after a short pause (debounce), so typing sends
//   nothing until the candidate stops.
// - `snapshot()` reads the text right now. Sending a chat message, running code, and the server's
//   `workspace.request_flush` all use it, so none of them can see text that is older than the
//   last keystroke, whatever the debounce has or has not sent yet.
import type { VirtualFile, WorkspacePatch } from '@ip/shared'
import type { TimerApi } from '../services/interviewSocket'

export const SYNC_DEBOUNCE_MS = 600

/** Where the sync reads the current text from. */
export interface EditorSource {
  /** Every file the workspace should hold, with its current text. */
  files(): Record<string, VirtualFile>
  activePath(): string | null
  cursorLine(): number | null
  /**
   * The class or sequence diagram text, for rounds that have a UML tab. `null` clears it. Leave
   * the method out and the diagram is never part of the patch.
   */
  umlMermaid?(): string | null
  /** The design notes by tab name, for rounds that have them. Every tab is sent, empty or not. */
  notes?(): Record<string, string>
  /** The whiteboard's drawing, for rounds that have one. */
  whiteboard?(): { elements: Record<string, unknown>[]; sceneVersion: number } | null
  /** A PNG of the whiteboard as base64, or `null` when nothing is drawn. */
  whiteboardPng?(): Promise<string | null>
}

export interface EditorSyncOptions {
  source: EditorSource
  /** Returns `false` when the message could not be sent (offline); the change then stays pending. */
  send(patch: WorkspacePatch, clientRevision: number): boolean
  timers?: TimerApi
  debounceMs?: number
}

const realTimers: TimerApi = {
  set: (fn, ms) => setTimeout(fn, ms),
  clear: (handle) => clearTimeout(handle as ReturnType<typeof setTimeout>),
}

export class EditorSync {
  private readonly timers: TimerApi
  private readonly debounceMs: number
  private timer: unknown = null
  private dirty = false
  private deleted = new Set<string>()
  private _revision = 0
  /** Scene version of the last picture handed out, so an unchanged board is not drawn twice. */
  private exportedVersion: number | null = null

  constructor(private readonly options: EditorSyncOptions) {
    this.timers = options.timers ?? realTimers
    this.debounceMs = options.debounceMs ?? SYNC_DEBOUNCE_MS
  }

  /** Counts every change the editor reported. Sent as `clientRevision`. */
  get revision(): number {
    return this._revision
  }

  get hasPendingChanges(): boolean {
    return this.dirty
  }

  /** The editor changed (text, cursor, file shown). Sends after the pause. */
  markChanged(): void {
    this._revision++
    this.dirty = true
    if (this.timer !== null) this.timers.clear(this.timer)
    this.timer = this.timers.set(() => {
      this.timer = null
      this.flush()
    }, this.debounceMs)
  }

  /** A file was removed from the workspace (for example after switching language). */
  markDeleted(path: string): void {
    this.deleted.add(path)
    this.markChanged()
  }

  /** The file is part of the workspace again (switching back to a language). */
  unmarkDeleted(path: string): void {
    this.deleted.delete(path)
  }

  /** The workspace as the editor holds it at this moment. */
  snapshot(): { patch: WorkspacePatch; revision: number } {
    const { source } = this.options
    const files = source.files()
    const patch: WorkspacePatch = {
      files,
      activeFilePath: source.activePath(),
      cursorLine: source.cursorLine(),
    }
    if (source.umlMermaid) patch.umlMermaid = source.umlMermaid()
    if (source.notes) patch.notes = source.notes()
    const board = source.whiteboard?.()
    if (board) {
      patch.whiteboardElements = board.elements
      patch.whiteboardSceneVersion = board.sceneVersion
    }
    const deleted = [...this.deleted].filter((path) => !(path in files))
    if (deleted.length > 0) patch.deletedFiles = deleted
    return { patch, revision: this._revision }
  }

  /** `true` when this editor has a whiteboard, so a message may carry a picture of it. */
  get hasWhiteboard(): boolean {
    return this.options.source.whiteboardPng !== undefined
  }

  /**
   * A picture of the whiteboard, but only when the drawing changed since the last one handed out
   * (or `force` is set, for a message that is being sent again). Drawing a picture takes tens of
   * milliseconds, so it is done when a message is sent and never while the candidate draws.
   */
  async whiteboardPng(force = false): Promise<string | null> {
    const { source } = this.options
    if (!source.whiteboardPng) return null
    const version = source.whiteboard?.()?.sceneVersion ?? null
    if (!force && version !== null && version === this.exportedVersion) return null
    try {
      const png = await source.whiteboardPng()
      if (png !== null) this.exportedVersion = version
      return png
    } catch (err) {
      // The interviewer still gets the drawing as text; a failed picture must not block a message.
      // Logged, so a picture that goes missing can be traced rather than look like "no change".
      console.warn(
        'The whiteboard picture could not be drawn; the message is sent without it.',
        err,
      )
      return null
    }
  }

  /** The last picture did not reach the server, so the next message must carry one again. */
  resetWhiteboardExport(): void {
    this.exportedVersion = null
  }

  /** Sends now if anything changed since the last send. */
  flush(): void {
    if (this.timer !== null) {
      this.timers.clear(this.timer)
      this.timer = null
    }
    if (!this.dirty) return
    const { patch, revision } = this.snapshot()
    if (this.options.send(patch, revision)) {
      this.dirty = false
      this.deleted.clear()
    }
  }

  /** Call when the panel goes away: nothing typed is left unsent. */
  dispose(): void {
    this.flush()
    if (this.timer !== null) this.timers.clear(this.timer)
    this.timer = null
  }
}
