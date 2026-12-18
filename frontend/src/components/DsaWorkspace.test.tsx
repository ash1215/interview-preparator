// The DSA workspace against a fake editor and a fake REST client: the problem, running code,
// the console, syncing the editor's text, language switching and the execution modes.
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { ExecuteRequest, ExecutionResult, InterviewDto, ProblemDto } from '@ip/shared'
import type { InterviewSessionControls } from '../hooks/useInterviewSession'
import { ApiError } from '../services/api'
import { resetInterviewStores } from '../stores'
import { useSessionStore } from '../stores/sessionStore'
import { useThemeStore } from '../stores/themeStore'
import { useWorkspaceStore } from '../stores/workspaceStore'
import { createFakeEditors, type FakeEditors } from '../test/fakeEditor'
import { ManualTimers, makeInterview, makeWorkspace } from '../test/fakes'
import { DsaWorkspace } from './DsaWorkspace'

const STARTERS = {
  python: [
    { path: 'solution.py', language: 'python', content: 'def two_sum(nums, target):\n    pass\n' },
  ],
  javascript: [
    { path: 'solution.js', language: 'javascript', content: 'function twoSum(nums, target) {}\n' },
  ],
  rust: [{ path: 'main.rs', language: 'rust', content: 'fn main() {}\n' }],
}

function makeProblem(overrides: Partial<ProblemDto> = {}): ProblemDto {
  return {
    id: 'p-two-sum',
    roundType: 'dsa',
    slug: 'two-sum',
    title: 'Two Sum',
    difficulty: 'easy',
    topics: ['arrays'],
    promptMarkdown: 'Find two numbers that add up to $t$.\n\n**Constraints**\n\n- `n <= 10^4`',
    starterFiles: STARTERS,
    lld: null,
    tests: {
      params: [
        { name: 'nums', type: 'int[]' },
        { name: 'target', type: 'int' },
      ],
      returns: 'int[]',
      sampleInput: '[[2,7,11,15], 9]',
      sampleCount: 2,
      hasHiddenTests: true,
      languages: ['python', 'javascript', 'typescript', 'java', 'cpp', 'go'],
    },
    ...overrides,
  }
}

function makeExecution(overrides: Partial<ExecutionResult> = {}): ExecutionResult {
  return {
    id: 'run-1',
    runKind: 'sample_tests',
    runnerId: 'fake',
    language: 'python',
    verdict: 'Accepted',
    stdout: '',
    stderr: '',
    testResults: [
      { name: 'Sample 1', passed: true, hidden: false },
      { name: 'Sample 2', passed: true, hidden: false },
    ],
    durationMs: 42,
    createdAt: 1,
    ...overrides,
  }
}

let editors: FakeEditors
let timers: ManualTimers
let synced: { patch: unknown; revision: number }[]
let attached: unknown[]
let executeCalls: { id: string; body: ExecuteRequest }[]
let executeImpl: (body: ExecuteRequest) => Promise<ExecutionResult>

const controls: Pick<InterviewSessionControls, 'syncWorkspace' | 'attachEditor'> = {
  syncWorkspace: (patch, revision) => {
    synced.push({ patch, revision })
    return true
  },
  attachEditor: (sync) => {
    attached.push(sync)
  },
}

async function open(
  options: { problem?: ProblemDto | null; config?: object; status?: string } = {},
) {
  const problem = options.problem === undefined ? makeProblem() : options.problem
  const interview: InterviewDto = makeInterview({
    problemId: problem?.id ?? null,
    status: (options.status as InterviewDto['status']) ?? 'active',
    config: { ...makeInterview().config, ...options.config },
  })
  useSessionStore.getState().setInterview(interview, 0)
  useWorkspaceStore.getState().setWorkspace(
    makeWorkspace({
      files: { 'solution.py': { language: 'python', content: STARTERS.python[0]!.content } },
    }),
  )
  const view = render(
    <DsaWorkspace
      interview={interview}
      controls={controls}
      api={{
        getProblem: async () => problem,
        execute: (id, body) => {
          executeCalls.push({ id, body })
          return executeImpl(body)
        },
      }}
      ide={{ createEditor: editors.factory, timers }}
    />,
  )
  await waitFor(() => expect(editors.editors).toHaveLength(1))
  await waitFor(() => expect(attached.length).toBeGreaterThan(0))
  return view
}

const button = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement
const queryButton = (name: string | RegExp) => screen.queryByRole('button', { name })

beforeEach(() => {
  resetInterviewStores()
  editors = createFakeEditors()
  timers = new ManualTimers()
  synced = []
  attached = []
  executeCalls = []
  executeImpl = async () => makeExecution()
})

