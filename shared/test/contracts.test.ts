import { describe, expect, it } from 'vitest'
import {
  EndInterviewRequestSchema,
  ListInterviewsQuerySchema,
  CreateInterviewRequestSchema,
  DsaRoundConfigSchema,
  HldRoundConfigSchema,
  InterviewScorecardSchema,
  LldRoundConfigSchema,
  interviewScorecardJsonSchema,
  parseRoundConfig,
} from '../src'

describe('round config defaults (PRD §3)', () => {
  it('DSA', () => {
    expect(DsaRoundConfigSchema.parse({})).toEqual({
      difficulty: 'medium',
      topics: ['surprise_me'],
      language: 'python',
      executionMode: 'runnable_with_tests',
      problemSource: 'curated_bank',
      questionStructure: 'single_with_followups',
      interviewerStyle: 'faang_neutral',
      hintPolicy: 'on_request_only',
      durationMinutes: 45,
    })
  })

  it('LLD', () => {
    expect(LldRoundConfigSchema.parse({})).toEqual({
      codeExpectation: 'skeleton_and_core',
      concurrencyMode: 'conceptual_discussion',
      umlExpectation: 'optional',
      extensibilityTwist: true,
      focusAreas: ['solid', 'design_patterns'],
      language: 'java',
      durationMinutes: 60,
    })
  })

  it('HLD', () => {
    expect(HldRoundConfigSchema.parse({})).toEqual({
      targetLevel: 'l5_senior',
      domainCategory: 'surprise_me',
      boeEstimationDepth: 'light_sanity_check',
      deepDiveAreas: ['partitioning', 'caching', 'fault_tolerance_dr'],
      interviewerLedVsCandidateLed: 'candidate_led',
      durationMinutes: 45,
    })
  })

  it('rejects invalid values, duplicates and empty multi-selects', () => {
    expect(DsaRoundConfigSchema.safeParse({ difficulty: 'impossible' }).success).toBe(false)
    expect(DsaRoundConfigSchema.safeParse({ durationMinutes: 50 }).success).toBe(false)
    expect(DsaRoundConfigSchema.safeParse({ topics: [] }).success).toBe(false)
    expect(DsaRoundConfigSchema.safeParse({ topics: ['dp', 'dp'] }).success).toBe(false)
    expect(LldRoundConfigSchema.safeParse({ language: 'cobol' }).success).toBe(false)
    expect(HldRoundConfigSchema.safeParse({ durationMinutes: 90 }).success).toBe(false)
  })

  it('parseRoundConfig treats undefined as all defaults', () => {
    expect(parseRoundConfig('hld', undefined).durationMinutes).toBe(45)
    expect(parseRoundConfig('dsa', { language: 'go' }).language).toBe('go')
  })
})

describe('CreateInterviewRequestSchema', () => {
  it('fills every default when only roundType is given', () => {
    const req = CreateInterviewRequestSchema.parse({ roundType: 'dsa' })
    expect(req.config).toMatchObject({ difficulty: 'medium', language: 'python' })
    expect(req.aiProviderId).toBe('claude-cli')
    expect(req.voice).toMatchObject({
      enabled: false,
      mode: 'ptt',
      vadSilenceMs: 1350,
      voiceId: 'af_heart',
    })
  })

  it('validates config against the round type', () => {
    const ok = CreateInterviewRequestSchema.safeParse({
      roundType: 'lld',
      config: { language: 'rust' },
    })
    expect(ok.success).toBe(true)
    // Keys from another round are stripped rather than leaking into the config.
    const stripped = CreateInterviewRequestSchema.safeParse({
      roundType: 'hld',
      config: { language: 'rust' },
    })
    expect(stripped.success).toBe(true)
    if (stripped.success) expect(stripped.data.config).not.toHaveProperty('language')
    expect(CreateInterviewRequestSchema.safeParse({ roundType: 'hr' }).success).toBe(false)
    expect(
      CreateInterviewRequestSchema.safeParse({ roundType: 'dsa', config: { difficulty: 'nope' } })
        .success,
    ).toBe(false)
  })

  it('rejects malformed provider ids and oversized custom prompts', () => {
    expect(
      CreateInterviewRequestSchema.safeParse({ roundType: 'dsa', aiProviderId: 'Bad Id!' }).success,
    ).toBe(false)
    expect(
      CreateInterviewRequestSchema.safeParse({ roundType: 'dsa', customPrompt: 'x'.repeat(20_001) })
        .success,
    ).toBe(false)
  })
})

const validScorecard = {
  hireSignal: 'lean_hire',
  overallScore: 72,
  executiveSummary: 'Solid approach, a few bugs.',
  dimensions: [
    {
      id: 'algorithmic_optimality',
      label: 'Algorithmic Optimality',
      score: 4,
      rationale: 'Reached O(n) after a hint.',
      evidence: [{ quote: 'use a hash map', turnIndex: 4 }],
    },
  ],
  strengths: ['Clear communication'],
  improvements: [{ title: 'Edge cases', detail: 'Empty input was missed.' }],
  timeline: [{ turnIndex: 4, label: 'Found optimal approach', sentiment: 'positive' }],
  referenceSolutionMarkdown: '```py\npass\n```',
}

describe('scorecard', () => {
  it('accepts a valid scorecard', () => {
    expect(InterviewScorecardSchema.safeParse(validScorecard).success).toBe(true)
  })

  it('rejects out-of-range scores and unknown hire signals', () => {
    expect(
      InterviewScorecardSchema.safeParse({ ...validScorecard, overallScore: 101 }).success,
    ).toBe(false)
    expect(
      InterviewScorecardSchema.safeParse({ ...validScorecard, hireSignal: 'maybe' }).success,
    ).toBe(false)
    const dim = { ...validScorecard.dimensions[0], score: 6 }
    expect(
      InterviewScorecardSchema.safeParse({ ...validScorecard, dimensions: [dim] }).success,
    ).toBe(false)
  })

  it('exports a JSON Schema usable with --json-schema', () => {
    const schema = interviewScorecardJsonSchema()
    expect(schema).not.toHaveProperty('$schema')
    expect(schema.type).toBe('object')
    expect(schema.required).toEqual(
      expect.arrayContaining(['hireSignal', 'overallScore', 'dimensions']),
    )
    const props = schema.properties as Record<string, { enum?: string[] }>
    expect(props.hireSignal?.enum).toContain('strong_hire')
    // Must round-trip through JSON for the CLI argument.
    expect(() => JSON.parse(JSON.stringify(schema))).not.toThrow()
  })
})

describe('history and end requests', () => {
  it('reads the history filters from a query string', () => {
    expect(
      ListInterviewsQuerySchema.parse({ hireSignal: 'lean_hire', from: '100', to: '200' }),
    ).toMatchObject({ hireSignal: 'lean_hire', from: 100, to: 200, limit: 50 })
    expect(ListInterviewsQuerySchema.safeParse({ hireSignal: 'maybe' }).success).toBe(false)
    expect(ListInterviewsQuerySchema.safeParse({ from: '-1' }).success).toBe(false)
  })

  it('accepts an end request with or without the last edits, and rejects an unsafe path', () => {
    expect(EndInterviewRequestSchema.parse({})).toEqual({})
    expect(
      EndInterviewRequestSchema.safeParse({
        patch: { files: { 'a.py': { language: 'python', content: 'x' } } },
      }).success,
    ).toBe(true)
    expect(
      EndInterviewRequestSchema.safeParse({
        patch: { files: { '../a.py': { language: 'python', content: 'x' } } },
      }).success,
    ).toBe(false)
  })
})
