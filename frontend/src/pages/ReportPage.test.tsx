// The report: scorecard, evidence, replay, and the wait for a scorecard that is still being made.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { InterviewDetailDto, ReplaySnapshotDto } from '@ip/shared'
import { makeDetail, makeInterview, makeScorecard, makeSnapshot, makeTurn } from '../test/fakes'
import { evaluationPollInterval } from '../services/queries'
import { ReportPage } from './ReportPage'
import { axeViolations } from '../test/axe'

interface Backend {
  detail: InterviewDetailDto
  snapshots: ReplaySnapshotDto[]
  /** Detail responses to give before `detail`, one per request. */
  queue: InterviewDetailDto[]
  calls: { method: string; url: string }[]
  endResponse: () => Response
}

let backend: Backend

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

const turns = [
  makeTurn(0, { contentText: 'Welcome. Here is Two Sum.' }),
  makeTurn(1, { contentText: 'Can the array contain duplicates?', snapshotId: 's1' }),
  makeTurn(2, { contentText: 'Yes it can.' }),
  makeTurn(3, { contentText: 'I will use a hash map.', snapshotId: 's2' }),
]
const FIRST = 'def two_sum(nums, target):\n    return []\n'
const SECOND = 'def two_sum(nums, target):\n    seen = {}\n    seen[n] = i\n    return []\n'

beforeEach(() => {
  backend = {
    detail: makeDetail({ turns }),
    snapshots: [
      makeSnapshot('s1', 1, FIRST),
      makeSnapshot('s2', 2, SECOND, {
        latestExecution: {
          id: 'run-1',
          runKind: 'hidden_tests',
          runnerId: 'fake',
          language: 'python',
          verdict: 'Wrong Answer',
          stdout: '',
          stderr: '',
          testResults: [
            { name: 'sample 1', passed: false, hidden: false, expected: '[0, 1]', actual: '[]' },
            { name: 'hidden 1', passed: false, hidden: true },
            { name: 'sample 2', passed: true, hidden: false },
          ],
          durationMs: 12,
          createdAt: 1,
        },
      }),
    ],
    queue: [],
    calls: [],
    endResponse: () =>
      json(
        {
          data: {
            interview: makeInterview({ status: 'evaluating' }),
            evaluationState: { state: 'running' },
          },
        },
        202,
      ),
  }
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET'
      backend.calls.push({ method, url })
      if (method === 'POST' && url.endsWith('/end')) return backend.endResponse()
      if (url.endsWith('/replay')) return json({ data: { snapshots: backend.snapshots } })
      if (url === '/api/v1/interviews/int-1') {
        return json({ data: backend.queue.shift() ?? backend.detail })
      }
      return json({ error: { code: 'NOT_FOUND', message: 'Interview not found' } }, 404)
    }),
  )
  window.history.replaceState(null, '', '/interviews/int-1/report')
  // jsdom has no layout: scrolling is a no-op.
  Element.prototype.scrollIntoView = vi.fn()
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function renderReport(id = 'int-1', pollMs = 10) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <ReportPage interviewId={id} pollMs={pollMs} />
    </QueryClientProvider>,
  )
}

const replayTurn = (text: string) =>
  screen.getAllByTestId('replay-turn').find((el) => el.textContent?.includes(text)) as HTMLElement

