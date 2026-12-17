// A code editor the test drives by hand, in place of Monaco.
import type { VirtualFile } from '@ip/shared'
import type {
  AutocompleteLevel,
  CodeEditor,
  CodeEditorFactory,
  CodeEditorOptions,
} from '../editor/types'

export class FakeEditor implements CodeEditor {
  readonly models = new Map<string, { language: string; content: string }>()
  shown: string | null = null
  line: number | null = 1
  autocomplete: AutocompleteLevel
  theme: 'light' | 'dark'
  disposed = false
  readonly opened: string[] = []
  private readonly listeners = new Set<(kind: 'edit' | 'cursor') => void>()

  constructor(readonly options: CodeEditorOptions) {
    this.autocomplete = options.autocomplete
    this.theme = options.theme
  }

  openFile(path: string, file: VirtualFile): void {
    if (!this.models.has(path)) this.models.set(path, { ...file })
    this.shown = path
    this.opened.push(path)
    this.emit('cursor')
  }
  getContent = (path: string): string | undefined => this.models.get(path)?.content
  closeFile(path: string): void {
    if (path !== this.shown) this.models.delete(path)
  }
  cursorLine = (): number | null => this.line
  setAutocomplete(level: AutocompleteLevel): void {
    this.autocomplete = level
  }
  setTheme(theme: 'light' | 'dark'): void {
    this.theme = theme
  }
  onActivity(listener: (kind: 'edit' | 'cursor') => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }
  focus(): void {}
  dispose(): void {
    this.disposed = true
    this.listeners.clear()
  }

  /** The candidate types: the shown file now holds `content`. */
  type(content: string, line = 1): void {
    const model = this.shown ? this.models.get(this.shown) : undefined
    if (!model) throw new Error('no file is shown')
    model.content = content
    this.line = line
    this.emit('edit')
  }

  get shownContent(): string {
    return (this.shown && this.models.get(this.shown)?.content) || ''
  }

  private emit(kind: 'edit' | 'cursor'): void {
    for (const listener of this.listeners) listener(kind)
  }
}

export interface FakeEditors {
  factory: CodeEditorFactory
  readonly editors: FakeEditor[]
  readonly last: FakeEditor
}

export function createFakeEditors(): FakeEditors {
  const editors: FakeEditor[] = []
  return {
    editors,
    get last(): FakeEditor {
      const editor = editors[editors.length - 1]
      if (!editor) throw new Error('no editor was created')
      return editor
    },
    factory: async (_container, options) => {
      const editor = new FakeEditor(options)
      editors.push(editor)
      return editor
    },
  }
}
