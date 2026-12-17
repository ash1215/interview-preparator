import { existsSync, mkdtempSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { INTERVIEW_ID_PATTERN, createInterviewFs } from '../../src/storage/interviewFs'

const ID = '3f2a9c1e-7b4d-4e8a-9c2f-1a2b3c4d5e6f'
let dataDir: string

beforeEach(() => {
  dataDir = mkdtempSync(path.join(tmpdir(), 'ip-fs-'))
})
afterEach(() => {
  rmSync(dataDir, { recursive: true, force: true })
})

describe('createInterviewFs', () => {
  it('creates the DESIGN §2.2 layout with private permissions', () => {
    const fs = createInterviewFs(dataDir)
    const p = fs.ensure(ID)
    expect(p.root).toBe(path.join(dataDir, 'interviews', ID))
    for (const dir of [
      p.root,
      p.contextDir,
      p.workspaceDir,
      path.join(p.root, '.cursor', 'rules'),
    ]) {
      expect(statSync(dir).isDirectory()).toBe(true)
    }
    expect(statSync(p.root).mode & 0o777).toBe(0o700)
  })

  it('is idempotent', () => {
    const fs = createInterviewFs(dataDir)
    fs.ensure(ID)
    writeFileSync(path.join(fs.paths(ID).workspaceDir, 'solution.py'), 'x')
    expect(() => fs.ensure(ID)).not.toThrow()
    expect(existsSync(path.join(fs.paths(ID).workspaceDir, 'solution.py'))).toBe(true)
  })

  it('removes an interview directory and tolerates a missing one', () => {
    const fs = createInterviewFs(dataDir)
    fs.ensure(ID)
    fs.remove(ID)
    expect(existsSync(fs.paths(ID).root)).toBe(false)
    expect(() => fs.remove(ID)).not.toThrow()
  })

  it.each([
    '../escape',
    '..',
    '3f2a9c1e',
    '3F2A9C1E-7B4D-4E8A-9C2F',
    `${ID}/../../x`,
    '',
    '/etc/passwd',
  ])('rejects the interview id %j', (bad) => {
    const fs = createInterviewFs(dataDir)
    expect(() => fs.paths(bad)).toThrow(/invalid interview id/)
    expect(() => fs.ensure(bad)).toThrow(/invalid interview id/)
    expect(() => fs.remove(bad)).toThrow(/invalid interview id/)
  })

  it('recognises canonical UUID ids', () => {
    expect(INTERVIEW_ID_PATTERN.test(ID)).toBe(true)
    expect(INTERVIEW_ID_PATTERN.test(ID.toUpperCase())).toBe(true)
    expect(INTERVIEW_ID_PATTERN.test(`${ID}\n`)).toBe(false)
  })
})

describe('resolveWorkspacePath', () => {
  const fs = () => createInterviewFs(dataDir)

  it('resolves nested relative paths inside the workspace', () => {
    const f = fs()
    f.ensure(ID)
    expect(f.resolveWorkspacePath(ID, 'src/models/Spot.java')).toBe(
      path.join(f.paths(ID).workspaceDir, 'src', 'models', 'Spot.java'),
    )
  })

  it.each([
    '../secret',
    'src/../../secret',
    '/etc/passwd',
    'a\0b',
    'C:/x',
    'src\\a.py',
    '',
    './a.py',
  ])('rejects %j before any filesystem access', (bad) => {
    const f = fs()
    f.ensure(ID)
    expect(() => f.resolveWorkspacePath(ID, bad)).toThrow()
  })

  it('never lets an id and a path combine to escape the data directory', () => {
    const f = fs()
    expect(() => f.resolveWorkspacePath('../../etc', 'a.py')).toThrow(/invalid interview id/)
  })
})