describe('the scorecard', () => {
  it('shows the result, the summary and every dimension with its score and evidence', async () => {
    renderReport()
    expect((await screen.findByTestId('hire-signal')).textContent).toBe('Lean hire')
    expect(screen.getByLabelText('Overall score 62 out of 100')).toBeTruthy()
    expect(screen.getByText('You reached a working solution after one hint.')).toBeTruthy()

    const dimensions = screen.getAllByTestId('dimension')
    expect(dimensions).toHaveLength(3)
    const first = within(dimensions[0]!)
    expect(first.getByText('Problem clarification')).toBeTruthy()
    expect(first.getByLabelText('4 out of 5')).toBeTruthy()
    expect(first.getByText('Can the array contain duplicates?')).toBeTruthy()
    expect(
      screen.getByRole('img', {
        name: /Dimension scores: Problem clarification 4 of 5, Coding fluency 2 of 5/,
      }),
    ).toBeTruthy()
  })

  it('lists strengths, improvements with the suggested rewrite, and renders the reference solution', async () => {
    renderReport()
    await screen.findByTestId('hire-signal')
    expect(screen.getByText('Asked about duplicates before coding.')).toBeTruthy()
    expect(screen.getByText('State complexity earlier')).toBeTruthy()
    expect(screen.getByLabelText('Suggested rewrite').textContent).toBe('seen = {}  # O(n) space')
    // Markdown, not raw text.
    expect(screen.getByText('hash map').tagName).toBe('STRONG')
  })

  it('does not link a quote that could not be placed in the conversation or the code', async () => {
    renderReport()
    await screen.findByTestId('hire-signal')
    const dimension = within(screen.getAllByTestId('dimension')[2]!)
    expect(dimension.getByText('an unplaced quote')).toBeTruthy()
    expect(dimension.queryByRole('button')).toBeNull()
  })
})

describe('the replay', () => {
  it('starts on the final workspace', async () => {
    renderReport()
    await screen.findByText('Final workspace')
    await waitFor(() =>
      expect(screen.getByLabelText('Code of solution.py').textContent).toContain('seen = {}'),
    )
  })

  it('shows the code and run as they were at the turn that is clicked', async () => {
    renderReport()
    await screen.findByText('Final workspace')
    await waitFor(() => expect(screen.getAllByTestId('replay-turn')).toHaveLength(4))

    fireEvent.click(replayTurn('Can the array contain duplicates?'))
    expect(screen.getByText('Workspace at turn 1')).toBeTruthy()
    const code = screen.getByLabelText('Code of solution.py')
    expect(code.textContent).toContain('return []')
    expect(code.textContent).not.toContain('seen = {}')
    expect(screen.queryByTestId('run-verdict')).toBeNull() // no run yet at turn 1
    expect(replayTurn('Can the array contain duplicates?').getAttribute('aria-current')).toBe(
      'true',
    )

    fireEvent.click(replayTurn('I will use a hash map.'))
    expect(screen.getByLabelText('Code of solution.py').textContent).toContain('seen = {}')
    expect(screen.getByTestId('run-verdict').textContent).toBe('Wrong Answer')
    expect(screen.getByText(/1\/3 tests passed|1\/3/)).toBeTruthy()
    expect(screen.getByText(/sample 1: expected \[0, 1\], got \[\]/)).toBeTruthy()
    expect(screen.getByText('hidden 1 (hidden case)')).toBeTruthy()
    expect(screen.getByText(/changed/)).toBeTruthy()
  })

  it('shows an interviewer reply the state its question was about', async () => {
    renderReport()
    await waitFor(() => expect(screen.getAllByTestId('replay-turn')).toHaveLength(4))
    fireEvent.click(replayTurn('Yes it can.'))
    expect(screen.getByLabelText('Code of solution.py').textContent).not.toContain('seen = {}')
  })

  it('says when nothing had been saved yet', async () => {
    renderReport()
    await waitFor(() => expect(screen.getAllByTestId('replay-turn')).toHaveLength(4))
    fireEvent.click(replayTurn('Welcome. Here is Two Sum.'))
    expect(screen.getByText('Nothing had been saved at this point of the interview.')).toBeTruthy()
  })

  it('marks the moments the scorecard picked out', async () => {
    renderReport()
    expect(await screen.findByText('Found the hash map idea')).toBeTruthy()
  })

  it('jumps to a turn from evidence, and to a line of the final code from code evidence', async () => {
    renderReport()
    await screen.findByTestId('hire-signal')
    await waitFor(() => expect(screen.getAllByTestId('replay-turn')).toHaveLength(4))

    fireEvent.click(screen.getByRole('button', { name: 'Show Turn 1 in the replay' }))
    expect(replayTurn('Can the array contain duplicates?').getAttribute('aria-current')).toBe(
      'true',
    )
    expect(Element.prototype.scrollIntoView).toHaveBeenCalled()

    fireEvent.click(screen.getByRole('button', { name: 'Show solution.py:3 in the replay' }))
    expect(screen.getByText('Final workspace')).toBeTruthy()
    const focused = document.querySelector('[data-focus="true"]')
    expect(focused?.textContent).toContain('seen[n] = i')
  })
})

