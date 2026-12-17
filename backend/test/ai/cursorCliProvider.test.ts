import { randomUUID } from 'node:crypto'
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { CursorCliProvider, INTERVIEWER_RULE_PATH } from '../../src/ai/cursorCliProvider'
import type { AiStreamEvent, StreamTurnParams } from '../../src/ai/types'
import { FakeChild, fakeKillGroup, fakeSpawn, fixtureLines } from './support/fakeChild'

/** Replaces the real `ps`/`lsof` lookup, so unit tests never see or signal real daemons. */
const noDaemons = { list: async () => [] }

let workspace: string
beforeEach(() => {
  workspace = mkdtempSync(path.join(tmpdir(), 'ip-cursor-'))
})
afterEach(() => {
  rmSync(workspace, { recursive: true, force: true })
})

const resolveBin = async (): Promise<string> => '/fake/bin/cursor-agent'

function turnParams(overrides: Partial<StreamTurnParams> = {}): StreamTurnParams {
  return {
    interviewId: 'interview-1',
    providerSessionId: randomUUID(),
    workspaceDir: workspace,
    systemPrompt: 'Be a strict interviewer.',
    userPrompt: '<interview_turn>hi</interview_turn>',
    ...overrides,
  }
}

async function collect(stream: AsyncIterable<AiStreamEvent>): Promise<AiStreamEvent[]> {
  const out: AiStreamEvent[] = []
  for await (const event of stream) out.push(event)
  return out
}

function textOf(events: AiStreamEvent[]): string {
  return events
    .filter((e): e is Extract<AiStreamEvent, { type: 'text_delta' }> => e.type === 'text_delta')
    .map((e) => e.delta)
    .join('')
}

function replayOnWrite(name: string) {
  return (child: FakeChild): void => {
    child.onStdin = () => {
      for (const line of fixtureLines(name)) child.writeStdout(line)
      void child.exit(0)
    }
  }
}

describe('CursorCliProvider: session creation', () => {
  it('extracts the chat UUID from create-chat and writes the interviewer rule', async () => {
    const calls: string[][] = []
    const provider = new CursorCliProvider({
      daemons: noDaemons,
      bin: 'cursor-agent',
      killGroup: fakeKillGroup,
      resolveBin,
      run: async (_bin, args) => {
        calls.push([...args])
        return {
          exitCode: 0,
          timedOut: false,
          stderr: '',
          stdout: 'Created chat 242FFAD1-EF5A-462A-9EB8-C12B3B5F224F\n',
        }
      },
    })

    const id = await provider.createProviderSession({
      interviewId: 'i',
      workspaceDir: workspace,
      systemPrompt: 'Ask one question at a time.',
    })

    expect(id).toBe('242ffad1-ef5a-462a-9eb8-c12b3b5f224f')
    expect(calls).toEqual([['create-chat']])
    const rule = readFileSync(path.join(workspace, INTERVIEWER_RULE_PATH), 'utf8')
    expect(rule.startsWith('---\n')).toBe(true)
    expect(rule).toContain('alwaysApply: true')
    expect(rule).toContain('Ask one question at a time.')
  })

  it('reports AI_PROVIDER_UNAVAILABLE when create-chat fails', async () => {
    const provider = new CursorCliProvider({
      daemons: noDaemons,
      bin: 'cursor-agent',
      killGroup: fakeKillGroup,
      resolveBin,
      run: async () => ({ exitCode: 1, timedOut: false, stderr: 'not logged in', stdout: '' }),
    })
    await expect(
      provider.createProviderSession({
        interviewId: 'i',
        workspaceDir: workspace,
        systemPrompt: 'x',
      }),
    ).rejects.toMatchObject({ code: 'AI_PROVIDER_UNAVAILABLE' })
  })
})