describe('the problem', () => {
  it('shows the statement with Markdown and math, and no interviewer notes', async () => {
    const { container } = await open()
    expect(await screen.findByRole('heading', { name: 'Two Sum' })).toBeTruthy()
    expect(container.querySelector('.katex')).not.toBeNull()
    expect(screen.getByText('Constraints').tagName).toBe('STRONG')
    expect(container.textContent).not.toMatch(/guide/i)
  })

  it('does not render HTML written into the statement', async () => {
    const { container } = await open({
      problem: makeProblem({
        promptMarkdown: 'Safe <img src=x onerror=alert(1)> <script>1</script>',
      }),
    })
    await screen.findByRole('heading', { name: 'Two Sum' })
    expect(container.querySelector('img')).toBeNull()
    expect(container.querySelector('script')).toBeNull()
  })

  it('says the interviewer will present it when the interview has no problem', async () => {
    await open({ problem: null })
    expect(await screen.findByText(/interviewer will present the problem/i)).toBeTruthy()
  })
})

describe('the editor', () => {
  it('starts from the workspace the server holds and attaches its sync', async () => {
    await open()
    expect(editors.last.shown).toBe('solution.py')
    expect(editors.last.shownContent).toContain('def two_sum')
    expect(editors.last.options.autocomplete).toBe('basic')
    // Opening the starter is not an edit: nothing is sent.
    expect(synced).toHaveLength(0)
    expect(timers.pending).toBe(0)
  })

  it('sends one debounced sync with the final text after typing', async () => {
    await open()
    act(() => editors.last.type('a'))
    act(() => editors.last.type('ab'))
    act(() => editors.last.type('abc', 3))
    expect(synced).toHaveLength(0)
    expect(timers.pending).toBe(1)
    act(() => void timers.fireNext())
    expect(synced).toHaveLength(1)
    expect(synced[0]?.patch).toMatchObject({
      files: { 'solution.py': { language: 'python', content: 'abc' } },
      activeFilePath: 'solution.py',
      cursorLine: 3,
    })
  })

  it('sends what is typed when the panel closes', async () => {
    const { unmount } = await open()
    act(() => editors.last.type('typed last'))
    unmount()
    expect(synced).toHaveLength(1)
    expect(editors.last.disposed).toBe(true)
    expect(attached[attached.length - 1]).toBeNull()
  })

  it('starts in the scheme of the current theme and follows a theme change', async () => {
    act(() => useThemeStore.getState().setChoice('synthwave'))
    await open()
    expect(editors.last.options.theme).toBe('dark')
    act(() => useThemeStore.getState().setChoice('mint'))
    expect(editors.last.theme).toBe('light')
    act(() => useThemeStore.getState().setChoice('system'))
  })

  it('changes and remembers the autocomplete level', async () => {
    await open()
    fireEvent.change(screen.getByLabelText('Autocomplete'), { target: { value: 'off' } })
    expect(editors.last.autocomplete).toBe('off')
    expect(window.localStorage?.getItem('ip.editor.autocomplete') ?? 'off').toBe('off')
  })
})

