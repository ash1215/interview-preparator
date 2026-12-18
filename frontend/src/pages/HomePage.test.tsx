// The home page: setup warnings, the schema-driven round form, and the interview history.
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { RoundBlueprintDto, RuntimeCapabilities } from '@ip/shared'
import { capabilityIssues } from '../components/CapabilityBanner'
import { makeInterview, makeSummary } from '../test/fakes'
import { HomePage } from './HomePage'
import { axeViolations } from '../test/axe'

const DSA: RoundBlueprintDto = {
  roundType: 'dsa',
  label: 'DSA / coding',
  initialPhase: 'clarify',
  defaults: {
    difficulty: 'medium',
    problemSource: 'curated_bank',
    topics: ['surprise_me'],
    durationMinutes: 45,
  },
  configSchema: {
    type: 'object',
    properties: {
      difficulty: { type: 'string', enum: ['easy', 'medium', 'hard', 'adaptive'] },
      problemSource: { type: 'string', enum: ['curated_bank', 'ai_generated', 'custom_paste'] },
      topics: {
        type: 'array',
        minItems: 1,
        items: { type: 'string', enum: ['arrays', 'graphs', 'surprise_me'] },
      },
      durationMinutes: {
        anyOf: [
          { type: 'number', const: 30 },
          { type: 'number', const: 45 },
        ],
      },
    },
  },
}

const LLD: RoundBlueprintDto = {
  roundType: 'lld',
  label: 'Low-level design',
  initialPhase: 'requirements',
  defaults: { extensibilityTwist: true, language: 'java' },
  configSchema: {
    type: 'object',
    properties: {
      extensibilityTwist: { type: 'boolean' },
      language: { type: 'string', enum: ['java', 'python'] },
    },
  },
}

function capabilities(overrides: Partial<RuntimeCapabilities> = {}): RuntimeCapabilities {
  return {
    checkedAt: 1,
    providers: [
      {
        id: 'claude-cli',
        label: 'Claude Code CLI',
        available: true,
        path: '/bin/claude',
        version: '2.0',
        authenticated: true,
        hint: null,
      },
      {
        id: 'cursor-cli',
        label: 'Cursor Agent CLI',
        available: true,
        path: '/bin/agent',
        version: '1.0',
        authenticated: true,
        hint: null,
      },
    ],
    sandbox: { url: 'http://127.0.0.1:5003', reachable: true, runtimeCount: 4 },
    stt: { url: 'http://127.0.0.1:5004', reachable: false },
    tts: { engine: 'kokoro-js (in-process)', ready: false, path: '', hint: null },
    vad: { engine: 'silero-vad (onnx)', ready: false, path: '', hint: null },
    endpoints: { bindHost: '127.0.0.1', backend: '', frontend: '', piston: '', stt: '' },
    ...overrides,
  }
}

interface Backend {
  caps: RuntimeCapabilities
  interviews: ReturnType<typeof makeSummary>[]
  createResponse: () => Response
  calls: { method: string; url: string; body?: unknown }[]
}

let backend: Backend

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

beforeEach(() => {
  backend = {
    caps: capabilities(),
    interviews: [],
    createResponse: () => json({ data: makeInterview({ id: 'new-1' }) }, 201),
    calls: [],
  }
  vi.stubGlobal(
    'fetch',
    vi.fn(async (url: string, init?: RequestInit) => {
      const method = init?.method ?? 'GET'
      const body = init?.body ? JSON.parse(String(init.body)) : undefined
      backend.calls.push({ method, url, body })
      if (url.startsWith('/api/v1/health/capabilities')) return json({ data: backend.caps })
      if (url === '/api/v1/rounds/blueprints') return json({ data: [DSA, LLD] })
      if (method === 'POST' && url === '/api/v1/interviews') return backend.createResponse()
      if (method === 'DELETE') {
        const id = url.split('/').pop()
        backend.interviews = backend.interviews.filter((i) => i.id !== id)
        return new Response(null, { status: 204 })
      }
      if (url.startsWith('/api/v1/interviews')) {
        // Filters the way the server does, so the page's query string is what is under test.
        const q = new URL(url, 'http://localhost').searchParams
        const from = q.get('from')
        const to = q.get('to')
        const rows = backend.interviews.filter(
          (i) =>
            (!q.get('roundType') || i.roundType === q.get('roundType')) &&
            (!q.get('hireSignal') || i.hireSignal === q.get('hireSignal')) &&
            (from === null || i.createdAt >= Number(from)) &&
            (to === null || i.createdAt < Number(to)),
        )
        return json({ data: rows })
      }
      return json({ error: { code: 'NOT_FOUND', message: 'no route' } }, 404)
    }),
  )
  window.history.replaceState(null, '', '/')
})

