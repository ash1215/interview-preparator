// What the design round's panel needs from a whiteboard, so the panel does not depend on Excalidraw
// directly (Excalidraw cannot run in jsdom, and it is loaded lazily).

/** The board's drawing as the server stores it: plain elements and a number that grows with edits. */
export interface BoardContent {
  elements: Record<string, unknown>[]
  /** Changes whenever the drawing does (and not when only the selection or view does). */
  sceneVersion: number
}

export interface Board {
  /** The drawing right now. */
  content(): BoardContent
  /** A PNG of the whole drawing as base64 (no prefix), or `null` when nothing is drawn. */
  exportPng(): Promise<string | null>
  /** Repaints the board's own interface (not the drawing) in the light or dark scheme. */
  setTheme(theme: 'light' | 'dark'): void
  /** Called after any change to the drawing. Returns an unsubscribe. */
  onChange(listener: () => void): () => void
  dispose(): void
}

export interface BoardOptions {
  /** Where the board starts. Later changes elsewhere do not move the board. */
  initialElements: readonly Record<string, unknown>[] | null
  theme: 'light' | 'dark'
}

/** Creates a board inside `container`. The real one loads Excalidraw on first use. */
export type BoardFactory = (container: HTMLElement, options: BoardOptions) => Promise<Board>

/** The widest picture sent to the interviewer. Larger drawings are scaled down to fit. */
export const WHITEBOARD_PNG_MAX_SIDE = 1280
