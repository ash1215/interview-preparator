// A whiteboard the test draws on by hand, in place of Excalidraw (which needs a real canvas).
import type { Board, BoardContent, BoardFactory, BoardOptions } from '../whiteboard/types'

export class FakeBoard implements Board {
  elements: Record<string, unknown>[]
  sceneVersion = 1
  disposed = false
  theme: 'light' | 'dark'
  /** How many pictures were drawn. */
  exports = 0
  private readonly listeners = new Set<() => void>()

  constructor(readonly options: BoardOptions) {
    this.elements = options.initialElements ? options.initialElements.map((e) => ({ ...e })) : []
    this.theme = options.theme
  }

  content(): BoardContent {
    return { elements: this.elements, sceneVersion: this.sceneVersion }
  }

  async exportPng(): Promise<string | null> {
    if (this.elements.length === 0) return null
    this.exports += 1
    return `PNG-v${this.sceneVersion}`
  }

  setTheme(theme: 'light' | 'dark'): void {
    this.theme = theme
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  dispose(): void {
    this.disposed = true
    this.listeners.clear()
  }

  /** The candidate draws a box. */
  draw(label: string): void {
    this.elements = [
      ...this.elements,
      { id: `el-${this.elements.length + 1}`, type: 'rectangle', label },
    ]
    this.sceneVersion += 1
    for (const listener of this.listeners) listener()
  }
}

export interface FakeBoards {
  factory: BoardFactory
  readonly boards: FakeBoard[]
  readonly last: FakeBoard
}

export function createFakeBoards(): FakeBoards {
  const boards: FakeBoard[] = []
  return {
    boards,
    get last(): FakeBoard {
      const board = boards[boards.length - 1]
      if (!board) throw new Error('no board was created')
      return board
    },
    factory: async (_container, options) => {
      const board = new FakeBoard(options)
      boards.push(board)
      return board
    },
  }
}