describe('CursorCliProvider: streaming a real fixture', () => {
  it('streams each sentence once, even though the CLI also repeats it (pre-tool flush)', async () => {
    const { spawn } = fakeSpawn(replayOnWrite('cursor-flush-turn.ndjson'))
    const provider = new CursorCliProvider({
      daemons: noDaemons,
      killGroup: fakeKillGroup,
      bin: 'cursor-agent',
      resolveBin,
      spawn,
    })

    const events = await collect(provider.streamTurn(turnParams()))

    expect(textOf(events)).toBe(
      "I'll check notes.txt now.\n" + 'The codename in `notes.txt` is **ORCHID-9**.',
    )
    // The CLI's own final `result` is the whole reply, including the text before the tool call.
    const result = fixtureLines('cursor-flush-turn.ndjson')
      .map((l) => JSON.parse(l) as { type: string; result?: string })
      .find((l) => l.type === 'result')
    expect(events.at(-1)).toEqual({ type: 'turn_complete', fullText: result?.result })
  })

  it('forwards thinking deltas as thinking, never as reply text', async () => {
    const { spawn } = fakeSpawn(replayOnWrite('cursor-text-turn.ndjson'))
    const provider = new CursorCliProvider({
      daemons: noDaemons,
      killGroup: fakeKillGroup,
      bin: 'cursor-agent',
      resolveBin,
      spawn,
    })
    const events = await collect(provider.streamTurn(turnParams()))
    expect(events.some((e) => e.type === 'thinking_delta')).toBe(true)
    expect(textOf(events)).not.toContain('The user wants')
  })

  it('sends the prompt over stdin, not argv, and keeps the read-only flags', async () => {
    const { spawn, calls } = fakeSpawn(replayOnWrite('cursor-text-turn.ndjson'))
    const provider = new CursorCliProvider({
      daemons: noDaemons,
      killGroup: fakeKillGroup,
      bin: 'cursor-agent',
      resolveBin,
      spawn,
    })
    const params = turnParams({ userPrompt: 'PROMPT-BODY' })
    await collect(provider.streamTurn(params))

    const args = calls[0]?.args ?? []
    expect(args).not.toContain('PROMPT-BODY')
    expect(calls[0]?.child.written.join('')).toBe('PROMPT-BODY')
    expect(args).toEqual([
      '-p',
      '--resume',
      params.providerSessionId,
      '--workspace',
      workspace,
      '--trust',
      '--mode',
      'ask',
      '--output-format',
      'stream-json',
      '--stream-partial-output',
    ])
  })

  it('reports a crash mid-turn as recoverable, after the partial text', async () => {
    const { spawn, calls } = fakeSpawn((child) => {
      child.onStdin = () => {
        for (const line of fixtureLines('cursor-partial-abort.ndjson').slice(0, 40))
          child.writeStdout(line)
        void child.exit(1)
      }
    })
    const provider = new CursorCliProvider({
      daemons: noDaemons,
      killGroup: fakeKillGroup,
      bin: 'cursor-agent',
      resolveBin,
      spawn,
    })
    const events = await collect(provider.streamTurn(turnParams()))
    expect(textOf(events).length).toBeGreaterThan(0)
    expect(events.at(-1)).toMatchObject({
      type: 'error',
      code: 'AI_PROVIDER_CRASHED',
      recoverable: true,
    })
    expect(calls[0]?.child.alive).toBe(false)
  })
})

describe('CursorCliProvider: abort', () => {
  it('kills the turn group on abort and leaves no live child', async () => {
    const { spawn, calls } = fakeSpawn((child) => {
      child.onStdin = () => {
        for (const line of fixtureLines('cursor-partial-abort.ndjson').slice(0, 40))
          child.writeStdout(line)
        // The process stays up until it is killed, as a real turn would.
      }
    })
    const killed: number[] = []
    const provider = new CursorCliProvider({
      daemons: noDaemons,
      bin: 'cursor-agent',
      resolveBin,
      spawn,
      graceMs: 50,
      killGroup: (pid, signal) => {
        killed.push(pid)
        void calls.find((c) => c.child.pid === pid)?.child.exit(null, signal)
      },
    })

    const controller = new AbortController()
    const events: AiStreamEvent[] = []
    for await (const event of provider.streamTurn(turnParams({ signal: controller.signal }))) {
      events.push(event)
      if (events.filter((e) => e.type === 'text_delta').length === 3) controller.abort()
    }

    expect(events.some((e) => e.type === 'turn_complete' || e.type === 'error')).toBe(false)
    expect(killed).toEqual([calls[0]?.child.pid])
    expect(calls[0]?.child.alive).toBe(false)
  })

  it('disposeSession kills a turn still in flight for that interview', async () => {
    const { spawn, calls } = fakeSpawn((child) => {
      child.exitOnKill = 'SIGTERM'
      child.onStdin = () => {
        for (const line of fixtureLines('cursor-partial-abort.ndjson').slice(0, 5))
          child.writeStdout(line)
      }
    })
    const provider = new CursorCliProvider({
      daemons: noDaemons,
      killGroup: fakeKillGroup,
      bin: 'cursor-agent',
      resolveBin,
      spawn,
      graceMs: 50,
    })
    const running = collect(provider.streamTurn(turnParams({ interviewId: 'live' })))
    // The turn's child is started synchronously once resolved; dispose after it exists.
    await waitUntil(() => calls.length === 1)
    await provider.disposeSession('live', workspace)
    await running
    expect(calls[0]?.child.alive).toBe(false)
  })
})

