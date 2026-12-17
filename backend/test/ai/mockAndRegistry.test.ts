import { describe, expect, it } from 'vitest'
import { AiProviderRegistry, UnknownAiProviderError } from '../../src/ai/registry'
import { MockAiProvider } from '../../src/ai/mockProvider'
import type { AiStreamEvent, StreamTurnParams } from '../../src/ai/types'

function params(overrides: Partial<StreamTurnParams> = {}): StreamTurnParams {
  return {
    interviewId: 'i',
    providerSessionId: 'mock-session',
    workspaceDir: '/unused',
    systemPrompt: 'sys',
    userPrompt: 'hello',
    ...overrides,
  }
}

async function collect(stream: AsyncIterable<AiStreamEvent>): Promise<AiStreamEvent[]> {
  const out: AiStreamEvent[] = []
  for await (const event of stream) out.push(event)
  return out
}

describe('MockAiProvider', () => {
  it('streams scripted chunks, thinking first, then completes with the joined text', async () => {
    const mock = new MockAiProvider({
      reply: () => ({ thinking: ['pondering'], chunks: ['Hello', ', ', 'world'] }),
    })
    const events = await collect(mock.streamTurn(params()))
    expect(events).toEqual([
      { type: 'thinking_delta', delta: 'pondering' },
      { type: 'text_delta', delta: 'Hello' },
      { type: 'text_delta', delta: ', ' },
      { type: 'text_delta', delta: 'world' },
      { type: 'turn_complete', fullText: 'Hello, world' },
    ])
  })

  it('records every turn request, so tests can assert on the exact envelope sent', async () => {
    const mock = new MockAiProvider({ reply: () => ({ chunks: ['ok'] }) })
    await collect(mock.streamTurn(params({ userPrompt: 'the envelope' })))
    expect(mock.turns.map((t) => t.userPrompt)).toEqual(['the envelope'])
  })

  it('emits a recoverable error after the configured number of chunks', async () => {
    const mock = new MockAiProvider({
      reply: () => ({ chunks: ['a', 'b', 'c'], failAfterChunks: 2, failMessage: 'boom' }),
    })
    const events = await collect(mock.streamTurn(params()))
    expect(events).toEqual([
      { type: 'text_delta', delta: 'a' },
      { type: 'text_delta', delta: 'b' },
      { type: 'error', code: 'AI_PROVIDER_CRASHED', message: 'boom', recoverable: true },
    ])
  })

  it('stops without any event when aborted while paused at a gate', async () => {
    let release: () => void = () => undefined
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    const mock = new MockAiProvider({ reply: () => ({ chunks: ['late'], gate: () => gate }) })
    const controller = new AbortController()
    const pending = collect(mock.streamTurn(params({ signal: controller.signal })))
    controller.abort()
    release()
    expect(await pending).toEqual([])
  })

  it('an already-aborted signal yields nothing', async () => {
    const mock = new MockAiProvider({ reply: () => ({ chunks: ['x'] }) })
    const controller = new AbortController()
    controller.abort()
    expect(await collect(mock.streamTurn(params({ signal: controller.signal })))).toEqual([])
  })

  it('parses structured replies through the caller schema', async () => {
    const mock = new MockAiProvider({ reply: () => ({ chunks: [] }), structuredReply: { n: 2 } })
    const value = await mock.generateStructuredJson({
      interviewId: 'i',
      providerSessionId: 's',
      workspaceDir: '/x',
      prompt: 'p',
      jsonSchema: {},
      parse: (raw) => (raw as { n: number }).n * 10,
    })
    expect(value).toBe(20)
  })
})

describe('AiProviderRegistry', () => {
  it('returns registered providers and lists their ids', () => {
    const registry = new AiProviderRegistry()
    registry.register(new MockAiProvider({ id: 'mock-a', reply: () => ({ chunks: [] }) }))
    registry.register(new MockAiProvider({ id: 'mock-b', reply: () => ({ chunks: [] }) }))
    expect(registry.ids()).toEqual(['mock-a', 'mock-b'])
    expect(registry.get('mock-a').id).toBe('mock-a')
    expect(registry.has('nope')).toBe(false)
  })

  it('rejects an unknown id with a typed error', () => {
    const registry = new AiProviderRegistry()
    expect(() => registry.get('missing')).toThrow(UnknownAiProviderError)
  })

  it('rejects a duplicate id, so one provider cannot silently replace another', () => {
    const registry = new AiProviderRegistry()
    registry.register(new MockAiProvider({ id: 'dup', reply: () => ({ chunks: [] }) }))
    expect(() =>
      registry.register(new MockAiProvider({ id: 'dup', reply: () => ({ chunks: [] }) })),
    ).toThrow(/already registered/)
  })
})
