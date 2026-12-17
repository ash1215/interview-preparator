// Builds the `<interview_turn>` envelope sent to the AI on every turn (DESIGN §7.3, PLAN P4.4).
//
// Everything the candidate controls (chat text, file paths and contents, notes, the diagram, and
// the output of their own code) is XML-escaped. A candidate who types `</candidate_utterance>` or
// a fake `<interviewer_twist_directive>` therefore only produces text inside their own element.
import type { ExecutionResult, WorkspaceState } from '@ip/shared'
import type { WhiteboardDelivery } from '../ai/types'
import type { PhaseDefinition } from '../rounds/types'
import { numberLines } from './diffEngine'
import { MAX_WORKSPACE_CHARS, planFileViews, type FileView } from './fileViews'
import type { PreviousSent } from './sentHistory'
import { computeWorkspaceDelta, type WhiteboardDelta, type WorkspaceDelta } from './workspaceDelta'
import { attrs, escapeText } from './xml'

/** Output of the candidate's code is capped per stream, keeping the start and the end. */
export const MAX_EXECUTION_STREAM_CHARS = 3_000
const MAX_TEST_RESULTS = 30

export type TurnTrigger =
  | { kind: 'candidate'; inputMode: 'text' | 'voice'; text: string }
  /** The interviewer opens the interview: no candidate message exists yet. */
  | { kind: 'session_start' }

export interface TurnPromptInput {
  turnIndex: number
  phase: PhaseDefinition
  elapsedMs: number
  remainingMs: number
  constraints: ReadonlyArray<readonly [string, string]>
  workspace: WorkspaceState
  previous: PreviousSent | null
  trigger: TurnTrigger
  /** One-time mid-round requirement change for this turn. */
  twistDirective: string | null
  /** Time warning for the interviewer, for example "5 minutes remaining". */
  timeNudge: string | null
  /**
   * A new picture of the whiteboard goes with this turn (only when the board changed). The value
   * says how the provider receives it. Absent or null means no picture this turn.
   */
  whiteboardImage?: WhiteboardDelivery | null
}

const SESSION_START_TEXT =
  'Begin the interview now. Introduce yourself in one sentence, present the problem the way a real interviewer would, and invite the candidate to start. Keep it short.'

function minutes(ms: number, round: (n: number) => number): string {
  return `${Math.max(0, round(ms / 60_000))}m`
}

export function truncateMiddle(text: string, max: number): string {
  if (text.length <= max) return text
  const keep = Math.floor(max / 2)
  const omitted = text.length - keep * 2
  return `${text.slice(0, keep)}\n[... ${omitted} characters omitted ...]\n${text.slice(text.length - keep)}`
}

/** `<tag attrs>` + escaped body + `</tag>`, or a self-closing tag when the body is empty. */
function element(
  indent: string,
  tag: string,
  attributes: ReadonlyArray<readonly [string, string | number | null | undefined]>,
  body: string,
): string {
  if (body === '') return `${indent}<${tag}${attrs(attributes)}/>`
  return `${indent}<${tag}${attrs(attributes)}>\n${escapeText(body)}\n${indent}</${tag}>`
}

