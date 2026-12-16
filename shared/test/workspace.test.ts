import { describe, expect, it } from 'vitest'
import {
  FilesRecordSchema,
  MAX_FILE_BYTES,
  MAX_WORKSPACE_FILES,
  VirtualFileSchema,
  WorkspacePatchSchema,
  WorkspacePathSchema,
  emptyWorkspaceState,
  WorkspaceStateSchema,
} from '../src'

describe('WorkspacePathSchema', () => {
  it.each([
    'solution.py',
    'src/ParkingLot.java',
    'src/models/Spot.java',
    'tests/test_a-b.py',
    '.gitignore',
    'a.b.c/d_e',
  ])('accepts %s', (p) => {
    expect(WorkspacePathSchema.safeParse(p).success).toBe(true)
  })

  it.each([
    ['empty', ''],
    ['absolute', '/etc/passwd'],
    ['parent traversal', '../secret'],
    ['nested traversal', 'src/../../secret'],
    ['trailing parent', 'src/..'],
    ['dot segment', './a.py'],
    ['empty segment', 'src//a.py'],
    ['trailing slash', 'src/'],
    ['backslash', 'src\\a.py'],
    ['windows drive', 'C:/a.py'],
    ['null byte', 'a\0.py'],
    ['url-encoded dot', '%2e%2e/a'],
    ['space', 'my file.py'],
    ['unicode', 'résumé.py'],
    ['prototype key', '__proto__'],
    ['nested prototype key', 'src/__proto__/x'],
    ['too long', 'a'.repeat(201)],
  ])('rejects %s', (_label, p) => {
    expect(WorkspacePathSchema.safeParse(p).success).toBe(false)
  })
})

describe('file limits', () => {
  it('accepts a file at the byte limit and rejects one byte over', () => {
    expect(
      VirtualFileSchema.safeParse({ language: 'python', content: 'a'.repeat(MAX_FILE_BYTES) })
        .success,
    ).toBe(true)
    expect(
      VirtualFileSchema.safeParse({ language: 'python', content: 'a'.repeat(MAX_FILE_BYTES + 1) })
        .success,
    ).toBe(false)
  })

  it('counts bytes, not UTF-16 units', () => {
    // 3 bytes per character: 90_000 chars = 270_000 bytes > 256 KB.
    expect(
      VirtualFileSchema.safeParse({ language: 'text', content: '€'.repeat(90_000) }).success,
    ).toBe(false)
  })

  it('rejects more than the maximum number of files', () => {
    const files = (n: number) =>
      Object.fromEntries(
        Array.from({ length: n }, (_, i) => [`f${i}.py`, { language: 'python', content: '' }]),
      )
    expect(FilesRecordSchema.safeParse(files(MAX_WORKSPACE_FILES)).success).toBe(true)
    expect(FilesRecordSchema.safeParse(files(MAX_WORKSPACE_FILES + 1)).success).toBe(false)
  })

  it('rejects a bad language id', () => {
    expect(VirtualFileSchema.safeParse({ language: 'Py thon', content: '' }).success).toBe(false)
  })
})

describe('WorkspacePatchSchema', () => {
  it('accepts an empty patch and a typical edit', () => {
    expect(WorkspacePatchSchema.safeParse({}).success).toBe(true)
    expect(
      WorkspacePatchSchema.safeParse({
        files: { 'solution.py': { language: 'python', content: 'x = 1' } },
        deletedFiles: ['old.py'],
        activeFilePath: 'solution.py',
        cursorLine: 3,
        notes: { requirements: '- 10M users' },
      }).success,
    ).toBe(true)
  })

  it('rejects traversal in deletedFiles and activeFilePath', () => {
    expect(WorkspacePatchSchema.safeParse({ deletedFiles: ['../x'] }).success).toBe(false)
    expect(WorkspacePatchSchema.safeParse({ activeFilePath: '/abs' }).success).toBe(false)
  })

  it('rejects a bad cursor line', () => {
    expect(WorkspacePatchSchema.safeParse({ cursorLine: 0 }).success).toBe(false)
  })
})

describe('emptyWorkspaceState', () => {
  it('satisfies WorkspaceStateSchema', () => {
    expect(WorkspaceStateSchema.safeParse(emptyWorkspaceState()).success).toBe(true)
  })
})
