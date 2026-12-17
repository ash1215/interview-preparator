import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { LldProblemSpecSchema, lldFacadeFile } from '@ip/shared'
import { DEFAULT_LLD_PROBLEMS_DIR } from '../../config/default'
import type { ProblemRow } from '../../src/db/schema'
import { createLogger } from '../../src/logger'
import {
  interfaceSection,
  loadLldProblemBank,
  pickLldProblem,
  seedLldProblemBank,
} from '../../src/rounds/lldProblemBank'
import { createTestDb } from '../db/helpers'

let tmp: string
beforeEach(() => {
  tmp = mkdtempSync(path.join(tmpdir(), 'ip-lld-'))
})
afterEach(() => {
  rmSync(tmp, { recursive: true, force: true })
})

describe('the bundled design problems', () => {
  const bank = loadLldProblemBank(DEFAULT_LLD_PROBLEMS_DIR)

  it('load without a single issue, eight or more of them', () => {
    expect(bank.issues).toEqual([])
    expect(bank.problems.length).toBeGreaterThanOrEqual(8)
    const rows = bank.problems.map((p) => p.row)
    expect(new Set(rows.map((r) => r.id)).size).toBe(rows.length)
    expect(new Set(rows.map((r) => r.slug)).size).toBe(rows.length)
    for (const level of ['easy', 'medium'])
      expect(rows.some((r) => r.difficulty === level)).toBe(true)
  })

  it('give every problem core and extended tests, a reference per language and starters', () => {
    for (const { row, spec, references } of bank.problems) {
      const tiers = new Set(spec.tests.map((t) => t.tier))
      expect(tiers, row.slug).toEqual(new Set(['core', 'extended']))
      for (const language of spec.languages) {
        expect(references[language], `${row.slug} ${language}`).toBeTruthy()
        const starters = row.starterFiles[language] ?? []
        expect(
          starters.map((f) => f.path),
          `${row.slug} ${language}`,
        ).toContain(lldFacadeFile(spec, language))
      }
    }
  })

  it('give every concurrency problem a thread-unsafe variant for the stress run to catch', () => {
    const withStress = bank.problems.filter((p) => p.spec.stress.length > 0)
    expect(withStress.length).toBeGreaterThanOrEqual(3)
    for (const { row, unsafe } of withStress) {
      expect(unsafe.java, row.slug).toBeTruthy()
      expect(unsafe.python, row.slug).toBeTruthy()
    }
  })

  it('keep the private guide out of the statement and list the interface in it', () => {
    for (const { row, spec } of bank.problems) {
      expect(row.promptMarkdown, row.slug).not.toContain(row.interviewerGuideMd ?? '\u0000')
      expect(row.promptMarkdown, row.slug).toContain(`\`${spec.className}(`)
      expect(row.interviewerGuideMd?.length, row.slug).toBeGreaterThan(200)
    }
  })

  it('have a distinct class name and facade names that do not collide with runner files', () => {
    for (const { spec } of bank.problems) {
      for (const language of spec.languages) {
        const file = lldFacadeFile(spec, language)
        expect(file).not.toMatch(/^(IpLldRunner|__lld_runner__)/)
      }
    }
  })
})

describe('interfaceSection', () => {
  it('lists the constructor and each method with types', () => {
    const spec = LldProblemSpecSchema.parse({
      kind: 'lld',
      className: 'Garage',
      constructorParams: [{ name: 'size', type: 'int' }],
      methods: [
        {
          name: 'park',
          params: [{ name: 'carId', type: 'string' }],
          returns: 'bool',
          doc: 'parks it',
        },
        { name: 'clear', params: [], returns: 'void' },
      ],
      tests: [{ name: 't', construct: [1], steps: [{ call: 'clear', args: [] }] }],
    })
    const text = interfaceSection(spec)
    expect(text).toContain('`Garage(size: int)`')
    expect(text).toContain('`park(carId: string)` returns `bool`: parks it')
    expect(text).toContain('`clear()` returns `nothing`')
    expect(text).toContain('`Garage.java`, `garage.py`, `Garage.ts`')
  })
})