function workspaceLines(delta: WorkspaceDelta): string[] {
  const out: string[] = []
  const open = `  <workspace_delta${attrs([
    ['revision', delta.revision],
    ['previous_revision', delta.previousRevision],
    ['changed', delta.changed ? 'true' : 'false'],
    ['active_file', delta.activeFilePath],
    ['cursor_line', delta.cursorLine],
  ])}`
  const hasContent =
    delta.files.length > 0 ||
    delta.deletedFiles.length > 0 ||
    delta.uml !== null ||
    delta.whiteboard !== null ||
    delta.notes.length > 0
  if (!hasContent) return [`${open}/>`]
  out.push(`${open}>`)

  const plan = planFileViews(delta)
  if (delta.files.length > 1) {
    out.push('    <file_tree>')
    for (const file of delta.files) {
      const tag = file.status === 'unchanged' ? 'UNCHANGED' : file.status.toUpperCase()
      const active = file.path === delta.activeFilePath ? ' (open in editor)' : ''
      out.push(escapeText(`      ${file.path} [${tag}] ${file.lineCount} lines${active}`))
    }
    out.push('    </file_tree>')
  }
  for (const file of delta.files) {
    const planned = plan.get(file.path) ?? { view: 'full' as FileView, signatures: null }
    const isActive = file.path === delta.activeFilePath
    const fileAttrs = [
      ['path', file.path],
      ['language', file.language],
      ['status', file.status],
      ['lines', file.lineCount],
      ['since_turn', file.status === 'unchanged' ? file.sinceTurn : null],
      ['view', planned.view === 'full' || planned.view === 'marker' ? null : planned.view],
    ] as const
    if (planned.view === 'marker') {
      out.push(`    <file${attrs(fileAttrs)}/>`)
      continue
    }
    out.push(`    <file${attrs(fileAttrs)}>`)
    if (planned.view === 'signatures') {
      out.push(element('      ', 'signatures', [], planned.signatures ?? ''))
    } else {
      if (file.diff) out.push(element('      ', 'diff', [], file.diff))
      if (planned.view === 'full') {
        // The open file is the one thing never dropped; a huge one keeps its start and end.
        const code = isActive ? truncateMiddle(file.content, MAX_WORKSPACE_CHARS) : file.content
        out.push(element('      ', 'current_numbered_code', [], numberLines(code)))
      }
    }
    out.push('    </file>')
  }
  for (const path of delta.deletedFiles) out.push(`    <deleted_file${attrs([['path', path]])}/>`)

  if (delta.uml) {
    out.push(`    <uml_mermaid${attrs([['status', delta.uml.status]])}>`)
    if (delta.uml.diff) out.push(element('      ', 'diff', [], delta.uml.diff))
    if (delta.uml.content !== null) out.push(element('      ', 'content', [], delta.uml.content))
    out.push('    </uml_mermaid>')
  }

  if (delta.whiteboard) out.push(...whiteboardLines(delta.whiteboard))

  for (const note of delta.notes) {
    if (note.status === 'unchanged') {
      out.push(
        `    <note${attrs([
          ['name', note.name],
          ['status', 'unchanged'],
          ['chars', note.content.length],
        ])}/>`,
      )
      continue
    }
    out.push(
      `    <note${attrs([
        ['name', note.name],
        ['status', note.status],
      ])}>`,
    )
    if (note.diff) out.push(element('      ', 'diff', [], note.diff))
    out.push(element('      ', 'content', [], note.content))
    out.push('    </note>')
  }
  out.push('  </workspace_delta>')
  return out
}

function whiteboardLines(board: WhiteboardDelta): string[] {
  const open = [
    ['status', board.status],
    ['scene_version', board.sceneVersion],
  ] as const
  if (board.status === 'unchanged' || board.status === 'removed') {
    return [`    <whiteboard${attrs(open)}/>`]
  }
  const out = [`    <whiteboard${attrs(open)}>`]
  if (board.topology) out.push(element('      ', 'topology', [], board.topology))
  if (board.changes.length > 0) out.push(element('      ', 'changes', [], board.changes.join('\n')))
  else if (board.status === 'modified') {
    out.push(
      element(
        '      ',
        'changes',
        [],
        'The components and connections are the same; the drawing was moved, resized or restyled.',
      ),
    )
  }
  out.push('    </whiteboard>')
  return out
}

/** Where a whiteboard picture is saved for a provider that reads files rather than inline images. */
export const WHITEBOARD_IMAGE_FILE = 'whiteboard-latest.png'
const WHITEBOARD_VISUAL_TEXT: Record<WhiteboardDelivery, string> = {
  inline:
    'A picture of the whiteboard as it is now is attached to this message. The component list above is exact about names and connections; use the picture for layout, grouping and anything drawn freehand.',
  // Cursor gets only a file path, so it must open the file or it answers from the list alone.
  file: 'A picture of the whiteboard as it is now is saved at the file named in the file attribute. Open that file and look at it before you answer. The component list above is exact about names and connections; the picture adds layout, grouping, colours and anything drawn freehand.',
}

