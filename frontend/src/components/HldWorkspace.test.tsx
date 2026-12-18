// The design round's workspace against a fake whiteboard: the board and notes tabs, what is synced,
// and what is given back when the page goes away.
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import type { InterviewDto, ProblemDto, WorkspacePatch } from '@ip/shared'
import type { InterviewSessionControls } from '../hooks/useInterviewSession'
import type { EditorSync } from '../editor/editorSync'
import { SYNC_DEBOUNCE_MS } from '../editor/editorSync'
import { resetInterviewStores } from '../stores'
import { useSessionStore } from '../stores/sessionStore'
import { useWorkspaceStore } from '../stores/workspaceStore'
import { createFakeBoards, type FakeBoards } from '../test/fakeBoard'
import { ManualTimers, makeInterview, makeWorkspace } from '../test/fakes'
import { HldWorkspace } from './HldWorkspace'
import { useThemeStore } from '../stores/themeStore'

function makeProblem(): ProblemDto {
  return {
    id: 'hld-url-shortener',
    roundType: 'hld',
    slug: 'url-shortener',
    title: 'Design a URL shortener',
    difficulty: 'easy',
    topics: ['read_heavy'],
    promptMarkdown: 'Shorten links and redirect fast.',
    starterFiles: {},
    tests: null,
    lld: null,
  }
}

let boards: FakeBoards
let timers: ManualTimers
let synced: { patch: WorkspacePatch; revision: number }[]
let attached: (EditorSync | null)[]

const controls: Pick<InterviewSessionControls, 'syncWorkspace' | 'attachEditor'> = {
  syncWorkspace: (patch, revision) => {
    synced.push({ patch, revision })
    return true
  },
  attachEditor: (editor) => {
    attached.push(editor)
  },
}

async function open(workspace = makeWorkspace({ files: {}, activeFilePath: null })) {
  const interview: InterviewDto = makeInterview({
    roundType: 'hld',
    problemId: 'hld-url-shortener',
    status: 'active',
    config: { durationMinutes: 45 } as InterviewDto['config'],
  })
  useSessionStore.getState().setInterview(interview, 0)
  useWorkspaceStore.getState().setWorkspace(workspace)
  const view = render(
    <HldWorkspace
      interview={interview}
      controls={controls}
      api={{ getProblem: async () => makeProblem() }}
      board={{ createBoard: boards.factory, timers }}
    />,
  )
  await waitFor(() => expect(boards.boards).toHaveLength(1))
  await waitFor(() => expect(attached.at(-1)).toBeTruthy())
  return view
}

const tab = (name: string) => screen.getByRole('tab', { name: new RegExp(name) })

beforeEach(() => {
  resetInterviewStores()
  boards = createFakeBoards()
  timers = new ManualTimers()
  synced = []
  attached = []
})

