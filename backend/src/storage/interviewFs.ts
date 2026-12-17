// Per-interview scratch directories (DESIGN §2.2):
//   <dataDir>/interviews/<id>/{.cursor/rules, .context, workspace}
// Every path is built from a validated id, and workspace files from a validated relative path.
import { mkdirSync, rmSync } from 'node:fs'
import path from 'node:path'
import { WorkspacePathSchema } from '@ip/shared'

export const INTERVIEW_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

export interface InterviewPaths {
  root: string
  workspaceDir: string
  contextDir: string
}

export interface InterviewFs {
  readonly interviewsDir: string
  paths(interviewId: string): InterviewPaths
  /** Creates the directory tree. Idempotent. */
  ensure(interviewId: string): InterviewPaths
  /** Removes the whole interview directory. Missing directories are not an error. */
  remove(interviewId: string): void
  /** Resolves a workspace-relative path. Throws ZodError for bad paths and Error for escapes. */
  resolveWorkspacePath(interviewId: string, relativePath: string): string
}

function assertId(interviewId: string): void {
  if (!INTERVIEW_ID_PATTERN.test(interviewId)) {
    throw new Error(`invalid interview id: ${JSON.stringify(interviewId)}`)
  }
}

function isInside(parent: string, child: string): boolean {
  return child.startsWith(parent + path.sep)
}

export function createInterviewFs(dataDir: string): InterviewFs {
  const interviewsDir = path.resolve(dataDir, 'interviews')

  function paths(interviewId: string): InterviewPaths {
    assertId(interviewId)
    const root = path.join(interviewsDir, interviewId)
    if (!isInside(interviewsDir, root)) throw new Error('interview path escaped the data directory')
    return {
      root,
      workspaceDir: path.join(root, 'workspace'),
      contextDir: path.join(root, '.context'),
    }
  }

  return {
    interviewsDir,
    paths,
    ensure(interviewId) {
      const p = paths(interviewId)
      for (const dir of [
        interviewsDir,
        p.root,
        path.join(p.root, '.cursor', 'rules'),
        p.contextDir,
        p.workspaceDir,
      ]) {
        mkdirSync(dir, { recursive: true, mode: 0o700 })
      }
      return p
    },
    remove(interviewId) {
      rmSync(paths(interviewId).root, { recursive: true, force: true })
    },
    resolveWorkspacePath(interviewId, relativePath) {
      const { workspaceDir } = paths(interviewId)
      const safe = WorkspacePathSchema.parse(relativePath)
      const target = path.resolve(workspaceDir, safe)
      if (!isInside(workspaceDir, target)) throw new Error('workspace path escaped the workspace')
      return target
    },
  }
}