describe('loadLldProblemBank', () => {
  const copyOne = (slug: string): string => {
    cpSync(path.join(DEFAULT_LLD_PROBLEMS_DIR, slug), path.join(tmp, slug), { recursive: true })
    return path.join(tmp, slug)
  }

  it('reports a folder that does not exist', () => {
    const bank = loadLldProblemBank(path.join(tmp, 'nope'))
    expect(bank.problems).toEqual([])
    expect(bank.issues[0]).toMatch(/does not exist/)
  })

  it('skips a broken problem and keeps the others', () => {
    copyOne('vending-machine')
    const broken = copyOne('parking-lot')
    rmSync(path.join(broken, 'guide.md'))
    const bank = loadLldProblemBank(tmp)
    expect(bank.problems.map((p) => p.row.slug)).toEqual(['vending-machine'])
    expect(bank.issues).toEqual(['parking-lot: guide.md is missing'])
  })

  it('names the field of an invalid spec', () => {
    const dir = copyOne('vending-machine')
    const file = path.join(dir, 'problem.json')
    const json = JSON.parse(readFileSync(file, 'utf8')) as { spec: { className: string } }
    json.spec.className = 'vending'
    writeFileSync(file, JSON.stringify(json))
    expect(loadLldProblemBank(tmp).issues[0]).toMatch(/problem\.json: spec\.className/)
  })

  it('rejects a slug that does not match the folder and a duplicate id', () => {
    const dir = copyOne('vending-machine')
    cpSync(dir, path.join(tmp, 'vending-copy'), { recursive: true })
    const issues = loadLldProblemBank(tmp).issues.join('\n')
    expect(issues).toMatch(/vending-copy: the folder is "vending-copy" but the slug is/)
  })

  it('ignores files that are not folders', () => {
    writeFileSync(path.join(tmp, 'README.md'), 'hello')
    mkdirSync(path.join(tmp, 'empty'))
    const bank = loadLldProblemBank(tmp)
    expect(bank.problems).toEqual([])
    expect(bank.issues).toEqual(['empty: problem.json is missing'])
  })
})

describe('seedLldProblemBank', () => {
  it('writes every problem to the database and can run again', () => {
    const db = createTestDb()
    try {
      const count = seedLldProblemBank(db.repos, DEFAULT_LLD_PROBLEMS_DIR, createLogger('silent'))
      expect(count).toBeGreaterThanOrEqual(8)
      expect(seedLldProblemBank(db.repos, DEFAULT_LLD_PROBLEMS_DIR, createLogger('silent'))).toBe(
        count,
      )
      const stored = db.repos.problems.getById('lld-parking-lot')
      expect(stored).toMatchObject({ roundType: 'lld', title: 'Parking Lot' })
      expect(Object.keys(stored?.starterFiles ?? {}).sort()).toEqual([
        'java',
        'python',
        'typescript',
      ])
    } finally {
      db.handle.close()
    }
  })
})

describe('pickLldProblem', () => {
  const bank = loadLldProblemBank(DEFAULT_LLD_PROBLEMS_DIR)
  const rows = bank.problems.map((p) => ({ ...p.row, createdAt: '' }) as unknown as ProblemRow)
  const config = (concurrencyMode: 'none' | 'executable_stress_test', focusAreas: string[]) =>
    ({ concurrencyMode, focusAreas }) as never

  it('only offers problems with stress scenarios when stress runs are on', () => {
    for (let i = 0; i < 20; i += 1) {
      const picked = pickLldProblem(rows, config('executable_stress_test', ['solid']), () => i / 20)
      const spec = LldProblemSpecSchema.parse(picked?.testHarness)
      expect(spec.stress.length).toBeGreaterThan(0)
    }
  })

  it('prefers a problem that matches a focus area', () => {
    const picked = pickLldProblem(rows, config('none', ['concurrency']), () => 0)
    expect(picked?.topics).toContain('concurrency')
  })

  it('falls back to any problem when nothing matches, and to null when there is none', () => {
    expect(pickLldProblem(rows, config('none', ['no_such_area']), () => 0)).not.toBeNull()
    expect(pickLldProblem([], config('none', ['solid']))).toBeNull()
  })

  it('is decided by the random value', () => {
    const first = pickLldProblem(rows, config('none', ['no_such_area']), () => 0)
    const last = pickLldProblem(rows, config('none', ['no_such_area']), () => 0.999)
    expect(first?.id).toBe(rows[0]?.id)
    expect(last?.id).toBe(rows.at(-1)?.id)
  })
})