describe('CursorCliProvider: workspace daemon', () => {
  it('disposeSession stops the daemon of that workspace, and only that one', async () => {
    const signals: Array<[number, NodeJS.Signals]> = []
    const provider = new CursorCliProvider({
      bin: 'cursor-agent',
      resolveBin,
      daemons: {
        list: async () => [
          { pid: 77, cwd: realpathSync(workspace) },
          { pid: 88, cwd: '/Users/me/other-project' },
        ],
        signal: (pid, sig) => signals.push([pid, sig]),
        isAlive: () => false,
      },
    })
    await provider.disposeSession('interview-1', workspace)
    expect(signals).toEqual([[77, 'SIGTERM']])
  })

  it('a structured eval call ends only the turn, and keeps the daemon for the next turn', async () => {
    const signals: Array<[number, NodeJS.Signals]> = []
    const provider = new CursorCliProvider({
      bin: 'cursor-agent',
      resolveBin,
      daemons: {
        list: async () => [{ pid: 77, cwd: realpathSync(workspace) }],
        signal: (pid, sig) => signals.push([pid, sig]),
        isAlive: () => false,
      },
      run: async () => ({
        exitCode: 0,
        timedOut: false,
        stderr: '',
        stdout: JSON.stringify({ is_error: false, result: '{"score": 1}' }),
      }),
    })
    await provider.generateStructuredJson({
      interviewId: 'i',
      providerSessionId: randomUUID(),
      workspaceDir: workspace,
      prompt: 'p',
      jsonSchema: {},
      parse: (raw) => raw,
    })
    expect(signals).toEqual([])
  })
})

describe('CursorCliProvider: attachments and paths', () => {
  it('writes an image attachment under .context/ before the turn starts', async () => {
    const { spawn } = fakeSpawn(replayOnWrite('cursor-text-turn.ndjson'))
    const provider = new CursorCliProvider({
      daemons: noDaemons,
      killGroup: fakeKillGroup,
      bin: 'cursor-agent',
      resolveBin,
      spawn,
    })
    const png = Buffer.from([0x89, 0x50, 0x4e, 0x47]).toString('base64')
    await collect(
      provider.streamTurn(
        turnParams({
          attachments: [
            {
              kind: 'image',
              mimeType: 'image/png',
              base64Data: png,
              fileName: 'whiteboard-latest.png',
            },
          ],
        }),
      ),
    )
    const written = readFileSync(path.join(workspace, '.context', 'whiteboard-latest.png'))
    expect([...written]).toEqual([0x89, 0x50, 0x4e, 0x47])
  })

  it('refuses an attachment name that would escape .context/', async () => {
    const { spawn, calls } = fakeSpawn()
    const provider = new CursorCliProvider({
      daemons: noDaemons,
      killGroup: fakeKillGroup,
      bin: 'cursor-agent',
      resolveBin,
      spawn,
    })
    const events = await collect(
      provider.streamTurn(
        turnParams({
          attachments: [
            { kind: 'image', mimeType: 'image/png', base64Data: 'AAAA', fileName: '../evil.png' },
          ],
        }),
      ),
    )
    expect(calls).toHaveLength(0)
    expect(events).toEqual([
      expect.objectContaining({ type: 'error', code: 'AI_PROVIDER_ERROR', recoverable: false }),
    ])
    expect(existsSync(path.join(workspace, 'evil.png'))).toBe(false)
  })
})

describe('CursorCliProvider: structured output', () => {
  it('parses JSON wrapped in prose', async () => {
    const provider = new CursorCliProvider({
      daemons: noDaemons,
      bin: 'cursor-agent',
      killGroup: fakeKillGroup,
      resolveBin,
      run: async () => ({
        exitCode: 0,
        timedOut: false,
        stderr: '',
        stdout: JSON.stringify({ is_error: false, result: 'Here you go: {"score": 4}. Thanks.' }),
      }),
    })
    const score = await provider.generateStructuredJson({
      interviewId: 'i',
      providerSessionId: randomUUID(),
      workspaceDir: workspace,
      prompt: 'score',
      jsonSchema: {},
      parse: (raw) => (raw as { score: number }).score,
    })
    expect(score).toBe(4)
  })

  it('retries once with the validation error, then gives up with AI_OUTPUT_INVALID', async () => {
    const prompts: string[] = []
    const provider = new CursorCliProvider({
      daemons: noDaemons,
      bin: 'cursor-agent',
      killGroup: fakeKillGroup,
      resolveBin,
      run: async (_bin, _args, _timeout, input) => {
        prompts.push(input ?? '')
        return {
          exitCode: 0,
          timedOut: false,
          stderr: '',
          stdout: JSON.stringify({ is_error: false, result: 'not json at all' }),
        }
      },
    })
    await expect(
      provider.generateStructuredJson({
        interviewId: 'i',
        providerSessionId: randomUUID(),
        workspaceDir: workspace,
        prompt: 'score',
        jsonSchema: {},
        parse: (raw) => raw,
      }),
    ).rejects.toMatchObject({ code: 'AI_OUTPUT_INVALID' })
    expect(prompts).toHaveLength(2)
    expect(prompts[1]).toContain('previous answer was invalid')
  })
})

async function waitUntil(predicate: () => boolean): Promise<void> {
  // Each pass yields to the event loop. No timers, so the wait ends as soon as the state changes.
  for (let i = 0; i < 1_000 && !predicate(); i += 1) {
    await new Promise((resolve) => setImmediate(resolve))
  }
  if (!predicate()) throw new Error('condition never became true')
}
