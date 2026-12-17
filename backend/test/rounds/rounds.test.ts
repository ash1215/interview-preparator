import { describe, expect, it } from 'vitest'
import { ROUND_TYPES, parseRoundConfig } from '@ip/shared'
import {
  TWIST_START_FRACTION,
  assertValidPhases,
  elapsedFraction,
  remainingNudge,
  resolvePhase,
  turnTimeNudge,
} from '../../src/rounds/phases'
import { bindRound, initialPhaseId, listRoundBlueprints } from '../../src/rounds/registry'
import type { ProblemRow } from '../../src/db/schema'

const MIN = 60_000

function problem(overrides: Partial<ProblemRow> = {}): ProblemRow {
  return {
    id: 'p1',
    roundType: 'dsa',
    slug: 'two-sum',
    title: 'Two Sum',
    difficulty: 'easy',
    topics: ['arrays'],
    promptMarkdown: 'Find two numbers that add up to a target.',
    starterFiles: {
      python: [{ path: 'solution.py', language: 'python', content: 'def solve():\n    pass\n' }],
    },
    testHarness: null,
    interviewerGuideMd: 'Expected: hash map, O(n).',
    ...overrides,
  }
}

describe('phases', () => {
  it.each(ROUND_TYPES)('%s has contiguous phases covering the whole round', (roundType) => {
    const round = bindRound(roundType, {})
    expect(() => assertValidPhases(round.phases)).not.toThrow()
    expect(round.phases[0]?.id).toBe(initialPhaseId(roundType, {}))
  })

  it('HLD drops the estimation phase when estimation is skipped, and stays contiguous', () => {
    const withEstimation = bindRound('hld', {}).phases.map((p) => p.id)
    const skipped = bindRound('hld', { boeEstimationDepth: 'skip' }).phases.map((p) => p.id)
    expect(withEstimation).toContain('estimation')
    expect(skipped).not.toContain('estimation')
    expect(() =>
      assertValidPhases(bindRound('hld', { boeEstimationDepth: 'skip' }).phases),
    ).not.toThrow()
  })

  it('rejects phases with a gap, an overlap, or a wrong start or end', () => {
    const phase = (id: string, s: number, e: number) => ({
      id,
      label: id,
      startFraction: s,
      endFraction: e,
      interviewerDirective: '',
    })
    expect(() => assertValidPhases([phase('a', 0, 0.4), phase('b', 0.5, 1)])).toThrow(
      /does not meet/,
    )
    expect(() => assertValidPhases([phase('a', 0.1, 1)])).toThrow(/start at 0/)
    expect(() => assertValidPhases([phase('a', 0, 0.9)])).toThrow(/end at 1/)
    expect(() => assertValidPhases([phase('a', 0, 0.5), phase('a', 0.5, 1)])).toThrow(/duplicate/)
    expect(() => assertValidPhases([])).toThrow()
  })

  it('resolves the phase at each boundary, and overtime stays in the last phase', () => {
    const { phases } = bindRound('dsa', {})
    expect(resolvePhase(phases, 0).id).toBe('clarify')
    expect(resolvePhase(phases, 0.0999).id).toBe('clarify')
    expect(resolvePhase(phases, 0.1).id).toBe('approach')
    expect(resolvePhase(phases, 0.69).id).toBe('code')
    expect(resolvePhase(phases, 0.7).id).toBe('dry_run')
    expect(resolvePhase(phases, 1).id).toBe('followup')
    expect(resolvePhase(phases, 7).id).toBe('followup')
  })

  it('clamps the elapsed fraction', () => {
    expect(elapsedFraction(-5, 100)).toBe(0)
    expect(elapsedFraction(50, 100)).toBe(0.5)
    expect(elapsedFraction(500, 100)).toBe(1)
    expect(elapsedFraction(10, 0)).toBe(1)
  })
})

describe('time nudges', () => {
  it('fires once when a remaining-time mark is crossed, and not again', () => {
    const d = 45 * MIN
    expect(remainingNudge(11 * MIN, 9 * MIN, d)).toBe('10 minutes remaining')
    expect(remainingNudge(9 * MIN, 8 * MIN, d)).toBeNull()
    expect(remainingNudge(6 * MIN, 4 * MIN, d)).toBe('5 minutes remaining')
    expect(remainingNudge(2 * MIN, 30_000, d)).toBe('1 minute remaining')
    expect(remainingNudge(5_000, 0, d)).toBe('Time is up')
  })

  it('reports the tightest mark when one reading crosses several', () => {
    expect(remainingNudge(12 * MIN, 4 * MIN, 45 * MIN)).toBe('5 minutes remaining')
  })

  it('skips marks that a short round never had to cross', () => {
    expect(remainingNudge(5 * MIN, 4 * MIN, 5 * MIN)).toBeNull()
  })

  it('describes the clock in the turn prompt only when time is short', () => {
    expect(turnTimeNudge(30 * MIN, 45 * MIN)).toBeNull()
    expect(turnTimeNudge(9 * MIN, 45 * MIN)).toMatch(/Under 10 minutes/)
    expect(turnTimeNudge(3 * MIN + 1, 45 * MIN)).toMatch(/4 minute/)
    expect(turnTimeNudge(0, 45 * MIN)).toMatch(/Time is up/)
  })
})

