// What the IDE panel needs from a code editor, so the panel does not depend on Monaco directly
// (Monaco cannot run in jsdom, and it is loaded lazily).
import type { VirtualFile } from '@ip/shared'

/** How much help the editor gives while typing. A practice setting, kept in this browser only. */
export const AUTOCOMPLETE_LEVELS = ['off', 'basic', 'full'] as const
export type AutocompleteLevel = (typeof AUTOCOMPLETE_LEVELS)[number]

export interface CodeEditor {
  /** Shows a file in the editor, creating it from `file` the first time it is opened. */
  openFile(path: string, file: VirtualFile): void
  /** Current text of a file the editor has opened, or `undefined` for one it has not. */
  getContent(path: string): string | undefined
  /** Discards a file the editor holds. Closing the file being shown is not allowed. */
  closeFile(path: string): void
  /** 1-based line of the cursor in the file being shown. */
  cursorLine(): number | null
  setAutocomplete(level: AutocompleteLevel): void
  setTheme(theme: 'light' | 'dark'): void
  /** Called after any edit or cursor move. Returns an unsubscribe. */
  onActivity(listener: (kind: 'edit' | 'cursor') => void): () => void
  focus(): void
  dispose(): void
}

export interface CodeEditorOptions {
  theme: 'light' | 'dark'
  autocomplete: AutocompleteLevel
}

/** Creates an editor inside `container`. The real one loads Monaco on first use. */
export type CodeEditorFactory = (
  container: HTMLElement,
  options: CodeEditorOptions,
) => Promise<CodeEditor>
