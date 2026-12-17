// Which files the editor starts a language with.
import type { ProblemDto, SupportedLanguage, VirtualFile } from '@ip/shared'

/** The file used when a problem has no starter for a language. Matches the backend's blank file. */
const BLANK_FILE: Readonly<Record<SupportedLanguage, string>> = {
  python: 'solution.py',
  typescript: 'solution.ts',
  javascript: 'solution.js',
  java: 'Solution.java',
  cpp: 'solution.cpp',
  go: 'main.go',
  rust: 'main.rs',
}

export interface EditorFile {
  path: string
  file: VirtualFile
}

/** The problem's starter files for `language`, or one empty file. */
export function startFilesFor(
  problem: ProblemDto | null,
  language: SupportedLanguage,
): EditorFile[] {
  const starters = problem?.starterFiles[language] ?? []
  if (starters.length > 0) {
    return starters.map((s) => ({
      path: s.path,
      file: { language: s.language, content: s.content },
    }))
  }
  return [{ path: BLANK_FILE[language], file: { language, content: '' } }]
}

const LANGUAGE_LABELS: Readonly<Record<SupportedLanguage, string>> = {
  python: 'Python',
  typescript: 'TypeScript',
  javascript: 'JavaScript',
  java: 'Java',
  cpp: 'C++',
  go: 'Go',
  rust: 'Rust',
}

export const languageLabel = (language: SupportedLanguage): string => LANGUAGE_LABELS[language]
