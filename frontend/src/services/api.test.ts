import { describe, expect, it, vi } from 'vitest'
import { ApiError, createApi } from './api'

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function apiWith(fn: (url: string, init?: RequestInit) => Promise<Response>) {
  const fetchMock = vi.fn(fn)
  return { api: createApi({ fetch: fetchMock as unknown as typeof fetch }), fetchMock }
}

describe('api client', () => {
  it('unwraps the data envelope and uses relative /api/v1 urls', async () => {
    const { api, fetchMock } = apiWith(async () => jsonResponse({ data: [{ id: 'a' }] }))
    expect(await api.listInterviews({ roundType: 'dsa', limit: 5 })).toEqual([{ id: 'a' }])
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/v1/interviews?roundType=dsa&limit=5')
  })

  it('sends a JSON body and content type on POST', async () => {
    const { api, fetchMock } = apiWith(async () => jsonResponse({ data: { id: 'new' } }, 201))
    await api.createInterview({ roundType: 'lld', config: { language: 'java' } })
    const init = fetchMock.mock.calls[0]?.[1]
    expect(init?.method).toBe('POST')
    expect(init?.headers).toEqual({ 'Content-Type': 'application/json' })
    expect(JSON.parse(String(init?.body))).toEqual({
      roundType: 'lld',
      config: { language: 'java' },
    })
  })

  it('treats 204 as success with no body', async () => {
    const { api } = apiWith(async () => new Response(null, { status: 204 }))
    await expect(api.deleteInterview('abc')).resolves.toBeUndefined()
  })

  it('asks for a capability refresh only when told to', async () => {
    const { api, fetchMock } = apiWith(async () => jsonResponse({ data: {} }))
    await api.getCapabilities()
    await api.getCapabilities(true)
    expect(fetchMock.mock.calls.map((c) => c[0])).toEqual([
      '/api/v1/health/capabilities?refresh=false',
      '/api/v1/health/capabilities?refresh=true',
    ])
  })

  it('encodes the interview id in the path', async () => {
    const { api, fetchMock } = apiWith(async () => jsonResponse({ data: {} }))
    await api.getInterview('a/b')
    expect(fetchMock.mock.calls[0]?.[0]).toBe('/api/v1/interviews/a%2Fb')
  })

  it('turns an error envelope into an ApiError with code, status and field errors', async () => {
    const { api } = apiWith(async () =>
      jsonResponse(
        {
          error: {
            code: 'VALIDATION_ERROR',
            message: 'Invalid request',
            details: [
              { path: 'config.difficulty', message: 'bad value' },
              { path: 'config.difficulty', message: 'second message ignored' },
              { nope: true },
              'junk',
            ],
          },
        },
        400,
      ),
    )
    const error = await api.createInterview({ roundType: 'dsa' }).catch((e: unknown) => e)
    expect(error).toBeInstanceOf(ApiError)
    expect(error).toMatchObject({
      code: 'VALIDATION_ERROR',
      status: 400,
      message: 'Invalid request',
    })
    expect((error as ApiError).fieldErrors()).toEqual({ 'config.difficulty': 'bad value' })
  })

  it('reports an unreachable backend as NETWORK', async () => {
    const { api } = apiWith(async () => {
      throw new TypeError('Failed to fetch')
    })
    await expect(api.getBlueprints()).rejects.toMatchObject({ code: 'NETWORK', status: 0 })
  })

  it('reports a non-JSON or envelope-less answer as BAD_RESPONSE', async () => {
    const html = apiWith(async () => new Response('<html>proxy error</html>', { status: 502 }))
    await expect(html.api.getBlueprints()).rejects.toMatchObject({
      code: 'BAD_RESPONSE',
      status: 502,
    })
    const bare = apiWith(async () => jsonResponse({ unexpected: 1 }))
    await expect(bare.api.getBlueprints()).rejects.toMatchObject({ code: 'BAD_RESPONSE' })
  })

  it('has fieldErrors() return nothing when details are missing', () => {
    expect(new ApiError('NOT_FOUND', 'gone', 404).fieldErrors()).toEqual({})
  })

  it('ends an interview with the editor text, and asks for the replay by id', async () => {
    const { api, fetchMock } = apiWith(async () => jsonResponse({ data: {} }, 202))
    await api.endInterview('abc', { patch: { activeFilePath: 'solution.py' } })
    await api.endInterview('abc')
    await api.getReplay('abc')
    const [end, again, replay] = fetchMock.mock.calls
    expect(end?.[0]).toBe('/api/v1/interviews/abc/end')
    expect(end?.[1]?.method).toBe('POST')
    expect(JSON.parse(String(end?.[1]?.body))).toEqual({ patch: { activeFilePath: 'solution.py' } })
    expect(JSON.parse(String(again?.[1]?.body))).toEqual({})
    expect(replay?.[0]).toBe('/api/v1/interviews/abc/replay')
  })

  it('sends the history filters', async () => {
    const { api, fetchMock } = apiWith(async () => jsonResponse({ data: [] }))
    await api.listInterviews({ roundType: 'hld', hireSignal: 'hire', from: 5, to: 9 })
    expect(fetchMock.mock.calls[0]?.[0]).toBe(
      '/api/v1/interviews?roundType=hld&hireSignal=hire&from=5&to=9',
    )
  })
})
