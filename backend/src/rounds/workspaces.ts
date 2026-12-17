// Initial workspaces for the rounds: starter files from the problem, or one blank file.
import {
  MAX_WORKSPACE_FILES,
  VirtualFileSchema,
  WorkspacePathSchema,
  emptyWorkspaceState,
  type VirtualFile,
  type WorkspaceState,
} from '@ip/shared'
import type { ProblemRow } from '../db/schema'

const BLANK_FILE: Readonly<Record<string, string>> = {
  python: 'solution.py',
  typescript: 'solution.ts',
  javascript: 'solution.js',
  java: 'Solution.java',
  cpp: 'solution.cpp',
  go: 'main.go',
  rust: 'main.rs',
}

export function blankFilePath(language: string): string {
  return BLANK_FILE[language] ?? 'solution.txt'
}

/** Files for `language`: the problem's starters when valid, otherwise one blank file. */
export function codeWorkspace(problem: ProblemRow | null, language: string): WorkspaceState {
  const files: Record<string, VirtualFile> = {}
  for (const starter of problem?.starterFiles[language] ?? []) {
    if (Object.keys(files).length >= MAX_WORKSPACE_FILES) break
    const path = WorkspacePathSchema.safeParse(starter.path)
    const file = VirtualFileSchema.safeParse({
      language: starter.language,
      content: starter.content,
    })
    if (path.success && file.success) files[path.data] = file.data
  }
  if (Object.keys(files).length === 0) {
    files[blankFilePath(language)] = { language, content: '' }
  }
  return { ...emptyWorkspaceState(), files, activeFilePath: Object.keys(files)[0] ?? null }
}
