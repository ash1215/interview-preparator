import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { VirtualFile, WorkspacePatch } from '@ip/shared'
import { ManualTimers } from '../test/fakes'
import { EditorSync, SYNC_DEBOUNCE_MS, type EditorSource } from './editorSync'

let timers: ManualTimers
let text: string
let line: number | null
let sent: { patch: WorkspacePatch; revision: number }[]
let online: boolean

const source: EditorSource = {
  files: () => ({ 'solution.py': { language: 'python', content: text } as VirtualFile }),
  activePath: () => 'solution.py',
  cursorLine: () => line,
}

function make() {
  return new EditorSync({
    source,
    timers,
    send: (patch, revision) => {
      if (!online) return false
      sent.push({ patch, revision })
      return true
    },
  })
}

beforeEach(() => {
  timers = new ManualTimers()
  text = 'def f(): pass'
  line = 1
  sent = []
  online = true
})

describe('EditorSync', () => {
  it('sends nothing while the candidate keeps typing, then one patch after the pause', () => {
    const sync = make()
    for (const c of ['a', 'b', 'c']) {
      text += c
      sync.markChanged()
    }
    expect(sent).toHaveLength(0)
    expect(timers.pending).toBe(1)
    expect(timers.delays).toEqual([SYNC_DEBOUNCE_MS])
    timers.fireNext()
    expect(sent).toHaveLength(1)
    expect(sent[0]?.patch.files?.['solution.py']?.content).toBe('def f(): passabc')
    expect(sent[0]?.revision).toBe(3)
  })

  it('reads the text at the moment of sending, not of the change', () => {
    const sync = make()
    sync.markChanged()
    text = 'newer'
    timers.fireNext()
    expect(sent[0]?.patch.files?.['solution.py']?.content).toBe('newer')
  })

  it('snapshot returns text newer than anything the debounce sent', () => {
    const sync = make()
    sync.markChanged()
    timers.fireNext()
    text = 'typed after the last sync'
    sync.markChanged()
    expect(sync.snapshot().patch.files?.['solution.py']?.content).toBe('typed after the last sync')
    expect(sync.snapshot().revision).toBe(2)
  })

  it('flush sends at once and cancels the timer', () => {
    const sync = make()
    sync.markChanged()
    sync.flush()
    expect(sent).toHaveLength(1)
    expect(timers.pending).toBe(0)
    sync.flush()
    expect(sent).toHaveLength(1)
  })

  it('keeps the change pending when the send fails, and retries on the next flush', () => {
    const sync = make()
    online = false
    sync.markChanged()
    timers.fireNext()
    expect(sync.hasPendingChanges).toBe(true)
    online = true
    sync.flush()
    expect(sent).toHaveLength(1)
    expect(sync.hasPendingChanges).toBe(false)
  })

  it('reports deleted files once they have been sent', () => {
    const sync = make()
    sync.markDeleted('old.py')
    expect(sync.snapshot().patch.deletedFiles).toEqual(['old.py'])
    sync.flush()
    expect(sent[0]?.patch.deletedFiles).toEqual(['old.py'])
    sync.markChanged()
    sync.flush()
    expect(sent[1]?.patch.deletedFiles).toBeUndefined()
  })

  it('sends what is pending when disposed', () => {
    const sync = make()
    sync.markChanged()
    sync.dispose()
    expect(sent).toHaveLength(1)
    expect(timers.pending).toBe(0)
  })

  it('leaves the diagram out of the patch unless the source has one', () => {
    expect(make().snapshot().patch).not.toHaveProperty('umlMermaid')
  })

  it('includes the diagram text, and null when it is empty', () => {
    let uml: string | null = 'classDiagram\n    class A'
    const sync = new EditorSync({
      source: { ...source, umlMermaid: () => uml },
      timers,
      send: (patch, revision) => {
        sent.push({ patch, revision })
        return true
      },
    })
    expect(sync.snapshot().patch.umlMermaid).toBe('classDiagram\n    class A')
    uml = null
    sync.markChanged()
    timers.fireNext()
    expect(sent[0]?.patch.umlMermaid).toBeNull()
  })
})

describe('EditorSync in a design round', () => {
  let version: number
  let pngs: (string | null)[]
  let exports: number
  let failExport: boolean

  function makeBoard() {
    return new EditorSync({
      source: {
        ...source,
        notes: () => ({ requirements: 'reads >> writes', estimation: '' }),
        whiteboard: () => ({ elements: [{ id: 'a', type: 'rectangle' }], sceneVersion: version }),
        whiteboardPng: async () => {
          exports += 1
          if (failExport) throw new Error('canvas lost')
          return pngs.shift() ?? null
        },
      },
      timers,
      send: (patch, revision) => {
        sent.push({ patch, revision })
        return true
      },
    })
  }

  beforeEach(() => {
    version = 10
    pngs = ['PNG-1', 'PNG-2', 'PNG-3']
    exports = 0
    failExport = false
  })

  it('puts the notes, the drawing and its version in the patch', () => {
    const { patch } = makeBoard().snapshot()
    expect(patch.notes).toEqual({ requirements: 'reads >> writes', estimation: '' })
    expect(patch.whiteboardElements).toEqual([{ id: 'a', type: 'rectangle' }])
    expect(patch.whiteboardSceneVersion).toBe(10)
  })

  it('has a whiteboard only when the source can draw a picture', () => {
    expect(makeBoard().hasWhiteboard).toBe(true)
    expect(make().hasWhiteboard).toBe(false)
  })

  it('draws a picture once per version of the drawing', async () => {
    const sync = makeBoard()
    expect(await sync.whiteboardPng()).toBe('PNG-1')
    expect(await sync.whiteboardPng()).toBeNull()
    expect(exports).toBe(1)
    version = 11
    expect(await sync.whiteboardPng()).toBe('PNG-2')
  })

  it('draws it again when asked to, for a message sent a second time', async () => {
    const sync = makeBoard()
    await sync.whiteboardPng()
    expect(await sync.whiteboardPng(true)).toBe('PNG-2')
  })

  it('draws it again after a picture did not reach the server', async () => {
    const sync = makeBoard()
    await sync.whiteboardPng()
    sync.resetWhiteboardExport()
    expect(await sync.whiteboardPng()).toBe('PNG-2')
  })

  it('sends no picture for an empty board, and keeps trying later', async () => {
    pngs = [null, 'PNG-LATER']
    const sync = makeBoard()
    expect(await sync.whiteboardPng()).toBeNull()
    expect(await sync.whiteboardPng()).toBe('PNG-LATER')
  })

  it('lets the message go without a picture when drawing it fails, and says so', async () => {
    failExport = true
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    const sync = makeBoard()
    expect(await sync.whiteboardPng()).toBeNull()
    expect(warn).toHaveBeenCalledTimes(1)
    failExport = false
    expect(await sync.whiteboardPng()).toBe('PNG-1')
    warn.mockRestore()
  })
})