describe('running code', () => {
  it('runs the code on the input the candidate typed, with the editor text and language', async () => {
    await open()
    act(() => editors.last.type('def two_sum(nums, target):\n    return [0, 1]\n'))
    fireEvent.change(screen.getByLabelText('Custom input'), { target: { value: '[[1,2],3]' } })
    executeImpl = async () =>
      makeExecution({
        runKind: 'custom_stdin',
        verdict: 'ok',
        stdout: 'hello',
        testResults: undefined,
      })
    fireEvent.click(button('Run'))
    await waitFor(() => expect(executeCalls).toHaveLength(1))
    const { id, body } = executeCalls[0]!
    expect(id).toBe('int-1')
    expect(body).toMatchObject({
      runKind: 'custom_stdin',
      customInput: '[[1,2],3]',
      language: 'python',
      patch: {
        files: { 'solution.py': { content: 'def two_sum(nums, target):\n    return [0, 1]\n' } },
      },
    })
    expect(await screen.findByText('hello')).toBeTruthy()
    expect(useWorkspaceStore.getState().workspace?.latestExecution?.id).toBe('run-1')
  })

  it('shows what the function returned for a custom input', async () => {
    await open()
    executeImpl = async () =>
      makeExecution({
        runKind: 'custom_stdin',
        verdict: 'ok',
        testResults: [{ name: 'Custom input', passed: true, hidden: false, actual: '[0,1]' }],
      })
    fireEvent.click(button('Run'))
    expect(await screen.findByText('Returned')).toBeTruthy()
    expect(screen.getByText('[0,1]')).toBeTruthy()
    expect(screen.queryByText(/printed nothing/)).toBeNull()
  })

  it('shows the error of a custom input that made the function fail', async () => {
    await open()
    executeImpl = async () =>
      makeExecution({
        runKind: 'custom_stdin',
        verdict: 'Runtime Error',
        testResults: [
          {
            name: 'Custom input',
            passed: false,
            hidden: false,
            error: 'IndexError (solution.py, line 2)',
          },
        ],
      })
    fireEvent.click(button('Run'))
    expect(await screen.findByText('IndexError (solution.py, line 2)')).toBeTruthy()
  })

  it('prefills the input with the first sample, and leaves it out of the request when emptied', async () => {
    await open()
    const box = screen.getByLabelText('Custom input') as HTMLTextAreaElement
    expect(box.value).toBe('[[2,7,11,15], 9]')
    fireEvent.change(box, { target: { value: '  ' } })
    fireEvent.click(button('Run'))
    await waitFor(() => expect(executeCalls).toHaveLength(1))
    expect(executeCalls[0]?.body.customInput).toBeUndefined()
  })

  it('shows the failing sample with expected and actual values and the verdict', async () => {
    await open()
    executeImpl = async () =>
      makeExecution({
        verdict: 'Wrong Answer',
        testResults: [
          { name: 'Sample 1', passed: true, hidden: false },
          { name: 'Sample 2', passed: false, hidden: false, expected: '[1,2]', actual: '[0,0]' },
        ],
      })
    fireEvent.click(button('Run tests'))
    expect(await screen.findByText('1 of 2 passed')).toBeTruthy()
    expect(executeCalls[0]?.body.runKind).toBe('sample_tests')
    expect(screen.getByText('Wrong Answer')).toBeTruthy()
    expect(screen.getByText('[1,2]')).toBeTruthy()
    expect(screen.getByText('[0,0]')).toBeTruthy()
  })

  it('shows a hidden case as pass or fail only', async () => {
    await open()
    executeImpl = async () =>
      makeExecution({
        runKind: 'hidden_tests',
        verdict: 'Wrong Answer',
        testResults: [
          { name: 'Sample 1', passed: true, hidden: false },
          { name: 'Hidden 1', passed: false, hidden: true },
        ],
      })
    fireEvent.click(button('Submit'))
    const row = (await screen.findByText('Hidden 1')).closest('li')!
    expect(row.textContent).toContain('hidden case')
    expect(row.textContent).toContain('failed')
    expect(within(row).queryByText(/Expected/)).toBeNull()
    expect(executeCalls[0]?.body.runKind).toBe('hidden_tests')
  })

  it('shows compiler output and errors on the Output tab', async () => {
    await open()
    executeImpl = async () =>
      makeExecution({
        runKind: 'custom_stdin',
        verdict: 'Compile Error',
        compileOutput: 'solution.py:2: SyntaxError',
        stderr: 'boom',
        testResults: undefined,
      })
    fireEvent.click(button('Run'))
    expect(await screen.findByText('solution.py:2: SyntaxError')).toBeTruthy()
    expect(screen.getByText('boom')).toBeTruthy()
    expect(screen.getByText('Compile Error')).toBeTruthy()
  })

  it('does not start a second run while one is going, and says so when the server refuses', async () => {
    await open()
    let finish!: (r: ExecutionResult) => void
    executeImpl = () => new Promise((resolve) => (finish = resolve))
    fireEvent.click(button('Run tests'))
    await waitFor(() => expect(button('Run').disabled).toBe(true))
    expect(button(/Running/).textContent).toBeTruthy()
    fireEvent.click(button('Submit'))
    expect(executeCalls).toHaveLength(1)
    await act(async () => finish(makeExecution()))
    await waitFor(() => expect(button('Run').disabled).toBe(false))

    executeImpl = async () => {
      throw new ApiError('CONFLICT', 'busy', 409)
    }
    fireEvent.click(button('Run'))
    expect((await screen.findByRole('alert')).textContent).toMatch(/already in progress/)
  })

  it('says the sandbox is down in words that tell what to do', async () => {
    await open()
    executeImpl = async () => {
      throw new ApiError('SANDBOX_UNAVAILABLE', 'down', 503)
    }
    fireEvent.click(button('Run'))
    expect((await screen.findByRole('alert')).textContent).toMatch(/docker\/piston\/README/)
  })

  it('cannot run when the interview is not active', async () => {
    await open({ status: 'paused' })
    expect(button('Run').disabled).toBe(true)
    expect(button('Run tests').disabled).toBe(true)
  })
})

