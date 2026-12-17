import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { HldRoundConfigSchema } from '@ip/shared'
import { DEFAULT_HLD_PROBLEMS_DIR } from '../../config/default'
import type { ProblemRow } from '../../src/db/schema'
import { createLogger } from '../../src/logger'
import {
  HLD_CATEGORIES,
  loadHldProblemBank,
  pickHldProblem,
  seedHldProblemBank,
} from '../../src/rounds/hldProblemBank'
import { createTestDb } from '../db/helpers'

let tmp: string
beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), 'ip-hld-'))
})
afterEach(() => {
  rmSync(tmp, { recursive: true, force: true })
})

describe('the bundled system design prompts', () => {
  const bank = loadHldProblemBank(DEFAULT_HLD_PROBLEMS_DIR)

  it('load without an issue, eight or more, with distinct ids and slugs', () => {
    expect(bank.issues).toEqual([])
    expect(bank.problems.length).toBeGreaterThanOrEqual(8)
    expect(new Set(bank.problems.map((p) => p.id)).size).toBe(bank.problems.length)
    expect(new Set(bank.problems.map((p) => p.slug)).size).toBe(bank.problems.length)
  })

  it('cover every domain category and a spread of difficulties', () => {
    for (const category of HLD_CATEGORIES) {
      expect(
        bank.problems.some((p) => p.topics[0] === category),
        category,
      ).toBe(true)
    }
    for (const level of ['easy', 'medium', 'hard']) {
      expect(bank.problems.some((p) => p.difficulty === level)).toBe(true)
    }
  })

  it('carry a guide that stays private and a statement that does not give the numbers away', () => {
    for (const p of bank.problems) {
      expect(p.interviewerGuideMd.length, p.slug).toBeGreaterThan(600)
      expect(p.interviewerGuideMd, p.slug).toContain('Numbers to give when asked')
      expect(p.promptMarkdown, p.slug).not.toContain(p.interviewerGuideMd)
      expect(p.promptMarkdown, p.slug).not.toMatch(/Numbers to give|Hint ladder/)
      expect(p.starterFiles, p.slug).toEqual({})
    }
  })
})

describe('loadHldProblemBank', () => {
  const copyOne = (slug: string): string => {
    cpSync(path.join(DEFAULT_HLD_PROBLEMS_DIR, slug), path.join(tmp, slug), { recursive: true })
    return path.join(tmp, slug)
  }

  it('reports a folder that does not exist', () => {
    const bank = loadHldProblemBank(path.join(tmp, 'nope'))
    expect(bank.problems).toEqual([])
    expect(bank.issues[0]).toMatch(/does not exist/)
  })

  it('skips a broken problem and keeps the others', () => {
    copyOne('url-shortener')
    rmSync(path.join(copyOne('news-feed'), 'guide.md'))
    const bank = loadHldProblemBank(tmp)
    expect(bank.problems.map((p) => p.slug)).toEqual(['url-shortener'])
    expect(bank.issues).toEqual(['news-feed: guide.md is missing'])
  })

  it('names the field of an invalid description', () => {
    const file = path.join(copyOne('url-shortener'), 'problem.json')
    const json = JSON.parse(readFileSync(file, 'utf8')) as { category: string }
    json.category = 'surprise_me'
    writeFileSync(file, JSON.stringify(json))
    expect(loadHldProblemBank(tmp).issues[0]).toMatch(/problem\.json: category/)
  })

  it('rejects a slug that differs from the folder, and a repeated id', () => {
    const dir = copyOne('url-shortener')
    cpSync(dir, path.join(tmp, 'url-copy'), { recursive: true })
    expect(loadHldProblemBank(tmp).issues.join('\n')).toMatch(
      /url-copy: the folder is "url-copy" but the slug is/,
    )
  })

  it('rejects an empty statement', () => {
    writeFileSync(path.join(copyOne('url-shortener'), 'prompt.md'), '  \n')
    expect(loadHldProblemBank(tmp).issues).toEqual(['url-shortener: prompt.md is empty'])
  })

  it('ignores files that are not folders', () => {
    writeFileSync(path.join(tmp, 'README.md'), 'hello')
    mkdirSync(path.join(tmp, 'empty'))
    expect(loadHldProblemBank(tmp).issues).toEqual(['empty: problem.json is missing'])
  })
})

describe('seedHldProblemBank', () => {
  it('writes every prompt to the database and can run again', () => {
    const db = createTestDb()
    try {
      const log = createLogger('silent')
      const count = seedHldProblemBank(db.repos, DEFAULT_HLD_PROBLEMS_DIR, log)
      expect(count).toBeGreaterThanOrEqual(8)
      expect(seedHldProblemBank(db.repos, DEFAULT_HLD_PROBLEMS_DIR, log)).toBe(count)
      expect(db.repos.problems.list({ roundType: 'hld' })).toHaveLength(count)
      expect(db.repos.problems.getById('hld-url-shortener')).toMatchObject({
        roundType: 'hld',
        title: 'Design a URL shortener',
      })
    } finally {
      db.handle.close()
    }
  })
})

describe('pickHldProblem', () => {
  const rows = loadHldProblemBank(DEFAULT_HLD_PROBLEMS_DIR).problems.map(
    (p) => ({ ...p, createdAt: '' }) as unknown as ProblemRow,
  )
  const config = (domainCategory: string, targetLevel: string) =>
    HldRoundConfigSchema.parse({ domainCategory, targetLevel })

  it('picks from the requested domain', () => {
    for (let i = 0; i < 12; i += 1) {
      const picked = pickHldProblem(rows, config('storage_infra', 'l5_senior'), () => i / 12)
      expect(picked?.topics[0]).toBe('storage_infra')
    }
  })

  it('suits the difficulty to the target level when the domain allows it', () => {
    for (let i = 0; i < 12; i += 1) {
      expect(
        pickHldProblem(rows, config('surprise_me', 'l3_junior'), () => i / 12)?.difficulty,
      ).toBe('easy')
      expect(
        pickHldProblem(rows, config('surprise_me', 'l6_staff'), () => i / 12)?.difficulty,
      ).toBe('hard')
    }
  })

  it('keeps the domain over the difficulty when no prompt fits both', () => {
    const picked = pickHldProblem(rows, config('fintech_transactional', 'l3_junior'), () => 0)
    expect(picked?.topics[0]).toBe('fintech_transactional')
  })

  it('is decided by the random value, and returns null for an empty bank', () => {
    const first = pickHldProblem(rows, config('surprise_me', 'l4_mid'), () => 0)
    const last = pickHldProblem(rows, config('surprise_me', 'l4_mid'), () => 0.999)
    expect(first?.id).not.toBe(last?.id)
    expect(pickHldProblem([], config('surprise_me', 'l4_mid'))).toBeNull()
  })
})