describe('registry', () => {
  it('lists every round with its first phase', () => {
    const list = listRoundBlueprints()
    expect(list.map((b) => b.roundType)).toEqual([...ROUND_TYPES])
    expect(list.find((b) => b.roundType === 'dsa')?.initialPhase).toBe('clarify')
    expect(list.find((b) => b.roundType === 'hld')?.initialPhase).toBe('requirements')
  })

  it('applies the defaults of a config that predates a new field', () => {
    const round = bindRound('dsa', { language: 'go' })
    expect(round.durationMs).toBe(45 * MIN)
    expect(round.constraints).toContainEqual(['language', 'go'])
  })

  it('refuses an invalid stored config instead of running with it', () => {
    expect(() => bindRound('dsa', { durationMinutes: 7 })).toThrow()
  })

  it('exposes constraints for every round', () => {
    for (const roundType of ROUND_TYPES) {
      const keys = bindRound(roundType, {}).constraints.map(([k]) => k)
      expect(keys[0]).toBe('mode')
    }
  })
})

describe('initial workspaces', () => {
  it('DSA uses the problem starters for the configured language', () => {
    const ws = bindRound('dsa', { language: 'python' }).buildInitialWorkspace(problem())
    expect(Object.keys(ws.files)).toEqual(['solution.py'])
    expect(ws.activeFilePath).toBe('solution.py')
    expect(ws.revision).toBe(0)
  })

  it('DSA falls back to one blank file when there is no problem or no starter', () => {
    const none = bindRound('dsa', { language: 'java' }).buildInitialWorkspace(null)
    expect(none.files['Solution.java']).toEqual({ language: 'java', content: '' })
    const other = bindRound('dsa', { language: 'go' }).buildInitialWorkspace(problem())
    expect(Object.keys(other.files)).toEqual(['main.go'])
  })

  it('skips a starter file with an unsafe path', () => {
    const bad = problem({
      starterFiles: {
        python: [
          { path: '../evil.py', language: 'python', content: 'x' },
          { path: 'ok.py', language: 'python', content: 'y' },
        ],
      },
    })
    const ws = bindRound('dsa', { language: 'python' }).buildInitialWorkspace(bad)
    expect(Object.keys(ws.files)).toEqual(['ok.py'])
  })

  it('HLD starts with empty note tabs and no files', () => {
    const ws = bindRound('hld', {}).buildInitialWorkspace(null)
    expect(ws.files).toEqual({})
    expect(Object.keys(ws.notes).sort()).toEqual([
      'api',
      'data-model',
      'estimation',
      'requirements',
    ])
  })
})

describe('twist', () => {
  it('LLD with the flag on and DSA with follow-ups have a twist', () => {
    const lld = bindRound('lld', parseRoundConfig('lld', { extensibilityTwist: true }))
    expect(lld.twistDirective(null)).toMatch(/ONE new requirement/)
    expect(bindRound('lld', { extensibilityTwist: false }).twistDirective(null)).toBeNull()
    expect(bindRound('dsa', {}).twistDirective(null)).toMatch(/ONE follow-up/)
    expect(bindRound('dsa', { questionStructure: 'two_questions' }).twistDirective(null)).toBeNull()
    expect(bindRound('hld', {}).twistDirective(null)).toBeNull()
  })

  it('starts at the documented fraction', () => {
    expect(TWIST_START_FRACTION).toBe(0.62)
  })
})

describe('DSA execution guidance', () => {
  const prompt = (
    executionMode: 'runnable_with_tests' | 'runnable_custom_only' | 'dry_run_no_exec',
  ) => bindRound('dsa', { executionMode }).buildSystemPrompt({ problem: null, voiceActive: false })

  it('keeps hidden tests hidden and ties replies to the real output', () => {
    const text = prompt('runnable_with_tests')
    expect(text).toMatch(/Hidden tests show pass or fail only/)
    expect(text).toMatch(/Never reveal/)
    expect(text).toMatch(/line numbers/)
  })

  it('differs for the other execution modes', () => {
    expect(prompt('runnable_custom_only')).toMatch(/no test suite/)
    expect(prompt('dry_run_no_exec')).toMatch(/cannot be executed/)
  })
})

describe('evaluation rubrics', () => {
  const ids = (roundType: 'dsa' | 'lld' | 'hld', config: unknown = {}) =>
    bindRound(roundType, parseRoundConfig(roundType, config))
      .evaluationRubric(null)
      .dimensions.map((d) => d.id)

  it('gives every round dimensions with unique ids, labels and guidance', () => {
    for (const type of ROUND_TYPES) {
      const rubric = bindRound(type, parseRoundConfig(type, {})).evaluationRubric(null)
      expect(rubric.dimensions.length).toBeGreaterThanOrEqual(5)
      expect(new Set(rubric.dimensions.map((d) => d.id)).size).toBe(rubric.dimensions.length)
      for (const d of rubric.dimensions) {
        expect(d.id).toMatch(/^[a-z0-9_]{1,60}$/) // fits the scorecard schema
        expect(d.label).not.toBe('')
        expect(d.guidance).not.toBe('')
      }
      expect(rubric.referenceSolution).not.toBe('')
    }
  })

  it('scores DSA on the five dimensions of the PRD', () => {
    expect(ids('dsa')).toEqual([
      'problem_clarification',
      'algorithmic_optimality',
      'coding_fluency',
      'dry_run_verification',
      'communication',
    ])
  })

  it('scores concurrency in LLD only when the round covers it', () => {
    expect(ids('lld', { concurrencyMode: 'none' })).not.toContain('concurrency')
    expect(ids('lld', { concurrencyMode: 'conceptual_discussion' })).toContain('concurrency')
  })

  it('tells the evaluator the target level when the round has one', () => {
    expect(bindRound('hld', parseRoundConfig('hld', { targetLevel: 'l6_staff' })).targetLevel).toBe(
      'l6_staff',
    )
    expect(bindRound('dsa', parseRoundConfig('dsa', {})).targetLevel).toBeNull()
  })
})
