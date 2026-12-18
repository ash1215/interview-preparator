// The real code editor: Monaco, bundled locally (no CDN, so it works offline). This module is the
// only one that imports Monaco, and the IDE panel loads it with a dynamic import, so the home
// page and the other rounds never download it.
import * as monaco from 'monaco-editor'
import EditorWorker from 'monaco-editor/editor/editor.worker?worker'
import TypeScriptWorker from 'monaco-editor/language/typescript/ts.worker?worker'
import type { VirtualFile } from '@ip/shared'
import { cssColorToHex } from './themeColors'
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

// Monaco's colours come from the page's theme tokens, so the editor matches whichever theme is on.
// Syntax colours use tokens that every theme keeps readable (checked by theme/themes.test.ts):
// comments are --muted, keywords --accent, strings --ok, numbers --caution, the rest --text.
const THEME_NAME = 'interview-theme'

function defineThemeFromTokens(scheme: 'light' | 'dark'): void {
  const style = getComputedStyle(document.documentElement)
  const dark = scheme === 'dark'
  const read = (token: string, fallback: string): string =>
    cssColorToHex(style.getPropertyValue(`--${token}`)) ?? fallback
  const surface = read('surface', dark ? '#1e1e1e' : '#ffffff')
  const text = read('text', dark ? '#d4d4d4' : '#1c2026')
  const muted = read('muted', dark ? '#a0a0a0' : '#5d6673')
  const accent = read('accent', dark ? '#6f98f5' : '#2f5fd0')
  const ok = read('ok', dark ? '#56d364' : '#1b7f3b')
  const caution = read('caution', dark ? '#e3b341' : '#9a6700')
  const line = read('bg', dark ? '#14171c' : '#f6f7f9')
  const bare = (hex: string): string => hex.slice(1)

  monaco.editor.defineTheme(THEME_NAME, {
    base: dark ? 'vs-dark' : 'vs',
    inherit: false,
    rules: [
      { token: '', foreground: bare(text) },
      { token: 'comment', foreground: bare(muted) },
      { token: 'keyword', foreground: bare(accent) },
      { token: 'string', foreground: bare(ok) },
      { token: 'number', foreground: bare(caution) },
      { token: 'regexp', foreground: bare(ok) },
    ],
    colors: {
      'editor.background': surface,
      'editor.foreground': text,
      'editorLineNumber.foreground': muted,
      'editorLineNumber.activeForeground': text,
      'editor.lineHighlightBackground': line,
      'editor.selectionBackground': `${accent}55`,
      'editorCursor.foreground': accent,
      'editorWidget.background': surface,
    },
  })
}

export const createMonacoEditor: CodeEditorFactory = async (
  container: HTMLElement,
  options: CodeEditorOptions,
): Promise<CodeEditor> => {
  configureWorkers()
  defineThemeFromTokens(options.theme)
  const models = new Map<string, monaco.editor.ITextModel>()
  const listeners = new Set<(kind: 'edit' | 'cursor') => void>()
  const notify = (kind: 'edit' | 'cursor'): void => {
    for (const listener of listeners) listener(kind)
  }

  const editor = monaco.editor.create(container, {
    model: null,
    theme: THEME_NAME,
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
    setTheme(scheme) {
      // Redefining the active theme repaints the editor with the new palette.
      defineThemeFromTokens(scheme)
      monaco.editor.setTheme(THEME_NAME)
    },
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
