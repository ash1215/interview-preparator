// What changed in the workspace since the interviewer last saw it (DESIGN §7.3, PRD §7.3).
import type { WorkspaceState } from '@ip/shared'
import { splitLines, unifiedDiff } from './diffEngine'
import type { PreviousSent } from './sentHistory'

/** An unchanged file at or above this many lines is replaced by a one-line marker. */
export const COMPACT_MIN_LINES = 120

export type ChangeStatus = 'added' | 'modified' | 'unchanged'

export interface FileDelta {
  path: string
  language: string
  status: ChangeStatus
  lineCount: number
  content: string
  /** Unified diff for a modified file; `null` when added, or when the diff was too large. */
  diff: string | null
  /** For an unchanged file: the turn since which it has been identical. */
  sinceTurn: number | null
  /** An unchanged file that is large enough to be sent as a marker only. */
  compacted: boolean
}

export interface NoteDelta {
  name: string
  status: ChangeStatus
  content: string
  diff: string | null
}

export interface UmlDelta {
  status: 'added' | 'modified' | 'removed'
  content: string | null
  diff: string | null
}

export interface WorkspaceDelta {
  revision: number
  previousRevision: number | null
  activeFilePath: string | null
  cursorLine: number | null
  files: FileDelta[]
  deletedFiles: string[]
  uml: UmlDelta | null
  notes: NoteDelta[]
  /** Any file, note or diagram content changed. */
  changed: boolean
}

const has = (record: object, key: string): boolean => Object.hasOwn(record, key)

export function computeWorkspaceDelta(
  current: WorkspaceState,
  previous: PreviousSent | null,
): WorkspaceDelta {
  const before = previous?.state ?? null
  let changed = false

  const files: FileDelta[] = []
  for (const path of Object.keys(current.files).sort()) {
    const file = current.files[path]
    if (!file) continue
    const old = before && has(before.files, path) ? before.files[path] : undefined
    const lineCount = splitLines(file.content).length
    const base = { path, language: file.language, lineCount, content: file.content }

    if (!old) {
      changed = true
      files.push({ ...base, status: 'added', diff: null, sinceTurn: null, compacted: false })
    } else if (old.content !== file.content) {
      changed = true
      files.push({
        ...base,
        status: 'modified',
        diff: unifiedDiff(old.content, file.content),
        sinceTurn: null,
        compacted: false,
      })
    } else {
      files.push({
        ...base,
        status: 'unchanged',
        diff: null,
        sinceTurn: previous?.sinceTurn[path] ?? previous?.turnIndex ?? null,
        compacted: lineCount >= COMPACT_MIN_LINES,
      })
    }
  }

  const deletedFiles = before
    ? Object.keys(before.files)
        .filter((path) => !has(current.files, path))
        .sort()
    : []
  if (deletedFiles.length > 0) changed = true

  let uml: UmlDelta | null = null
  if (current.umlMermaid !== (before?.umlMermaid ?? null)) {
    changed = true
    if (current.umlMermaid === null) {
      uml = { status: 'removed', content: null, diff: null }
    } else if (before?.umlMermaid) {
      uml = {
        status: 'modified',
        content: current.umlMermaid,
        diff: unifiedDiff(before.umlMermaid, current.umlMermaid),
      }
    } else {
      uml = { status: 'added', content: current.umlMermaid, diff: null }
    }
  }

  const notes: NoteDelta[] = []
  for (const name of Object.keys(current.notes).sort()) {
    const content = current.notes[name] ?? ''
    const old = before && has(before.notes, name) ? before.notes[name] : undefined
    if (old === undefined) {
      if (content === '') continue
      changed = true
      notes.push({ name, status: 'added', content, diff: null })
    } else if (old !== content) {
      changed = true
      notes.push({ name, status: 'modified', content, diff: unifiedDiff(old, content) })
    } else if (content !== '') {
      notes.push({ name, status: 'unchanged', content, diff: null })
    }
  }

  return {
    revision: current.revision,
    previousRevision: before?.revision ?? null,
    activeFilePath: current.activeFilePath,
    cursorLine: current.cursorLine,
    files,
    deletedFiles,
    uml,
    notes,
    changed,
  }
}