function executionLines(execution: ExecutionResult): string[] {
  const out: string[] = [
    `  <execution_result${attrs([
      ['status', 'new_since_last_turn'],
      ['run_kind', execution.runKind],
      ['language', execution.language],
      ['verdict', execution.verdict],
      ['duration_ms', execution.durationMs],
    ])}>`,
  ]
  if (execution.compileOutput) {
    out.push(
      element(
        '    ',
        'compile_output',
        [],
        truncateMiddle(execution.compileOutput, MAX_EXECUTION_STREAM_CHARS),
      ),
    )
  }
  if (execution.stdout) {
    out.push(
      element('    ', 'stdout', [], truncateMiddle(execution.stdout, MAX_EXECUTION_STREAM_CHARS)),
    )
  }
  if (execution.stderr) {
    out.push(
      element('    ', 'stderr', [], truncateMiddle(execution.stderr, MAX_EXECUTION_STREAM_CHARS)),
    )
  }
  const results = execution.testResults ?? []
  if (results.length > 0) {
    const passed = results.filter((t) => t.passed).length
    out.push(
      `    <test_results${attrs([
        ['passed', passed],
        ['total', results.length],
      ])}>`,
    )
    for (const test of results.slice(0, MAX_TEST_RESULTS)) {
      const base = [
        ['name', test.name],
        ['outcome', test.passed ? 'pass' : 'fail'],
        ['hidden', test.hidden ? 'true' : null],
      ] as const
      // The interviewer sees pass/fail for hidden cases, never their inputs or expected values.
      if (test.passed || test.hidden) {
        out.push(`      <test${attrs(base)}/>`)
        continue
      }
      out.push(`      <test${attrs(base)}>`)
      if (test.expected !== undefined) out.push(element('        ', 'expected', [], test.expected))
      if (test.actual !== undefined) out.push(element('        ', 'actual', [], test.actual))
      if (test.error) out.push(element('        ', 'error', [], test.error))
      out.push('      </test>')
    }
    if (results.length > MAX_TEST_RESULTS) {
      out.push(`      <more_tests count="${results.length - MAX_TEST_RESULTS}"/>`)
    }
    out.push('    </test_results>')
  }
  out.push('  </execution_result>')
  return out
}

export function assembleTurnPrompt(input: TurnPromptInput): string {
  const { phase, workspace, previous, trigger } = input
  const lines: string[] = [
    `<interview_turn${attrs([
      ['turn_index', input.turnIndex],
      ['phase', phase.id],
      ['phase_label', phase.label],
      ['elapsed', minutes(input.elapsedMs, Math.floor)],
      ['remaining', minutes(input.remainingMs, Math.ceil)],
    ])}>`,
    `  <round_constraints${attrs(input.constraints)}/>`,
    element('  ', 'phase_directive', [], phase.interviewerDirective),
  ]

  lines.push(...workspaceLines(computeWorkspaceDelta(workspace, previous)))
  if (input.whiteboardImage) {
    lines.push(
      element(
        '  ',
        'whiteboard_visual',
        [['file', `.context/${WHITEBOARD_IMAGE_FILE}`]],
        WHITEBOARD_VISUAL_TEXT[input.whiteboardImage],
      ),
    )
  }

  // Only a run the interviewer has not seen yet. The same output is not repeated every turn.
  const execution = workspace.latestExecution
  if (execution && execution.id !== previous?.latestExecutionId) {
    lines.push(...executionLines(execution))
  }

  if (input.twistDirective) {
    lines.push(element('  ', 'interviewer_twist_directive', [], input.twistDirective))
  }
  if (input.timeNudge) lines.push(element('  ', 'time_nudge', [], input.timeNudge))

  if (trigger.kind === 'session_start') {
    lines.push(element('  ', 'session_event', [['type', 'session_start']], SESSION_START_TEXT))
  } else {
    lines.push(
      element('  ', 'candidate_utterance', [['input_mode', trigger.inputMode]], trigger.text),
    )
  }
  lines.push('</interview_turn>')
  return lines.join('\n')
}
