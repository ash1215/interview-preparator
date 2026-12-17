import { describe, expect, it } from 'vitest'
import { MAX_NOTES_TABS, MAX_WORKSPACE_FILES, emptyWorkspaceState } from '@ip/shared'
import { WorkspacePatchError, applyWorkspacePatch } from '../../src/context/workspaceMerge'

const file = (content: string, language = 'python') => ({ language, content })

describe('applyWorkspacePatch', () => {
  it('upserts files and bumps the revision', () => {
    const { state, changed } = applyWorkspacePatch(emptyWorkspaceState(), {
      files: { 'a.py': file('x = 1') },
    })
    expect(changed).toBe(true)
    expect(state.revision).toBe(1)
    expect(state.files['a.py']).toEqual(file('x = 1'))
  })

  it('does not bump the revision for a patch that changes nothing', () => {
    const first = applyWorkspacePatch(emptyWorkspaceState(), { files: { 'a.py': file('x') } }).state
    const again = applyWorkspacePatch(first, {
      files: { 'a.py': file('x') },
      cursorLine: undefined,
    })
    expect(again.changed).toBe(false)
    expect(again.state).toBe(first)
  })

  it('never mutates the state it was given', () => {
    const before = applyWorkspacePatch(emptyWorkspaceState(), {
      files: { 'a.py': file('1') },
      notes: { requirements: 'a' },
    }).state
    const snapshot = structuredClone(before)
    applyWorkspacePatch(before, {
      files: { 'a.py': file('2'), 'b.py': file('3') },
      deletedFiles: ['a.py'],
      notes: { requirements: 'b' },
    })
    expect(before).toEqual(snapshot)
  })

  it('deletes files, and a delete plus an add of the same path is a replace', () => {
    const base = applyWorkspacePatch(emptyWorkspaceState(), {
      files: { 'a.py': file('old'), 'b.py': file('keep') },
    }).state
    const { state } = applyWorkspacePatch(base, {
      deletedFiles: ['a.py', 'missing.py'],
      files: { 'a.py': file('new') },
    })
    expect(state.files['a.py']?.content).toBe('new')
    expect(Object.keys(state.files).sort()).toEqual(['a.py', 'b.py'])
  })

  it('treats a path like "toString" as an ordinary file name', () => {
    const { state } = applyWorkspacePatch(emptyWorkspaceState(), {
      files: { toString: file('x') },
    })
    expect(Object.keys(state.files)).toEqual(['toString'])
    // Deleting a name that only exists on Object.prototype must not report a change.
    const again = applyWorkspacePatch(emptyWorkspaceState(), { deletedFiles: ['hasOwnProperty'] })
    expect(again.changed).toBe(false)
  })

  it('refuses more than the file limit and leaves the state alone', () => {
    const files = Object.fromEntries(
      Array.from({ length: MAX_WORKSPACE_FILES }, (_, i) => [`f${i}.py`, file('')]),
    )
    const full = applyWorkspacePatch(emptyWorkspaceState(), { files }).state
    expect(() => applyWorkspacePatch(full, { files: { 'extra.py': file('') } })).toThrow(
      WorkspacePatchError,
    )
    // Deleting one in the same patch makes room.
    expect(() =>
      applyWorkspacePatch(full, { deletedFiles: ['f0.py'], files: { 'extra.py': file('') } }),
    ).not.toThrow()
  })

  it('sets and clears nullable fields; null clears, absent leaves alone', () => {
    const a = applyWorkspacePatch(emptyWorkspaceState(), {
      cursorLine: 9,
      umlMermaid: 'classDiagram',
      whiteboardSceneVersion: 3,
      whiteboardElements: [{ id: 'e1' }],
    }).state
    expect(a).toMatchObject({
      cursorLine: 9,
      umlMermaid: 'classDiagram',
      whiteboardSceneVersion: 3,
    })

    const b = applyWorkspacePatch(a, { cursorLine: null }).state
    expect(b.cursorLine).toBeNull()
    expect(b.umlMermaid).toBe('classDiagram')
    expect(b.whiteboardElements).toEqual([{ id: 'e1' }])
  })

  it('derives the topology text from the scene and clears it with the scene', () => {
    const elements = [
      { id: 'a', type: 'rectangle', x: 0, y: 0, width: 100, height: 60 },
      { id: 't', type: 'text', text: 'Cache', containerId: 'a', x: 5, y: 5, width: 40, height: 20 },
    ]
    const a = applyWorkspacePatch(emptyWorkspaceState(), { whiteboardElements: elements })
    expect(a.state.whiteboardTopologyText).toContain('[n1] box: "Cache"')

    const same = applyWorkspacePatch(a.state, { whiteboardElements: [...elements] })
    expect(same.changed).toBe(false)

    const cleared = applyWorkspacePatch(a.state, { whiteboardElements: null })
    expect(cleared.state.whiteboardTopologyText).toBeNull()
    expect(
      applyWorkspacePatch(a.state, { whiteboardElements: [] }).state.whiteboardTopologyText,
    ).toBeNull()
  })

  it('detects an unchanged whiteboard by value, not identity', () => {
    const a = applyWorkspacePatch(emptyWorkspaceState(), { whiteboardElements: [{ id: 'e1' }] })
    const b = applyWorkspacePatch(a.state, { whiteboardElements: [{ id: 'e1' }] })
    expect(b.changed).toBe(false)
  })

  it('merges note tabs by name and enforces the tab limit', () => {
    const a = applyWorkspacePatch(emptyWorkspaceState(), {
      notes: { api: 'GET /x', data: 'T' },
    }).state
    const b = applyWorkspacePatch(a, { notes: { api: 'GET /y' } }).state
    expect(b.notes).toEqual({ api: 'GET /y', data: 'T' })

    const many = Object.fromEntries(
      Array.from({ length: MAX_NOTES_TABS + 1 }, (_, i) => [`n${i}`, '']),
    )
    expect(() => applyWorkspacePatch(emptyWorkspaceState(), { notes: many })).toThrow(
      WorkspacePatchError,
    )
  })

  describe('active file', () => {
    const base = applyWorkspacePatch(emptyWorkspaceState(), {
      files: { 'a.py': file('1'), 'b.py': file('2') },
      activeFilePath: 'a.py',
    }).state

    it('accepts a file added in the same patch', () => {
      const { state } = applyWorkspacePatch(base, {
        files: { 'c.py': file('3') },
        activeFilePath: 'c.py',
      })
      expect(state.activeFilePath).toBe('c.py')
    })

    it('rejects a file that does not exist, and changes nothing', () => {
      expect(() => applyWorkspacePatch(base, { activeFilePath: 'nope.py' })).toThrow(
        WorkspacePatchError,
      )
    })

    it('clears it when its file is deleted, and counts that as a change', () => {
      const { state, changed } = applyWorkspacePatch(base, { deletedFiles: ['a.py'] })
      expect(changed).toBe(true)
      expect(state.activeFilePath).toBeNull()
    })

    it('moves it when the patch deletes the active file and names another', () => {
      const { state } = applyWorkspacePatch(base, {
        deletedFiles: ['a.py'],
        activeFilePath: 'b.py',
      })
      expect(state.activeFilePath).toBe('b.py')
    })
  })
})
