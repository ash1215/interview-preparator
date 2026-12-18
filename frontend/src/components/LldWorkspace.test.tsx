// The design round's workspace against a fake editor, a fake REST client and a fake diagram
// renderer: files, the UML tab, the run buttons each setting allows, and what is sent.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it } from 'vitest'
import type {
  ExecuteRequest,
  ExecutionResult,
  InterviewDto,
  ProblemDto,
  WorkspacePatch,
} from '@ip/shared'
import type { InterviewSessionControls } from '../hooks/useInterviewSession'
import type { MermaidRenderer } from '../editor/mermaid'
import { ApiError } from '../services/api'
import { resetInterviewStores } from '../stores'
import { useSessionStore } from '../stores/sessionStore'
import { useWorkspaceStore } from '../stores/workspaceStore'
import { createFakeEditors, type FakeEditors } from '../test/fakeEditor'
import { SYNC_DEBOUNCE_MS } from '../editor/editorSync'
import { ManualTimers, makeInterview, makeWorkspace } from '../test/fakes'
import { LldWorkspace } from './LldWorkspace'
import { UML_RENDER_DEBOUNCE_MS } from './LldIdePanel'
import { useThemeStore } from '../stores/themeStore'

const JAVA_STARTER = 'public class ParkingLot {\n    // TODO\n}\n'

function makeProblem(overrides: Partial<ProblemDto> = {}): ProblemDto {
  return {
    id: 'lld-parking-lot',
    roundType: 'lld',
    slug: 'parking-lot',
    title: 'Parking Lot',
    difficulty: 'medium',
    topics: ['design_patterns'],
    promptMarkdown: 'Build the core of a parking lot.',
    starterFiles: { java: [{ path: 'ParkingLot.java', language: 'java', content: JAVA_STARTER }] },
    tests: null,
    lld: {
      className: 'ParkingLot',
      methods: [
        { name: 'park', params: [{ name: 'vehicleType', type: 'string' }], returns: 'string' },
      ],
      languages: ['java', 'python', 'typescript'],
      stressLanguages: ['java', 'python'],
      testCount: 11,
      coreTestCount: 7,
      stressCount: 1,
    },
    ...overrides,
  }
}

function makeExecution(overrides: Partial<ExecutionResult> = {}): ExecutionResult {
  return {
    id: 'run-1',
    runKind: 'sample_tests',
    runnerId: 'fake',
    language: 'java',
    verdict: 'Accepted',
    stdout: '',
    stderr: '',
    testResults: [{ name: 'Tickets are numbered in order', passed: true, hidden: false }],
    durationMs: 42,
    createdAt: 1,
    ...overrides,
  }
}

let editors: FakeEditors
let timers: ManualTimers
let synced: { patch: WorkspacePatch; revision: number }[]
let executeCalls: ExecuteRequest[]
let executeImpl: (body: ExecuteRequest) => Promise<ExecutionResult>
let drawn: { id: string; text: string }[]
let draw: MermaidRenderer

const controls: Pick<InterviewSessionControls, 'syncWorkspace' | 'attachEditor'> = {
  syncWorkspace: (patch, revision) => {
    synced.push({ patch, revision })
    return true
  },
  attachEditor: () => {},
}

async function open(
  options: {
    problem?: ProblemDto | null
    config?: object
    files?: Record<string, { language: string; content: string }>
    uml?: string | null
    status?: InterviewDto['status']
  } = {},
) {
  const problem = options.problem === undefined ? makeProblem() : options.problem
  const interview = makeInterview({
    roundType: 'lld',
    problemId: problem?.id ?? null,
    status: options.status ?? 'active',
    config: {
      codeExpectation: 'full_runnable',
      concurrencyMode: 'executable_stress_test',
      umlExpectation: 'optional',
      extensibilityTwist: true,
      focusAreas: ['solid'],
      language: 'java',
      durationMinutes: 60,
      ...options.config,
    },
  })
  useSessionStore.getState().setInterview(interview, 0)
  useWorkspaceStore.getState().setWorkspace(
    makeWorkspace({
      files: options.files ?? { 'ParkingLot.java': { language: 'java', content: JAVA_STARTER } },
      activeFilePath: Object.keys(options.files ?? { 'ParkingLot.java': 1 })[0] ?? null,
      umlMermaid: options.uml ?? null,
    }),
  )
  const view = render(
    <LldWorkspace
      interview={interview}
      controls={controls}
      api={{
        getProblem: async () => problem,
        execute: async (_id, body) => {
          executeCalls.push(body)
          return executeImpl(body)
        },
      }}
      ide={{ createEditor: editors.factory, timers, renderMermaid: draw }}
    />,
  )
  await waitFor(() => expect(editors.editors).toHaveLength(1))
  await screen.findByRole('tab', { name: 'ParkingLot.java' }).catch(() => undefined)
  return view
}

