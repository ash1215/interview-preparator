// The real code editor: Monaco, bundled locally (no CDN, so it works offline). This module is the
// only one that imports Monaco, and the IDE panel loads it with a dynamic import, so the home
// page and the other rounds never download it.
import * as monaco from 'monaco-editor'
import EditorWorker from 'monaco-editor/editor/editor.worker?worker'
import TypeScriptWorker from 'monaco-editor/language/typescript/ts.worker?worker'
import type { VirtualFile } from '@ip/shared'
import type { AutocompleteLevel, CodeEditor, CodeEditorFactory, CodeEditorOptions } from './types'

let workersConfigured = false

function configureWorkers(): void {
  if (workersConfigured) return
  workersConfigured = true
  self.MonacoEnvironment = {
    getWorker(_workerId: string, label: string): Worker {
      return label === 'typescript' || label === 'javascript'
        ? new TypeScriptWorker()
        : new EditorWorker()
    },
  }
}

/** What each level turns on. `off` is for practising without help; `full` is a normal IDE. */
function autocompleteOptions(
  level: AutocompleteLevel,
): monaco.editor.IStandaloneEditorConstructionOptions {
  switch (level) {
    case 'off':
      return {
        quickSuggestions: false,
        suggestOnTriggerCharacters: false,
        wordBasedSuggestions: 'off',
        parameterHints: { enabled: false },
        acceptSuggestionOnEnter: 'off',
        tabCompletion: 'off',
        inlineSuggest: { enabled: false },
        hover: { enabled: 'off' },
      }
    case 'basic':
      // Words from the file, only when asked for with Ctrl+Space.
      return {
        quickSuggestions: false,
        suggestOnTriggerCharacters: false,
        wordBasedSuggestions: 'currentDocument',
        parameterHints: { enabled: false },
        acceptSuggestionOnEnter: 'on',
        tabCompletion: 'off',
        inlineSuggest: { enabled: false },
        hover: { enabled: 'on' },
      }
    case 'full':
      return {
        quickSuggestions: true,
        suggestOnTriggerCharacters: true,
        wordBasedSuggestions: 'currentDocument',
        parameterHints: { enabled: true },
        acceptSuggestionOnEnter: 'on',
        tabCompletion: 'on',
        inlineSuggest: { enabled: false },
        hover: { enabled: 'on' },
      }
  }
}

// Monaco's own dark theme draws comments at 4.2:1 against the editor background, under the 4.5:1
// WCAG AA minimum (found by an axe scan in a real browser). Same theme, lighter comments (about
// 6:1). The light theme already passes.
const DARK_THEME = 'interview-dark'
let themesDefined = false

function defineThemes(): void {
  if (themesDefined) return
  themesDefined = true
  monaco.editor.defineTheme(DARK_THEME, {
    base: 'vs-dark',
    inherit: true,
    rules: [{ token: 'comment', foreground: '7DAA6B' }],
    colors: {},
  })
}

const themeName = (theme: 'light' | 'dark'): string => (theme === 'dark' ? DARK_THEME : 'vs')

export const createMonacoEditor: CodeEditorFactory = async (
  container: HTMLElement,
  options: CodeEditorOptions,
): Promise<CodeEditor> => {
  configureWorkers()
  defineThemes()
  const models = new Map<string, monaco.editor.ITextModel>()
  const listeners = new Set<(kind: 'edit' | 'cursor') => void>()
  const notify = (kind: 'edit' | 'cursor'): void => {
    for (const listener of listeners) listener(kind)
  }

  const editor = monaco.editor.create(container, {
    model: null,
    theme: themeName(options.theme),
    automaticLayout: true,
    minimap: { enabled: false },
    fontSize: 14,
    scrollBeyondLastLine: false,
    tabSize: 4,
    renderWhitespace: 'selection',
    ...autocompleteOptions(options.autocomplete),
  })
  const subscriptions = [
    editor.onDidChangeModelContent(() => notify('edit')),
    editor.onDidChangeCursorPosition(() => notify('cursor')),
  ]

  return {
    openFile(path: string, file: VirtualFile): void {
      let model = models.get(path)
      if (!model) {
        model = monaco.editor.createModel(
          file.content,
          file.language,
          monaco.Uri.parse(`file:///${path}`),
        )
        models.set(path, model)
      }
      editor.setModel(model)
      notify('cursor')
    },
    getContent: (path) => models.get(path)?.getValue(),
    closeFile(path: string): void {
      const model = models.get(path)
      if (!model || editor.getModel() === model) return
      model.dispose()
      models.delete(path)
    },
    cursorLine: () => editor.getPosition()?.lineNumber ?? null,
    setAutocomplete: (level) => editor.updateOptions(autocompleteOptions(level)),
    setTheme: (theme) => monaco.editor.setTheme(themeName(theme)),
    onActivity(listener) {
      listeners.add(listener)
      return () => listeners.delete(listener)
    },
    focus: () => editor.focus(),
    dispose(): void {
      for (const subscription of subscriptions) subscription.dispose()
      listeners.clear()
      editor.setModel(null)
      for (const model of models.values()) model.dispose()
      models.clear()
      editor.dispose()
    },
  }
}