describe('waiting for the scorecard', () => {
  const running = () =>
    makeDetail({
      turns,
      interview: makeInterview({ status: 'evaluating' }),
      evaluation: null,
      evaluationState: { state: 'running' },
    })

  it('waits, asks again, and shows the scorecard when it is ready', async () => {
    backend.queue = [running(), running()]
    renderReport()
    expect(await screen.findByText('Writing your scorecard…')).toBeTruthy()
    expect(await screen.findByTestId('hire-signal', {}, { timeout: 3000 })).toBeTruthy()
    const detailCalls = backend.calls.filter((c) => c.url === '/api/v1/interviews/int-1')
    expect(detailCalls.length).toBeGreaterThanOrEqual(3)
  })

  it('polls only while the scorecard is being written', () => {
    expect(evaluationPollInterval(running(), 2000)).toBe(2000)
    expect(evaluationPollInterval(makeDetail(), 2000)).toBe(false)
    expect(
      evaluationPollInterval(
        makeDetail({ evaluation: null, evaluationState: { state: 'failed', message: 'x' } }),
        2000,
      ),
    ).toBe(false)
    expect(evaluationPollInterval(undefined, 2000)).toBe(false)
  })

  it('shows why it failed and starts it again on request', async () => {
    backend.detail = makeDetail({
      turns,
      interview: makeInterview({ status: 'evaluating' }),
      evaluation: null,
      evaluationState: { state: 'failed', message: 'The AI returned an unusable scorecard twice.' },
    })
    renderReport()
    const alert = await screen.findByRole('alert')
    expect(alert.textContent).toContain('The AI returned an unusable scorecard twice.')

    backend.queue = [running()]
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
    await waitFor(() =>
      expect(
        backend.calls.some((c) => c.method === 'POST' && c.url.endsWith('/interviews/int-1/end')),
      ).toBe(true),
    )
    expect(await screen.findByText('Writing your scorecard…')).toBeTruthy()
  })
})

describe('other states', () => {
  it('points back to an interview that is still running', async () => {
    backend.detail = makeDetail({
      interview: makeInterview({ status: 'active' }),
      evaluation: null,
      evaluationState: { state: 'none' },
    })
    renderReport()
    expect(await screen.findByText(/still in progress/)).toBeTruthy()
    expect(screen.getByRole('link', { name: 'Back to the interview' }).getAttribute('href')).toBe(
      '/interviews/int-1',
    )
  })

  it('explains an interview that ended without any answer', async () => {
    backend.detail = makeDetail({
      interview: makeInterview({ status: 'abandoned' }),
      evaluation: null,
      evaluationState: { state: 'none' },
    })
    renderReport()
    expect(await screen.findByText(/nothing to score/)).toBeTruthy()
  })

  it('says so when the interview does not exist', async () => {
    renderReport('missing')
    expect(await screen.findByText(/does not exist/)).toBeTruthy()
  })

  it('reports a replay that cannot be loaded without hiding the scorecard', async () => {
    const original = globalThis.fetch
    vi.stubGlobal('fetch', async (url: string, init?: RequestInit) =>
      url.endsWith('/replay')
        ? json({ error: { code: 'INTERNAL_ERROR', message: 'boom' } }, 500)
        : original(url, init),
    )
    renderReport()
    expect(await screen.findByTestId('hire-signal')).toBeTruthy()
    expect(await screen.findByText(/Could not load the replay: boom/)).toBeTruthy()
  })
})

