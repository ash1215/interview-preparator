// File names in a design round's workspace. The sandbox builds the files in one folder, so the
// tree is flat: no directories.
import { MAX_WORKSPACE_FILES, WorkspacePathSchema } from '@ip/shared'

const LANGUAGE_BY_EXTENSION: Readonly<Record<string, string>> = {
  java: 'java',
  py: 'python',
  ts: 'typescript',
  js: 'javascript',
  go: 'go',
  cpp: 'cpp',
  cc: 'cpp',
  h: 'cpp',
  hpp: 'cpp',
  rs: 'rust',
  md: 'markdown',
  txt: 'plaintext',
}

/** Names the test runner uses. A candidate file with one of them would be overwritten or refused. */
const RESERVED = /^(IpLldRunner\.[a-z]+|__lld_runner__\.py|ip_tests\.txt|ip_stress\.txt)$/

export function languageForPath(path: string): string {
  const dot = path.lastIndexOf('.')
  const extension = dot >= 0 ? path.slice(dot + 1).toLowerCase() : ''
  return LANGUAGE_BY_EXTENSION[extension] ?? 'plaintext'
}

/** Why `name` cannot be a new file in this workspace, or `null` when it can. */
export function fileNameProblem(name: string, existing: Iterable<string>): string | null {
  const trimmed = name.trim()
  if (trimmed === '') return 'Give the file a name.'
  if (trimmed.includes('/')) return 'Files live in one folder: leave out the "/".'
  if (trimmed.startsWith('.')) return 'A file name cannot start with a dot.'
  const parsed = WorkspacePathSchema.safeParse(trimmed)
  if (!parsed.success) {
    return 'Use letters, digits, "_", "-" and "." in a file name.'
  }
  if (RESERVED.test(trimmed)) return `${trimmed} is used by the test runner. Pick another name.`
  const names = [...existing]
  if (names.includes(trimmed)) return `${trimmed} already exists.`
  if (names.length >= MAX_WORKSPACE_FILES) {
    return `A workspace holds at most ${MAX_WORKSPACE_FILES} files.`
  }
  return null
}

/** What a new file starts with: Java needs a class to compile. */
export function newFileContent(path: string): string {
  if (path.endsWith('.java')) {
    const className = path.slice(0, -'.java'.length)
    if (/^[A-Za-z_][A-Za-z0-9_]*$/.test(className)) return `public class ${className} {\n}\n`
  }
  return ''
}