const button = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement
const queryButton = (name: string | RegExp) => screen.queryByRole('button', { name })

beforeEach(() => {
  resetInterviewStores()
  editors = createFakeEditors()
  timers = new ManualTimers()
  synced = []
  executeCalls = []
  drawn = []
  executeImpl = async () => makeExecution()
  draw = async (id, text) => {
    drawn.push({ id, text })
    return { ok: true, svg: '<svg xmlns="http://www.w3.org/2000/svg"><text>ok</text></svg>' }
  }
})

describe('the files', () => {
  it('follows a theme change in the editor', async () => {
    act(() => useThemeStore.getState().setChoice('high-contrast'))
    await open()
    expect(editors.last.options.theme).toBe('dark')
    act(() => useThemeStore.getState().setChoice('light'))
    expect(editors.last.theme).toBe('light')
    act(() => useThemeStore.getState().setChoice('system'))
  })

  it('lists the workspace files and shows the first one', async () => {
    await open({
      files: {
        'ParkingLot.java': { language: 'java', content: JAVA_STARTER },
        'Ticket.java': { language: 'java', content: 'public class Ticket {}' },
      },
    })
    const tabs = within(await screen.findByRole('navigation', { name: 'Files' })).getAllByRole(
      'tab',
    )
    expect(tabs.map((t) => t.textContent)).toEqual([
      'ParkingLot.java',
      'Ticket.java',
      'UML diagram',
    ])
    expect(editors.last.shown).toBe('ParkingLot.java')
    expect(screen.getByRole('tab', { name: 'ParkingLot.java' }).getAttribute('aria-selected')).toBe(
      'true',
    )
  })

  it('shows the problem statement and names the class the tests call', async () => {
    await open()
    expect(await screen.findByRole('heading', { name: 'Parking Lot' })).toBeTruthy()
    expect(screen.getByText('ParkingLot.java', { selector: 'code' })).toBeTruthy()
  })

  it('switches the file shown in the editor', async () => {
    await open({
      files: {
        'ParkingLot.java': { language: 'java', content: JAVA_STARTER },
        'Ticket.java': { language: 'java', content: 'public class Ticket {}' },
      },
    })
    fireEvent.click(await screen.findByRole('tab', { name: 'Ticket.java' }))
    expect(editors.last.shown).toBe('Ticket.java')
    expect(screen.getByRole('tab', { name: 'Ticket.java' }).getAttribute('aria-selected')).toBe(
      'true',
    )
  })

  it('adds a file with a class in it and makes it the open file', async () => {
    await open()
    fireEvent.click(await screen.findByRole('button', { name: 'New file' }))
    const field = screen.getByLabelText('New file name')
    fireEvent.change(field, { target: { value: 'Spot.java' } })
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(editors.last.shown).toBe('Spot.java')
    expect(editors.last.models.get('Spot.java')).toEqual({
      language: 'java',
      content: 'public class Spot {\n}\n',
    })
    expect(screen.getByRole('tab', { name: 'Spot.java' })).toBeTruthy()

    act(() => timers.fireWithDelay(SYNC_DEBOUNCE_MS))
    const patch = synced.at(-1)?.patch
    expect(Object.keys(patch?.files ?? {}).sort()).toEqual(['ParkingLot.java', 'Spot.java'])
    expect(patch?.activeFilePath).toBe('Spot.java')
  })

  it.each([
    ['dir/Spot.java', /one folder/],
    ['ParkingLot.java', /already exists/],
    ['IpLldRunner.java', /used by the test runner/],
    ['', /Give the file a name/],
  ])('refuses the name "%s" and keeps the form open', async (name, message) => {
    await open()
    fireEvent.click(await screen.findByRole('button', { name: 'New file' }))
    const field = screen.getByLabelText('New file name')
    fireEvent.change(field, { target: { value: name } })
    fireEvent.keyDown(field, { key: 'Enter' })
    expect(screen.getByRole('alert').textContent).toMatch(message)
    expect(screen.getByLabelText('New file name')).toBeTruthy()
    expect(editors.last.models.size).toBe(1)
  })

  it('cancels adding a file with Escape', async () => {
    await open()
    fireEvent.click(await screen.findByRole('button', { name: 'New file' }))
    fireEvent.keyDown(screen.getByLabelText('New file name'), { key: 'Escape' })
    expect(screen.queryByLabelText('New file name')).toBeNull()
  })

  it('renames a file, keeping its text, and tells the server about the old name', async () => {
    await open()
    editors.last.type('public class Garage {}')
    fireEvent.click(await screen.findByRole('button', { name: 'Rename ParkingLot.java' }))
    const field = screen.getByLabelText('New name for ParkingLot.java')
    fireEvent.change(field, { target: { value: 'Garage.java' } })
    fireEvent.keyDown(field, { key: 'Enter' })

    expect(editors.last.shown).toBe('Garage.java')
    expect(editors.last.models.get('Garage.java')?.content).toBe('public class Garage {}')
    expect(editors.last.models.has('ParkingLot.java')).toBe(false)
    expect(screen.queryByRole('tab', { name: 'ParkingLot.java' })).toBeNull()

    act(() => timers.fireWithDelay(SYNC_DEBOUNCE_MS))
    expect(synced.at(-1)?.patch.deletedFiles).toEqual(['ParkingLot.java'])
    expect(Object.keys(synced.at(-1)?.patch.files ?? {})).toEqual(['Garage.java'])
  })

  it('removes a file after asking, and moves to another one', async () => {
    await open({
      files: {
        'ParkingLot.java': { language: 'java', content: JAVA_STARTER },
        'Ticket.java': { language: 'java', content: 'public class Ticket {}' },
      },
    })
    fireEvent.click(await screen.findByRole('button', { name: 'Remove ParkingLot.java' }))
    expect(screen.getByRole('tab', { name: 'ParkingLot.java' })).toBeTruthy() // not yet
    fireEvent.click(button('Delete ParkingLot.java'))

    expect(screen.queryByRole('tab', { name: 'ParkingLot.java' })).toBeNull()
    expect(editors.last.shown).toBe('Ticket.java')
    expect(editors.last.models.has('ParkingLot.java')).toBe(false)
    act(() => timers.fireWithDelay(SYNC_DEBOUNCE_MS))
    expect(synced.at(-1)?.patch.deletedFiles).toEqual(['ParkingLot.java'])
  })

  it('keeps a file when the removal is called off, and never removes the last one', async () => {
    await open()
    fireEvent.click(await screen.findByRole('button', { name: 'Remove ParkingLot.java' }))
    fireEvent.click(button('Keep'))
    expect(screen.getByRole('tab', { name: 'ParkingLot.java' })).toBeTruthy()

    fireEvent.click(button('Remove ParkingLot.java'))
    fireEvent.click(button('Delete ParkingLot.java'))
    expect(screen.getByRole('alert').textContent).toMatch(/at least one file/)
    expect(screen.getByRole('tab', { name: 'ParkingLot.java' })).toBeTruthy()
  })
})

