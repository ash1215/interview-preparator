// Applies a client `WorkspacePatch` to a workspace state (DESIGN §7.1, PLAN P4.2). Pure and atomic:
// the input is never mutated, and a patch that breaks a limit changes nothing.
import {
  MAX_NOTES_TABS,
  MAX_WORKSPACE_FILES,
  type VirtualFile,
  type WorkspacePatch,
  type WorkspaceState,
} from '@ip/shared'
import { parseExcalidraw, renderTopology } from './excalidrawParser'

export class WorkspacePatchError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'WorkspacePatchError'
  }
}

export interface MergeResult {
  state: WorkspaceState
  /** `false` when the patch changed nothing: the revision is not bumped. */
  changed: boolean
}

const has = (record: object, key: string): boolean => Object.hasOwn(record, key)

function sameValue(a: unknown, b: unknown): boolean {
  if (a === b) return true
  if (typeof a !== 'object' || typeof b !== 'object' || a === null || b === null) return false
  return JSON.stringify(a) === JSON.stringify(b)
}

function sameFile(a: VirtualFile, b: VirtualFile): boolean {
  return a.language === b.language && a.content === b.content
}

type PatchScalars = 'cursorLine' | 'umlMermaid' | 'whiteboardElements' | 'whiteboardSceneVersion'
const SCALAR_KEYS: readonly PatchScalars[] = [
  'cursorLine',
  'umlMermaid',
  'whiteboardElements',
  'whiteboardSceneVersion',
]

export function applyWorkspacePatch(current: WorkspaceState, patch: WorkspacePatch): MergeResult {
  let changed = false

  // Files: deletions first, then upserts, so a delete + add of one path is a replace.
  let files = current.files
  const ownFiles = (): Record<string, VirtualFile> => {
    if (files === current.files) files = { ...current.files }
    return files
  }
  for (const path of patch.deletedFiles ?? []) {
    if (has(files, path)) {
      delete ownFiles()[path]
      changed = true
    }
  }
  for (const [path, file] of Object.entries(patch.files ?? {})) {
    const existing = has(files, path) ? files[path] : undefined
    if (!existing || !sameFile(existing, file)) {
      ownFiles()[path] = file
      changed = true
    }
  }
  if (Object.keys(files).length > MAX_WORKSPACE_FILES) {
    throw new WorkspacePatchError(`a workspace holds at most ${MAX_WORKSPACE_FILES} files`)
  }

  const next: WorkspaceState = { ...current, files }

  // The active file must exist. Deleting it clears it unless the patch names another one.
  let activeFilePath = current.activeFilePath
  if (patch.activeFilePath !== undefined) activeFilePath = patch.activeFilePath
  if (activeFilePath !== null && !has(files, activeFilePath)) {
    if (patch.activeFilePath !== undefined && patch.activeFilePath !== null) {
      throw new WorkspacePatchError(`activeFilePath "${activeFilePath}" is not in the workspace`)
    }
    activeFilePath = null
  }
  if (activeFilePath !== current.activeFilePath) {
    next.activeFilePath = activeFilePath
    changed = true
  }

  for (const key of SCALAR_KEYS) {
    const value = patch[key]
    if (value !== undefined && !sameValue(current[key], value)) {
      Object.assign(next, { [key]: value })
      changed = true
    }
  }

  // The text the interviewer reads is derived from the scene, so it can never disagree with it.
  if (next.whiteboardElements !== current.whiteboardElements) {
    const text = renderTopology(parseExcalidraw(next.whiteboardElements))
    next.whiteboardTopologyText = text === '' ? null : text
  }

  if (patch.notes) {
    let notes = current.notes
    for (const [name, text] of Object.entries(patch.notes)) {
      if (!has(notes, name) || notes[name] !== text) {
        if (notes === current.notes) notes = { ...current.notes }
        notes[name] = text
        changed = true
      }
    }
    if (Object.keys(notes).length > MAX_NOTES_TABS) {
      throw new WorkspacePatchError(`at most ${MAX_NOTES_TABS} note tabs`)
    }
    next.notes = notes
  }

  if (changed) next.revision = current.revision + 1
  return { state: changed ? next : current, changed }
}
