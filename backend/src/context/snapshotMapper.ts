// Database rows <-> workspace state.
import { ExecutionResultSchema, type ExecutionResult, type WorkspaceState } from '@ip/shared'
import type { ExecutionRunRow, SnapshotRow } from '../db/schema'

export function executionRowToResult(row: ExecutionRunRow): ExecutionResult | null {
  const parsed = ExecutionResultSchema.safeParse({
    id: row.id,
    runKind: row.runKind,
    runnerId: row.runnerId,
    language: row.language,
    verdict: row.verdict,
    stdout: row.stdout,
    stderr: row.stderr,
    compileOutput: row.compileOutput ?? undefined,
    testResults: row.testResults ?? undefined,
    durationMs: row.durationMs,
    createdAt: row.createdAt,
  })
  return parsed.success ? parsed.data : null
}

export function snapshotToState(
  row: SnapshotRow,
  loadExecution: (id: string) => ExecutionRunRow | undefined,
): WorkspaceState {
  const execution = row.latestExecutionId ? loadExecution(row.latestExecutionId) : undefined
  return {
    revision: row.revision,
    files: row.files,
    activeFilePath: row.activeFilePath,
    cursorLine: row.cursorLine,
    umlMermaid: row.umlMermaid,
    whiteboardElements: row.whiteboardElements,
    whiteboardSceneVersion: row.whiteboardSceneVersion,
    whiteboardTopologyText: row.whiteboardTopologyText,
    notes: row.notes ?? {},
    latestExecution: execution ? executionRowToResult(execution) : null,
  }
}

/**
 * Hidden test cases never carry expected or actual values to the browser (DESIGN §11). The live
 * state may hold them for the interviewer, so anything sent to a client goes through here.
 */
export function redactForClient(state: WorkspaceState): WorkspaceState {
  const execution = state.latestExecution
  if (!execution?.testResults?.some((t) => t.hidden)) return state
  return {
    ...state,
    latestExecution: {
      ...execution,
      testResults: execution.testResults.map((t) =>
        t.hidden ? { name: t.name, passed: t.passed, hidden: true } : t,
      ),
    },
  }
}
