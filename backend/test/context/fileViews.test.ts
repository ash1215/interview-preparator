import { describe, expect, it } from 'vitest'
import { emptyWorkspaceState, type WorkspaceState } from '@ip/shared'
import { assembleTurnPrompt, type TurnPromptInput } from '../../src/context/promptAssembler'
import { SIGNATURE_MIN_LINES, extractSignatures, planFileViews } from '../../src/context/fileViews'
import { computeWorkspaceDelta } from '../../src/context/workspaceDelta'
import type { PreviousSent } from '../../src/context/sentHistory'

const java = (content: string) => ({ language: 'java', content })

function state(files: WorkspaceState['files'], active: string | null): WorkspaceState {
  return { ...emptyWorkspaceState(), revision: 3, files, activeFilePath: active }
}

function seen(files: WorkspaceState['files']): PreviousSent {
  return {
    turnIndex: 2,
    state: state(files, null),
    latestExecutionId: null,
    whiteboardImageRelpath: null,
    sinceTurn: Object.fromEntries(Object.keys(files).map((p) => [p, 1])),
  }
}

function filler(lines: number, prefix = 'int v'): string {
  return Array.from({ length: lines }, (_, i) => `        ${prefix}${i} = ${i};`).join('\n')
}

const CLASS_FILE = [
  'package demo;',
  'import java.util.*;',
  '',
  'public class Garage {',
  '    private final Map<String, Integer> spots = new HashMap<>();',
  '    public Garage(int size) {',
  '        if (size < 0) throw new IllegalArgumentException("size");',
  '    }',
  '    public synchronized String park(String type) {',
  '        int free = spots.size();',
  '        return type.toLowerCase();',
  '    }',
  '    static int helper(int a, int b) { return a + b; }',
  '}',
].join('\n')

describe('extractSignatures', () => {
  it('keeps class and method headers and drops bodies and control flow', () => {
    const out = extractSignatures(CLASS_FILE).split('\n')
    expect(out).toEqual([
      'public class Garage',
      'public Garage(int size)',
      'public synchronized String park(String type)',
      'static int helper(int a, int b)',
    ])
  })

  it('handles Python, Go and TypeScript declarations', () => {
    const py = extractSignatures('class A:\n    def go(self, x):\n        return x\n\nx = foo(1)\n')
    expect(py).toBe('class A:\ndef go(self, x):')
    const go = extractSignatures('func (s *Store) Put(k string) bool {\n    return true\n}\n')
    expect(go).toBe('func (s *Store) Put(k string) bool')
    const ts = extractSignatures(
      'export class Store {\n  async put(key: string): Promise<void> {\n    await this.save(key)\n  }\n}\n',
    )
    expect(ts).toContain('export class Store')
    expect(ts).toContain('async put(key: string): Promise<void>')
    expect(ts).not.toContain('await')
  })

  it('caps the number of lines and says how many were left out', () => {
    const many = Array.from({ length: 80 }, (_, i) => `void m${i}() {}`).join('\n')
    const out = extractSignatures(many).split('\n')
    expect(out).toHaveLength(61)
    expect(out.at(-1)).toBe('... 20 more declarations')
  })
})

describe('planFileViews', () => {
  const big = `public class Big {\n    void run() {\n${filler(SIGNATURE_MIN_LINES)}\n    }\n}`

  it('sends changed files in full and the open file in full', () => {
    const files = { 'A.java': java('class A {}'), 'B.java': java('class B {}') }
    const delta = computeWorkspaceDelta(state(files, 'A.java'), null)
    const plan = planFileViews(delta)
    expect(plan.get('A.java')?.view).toBe('full')
    expect(plan.get('B.java')?.view).toBe('full')
  })

  it('reduces an unchanged file that is not open to its signatures', () => {
    const files = { 'Big.java': java(big), 'A.java': java('class A {}') }
    const delta = computeWorkspaceDelta(state(files, 'A.java'), seen(files))
    const plan = planFileViews(delta)
    expect(plan.get('Big.java')).toEqual({
      view: 'signatures',
      signatures: 'public class Big\nvoid run()',
    })
    expect(plan.get('A.java')?.view).toBe('full')
  })

  it('keeps the open unchanged file in full unless it is long, then marks it', () => {
    const files = { 'Big.java': java(big) }
    const delta = computeWorkspaceDelta(state(files, 'Big.java'), seen(files))
    expect(planFileViews(delta).get('Big.java')?.view).toBe('full')
  })

  it('over budget: unchanged files shrink first, then changed files that are not open', () => {
    const before = {
      'Open.java': java('class Open {}'),
      'Other.java': java(`class Other {\n${filler(10)}\n}`),
      'Seen.java': java(`class Seen {\n${filler(10)}\n}`),
    }
    const now = {
      ...before,
      'Open.java': java(`class Open {\n${filler(10, 'int o')}\n}`),
      'Other.java': java(`class Other {\n${filler(10, 'int p')}\n}`),
    }
    const delta = computeWorkspaceDelta(state(now, 'Open.java'), seen(before))
    const generous = planFileViews(delta, 100_000)
    expect([...generous.values()].map((p) => p.view)).toEqual(['full', 'full', 'full'])

    const tight = planFileViews(delta, 700)
    expect(tight.get('Seen.java')?.view).toBe('signatures')
    expect(tight.get('Other.java')?.view).toBe('diff_only')
    expect(tight.get('Open.java')?.view).toBe('full')
  })
})

describe('assembleTurnPrompt with several files', () => {
  it('lists a file tree and sends signatures for an unchanged file', () => {
    const big = `public class Big {\n    void run() {\n${filler(SIGNATURE_MIN_LINES)}\n    }\n}`
    const files = { 'Big.java': java(big), 'Main.java': java('class Main {\n}') }
    const promptInput: TurnPromptInput = {
      turnIndex: 4,
      phase: {
        id: 'code',
        label: 'Code',
        startFraction: 0,
        endFraction: 1,
        interviewerDirective: '-',
      },
      elapsedMs: 0,
      remainingMs: 60_000,
      constraints: [],
      workspace: state(files, 'Main.java'),
      previous: seen(files),
      trigger: { kind: 'candidate', inputMode: 'text', text: 'hi' },
      twistDirective: null,
      timeNudge: null,
    }
    const prompt = assembleTurnPrompt(promptInput)
    expect(prompt).toContain('<file_tree>')
    expect(prompt).toContain('Big.java [UNCHANGED] 44 lines')
    expect(prompt).toContain('Main.java [UNCHANGED] 2 lines (open in editor)')
    expect(prompt).toContain('view="signatures"')
    expect(prompt).toContain('<signatures>\npublic class Big\nvoid run()')
    expect(prompt).not.toContain('int v5')
    expect(prompt).toContain('1 | class Main {')
  })

  it('escapes candidate-controlled file names in the tree', () => {
    const files = { 'a<b>.java': java('x'), 'c.java': java('y') }
    const prompt = assembleTurnPrompt({
      turnIndex: 1,
      phase: {
        id: 'code',
        label: 'Code',
        startFraction: 0,
        endFraction: 1,
        interviewerDirective: '-',
      },
      elapsedMs: 0,
      remainingMs: 1,
      constraints: [],
      workspace: state(files, 'c.java'),
      previous: null,
      trigger: { kind: 'session_start' },
      twistDirective: null,
      timeNudge: null,
    })
    expect(prompt).not.toContain('a<b>')
    expect(prompt).toContain('a&lt;b>.java [ADDED]')
  })
})