describe('the workspace', () => {
  it('draws its own interface in the scheme of the current theme and follows a change', async () => {
    act(() => useThemeStore.getState().setChoice('christmas'))
    await open()
    expect(boards.last.options.theme).toBe('dark')
    act(() => useThemeStore.getState().setChoice('teal'))
    expect(boards.last.theme).toBe('light')
    act(() => useThemeStore.getState().setChoice('system'))
  })

  it('shows the problem beside the whiteboard and the four note tabs', async () => {
    await open()
    expect(await screen.findByText('Design a URL shortener')).toBeTruthy()
    expect(screen.getAllByRole('tab').map((t) => t.textContent?.replace(/ ·$/, ''))).toEqual([
      'Whiteboard',
      'Requirements',
      'Estimation',
      'API',
      'Data model',
    ])
    expect(tab('Whiteboard').getAttribute('aria-selected')).toBe('true')
  })

  it('starts the board from the drawing the server has', async () => {
    await open(
      makeWorkspace({
        files: {},
        activeFilePath: null,
        whiteboardElements: [{ id: 'old', type: 'ellipse' }],
        whiteboardSceneVersion: 7,
      }),
    )
    expect(boards.last.options.initialElements).toEqual([{ id: 'old', type: 'ellipse' }])
  })

  it('starts the notes from the ones the server has', async () => {
    await open(
      makeWorkspace({ files: {}, activeFilePath: null, notes: { requirements: 'read heavy' } }),
    )
    fireEvent.click(tab('Requirements'))
    expect((screen.getByLabelText('Requirements notes') as HTMLTextAreaElement).value).toBe(
      'read heavy',
    )
  })

  it('keeps the board alive while a note tab is shown, and hides it', async () => {
    await open()
    fireEvent.click(tab('API'))
    expect(boards.last.disposed).toBe(false)
    expect((screen.getByLabelText('Whiteboard') as HTMLElement).hidden).toBe(true)
    expect(screen.getByLabelText('API notes')).toBeTruthy()
    fireEvent.click(tab('Whiteboard'))
    expect((screen.getByLabelText('Whiteboard') as HTMLElement).hidden).toBe(false)
    expect(screen.queryByLabelText('API notes')).toBeNull()
  })

  it('says when the whiteboard cannot load', async () => {
    useWorkspaceStore.getState().setWorkspace(makeWorkspace({ files: {}, activeFilePath: null }))
    const interview = makeInterview({ roundType: 'hld', status: 'active' })
    render(
      <HldWorkspace
        interview={interview}
        controls={controls}
        api={{ getProblem: async () => null }}
        board={{
          createBoard: async () => {
            throw new Error('chunk failed')
          },
        }}
      />,
    )
    expect(await screen.findByRole('alert')).toBeTruthy()
    expect(screen.getByRole('alert').textContent).toContain('chunk failed')
  })
})

describe('syncing', () => {
  it('sends the drawing and the notes one pause after a change', async () => {
    await open()
    act(() => boards.last.draw('API gateway'))
    expect(synced).toHaveLength(0)
    expect(timers.delays).toEqual([SYNC_DEBOUNCE_MS])
    act(() => {
      timers.fireNext()
    })
    expect(synced).toHaveLength(1)
    expect(synced[0]?.patch.whiteboardElements).toEqual([
      { id: 'el-1', type: 'rectangle', label: 'API gateway' },
    ])
    expect(synced[0]?.patch.whiteboardSceneVersion).toBe(2)
    expect(synced[0]?.patch.files).toEqual({})
    expect(synced[0]?.patch.notes).toEqual({
      requirements: '',
      estimation: '',
      api: '',
      'data-model': '',
    })
  })

  it('sends a note the candidate types', async () => {
    await open()
    fireEvent.click(tab('Estimation'))
    fireEvent.change(screen.getByLabelText('Estimation notes'), {
      target: { value: '100M URLs/month' },
    })
    act(() => {
      timers.fireNext()
    })
    expect(synced[0]?.patch.notes?.estimation).toBe('100M URLs/month')
  })

  it('marks a tab that has notes', async () => {
    await open()
    fireEvent.click(tab('API'))
    fireEvent.change(screen.getByLabelText('API notes'), { target: { value: 'POST /links' } })
    expect(tab('API').textContent).toContain('·')
    expect(tab('Estimation').textContent).not.toContain('·')
  })

  it('lets the session read the drawing and make a picture of it', async () => {
    await open()
    act(() => boards.last.draw('Cache'))
    const editor = attached.at(-1)
    expect(editor?.hasWhiteboard).toBe(true)
    expect(editor?.snapshot().patch.whiteboardSceneVersion).toBe(2)
    expect(await editor?.whiteboardPng()).toBe('PNG-v2')
    expect(await editor?.whiteboardPng()).toBeNull()
  })

  it('sends what is pending and lets go of the board when the page goes away', async () => {
    const view = await open()
    act(() => boards.last.draw('Queue'))
    view.unmount()
    expect(synced).toHaveLength(1)
    expect(boards.last.disposed).toBe(true)
    expect(attached.at(-1)).toBeNull()
  })

  it('does not create a second board when the store changes', async () => {
    await open()
    act(() =>
      useWorkspaceStore
        .getState()
        .setWorkspace(makeWorkspace({ files: {}, activeFilePath: null, revision: 5 })),
    )
    expect(boards.boards).toHaveLength(1)
  })
})
