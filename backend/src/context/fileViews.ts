// How much of each workspace file the interviewer sees on a turn (DESIGN §7.3, PLAN P8.7).
//
// With one file the whole file is the context. With several files the interviewer gets a file
// tree, the full text of what changed, and only the signatures of files it has already seen, so a
// ten-file machine-coding answer does not push the conversation out of the context window.
import { COMPACT_MIN_LINES, type FileDelta, type WorkspaceDelta } from './workspaceDelta'

/** Characters of file text sent in one turn, about 12k tokens; the budget guard works below this. */
export const MAX_WORKSPACE_CHARS = 48_000
/** An unchanged file in a multi-file workspace at or above this many lines is shown as signatures. */
export const SIGNATURE_MIN_LINES = 40
const MAX_SIGNATURE_LINES = 60
const MAX_SIGNATURE_CHARS = 160

export type FileView =
  /** The numbered code (and the diff for a modified file). */
  | 'full'
  /** Declarations only: class, interface and method headers. */
  | 'signatures'
  /** The diff of a modified file without its code. */
  | 'diff_only'
  /** A one-line marker, nothing else. */
  | 'marker'

export interface PlannedFile {
  view: FileView
  /** The declaration lines when `view` is `signatures`. */
  signatures: string | null
}

const CONTROL =
  /^(?:if|for|while|switch|catch|return|else|try|do|throw|new|await|case|yield|elif|with|except|assert|import|from|package|using|include)\b/
const TYPE_DECLARATION =
  /^\s*(?:(?:export|public|private|protected|static|abstract|final|sealed|async|default|pub|open|data|partial)\s+)*(?:class|interface|enum|record|struct|trait|impl|type|def|func|fn|function|namespace|object)\b/
const METHOD_DECLARATION = /^\s*(?:[\w<>[\],.?&*:]+\s+)+\w+\s*\([^;=]*\)?[^;=]*[{;]?\s*$/

/** The declaration lines of a source file, a cheap outline that works across the supported languages. */
export function extractSignatures(content: string): string {
  const out: string[] = []
  let omitted = 0
  for (const line of content.split('\n')) {
    // A method written on one line keeps its header only.
    const trimmed = line.trim().replace(/\s*\{[^{}]*\}\s*$/, ' {')
    if (trimmed === '' || trimmed.startsWith('//') || trimmed.startsWith('#')) continue
    if (CONTROL.test(trimmed)) continue
    if (!TYPE_DECLARATION.test(trimmed) && !METHOD_DECLARATION.test(trimmed)) continue
    if (out.length >= MAX_SIGNATURE_LINES) {
      omitted += 1
      continue
    }
    const text = trimmed.replace(/\s*\{$/, '')
    out.push(text.length > MAX_SIGNATURE_CHARS ? `${text.slice(0, MAX_SIGNATURE_CHARS)}...` : text)
  }
  if (omitted > 0) out.push(`... ${omitted} more declarations`)
  return out.join('\n')
}

function sizeOf(file: FileDelta): number {
  return file.content.length + (file.diff?.length ?? 0)
}

function outline(file: FileDelta): PlannedFile {
  const signatures = extractSignatures(file.content)
  return signatures === ''
    ? { view: 'marker', signatures: null }
    : { view: 'signatures', signatures }
}

/**
 * Chooses a view per file.
 * Added and modified files are sent in full. Unchanged files the interviewer has seen shrink to
 * signatures (more than one file) or a marker (a long single file). When the total is over
 * budget, unchanged files shrink first, then changed files that are not open in the editor
 * drop to their diff; the open file is always sent in full.
 */
export function planFileViews(
  delta: WorkspaceDelta,
  budgetChars: number = MAX_WORKSPACE_CHARS,
): Map<string, PlannedFile> {
  const multi = delta.files.length > 1
  const plan = new Map<string, PlannedFile>()
  const isActive = (file: FileDelta): boolean => file.path === delta.activeFilePath

  for (const file of delta.files) {
    if (file.status !== 'unchanged') {
      plan.set(file.path, { view: 'full', signatures: null })
    } else if (multi && !isActive(file) && file.lineCount >= SIGNATURE_MIN_LINES) {
      plan.set(file.path, outline(file))
    } else if (file.lineCount >= COMPACT_MIN_LINES) {
      plan.set(file.path, multi ? outline(file) : { view: 'marker', signatures: null })
    } else {
      plan.set(file.path, { view: 'full', signatures: null })
    }
  }

  const total = (): number => {
    let sum = 0
    for (const file of delta.files) {
      const planned = plan.get(file.path)
      if (planned?.view === 'full') sum += sizeOf(file)
      else if (planned?.view === 'diff_only') sum += file.diff?.length ?? 0
      else if (planned?.view === 'signatures') sum += planned.signatures?.length ?? 0
    }
    return sum
  }

  // 1. Unchanged files that were still sent in full.
  for (const file of delta.files) {
    if (total() <= budgetChars) return plan
    if (file.status === 'unchanged' && plan.get(file.path)?.view === 'full' && !isActive(file)) {
      plan.set(file.path, outline(file))
    }
  }
  // 2. Changed files that are not open: keep the diff, drop the code. Largest first.
  const others = delta.files
    .filter((f) => f.status !== 'unchanged' && !isActive(f))
    .sort((a, b) => sizeOf(b) - sizeOf(a))
  for (const file of others) {
    if (total() <= budgetChars) return plan
    plan.set(file.path, file.diff ? { view: 'diff_only', signatures: null } : outline(file))
  }
  return plan
}