afterEach(() => {
  vi.unstubAllGlobals()
  vi.restoreAllMocks()
})

function renderHome() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } })
  return render(
    <QueryClientProvider client={client}>
      <HomePage />
    </QueryClientProvider>,
  )
}

const posts = () => backend.calls.filter((c) => c.method === 'POST')

describe('capabilityIssues', () => {
  it('is empty when everything works', () => {
    expect(capabilityIssues(capabilities())).toEqual([])
  })

  it('names a missing CLI and passes on the fix from the backend', () => {
    const caps = capabilities()
    caps.providers[0] = {
      ...caps.providers[0]!,
      available: false,
      authenticated: null,
      hint: 'Install it with `npm install -g @anthropic-ai/claude-code`.',
    }
    expect(capabilityIssues(caps)).toEqual([
      {
        key: 'claude-cli-missing',
        severity: 'warning',
        text: 'Claude Code CLI is not installed, so it cannot run an interview.',
        fix: 'Install it with `npm install -g @anthropic-ai/claude-code`.',
      },
    ])
  })

  it('tells apart a signed-out CLI, and treats an unknown sign-in state as fine', () => {
    const caps = capabilities()
    caps.providers[0] = {
      ...caps.providers[0]!,
      authenticated: false,
      hint: 'Run `claude auth login`.',
    }
    caps.providers[1] = { ...caps.providers[1]!, authenticated: null }
    expect(capabilityIssues(caps).map((i) => i.key)).toEqual(['claude-cli-auth'])
  })

  it('mentions an unreachable code runner as information, not a warning', () => {
    const caps = capabilities({
      sandbox: { url: 'http://127.0.0.1:5003', reachable: false, runtimeCount: null },
    })
    expect(capabilityIssues(caps)).toMatchObject([{ key: 'sandbox', severity: 'info' }])
  })
})

describe('setup banner', () => {
  it('shows nothing when the machine is ready', async () => {
    renderHome()
    await screen.findByRole('form', { name: 'Start an interview' })
    expect(screen.queryByLabelText('Setup issues')).toBeNull()
  })

  it('shows the fix for a missing CLI and re-checks on request', async () => {
    backend.caps.providers[1] = {
      ...backend.caps.providers[1]!,
      available: false,
      authenticated: null,
      hint: 'Install it with `curl https://cursor.com/install -fsS | bash`.',
    }
    renderHome()
    const banner = await screen.findByLabelText('Setup issues')
    expect(within(banner).getByText(/Cursor Agent CLI is not installed/)).toBeTruthy()
    expect(within(banner).getByText(/curl https:\/\/cursor.com\/install/)).toBeTruthy()

    backend.caps = capabilities()
    fireEvent.click(within(banner).getByRole('button', { name: 'Check again' }))
    await waitFor(() => expect(screen.queryByLabelText('Setup issues')).toBeNull())
    expect(backend.calls.some((c) => c.url === '/api/v1/health/capabilities?refresh=true')).toBe(
      true,
    )
  })
})