describe('scorecard content from the server is shown as text', () => {
  it('does not run markup in a quote or the reference solution', async () => {
    backend.detail = makeDetail({
      turns,
      evaluation: makeScorecard({
        executiveSummary: '<img src=x onerror="alert(1)">',
        referenceSolutionMarkdown: '<script>alert(1)</script>\n\nSafe text.',
      }),
    })
    renderReport()
    await screen.findByTestId('hire-signal')
    expect(document.querySelector('img')).toBeNull()
    expect(document.querySelector('script')).toBeNull()
    expect(screen.getByText('<img src=x onerror="alert(1)">')).toBeTruthy()
  })
})

describe('the replay of a design round', () => {
  const TOPOLOGY = 'Components (2):\n  [n1] box: "API Gateway"\n  [n2] box: "Cache"'

  function designSnapshot(withImage: boolean): ReplaySnapshotDto {
    return {
      ...makeSnapshot('s2', 2, '', {
        files: {},
        activeFilePath: null,
        whiteboardTopologyText: TOPOLOGY,
        notes: { requirements: 'Redirects must be fast', estimation: '   ' },
      }),
      whiteboardImage: withImage,
    }
  }

  it('shows the picture of the board, what the interviewer read from it, and the notes', async () => {
    backend.snapshots = [designSnapshot(true)]
    renderReport()
    const image = (await screen.findByAltText(
      'The whiteboard at this point of the interview',
    )) as HTMLImageElement
    expect(image.getAttribute('src')).toBe('/api/v1/interviews/int-1/snapshots/s2/whiteboard.png')
    expect(screen.getByText(/API Gateway/)).toBeTruthy()
    expect(screen.getByText('Requirements notes')).toBeTruthy()
    expect(screen.getByText('Redirects must be fast')).toBeTruthy()
    // A note with only blanks is not shown.
    expect(screen.queryByText('Estimation notes')).toBeNull()
    expect(screen.queryByText('No files in this state.')).toBeNull()
  })

  it('shows the text of the board when there is no picture, and does not call it missing files', async () => {
    backend.snapshots = [designSnapshot(false)]
    renderReport()
    await screen.findByText(/API Gateway/)
    expect(screen.queryByAltText(/whiteboard/i)).toBeNull()
    expect(screen.queryByText('No files in this state.')).toBeNull()
  })

  it('says the replay shows the whiteboard, not code, for a design round', async () => {
    backend.detail = {
      ...backend.detail,
      interview: { ...backend.detail.interview, roundType: 'hld' },
    }
    backend.snapshots = [designSnapshot(true)]
    renderReport()
    await screen.findByText(/API Gateway/)
    expect(screen.getByText(/see the whiteboard and notes at that moment/)).toBeTruthy()
    expect(screen.queryByText(/your code and test results/)).toBeNull()
  })

  it('falls back to the text when the picture cannot be loaded', async () => {
    backend.snapshots = [designSnapshot(true)]
    renderReport()
    const image = await screen.findByAltText('The whiteboard at this point of the interview')
    fireEvent.error(image)
    expect(screen.queryByAltText('The whiteboard at this point of the interview')).toBeNull()
    expect(screen.getByText(/API Gateway/)).toBeTruthy()
  })
})

describe('accessibility', () => {
  it('has no automated violations on a finished report with its replay', async () => {
    renderReport()
    await screen.findByTestId('hire-signal')
    await screen.findAllByTestId('replay-turn')
    expect(await axeViolations()).toEqual([])
  })

  it('has no duplicate landmarks when several improvements carry a rewrite', async () => {
    backend.detail = makeDetail({
      turns,
      evaluation: makeScorecard({
        improvements: [
          { title: 'One', detail: 'First.', suggestedRewrite: 'a = 1' },
          { title: 'Two', detail: 'Second.', suggestedRewrite: 'b = 2' },
          { title: 'Three', detail: 'Third.', suggestedRewrite: 'c = 3' },
        ],
      }),
    })
    renderReport()
    await screen.findByTestId('hire-signal')
    expect(screen.getAllByLabelText('Suggested rewrite')).toHaveLength(3)
    expect(await axeViolations()).toEqual([])
  })
})