describe('the UML tab', () => {
  const openUml = async (options: Parameters<typeof open>[0] = {}) => {
    await open(options)
    fireEvent.click(await screen.findByRole('tab', { name: 'UML diagram' }))
  }

  it('is not offered when no diagram is expected', async () => {
    await open({ config: { umlExpectation: 'code_only' } })
    await screen.findByRole('button', { name: 'New file' })
    expect(screen.queryByRole('tab', { name: 'UML diagram' })).toBeNull()
  })

  it('starts empty, offers templates and draws once typing pauses', async () => {
    await openUml()
    expect(screen.getByText(/appears here as you type/)).toBeTruthy()
    fireEvent.click(button('Class template'))
    const source = screen.getByLabelText('Mermaid diagram') as HTMLTextAreaElement
    expect(source.value).toMatch(/^classDiagram/)
    expect(drawn).toHaveLength(0)

    await act(async () => {
      timers.fireWithDelay(UML_RENDER_DEBOUNCE_MS)
    })
    await waitFor(() => expect(screen.getByAltText('Rendered diagram')).toBeTruthy())
    expect(drawn).toHaveLength(1)
    expect(drawn[0]?.text).toMatch(/^classDiagram/)
    const src = (screen.getByAltText('Rendered diagram') as HTMLImageElement).src
    expect(src.startsWith('data:image/svg+xml')).toBe(true)
  })

  it('shows what is wrong with a diagram instead of a drawing', async () => {
    draw = async () => ({ ok: false, error: 'Parse error on line 2' })
    await openUml({ uml: 'classDiagram\n  oops (' })
    await act(async () => {
      timers.fireWithDelay(UML_RENDER_DEBOUNCE_MS)
    })
    expect((await screen.findByRole('alert')).textContent).toBe('Parse error on line 2')
    expect(screen.queryByAltText('Rendered diagram')).toBeNull()
  })

  it('does not draw a half-typed diagram: each keystroke restarts the wait', async () => {
    await openUml()
    const source = screen.getByLabelText('Mermaid diagram')
    fireEvent.change(source, { target: { value: 'classDiagram' } })
    fireEvent.change(source, { target: { value: 'classDiagram\n  class A' } })
    // The editor's own sync timer may also be pending; only the draw timers matter here.
    expect(timers.delays.filter((d) => d === UML_RENDER_DEBOUNCE_MS).length).toBeGreaterThanOrEqual(
      1,
    )
    expect(drawn).toHaveLength(0)
  })

  it('sends the diagram text with the files and clears it when it is emptied', async () => {
    await openUml({ uml: 'classDiagram\n  class A' })
    fireEvent.change(screen.getByLabelText('Mermaid diagram'), {
      target: { value: 'classDiagram\n  class B' },
    })
    act(() => {
      timers.fireWithDelay(SYNC_DEBOUNCE_MS)
    })
    expect(synced.at(-1)?.patch.umlMermaid).toBe('classDiagram\n  class B')

    fireEvent.change(screen.getByLabelText('Mermaid diagram'), { target: { value: '   ' } })
    act(() => {
      timers.fireWithDelay(SYNC_DEBOUNCE_MS)
    })
    expect(synced.at(-1)?.patch.umlMermaid).toBeNull()
  })

  it('goes back to the code from a file', async () => {
    await openUml()
    fireEvent.click(screen.getByRole('tab', { name: 'ParkingLot.java' }))
    expect(screen.queryByLabelText('Mermaid diagram')).toBeNull()
  })
})