describe('round form', () => {
  it('builds the options from the blueprint schema', async () => {
    renderHome()
    await screen.findByRole('form', { name: 'Start an interview' })
    const difficulty = screen.getByLabelText('Difficulty') as HTMLSelectElement
    expect(Array.from(difficulty.options).map((o) => o.textContent)).toEqual([
      'Easy',
      'Medium',
      'Hard',
      'Adaptive',
    ])
    expect(difficulty.value).toBe('medium')
    expect((screen.getByLabelText('Duration minutes') as HTMLSelectElement).value).toBe('45')
    expect((screen.getByLabelText('Surprise me') as HTMLInputElement).checked).toBe(true)
  })

  it('sends the defaults plus the edits, with the chosen provider, and opens the new interview', async () => {
    renderHome()
    await screen.findByRole('form', { name: 'Start an interview' })

    fireEvent.change(screen.getByLabelText('Difficulty'), { target: { value: 'hard' } })
    fireEvent.change(screen.getByLabelText('Duration minutes'), { target: { value: '30' } })
    fireEvent.click(screen.getByLabelText('Arrays'))
    fireEvent.click(screen.getByLabelText('Surprise me')) // off again
    fireEvent.change(screen.getByLabelText('AI interviewer'), { target: { value: 'cursor-cli' } })
    fireEvent.change(screen.getByLabelText('Model (optional)'), { target: { value: ' gpt-5 ' } })
    fireEvent.click(screen.getByRole('button', { name: 'Start interview' }))

    await waitFor(() => expect(window.location.pathname).toBe('/interviews/new-1'))
    expect(posts()[0]?.body).toEqual({
      roundType: 'dsa',
      config: {
        difficulty: 'hard',
        problemSource: 'curated_bank',
        topics: ['arrays'],
        durationMinutes: 30, // a number, not "30"
      },
      aiProviderId: 'cursor-cli',
      aiModel: 'gpt-5',
      voice: { enabled: false },
    })
  })

  it('fills the fields from a preset, sends them, and falls back to Custom once a field is edited', async () => {
    renderHome()
    await screen.findByRole('form', { name: 'Start an interview' })

    // This page's blueprints are DSA and LLD, so the DSA preset is the one on offer here.
    fireEvent.change(screen.getByLabelText('Preset'), { target: { value: 'faang-dsa-45' } })
    expect((screen.getByLabelText('Difficulty') as HTMLSelectElement).value).toBe('hard')
    expect((screen.getByLabelText('Duration minutes') as HTMLSelectElement).value).toBe('45')

    fireEvent.click(screen.getByRole('button', { name: 'Start interview' }))
    await waitFor(() => expect(posts()).toHaveLength(1))
    expect(posts()[0]?.body).toMatchObject({
      roundType: 'dsa',
      config: { difficulty: 'hard', durationMinutes: 45, hintPolicy: 'strict_none' },
    })

    // Touching a field makes the setup custom again, so the preset name stops describing it.
    fireEvent.change(screen.getByLabelText('Difficulty'), { target: { value: 'easy' } })
    expect((screen.getByLabelText('Preset') as HTMLSelectElement).value).toBe('')
  })

  it('does not offer a preset for a round the server does not have', async () => {
    renderHome()
    await screen.findByRole('form', { name: 'Start an interview' })
    const options = within(screen.getByLabelText('Preset')).getAllByRole('option')
    expect(options.map((o) => o.textContent)).toEqual(['Custom', 'FAANG-style 45-min DSA'])
  })

  it("switches round type, drops the edits and shows that round's options", async () => {
    renderHome()
    await screen.findByRole('form', { name: 'Start an interview' })
    fireEvent.change(screen.getByLabelText('Difficulty'), { target: { value: 'hard' } })
    fireEvent.click(screen.getByRole('tab', { name: 'Low-level design' }))

    expect(screen.queryByLabelText('Difficulty')).toBeNull()
    expect((screen.getByLabelText('Extensibility twist') as HTMLInputElement).checked).toBe(true)
    fireEvent.click(screen.getByLabelText('Extensibility twist'))
    fireEvent.click(screen.getByRole('button', { name: 'Start interview' }))
    await waitFor(() => expect(posts()).toHaveLength(1))
    expect(posts()[0]?.body).toMatchObject({
      roundType: 'lld',
      config: { extensibilityTwist: false, language: 'java' },
    })
  })

  it('requires the problem text when the source is "paste your own"', async () => {
    renderHome()
    await screen.findByRole('form', { name: 'Start an interview' })
    fireEvent.change(screen.getByLabelText('Problem source'), { target: { value: 'custom_paste' } })

    const start = screen.getByRole('button', { name: 'Start interview' }) as HTMLButtonElement
    expect(start.disabled).toBe(true)
    fireEvent.change(screen.getByLabelText('Problem statement (required)'), {
      target: { value: 'Reverse a linked list' },
    })
    expect(start.disabled).toBe(false)
    fireEvent.click(start)
    await waitFor(() => expect(posts()).toHaveLength(1))
    expect(posts()[0]?.body).toMatchObject({ customPrompt: 'Reverse a linked list' })
  })

  it('disables a provider that cannot run and picks the first one that can', async () => {
    backend.caps.providers[0] = {
      ...backend.caps.providers[0]!,
      available: false,
      authenticated: null,
      hint: 'Install it with `npm install -g @anthropic-ai/claude-code`.',
    }
    renderHome()
    await screen.findByRole('form', { name: 'Start an interview' })
    await waitFor(() =>
      expect((screen.getByLabelText('AI interviewer') as HTMLSelectElement).value).toBe(
        'cursor-cli',
      ),
    )
    const claude = screen.getByRole('option', {
      name: 'Claude Code CLI (unavailable)',
    }) as HTMLOptionElement
    expect(claude.disabled).toBe(true)
  })

  it('blocks starting when no interviewer is available', async () => {
    backend.caps.providers = backend.caps.providers.map((p) => ({
      ...p,
      available: false,
      authenticated: null,
    }))
    renderHome()
    await screen.findByRole('form', { name: 'Start an interview' })
    await screen.findByText(/No AI interviewer is available/)
    expect(
      (screen.getByRole('button', { name: 'Start interview' }) as HTMLButtonElement).disabled,
    ).toBe(true)
  })

  it("shows the server's message when it refuses the request, next to the right field", async () => {
    backend.createResponse = () =>
      json(
        {
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Invalid request',
            details: [{ path: 'config.difficulty', message: 'not allowed right now' }],
          },
        },
        400,
      )
    renderHome()
    await screen.findByRole('form', { name: 'Start an interview' })
    fireEvent.click(screen.getByRole('button', { name: 'Start interview' }))
    expect(await screen.findByText('Invalid request')).toBeTruthy()
    expect(screen.getByText('not allowed right now')).toBeTruthy()
    expect(window.location.pathname).toBe('/')
  })

  it('starts text-only by default', async () => {
    renderHome()
    await screen.findByRole('form', { name: 'Start an interview' })
    const voice = screen.getByLabelText('Voice') as HTMLSelectElement
    expect(voice.value).toBe('off')
    expect(Array.from(voice.options).filter((o) => o.disabled)).toHaveLength(0)
  })

  it('sends the chosen voice mode with the new interview', async () => {
    renderHome()
    await screen.findByRole('form', { name: 'Start an interview' })
    fireEvent.change(screen.getByLabelText('Voice'), { target: { value: 'vad' } })
    fireEvent.click(screen.getByRole('button', { name: 'Start interview' }))
    await waitFor(() => expect(posts()).toHaveLength(1))
    expect(posts()[0]?.body).toMatchObject({ voice: { enabled: true, mode: 'vad' } })
  })
})

