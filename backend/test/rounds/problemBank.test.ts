import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { loadProblemBank, pickCuratedProblem, seedProblemBank } from '../../src/rounds/problemBank'
import type { ProblemRow } from '../../src/db/schema'
import { DEFAULT_PROBLEMS_DIR } from '../../config/default'
import { createLogger } from '../../src/logger'
import { createTestDb } from '../db/helpers'

const silent = createLogger('silent')
let tmp: string

beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), 'ip-bank-'))
})
afterEach(() => {
  rmSync(tmp, { recursive: true, force: true })
})

describe('the bundled problem bank', () => {
  const bank = loadProblemBank(DEFAULT_PROBLEMS_DIR)

  it('loads without a single issue', () => {
    expect(bank.issues).toEqual([])
    expect(bank.problems.length).toBeGreaterThanOrEqual(15)
    expect(bank.problems.length).toBeLessThanOrEqual(25)
  })

  it('has unique ids and slugs and a mix of difficulties', () => {
    const rows = bank.problems.map((p) => p.row)
    expect(new Set(rows.map((r) => r.id)).size).toBe(rows.length)
    expect(new Set(rows.map((r) => r.slug)).size).toBe(rows.length)
    for (const level of ['easy', 'medium', 'hard']) {
      expect(rows.some((r) => r.difficulty === level)).toBe(true)
    }
  })

  it('gives every problem samples, hidden cases, a reference and starters', () => {
    for (const { row, spec, reference } of bank.problems) {
      expect(spec.samples.length, row.slug).toBeGreaterThanOrEqual(1)
      expect(spec.hidden.length, row.slug).toBeGreaterThanOrEqual(4)
      expect(reference, row.slug).not.toBeNull()
      expect(Object.keys(row.starterFiles).length, row.slug).toBeGreaterThanOrEqual(6)
      expect(row.interviewerGuideMd?.length, row.slug).toBeGreaterThan(50)
    }
  })

  it('keeps the interviewer guide out of the statement', () => {
    for (const { row } of bank.problems) {
      expect(row.promptMarkdown, row.slug).not.toContain(row.interviewerGuideMd ?? '\u0000')
    }
  })
})

describe('loadProblemBank', () => {
  it('reports a folder that does not exist', () => {
    const bank = loadProblemBank(path.join(tmp, 'nope'))
    expect(bank.problems).toEqual([])
    expect(bank.issues[0]).toMatch(/does not exist/)
  })

  it('skips a broken problem and still loads the others', () => {
    cpSync(path.join(DEFAULT_PROBLEMS_DIR, 'two-sum'), path.join(tmp, 'two-sum'), {
      recursive: true,
    })
    mkdirSync(path.join(tmp, 'broken'))
    writeFileSync(path.join(tmp, 'broken', 'problem.json'), '{ not json')
    mkdirSync(path.join(tmp, 'incomplete'))
    writeFileSync(path.join(tmp, 'a-file.txt'), 'ignored')
    const bank = loadProblemBank(tmp)
    expect(bank.problems.map((p) => p.row.slug)).toEqual(['two-sum'])
    expect(bank.issues).toHaveLength(2)
    expect(bank.issues.join('\n')).toMatch(/broken: prompt\.md is missing|broken: .*missing/)
    expect(bank.issues.join('\n')).toMatch(/incomplete: problem\.json is missing/)
  })

  it('rejects a slug that does not match its folder', () => {
    cpSync(path.join(DEFAULT_PROBLEMS_DIR, 'two-sum'), path.join(tmp, 'renamed'), {
      recursive: true,
    })
    const bank = loadProblemBank(tmp)
    expect(bank.problems).toEqual([])
    expect(bank.issues[0]).toMatch(/renamed: the folder is "renamed" but the slug is "two-sum"/)
  })

  it('rejects a duplicate id', () => {
    for (const name of ['two-sum', 'zzz-copy']) {
      cpSync(path.join(DEFAULT_PROBLEMS_DIR, 'two-sum'), path.join(tmp, name), { recursive: true })
    }
    const copy = path.join(tmp, 'zzz-copy', 'problem.json')
    const original = path.join(tmp, 'two-sum', 'problem.json')
    writeFileSync(
      copy,
      JSON.stringify({ ...JSON.parse(readFileSync(original, 'utf8')), slug: 'zzz-copy' }),
    )
    const bank = loadProblemBank(tmp)
    expect(bank.problems).toHaveLength(1)
    expect(bank.issues[0]).toMatch(/zzz-copy: the id .* is also used by two-sum/)
  })
})

describe('seedProblemBank', () => {
  it('writes the bank once and again without duplicating it', () => {
    const { repos, handle } = createTestDb()
    try {
      const first = seedProblemBank(repos, DEFAULT_PROBLEMS_DIR, silent)
      const again = seedProblemBank(repos, DEFAULT_PROBLEMS_DIR, silent)
      expect(again).toBe(first)
      expect(repos.problems.list({ roundType: 'dsa' })).toHaveLength(first)
    } finally {
      handle.close()
    }
  })
})

function row(slug: string, difficulty: ProblemRow['difficulty'], topics: string[]): ProblemRow {
  return { id: slug, slug, difficulty, topics } as ProblemRow
}

describe('pickCuratedProblem', () => {
  const problems = [
    row('a', 'easy', ['arrays']),
    row('b', 'medium', ['arrays']),
    row('c', 'medium', ['graphs']),
    row('d', 'hard', ['dp']),
  ]
  const first = () => 0
  const last = () => 0.999

  it('prefers the difficulty and topic asked for', () => {
    const config = { difficulty: 'medium', topics: ['graphs'] } as const
    expect(pickCuratedProblem(problems, config, first)?.slug).toBe('c')
  })

  it('chooses among several matches with the random source', () => {
    const config = { difficulty: 'medium', topics: ['surprise_me'] } as const
    expect(pickCuratedProblem(problems, config, first)?.slug).toBe('b')
    expect(pickCuratedProblem(problems, config, last)?.slug).toBe('c')
  })

  it('treats adaptive as medium', () => {
    const config = { difficulty: 'adaptive', topics: ['surprise_me'] } as const
    expect(pickCuratedProblem(problems, config, first)?.difficulty).toBe('medium')
  })

  it('falls back to the topic, then the difficulty, then anything', () => {
    expect(
      pickCuratedProblem(problems, { difficulty: 'hard', topics: ['arrays'] }, first)?.slug,
    ).toBe('a')
    expect(
      pickCuratedProblem(problems, { difficulty: 'hard', topics: ['trees'] }, first)?.slug,
    ).toBe('d')
    expect(
      pickCuratedProblem(problems, { difficulty: 'easy', topics: ['trees'] }, first)?.slug,
    ).toBe('a')
    const onlyMedium = [row('m', 'medium', ['graphs'])]
    expect(
      pickCuratedProblem(onlyMedium, { difficulty: 'hard', topics: ['trees'] }, first)?.slug,
    ).toBe('m')
  })

  it('returns null for an empty bank', () => {
    expect(pickCuratedProblem([], { difficulty: 'easy', topics: ['arrays'] })).toBeNull()
  })
})