describe('running', () => {
  it('Run sends the program with the files as they are now', async () => {
    await open()
    editors.last.type('public class ParkingLot { /* typed */ }')
    fireEvent.click(await screen.findByRole('button', { name: 'Run' }))
    await waitFor(() => expect(executeCalls).toHaveLength(1))
    expect(executeCalls[0]).toMatchObject({ runKind: 'custom_stdin', language: 'java' })
    expect(executeCalls[0]?.patch?.files?.['ParkingLot.java']?.content).toContain('typed')
  })

  it('Run tests sends sample_tests and shows the result in the console', async () => {
    await open()
    fireEvent.click(await screen.findByRole('button', { name: 'Run tests' }))
    await waitFor(() => expect(executeCalls[0]?.runKind).toBe('sample_tests'))
    expect(await screen.findByText('Accepted')).toBeTruthy()
    expect(screen.getByText('Tickets are numbered in order')).toBeTruthy()
  })

  it('Stress test sends concurrency_stress and shows Race Detected with its reason', async () => {
    executeImpl = async () =>
      makeExecution({
        id: 'run-2',
        runKind: 'concurrency_stress',
        verdict: 'Race Detected',
        testResults: [
          {
            name: 'More cars than spots',
            passed: false,
            hidden: false,
            error: 'round 3: 26 of 32 calls returned "", but exactly 27 must',
          },
        ],
      })
    await open()
    fireEvent.click(await screen.findByRole('button', { name: 'Stress test' }))
    await waitFor(() => expect(executeCalls[0]?.runKind).toBe('concurrency_stress'))
    expect(await screen.findByText('Race Detected')).toBeTruthy()
    expect(screen.getByText(/26 of 32 calls returned/)).toBeTruthy()
  })

  it('hides the stress button unless the round turned it on', async () => {
    await open({ config: { concurrencyMode: 'conceptual_discussion' } })
    await screen.findByRole('button', { name: 'Run tests' })
    expect(queryButton('Stress test')).toBeNull()
  })

  it('explains a stress button that cannot be used with this language', async () => {
    await open({
      config: { language: 'typescript' },
      files: { 'ParkingLot.ts': { language: 'typescript', content: 'export class ParkingLot {}' } },
    })
    const stress = await screen.findByRole('button', { name: 'Stress test' })
    expect((stress as HTMLButtonElement).disabled).toBe(true)
    expect(stress.getAttribute('title')).toMatch(/Java or Python/)
    expect(button('Run tests').disabled).toBe(false)
  })

  it('disables the tests for a language the problem does not cover', async () => {
    await open({
      config: { language: 'go' },
      files: { 'main.go': { language: 'go', content: 'package main' } },
    })
    const tests = await screen.findByRole('button', { name: 'Run tests' })
    expect((tests as HTMLButtonElement).disabled).toBe(true)
    expect(button('Run').disabled).toBe(false)
  })

  it('has Run but no tests or stress for a problem without them', async () => {
    await open({ problem: makeProblem({ lld: null }) })
    await screen.findByRole('button', { name: 'Run' })
    expect(queryButton('Run tests')).toBeNull()
    expect(queryButton('Stress test')).toBeNull()
  })

  it('does not run anything when only interfaces and pseudocode are expected', async () => {
    await open({ config: { codeExpectation: 'interfaces_and_pseudocode' } })
    expect(await screen.findByText(/Code is not run in this round/)).toBeTruthy()
    expect(queryButton('Run')).toBeNull()
    expect(queryButton('Run tests')).toBeNull()
    expect(queryButton('Stress test')).toBeNull()
    expect(screen.queryByLabelText('Console')).toBeNull()
    // The files and the diagram are still there.
    expect(screen.getByRole('tab', { name: 'ParkingLot.java' })).toBeTruthy()
    expect(screen.getByRole('tab', { name: 'UML diagram' })).toBeTruthy()
  })

  it('says why a run failed', async () => {
    executeImpl = async () => {
      throw new ApiError('SANDBOX_UNAVAILABLE', 'down', 503)
    }
    await open()
    fireEvent.click(await screen.findByRole('button', { name: 'Run tests' }))
    expect((await screen.findByRole('alert')).textContent).toMatch(/sandbox is not running/)
  })

  it('cannot run while the interview is paused', async () => {
    await open({ status: 'paused' })
    const run = await screen.findByRole('button', { name: 'Run' })
    expect((run as HTMLButtonElement).disabled).toBe(true)
  })

  it('does not start a second run while one is going', async () => {
    let release: (r: ExecutionResult) => void = () => {}
    executeImpl = () => new Promise((resolve) => (release = resolve))
    await open()
    fireEvent.click(await screen.findByRole('button', { name: 'Run tests' }))
    await waitFor(() => expect(button('Running…')).toBeTruthy())
    expect(button('Run').disabled).toBe(true)
    await act(async () => release(makeExecution()))
    await waitFor(() => expect(button('Run tests').disabled).toBe(false))
    expect(executeCalls).toHaveLength(1)
  })
})

describe('the console', () => {
  it('belongs to the round that runs code', async () => {
    const view = await open()
    expect(within(view.container).getByLabelText('Console')).toBeTruthy()
  })
})