describe('history', () => {
  it('says so when there are no interviews', async () => {
    renderHome()
    expect(await screen.findByText(/No interviews yet/)).toBeTruthy()
  })

  it('lists interviews with a link to each, and deletes one after confirmation', async () => {
    backend.interviews = [
      makeSummary({ id: 'a1' }),
      makeSummary({ id: 'b2', roundType: 'lld', status: 'completed' }),
    ]
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true)
    renderHome()

    const list = await screen.findByRole('list')
    const links = within(list).getAllByRole('link')
    // A running interview opens the interview; a finished one opens its report.
    expect(links.map((l) => l.getAttribute('href'))).toEqual([
      '/interviews/a1',
      '/interviews/b2/report',
    ])

    fireEvent.click(within(list).getAllByRole('button', { name: /^Delete/ })[0]!)
    expect(confirm).toHaveBeenCalledOnce()
    await waitFor(() =>
      expect(
        backend.calls.some((c) => c.method === 'DELETE' && c.url === '/api/v1/interviews/a1'),
      ).toBe(true),
    )
    await waitFor(() => expect(screen.getAllByRole('link')).toHaveLength(1))
  })

  it('does not delete when the user cancels', async () => {
    backend.interviews = [makeSummary({ id: 'a1' })]
    vi.spyOn(window, 'confirm').mockReturnValue(false)
    renderHome()
    fireEvent.click(await screen.findByRole('button', { name: /^Delete/ }))
    expect(backend.calls.some((c) => c.method === 'DELETE')).toBe(false)
  })

  it('opens an interview without a page load', async () => {
    backend.interviews = [makeSummary({ id: 'a1' })]
    renderHome()
    fireEvent.click(await screen.findByRole('link', { name: 'DSA / coding' }))
    expect(window.location.pathname).toBe('/interviews/a1')
  })

  describe('result and filters', () => {
    const DAY = 24 * 60 * 60 * 1000
    const day = (iso: string) => new Date(`${iso}T12:00:00`).getTime()

    beforeEach(() => {
      backend.interviews = [
        makeSummary({
          id: 'dsa-hire',
          status: 'completed',
          hireSignal: 'hire',
          overallScore: 78,
          problemTitle: 'Two Sum',
          createdAt: day('2026-03-10'),
        }),
        makeSummary({
          id: 'dsa-no',
          status: 'completed',
          hireSignal: 'no_hire',
          overallScore: 31,
          createdAt: day('2026-03-20'),
        }),
        makeSummary({
          id: 'lld-hire',
          roundType: 'lld',
          status: 'completed',
          hireSignal: 'hire',
          overallScore: 80,
          createdAt: day('2026-03-20'),
        }),
        makeSummary({ id: 'running', createdAt: day('2026-03-21') }),
      ]
    })

    const hrefs = () =>
      screen
        .getAllByRole('link')
        .map((l) => l.getAttribute('href'))
        .filter((h) => h?.startsWith('/interviews/'))
    const select = (label: string, value: string) =>
      fireEvent.change(screen.getByLabelText(label), { target: { value } })

    it('shows the hire signal, score and problem of a scored interview', async () => {
      renderHome()
      await screen.findAllByRole('link', { name: 'DSA / coding' })
      expect(screen.getByText('Hire · 78')).toBeTruthy()
      expect(screen.getByText('No hire · 31')).toBeTruthy()
      expect(screen.getByText(/Two Sum/)).toBeTruthy()
      // An interview without a scorecard shows its status instead.
      expect(screen.getByText('Active')).toBeTruthy()
    })

    it('filters by round type and by result, and by both', async () => {
      renderHome()
      await waitFor(() => expect(hrefs()).toHaveLength(4))

      select('Round', 'lld')
      await waitFor(() => expect(hrefs()).toEqual(['/interviews/lld-hire/report']))

      select('Round', '')
      select('Result', 'hire')
      await waitFor(() =>
        expect(hrefs()).toEqual(['/interviews/dsa-hire/report', '/interviews/lld-hire/report']),
      )

      select('Round', 'dsa')
      await waitFor(() => expect(hrefs()).toEqual(['/interviews/dsa-hire/report']))
    })

    it('filters by date, including the whole of the end day', async () => {
      renderHome()
      await waitFor(() => expect(hrefs()).toHaveLength(4))

      select('From', '2026-03-15')
      select('To', '2026-03-20')
      await waitFor(() =>
        expect(hrefs()).toEqual(['/interviews/dsa-no/report', '/interviews/lld-hire/report']),
      )
      const query = backend.calls.at(-1)?.url ?? ''
      const to = Number(new URL(query, 'http://localhost').searchParams.get('to'))
      expect(to - new Date('2026-03-20T00:00:00').getTime()).toBe(DAY)
    })

    it('says when nothing matches, and clears the filters', async () => {
      renderHome()
      await waitFor(() => expect(hrefs()).toHaveLength(4))
      select('Result', 'strong_hire')
      expect(await screen.findByText('No interviews match these filters.')).toBeTruthy()

      fireEvent.click(screen.getByRole('button', { name: 'Clear filters' }))
      await waitFor(() => expect(hrefs()).toHaveLength(4))
      expect((screen.getByLabelText('Result') as HTMLSelectElement).value).toBe('')
    })
  })
})

describe('accessibility', () => {
  it('has no automated violations with the form and a history list on screen', async () => {
    backend.interviews = [
      makeSummary({ id: 'a1' }),
      makeSummary({ id: 'b2', roundType: 'lld', status: 'completed' }),
    ]
    const { container } = renderHome()
    await screen.findByRole('form', { name: 'Start an interview' })
    await waitFor(() =>
      expect(container.querySelectorAll('a[href^="/interviews/"]').length).toBeGreaterThan(0),
    )
    expect(await axeViolations()).toEqual([])
  })
})