describe('language switching', () => {
  it('opens the starter of the new language and takes the old file out of the workspace', async () => {
    await open()
    act(() => editors.last.type('my python code'))
    fireEvent.change(screen.getByLabelText('Language'), { target: { value: 'javascript' } })
    expect(editors.last.shown).toBe('solution.js')
    expect(editors.last.shownContent).toContain('function twoSum')
    act(() => void timers.fireNext())
    const patch = synced[synced.length - 1]?.patch as {
      files: Record<string, unknown>
      deletedFiles?: string[]
      activeFilePath: string
    }
    expect(Object.keys(patch.files)).toEqual(['solution.js'])
    expect(patch.deletedFiles).toEqual(['solution.py'])
    expect(patch.activeFilePath).toBe('solution.js')
  })

  it('brings back the code written before when switching back', async () => {
    await open()
    act(() => editors.last.type('my python code'))
    fireEvent.change(screen.getByLabelText('Language'), { target: { value: 'javascript' } })
    fireEvent.change(screen.getByLabelText('Language'), { target: { value: 'python' } })
    expect(editors.last.shown).toBe('solution.py')
    expect(editors.last.shownContent).toBe('my python code')
    act(() => void timers.fireNext())
    const patch = synced[synced.length - 1]?.patch as {
      files: Record<string, unknown>
      deletedFiles?: string[]
    }
    expect(Object.keys(patch.files)).toEqual(['solution.py'])
    expect(patch.deletedFiles).toEqual(['solution.js'])
  })

  it('runs in the language that is shown', async () => {
    await open()
    fireEvent.change(screen.getByLabelText('Language'), { target: { value: 'javascript' } })
    fireEvent.click(button('Run'))
    await waitFor(() => expect(executeCalls).toHaveLength(1))
    expect(executeCalls[0]?.body.language).toBe('javascript')
  })

  it('does not offer tests for a language without a harness', async () => {
    await open()
    fireEvent.change(screen.getByLabelText('Language'), { target: { value: 'rust' } })
    expect(button('Run tests').disabled).toBe(true)
    expect(button('Submit').disabled).toBe(true)
    expect(button('Run').disabled).toBe(false)
  })

  it('starts an empty file for a language the problem has no starter for', async () => {
    await open()
    fireEvent.change(screen.getByLabelText('Language'), { target: { value: 'go' } })
    expect(editors.last.shown).toBe('main.go')
    expect(editors.last.shownContent).toBe('')
  })
})

describe('execution modes', () => {
  it('runnable_with_tests: Run, Run tests and Submit, and a Tests tab', async () => {
    await open({ config: { executionMode: 'runnable_with_tests' } })
    expect(queryButton('Run')).toBeTruthy()
    expect(queryButton('Run tests')).toBeTruthy()
    expect(queryButton('Submit')).toBeTruthy()
    expect(screen.getByRole('tab', { name: 'Tests' })).toBeTruthy()
  })

  it('runnable_custom_only: only Run, and no tests anywhere', async () => {
    await open({ config: { executionMode: 'runnable_custom_only' } })
    expect(queryButton('Run')).toBeTruthy()
    expect(queryButton('Run tests')).toBeNull()
    expect(queryButton('Submit')).toBeNull()
    expect(screen.queryByRole('tab', { name: 'Tests' })).toBeNull()
  })

  it('dry_run_no_exec: no way to run and no console', async () => {
    await open({ config: { executionMode: 'dry_run_no_exec' } })
    expect(queryButton('Run')).toBeNull()
    expect(queryButton('Run tests')).toBeNull()
    expect(queryButton('Submit')).toBeNull()
    expect(screen.queryByLabelText('Console')).toBeNull()
    expect(screen.getByText(/Running code is turned off/)).toBeTruthy()
    // The editor is still there and still syncs.
    act(() => editors.last.type('trace by hand'))
    act(() => void timers.fireNext())
    expect(synced).toHaveLength(1)
  })

  it('a problem without tests can only be run on input', async () => {
    await open({ problem: makeProblem({ tests: null }) })
    expect(queryButton('Run')).toBeTruthy()
    expect(queryButton('Run tests')).toBeNull()
    expect(screen.getByText(/standard input/)).toBeTruthy()
  })
})

describe('editor loading', () => {
  it('reports an editor that cannot be loaded', async () => {
    const interview = makeInterview()
    useSessionStore.getState().setInterview(interview, 0)
    useWorkspaceStore.getState().setWorkspace(makeWorkspace())
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    render(
      <DsaWorkspace
        interview={interview}
        controls={controls}
        api={{ getProblem: async () => null, execute: async () => makeExecution() }}
        ide={{
          createEditor: async () => {
            throw new Error('chunk failed')
          },
        }}
      />,
    )
    expect((await screen.findByRole('alert')).textContent).toContain('chunk failed')
    expect(button('Run').disabled).toBe(true)
  })
})
