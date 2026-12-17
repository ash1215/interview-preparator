import { randomUUID } from 'node:crypto'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { ClaudeCliProvider, type Scheduler } from '../../src/ai/claudeCliProvider'
import type { AiStreamEvent, StreamTurnParams } from '../../src/ai/types'
import { FakeChild, fakeKillGroup, fakeSpawn, fixtureLines, fixtureText } from './support/fakeChild'

let home: string
let workspace: string
const created: string[] = []

beforeEach(() => {
  home = mkdtempSync(path.join(tmpdir(), 'ip-claude-home-'))
  workspace = mkdtempSync(path.join(tmpdir(), 'ip-claude-ws-'))
  created.push(home, workspace)
})
afterEach(() => {
  for (const dir of created.splice(0)) rmSync(dir, { recursive: true, force: true })
})

const resolveBin = async (): Promise<string> => '/fake/bin/claude'

function turnParams(overrides: Partial<StreamTurnParams> = {}): StreamTurnParams {
  return {
    interviewId: 'interview-1',
    providerSessionId: randomUUID(),
    workspaceDir: workspace,
    systemPrompt: 'You are a terse interviewer.',
    userPrompt: '<interview_turn>hello</interview_turn>',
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

/** Replays a fixture into the child's stdout each time the provider writes a turn. */
function replayOnWrite(name: string) {
  return (child: FakeChild): void => {
    child.onStdin = () => {
      for (const line of fixtureLines(name)) child.writeStdout(line)
    }
  }
}

describe('ClaudeCliProvider: streaming a real fixture turn', () => {
  it('emits text deltas that match the final reply', async () => {
    const { spawn, calls } = fakeSpawn(replayOnWrite('claude-text-turn.ndjson'))
    const provider = new ClaudeCliProvider({
      killGroup: fakeKillGroup,
      bin: 'claude',
      resolveBin,
      spawn,
      homeDir: home,
    })

    const events = await collect(provider.streamTurn(turnParams()))

    const resultLine = fixtureLines('claude-text-turn.ndjson')
      .map((l) => JSON.parse(l) as { type: string; result?: string })
      .find((l) => l.type === 'result')
    expect(textOf(events)).toBe(resultLine?.result)
    expect(events.at(-1)).toEqual({ type: 'turn_complete', fullText: resultLine?.result })
    expect(calls).toHaveLength(1)
  })

  it('keeps thinking out of the reply text', async () => {
    // This fixture has a thinking block before the text, as the real model produced.
    const { spawn } = fakeSpawn((child) => {
      child.onStdin = () => {
        for (const line of fixtureLines('claude-partial-abort.ndjson')) child.writeStdout(line)
        void child.exit(1)
      }
    })
    const provider = new ClaudeCliProvider({
      killGroup: fakeKillGroup,
      bin: 'claude',
      resolveBin,
      spawn,
      homeDir: home,
    })
    const events = await collect(provider.streamTurn(turnParams()))

    const thinking = events.filter((e) => e.type === 'thinking_delta')
    expect(thinking.length).toBeGreaterThan(0)
    const expectedText = fixtureLines('claude-partial-abort.ndjson')
      .map(
        (l) =>
          JSON.parse(l) as { type: string; event?: { delta?: { type: string; text?: string } } },
      )
      .filter((o) => o.type === 'stream_event' && o.event?.delta?.type === 'text_delta')
      .map((o) => o.event?.delta?.text ?? '')
      .join('')
    expect(textOf(events)).toBe(expectedText)
  })

  it('reaches the same text when the bytes arrive one at a time', async () => {
    const whole = fakeSpawn(replayOnWrite('claude-text-turn.ndjson'))
    const wholeEvents = await collect(
      new ClaudeCliProvider({
        killGroup: fakeKillGroup,
        bin: 'claude',
        resolveBin,
        spawn: whole.spawn,
        homeDir: home,
      }).streamTurn(turnParams()),
    )

    const bytes = fakeSpawn((child) => {
      child.onStdin = () => {
        for (const byte of Buffer.from(fixtureText('claude-text-turn.ndjson'), 'utf8')) {
          child.stdout.write(Buffer.from([byte]))
        }
      }
    })
    const splitEvents = await collect(
      new ClaudeCliProvider({
        killGroup: fakeKillGroup,
        bin: 'claude',
        resolveBin,
        spawn: bytes.spawn,
        homeDir: home,
      }).streamTurn(turnParams()),
    )

    expect(splitEvents).toEqual(wholeEvents)
    expect(textOf(splitEvents)).toContain('naïve café')
  })

  it('writes the user turn as one stream-json line, with the prompt as a text block', async () => {
    const { spawn, calls } = fakeSpawn(replayOnWrite('claude-text-turn.ndjson'))
    const provider = new ClaudeCliProvider({
      killGroup: fakeKillGroup,
      bin: 'claude',
      resolveBin,
      spawn,
      homeDir: home,
    })
    await collect(provider.streamTurn(turnParams({ userPrompt: 'PROMPT-BODY' })))

    const written = calls[0]?.child.written.join('') ?? ''
    expect(written.endsWith('\n')).toBe(true)
    expect(JSON.parse(written.trim())).toEqual({
      type: 'user',
      message: { role: 'user', content: [{ type: 'text', text: 'PROMPT-BODY' }] },
    })
  })

  it('sends whiteboard images inline as base64 image blocks', async () => {
    const { spawn, calls } = fakeSpawn(replayOnWrite('claude-text-turn.ndjson'))
    const provider = new ClaudeCliProvider({
      killGroup: fakeKillGroup,
      bin: 'claude',
      resolveBin,
      spawn,
      homeDir: home,
    })
    await collect(
      provider.streamTurn(
        turnParams({
          attachments: [
            { kind: 'image', mimeType: 'image/png', base64Data: 'AAAA', fileName: 'wb.png' },
          ],
        }),
      ),
    )
    const line = JSON.parse(calls[0]?.child.written.join('').trim() ?? '{}') as {
      message: { content: unknown[] }
    }
    expect(line.message.content[1]).toEqual({
      type: 'image',
      source: { type: 'base64', media_type: 'image/png', data: 'AAAA' },
    })
  })
})

describe('ClaudeCliProvider: read-only flags and session selection', () => {
  it('starts a fresh session with --session-id and the read-only flags', async () => {
    const { spawn, calls } = fakeSpawn(replayOnWrite('claude-text-turn.ndjson'))
    const provider = new ClaudeCliProvider({
      killGroup: fakeKillGroup,
      bin: 'claude',
      resolveBin,
      spawn,
      homeDir: home,
    })
    const params = turnParams()
    await collect(provider.streamTurn(params))

    const args = calls[0]?.args ?? []
    expect(calls[0]?.command).toBe('/fake/bin/claude')
    expect(calls[0]?.cwd).toBe(workspace)
    expect(args).toEqual(
      expect.arrayContaining([
        '--input-format',
        'stream-json',
        '--output-format',
        'stream-json',
        '--include-partial-messages',
        '--verbose',
        '--session-id',
        params.providerSessionId,
        '--permission-mode',
        'plan',
        '--tools',
        'Read',
        '--disable-slash-commands',
        '--strict-mcp-config',
        '--system-prompt',
        params.systemPrompt,
      ]),
    )
    expect(args).not.toContain('--resume')
    expect(args).not.toContain('--dangerously-skip-permissions')
  })

  it('uses --resume when the transcript already exists, so a restarted server continues', async () => {
    const sessionId = randomUUID()
    const projectDir = path.join(home, '.claude', 'projects', '-some-project')
    mkdirSync(projectDir, { recursive: true })
    writeFileSync(path.join(projectDir, `${sessionId}.jsonl`), '{}\n')

    const { spawn, calls } = fakeSpawn(replayOnWrite('claude-text-turn.ndjson'))
    const provider = new ClaudeCliProvider({
      killGroup: fakeKillGroup,
      bin: 'claude',
      resolveBin,
      spawn,
      homeDir: home,
    })
    await collect(provider.streamTurn(turnParams({ providerSessionId: sessionId })))

    expect(calls[0]?.args).toEqual(expect.arrayContaining(['--resume', sessionId]))
    expect(calls[0]?.args).not.toContain('--session-id')
  })

  it('rejects a provider session id that is not a UUID before spawning anything', async () => {
    const { spawn, calls } = fakeSpawn()
    const provider = new ClaudeCliProvider({
      killGroup: fakeKillGroup,
      bin: 'claude',
      resolveBin,
      spawn,
      homeDir: home,
    })
    const events = await collect(
      provider.streamTurn(turnParams({ providerSessionId: '../../etc/passwd' })),
    )
    expect(calls).toHaveLength(0)
    expect(events).toEqual([
      expect.objectContaining({ type: 'error', code: 'AI_PROVIDER_ERROR', recoverable: false }),
    ])
  })

  it('reports AI_PROVIDER_UNAVAILABLE without spawning when the CLI is missing', async () => {
    const { spawn, calls } = fakeSpawn()
    const provider = new ClaudeCliProvider({
      bin: 'claude',
      killGroup: fakeKillGroup,
      resolveBin: async () => null,
      spawn,
      homeDir: home,
    })
    const events = await collect(provider.streamTurn(turnParams()))
    expect(calls).toHaveLength(0)
    expect(events[0]).toMatchObject({
      type: 'error',
      code: 'AI_PROVIDER_UNAVAILABLE',
      recoverable: true,
    })
    expect(String((events[0] as { message: string }).message)).toContain('IP_CLAUDE_BIN')
  })
})

describe('ClaudeCliProvider: one warm process per interview', () => {
  it('reuses the same process for a second turn and sends it as the next stdin line', async () => {
    const { spawn, calls } = fakeSpawn(replayOnWrite('claude-text-turn.ndjson'))
    const provider = new ClaudeCliProvider({
      killGroup: fakeKillGroup,
      bin: 'claude',
      resolveBin,
      spawn,
      homeDir: home,
    })
    const params = turnParams()

    await collect(provider.streamTurn(params))
    await collect(provider.streamTurn({ ...params, userPrompt: 'second' }))

    expect(calls).toHaveLength(1)
    expect(calls[0]?.child.written).toHaveLength(2)
    expect(provider.workerCount).toBe(1)
  })

  it('reports a crash mid-turn as recoverable and keeps the partial text it already streamed', async () => {
    const { spawn, calls } = fakeSpawn((child) => {
      child.onStdin = () => {
        for (const line of fixtureLines('claude-partial-abort.ndjson')) child.writeStdout(line)
        void child.exit(1)
      }
    })
    const provider = new ClaudeCliProvider({
      killGroup: fakeKillGroup,
      bin: 'claude',
      resolveBin,
      spawn,
      homeDir: home,
    })

    const events = await collect(provider.streamTurn(turnParams()))

    expect(textOf(events).length).toBeGreaterThan(0)
    expect(events.at(-1)).toMatchObject({
      type: 'error',
      code: 'AI_PROVIDER_CRASHED',
      recoverable: true,
    })
    expect(events.some((e) => e.type === 'turn_complete')).toBe(false)
    expect(provider.workerCount).toBe(0)
    expect(calls[0]?.child.alive).toBe(false)
  })

  it('reports is_error results as a recoverable provider error and keeps the process', async () => {
    const { spawn, calls } = fakeSpawn((child) => {
      child.onStdin = () => {
        child.writeStdout(
          JSON.stringify({ type: 'result', is_error: true, result: 'Rate limit reached' }),
        )
      }
    })
    const provider = new ClaudeCliProvider({
      killGroup: fakeKillGroup,
      bin: 'claude',
      resolveBin,
      spawn,
      homeDir: home,
    })
    const events = await collect(provider.streamTurn(turnParams()))
    expect(events).toEqual([
      {
        type: 'error',
        code: 'AI_PROVIDER_ERROR',
        message: 'Rate limit reached',
        recoverable: true,
      },
    ])
    expect(calls[0]?.child.alive).toBe(true)
    expect(provider.workerCount).toBe(1)
  })
})

describe('ClaudeCliProvider: abort', () => {
  it('kills the process when the signal aborts mid-turn, and yields nothing after the abort', async () => {
    const { spawn, calls } = fakeSpawn(replayOnWrite('claude-partial-abort.ndjson'))
    const killed: Array<{ pid: number; signal: NodeJS.Signals }> = []
    const provider = new ClaudeCliProvider({
      bin: 'claude',
      resolveBin,
      spawn,
      homeDir: home,
      killGroup: (pid, signal) => {
        killed.push({ pid, signal })
        const target = calls.find((c) => c.child.pid === pid)?.child
        void target?.exit(null, signal)
      },
    })
    const controller = new AbortController()
    const events: AiStreamEvent[] = []
    for await (const event of provider.streamTurn(turnParams({ signal: controller.signal }))) {
      events.push(event)
      if (events.filter((e) => e.type === 'text_delta').length === 2) controller.abort()
    }

    expect(events.every((e) => e.type !== 'turn_complete')).toBe(true)
    expect(events.some((e) => e.type === 'error')).toBe(false)
    expect(killed).toEqual([{ pid: calls[0]?.child.pid, signal: 'SIGTERM' }])
    expect(calls[0]?.child.alive).toBe(false)
    expect(provider.workerCount).toBe(0)
  })

  it('does not start a process for a turn whose signal is already aborted', async () => {
    const { spawn, calls } = fakeSpawn()
    const provider = new ClaudeCliProvider({
      killGroup: fakeKillGroup,
      bin: 'claude',
      resolveBin,
      spawn,
      homeDir: home,
    })
    const controller = new AbortController()
    controller.abort()
    const events = await collect(provider.streamTurn(turnParams({ signal: controller.signal })))
    expect(events).toEqual([])
    expect(calls).toHaveLength(0)
  })

  it('closeAll ends every warm worker so none outlive the server', async () => {
    const { spawn, calls } = fakeSpawn(replayOnWrite('claude-text-turn.ndjson'))
    const provider = new ClaudeCliProvider({
      killGroup: fakeKillGroup,
      bin: 'claude',
      resolveBin,
      spawn,
      homeDir: home,
    })
    await collect(provider.streamTurn(turnParams({ interviewId: 'a' })))
    await collect(provider.streamTurn(turnParams({ interviewId: 'b' })))
    expect(provider.workerCount).toBe(2)

    await provider.closeAll()

    expect(provider.workerCount).toBe(0)
    expect(calls.every((c) => !c.child.alive)).toBe(true)
  })
})

describe('ClaudeCliProvider: idle reaping', () => {
  it('closes stdin after the idle period, and the next turn resumes', async () => {
    const timers: Array<() => void> = []
    const scheduler: Scheduler = {
      set: (fn) => {
        timers.push(fn)
        return timers.length - 1
      },
      clear: () => undefined,
    }
    const sessionId = randomUUID()
    const { spawn, calls } = fakeSpawn(replayOnWrite('claude-text-turn.ndjson'))
    const provider = new ClaudeCliProvider({
      bin: 'claude',
      killGroup: fakeKillGroup,
      resolveBin,
      spawn,
      homeDir: home,
      scheduler,
    })
    await collect(provider.streamTurn(turnParams({ providerSessionId: sessionId })))

    // The last scheduled timer is the idle reaper. Fire it, as the clock would.
    timers.at(-1)?.()
    expect(calls[0]?.child.stdinEnded).toBe(true)

    // The CLI exits cleanly on stdin EOF. The worker is then removed, so the next turn respawns.
    await calls[0]?.child.exit(0)
    expect(provider.workerCount).toBe(0)

    await collect(provider.streamTurn(turnParams({ providerSessionId: sessionId })))
    expect(calls).toHaveLength(2)
  })
})

describe('ClaudeCliProvider: structured output', () => {
  it('returns the parsed structured_output from a one-shot call', async () => {
    const seen: Array<{ args: readonly string[]; input?: string }> = []
    const provider = new ClaudeCliProvider({
      bin: 'claude',
      killGroup: fakeKillGroup,
      resolveBin,
      homeDir: home,
      run: async (_bin, args, _timeout, input) => {
        seen.push({ args, input })
        return {
          exitCode: 0,
          timedOut: false,
          stderr: '',
          stdout: JSON.stringify({ is_error: false, structured_output: { score: 4 } }),
        }
      },
    })
    const sessionId = randomUUID()
    const score = await provider.generateStructuredJson({
      interviewId: 'i',
      providerSessionId: sessionId,
      workspaceDir: workspace,
      prompt: 'Score it.',
      jsonSchema: { type: 'object' },
      parse: (raw) => {
        const value = raw as { score: number }
        if (typeof value.score !== 'number') throw new Error('bad')
        return value.score
      },
    })
    expect(score).toBe(4)
    expect(seen[0]?.input).toBe('Score it.')
    // No transcript for this fresh UUID, so the call starts the session instead of resuming it.
    expect(seen[0]?.args).toEqual(
      expect.arrayContaining([
        '--session-id',
        sessionId,
        '--disallowed-tools',
        '--strict-mcp-config',
        '--json-schema',
      ]),
    )
    expect(seen[0]?.args).not.toContain('--resume')
    expect(seen[0]?.args).not.toContain('--tools')
  })

  it('resumes the interview session when its transcript exists', async () => {
    const sessionId = randomUUID()
    const projectDir = path.join(home, '.claude', 'projects', '-x')
    mkdirSync(projectDir, { recursive: true })
    writeFileSync(path.join(projectDir, `${sessionId}.jsonl`), '{}\n')
    const seen: string[][] = []
    const provider = new ClaudeCliProvider({
      bin: 'claude',
      resolveBin,
      homeDir: home,
      run: async (_bin, args) => {
        seen.push([...args])
        return {
          exitCode: 0,
          timedOut: false,
          stderr: '',
          stdout: JSON.stringify({ is_error: false, structured_output: { score: 2 } }),
        }
      },
    })
    await provider.generateStructuredJson({
      interviewId: 'i',
      providerSessionId: sessionId,
      workspaceDir: workspace,
      prompt: 'p',
      jsonSchema: {},
      parse: (raw) => raw,
    })
    expect(seen[0]).toEqual(expect.arrayContaining(['--resume', sessionId]))
  })

  it('runs the one-shot call in the workspace, where the session was started', async () => {
    // `claude --resume` looks a session up by the directory it was started in. From anywhere
    // else it answers "No conversation found" (seen live in the Phase 7 gate).
    let options: { cwd?: string } | undefined
    const provider = new ClaudeCliProvider({
      bin: 'claude',
      killGroup: fakeKillGroup,
      resolveBin,
      homeDir: home,
      run: async (_bin, _args, _timeout, _input, runOptions) => {
        options = runOptions
        return {
          exitCode: 0,
          timedOut: false,
          stderr: '',
          stdout: JSON.stringify({ is_error: false, structured_output: { ok: true } }),
        }
      },
    })
    await provider.generateStructuredJson({
      interviewId: 'i',
      providerSessionId: randomUUID(),
      workspaceDir: workspace,
      prompt: 'p',
      jsonSchema: {},
      parse: (raw) => raw,
    })
    expect(options).toEqual({ cwd: workspace })
  })

  it('says why the CLI failed, so the user is not left with an exit code', async () => {
    const provider = new ClaudeCliProvider({
      bin: 'claude',
      killGroup: fakeKillGroup,
      resolveBin,
      homeDir: home,
      run: async () => ({
        exitCode: 1,
        timedOut: false,
        stderr: '',
        stdout: 'No conversation found with session ID: abc',
      }),
    })
    await expect(
      provider.generateStructuredJson({
        interviewId: 'i',
        providerSessionId: randomUUID(),
        workspaceDir: workspace,
        prompt: 'x',
        jsonSchema: {},
        parse: (raw) => raw,
      }),
    ).rejects.toMatchObject({
      code: 'AI_PROVIDER_ERROR',
      message:
        'Claude CLI structured call failed (exit 1): No conversation found with session ID: abc',
    })
  })

  it('raises AI_OUTPUT_INVALID when the structured value does not parse', async () => {
    const provider = new ClaudeCliProvider({
      bin: 'claude',
      killGroup: fakeKillGroup,
      resolveBin,
      homeDir: home,
      run: async () => ({
        exitCode: 0,
        timedOut: false,
        stderr: '',
        stdout: JSON.stringify({ is_error: false, structured_output: { nope: true } }),
      }),
    })
    await expect(
      provider.generateStructuredJson({
        interviewId: 'i',
        providerSessionId: randomUUID(),
        workspaceDir: workspace,
        prompt: 'x',
        jsonSchema: {},
        parse: () => {
          throw new Error('shape mismatch')
        },
      }),
    ).rejects.toMatchObject({ code: 'AI_OUTPUT_INVALID' })
  })
})
