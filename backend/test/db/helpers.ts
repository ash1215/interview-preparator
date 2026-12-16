import type { InterviewRow } from '../../src/db/schema'
import { openDatabase, type DatabaseHandle } from '../../src/db/client'
import {
  createRepositories,
  type CreateInterviewInput,
  type Repositories,
} from '../../src/db/repositories'

export interface TestDb {
  handle: DatabaseHandle
  repos: Repositories
  /** Moves the fake clock; repositories read it for `createdAt`. */
  setNow(ms: number): void
}

/** Fresh in-memory database with deterministic ids (`id-1`, `id-2`, ...) and a settable clock. */
export function createTestDb(): TestDb {
  const handle = openDatabase({ file: ':memory:' })
  let clock = 1_000
  let counter = 0
  const repos = createRepositories({
    db: handle.db,
    now: () => clock,
    newId: () => `id-${++counter}`,
  })
  return { handle, repos, setNow: (ms) => (clock = ms) }
}

export function interviewInput(
  overrides: Partial<CreateInterviewInput> = {},
): CreateInterviewInput {
  return {
    roundType: 'dsa',
    status: 'active',
    config: {
      difficulty: 'medium',
      topics: ['surprise_me'],
      language: 'python',
      executionMode: 'runnable_with_tests',
      problemSource: 'curated_bank',
      questionStructure: 'single_with_followups',
      interviewerStyle: 'faang_neutral',
      hintPolicy: 'on_request_only',
      durationMinutes: 45,
    },
    aiProviderId: 'claude-cli',
    providerSessionId: 'session-uuid',
    voiceConfig: {
      enabled: false,
      mode: 'ptt',
      vadSilenceMs: 1350,
      ttsEnabled: true,
      voiceId: 'af_heart',
      speed: 1,
    },
    currentPhase: 'clarify',
    ...overrides,
  }
}

export function seedInterview(
  t: TestDb,
  overrides: Partial<CreateInterviewInput> = {},
): InterviewRow {
  return t.repos.interviews.create(interviewInput(overrides))
}
