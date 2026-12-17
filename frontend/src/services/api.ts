// Typed REST client for /api/v1 (PRD §8). Paths are relative: the Vite dev proxy forwards them to
// the backend port from .env, so no host or port appears here.
import type {
  ErrorCode,
  ExecuteRequest,
  EndInterviewRequest,
  EndInterviewResponse,
  ExecutionResult,
  HireSignal,
  InterviewDetailDto,
  InterviewDto,
  InterviewStatus,
  InterviewSummaryDto,
  ProblemDto,
  ReplayDto,
  RoundBlueprintDto,
  RoundType,
  RuntimeCapabilities,
  Settings,
  SettingsPatch,
  VoiceSessionConfig,
} from '@ip/shared'

const BASE = '/api/v1'

/** A failed request. `code` is the server's error code, or `NETWORK` when no response arrived. */
export class ApiError extends Error {
  constructor(
    readonly code: ErrorCode | 'NETWORK' | 'BAD_RESPONSE',
    message: string,
    readonly status: number,
    readonly details?: unknown,
  ) {
    super(message)
    this.name = 'ApiError'
  }

  /** `path -> message` for validation errors, so a form can show each next to its field. */
  fieldErrors(): Record<string, string> {
    const out: Record<string, string> = {}
    if (!Array.isArray(this.details)) return out
    for (const item of this.details) {
      if (typeof item !== 'object' || item === null) continue
      const { path, message } = item as { path?: unknown; message?: unknown }
      if (typeof path === 'string' && typeof message === 'string' && !(path in out)) {
        out[path] = message
      }
    }
    return out
  }
}

export interface ApiOptions {
  /** Defaults to the global `fetch`. Tests pass a fake. */
  fetch?: typeof fetch
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null
}

async function request<T>(
  method: string,
  path: string,
  options: { body?: unknown; fetch?: typeof fetch } = {},
): Promise<T> {
  const doFetch = options.fetch ?? fetch
  let res: Response
  try {
    res = await doFetch(`${BASE}${path}`, {
      method,
      headers: options.body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: options.body === undefined ? undefined : JSON.stringify(options.body),
    })
  } catch {
    throw new ApiError('NETWORK', 'Could not reach the backend. Is it running?', 0)
  }
  if (res.status === 204) return undefined as T

  let json: unknown
  try {
    json = await res.json()
  } catch {
    throw new ApiError('BAD_RESPONSE', `Unexpected response (HTTP ${res.status})`, res.status)
  }
  if (!res.ok) {
    const error = isRecord(json) && isRecord(json['error']) ? json['error'] : undefined
    throw new ApiError(
      (typeof error?.['code'] === 'string' ? error['code'] : 'INTERNAL_ERROR') as ErrorCode,
      typeof error?.['message'] === 'string' ? error['message'] : `HTTP ${res.status}`,
      res.status,
      error?.['details'],
    )
  }
  if (!isRecord(json) || !('data' in json)) {
    throw new ApiError('BAD_RESPONSE', 'The backend response had no data', res.status)
  }
  return json['data'] as T
}

/** `POST /interviews` body. The server fills every omitted config field with its default. */
export interface CreateInterviewInput {
  roundType: RoundType
  config?: Record<string, unknown>
  problemId?: string
  customPrompt?: string
  aiProviderId?: string
  aiModel?: string
  voice?: Partial<VoiceSessionConfig>
}

export interface ListInterviewsParams {
  status?: InterviewStatus
  roundType?: RoundType
  hireSignal?: HireSignal
  /** Created at or after, ms since the epoch. */
  from?: number
  /** Created before, ms since the epoch. */
  to?: number
  limit?: number
  offset?: number
}

function query(params: Record<string, string | number | boolean | undefined>): string {
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(params)) {
    if (value !== undefined) search.set(key, String(value))
  }
  const text = search.toString()
  return text === '' ? '' : `?${text}`
}

export function createApi(options: ApiOptions = {}) {
  const opts = { fetch: options.fetch }
  return {
    getCapabilities: (refresh = false) =>
      request<RuntimeCapabilities>('GET', `/health/capabilities${query({ refresh })}`, opts),
    getBlueprints: () => request<RoundBlueprintDto[]>('GET', '/rounds/blueprints', opts),
    listInterviews: (params: ListInterviewsParams = {}) =>
      request<InterviewSummaryDto[]>('GET', `/interviews${query({ ...params })}`, opts),
    getInterview: (id: string) =>
      request<InterviewDetailDto>('GET', `/interviews/${encodeURIComponent(id)}`, opts),
    createInterview: (body: CreateInterviewInput) =>
      request<InterviewDto>('POST', '/interviews', { ...opts, body }),
    deleteInterview: (id: string) =>
      request<void>('DELETE', `/interviews/${encodeURIComponent(id)}`, opts),
    /**
     * Ends the interview and starts its scorecard. `patch` carries the editor's last text. Safe to
     * repeat; ending an interview whose scorecard failed starts it again.
     */
    endInterview: (id: string, body: EndInterviewRequest = {}) =>
      request<EndInterviewResponse>('POST', `/interviews/${encodeURIComponent(id)}/end`, {
        ...opts,
        body,
      }),
    /** Every stored workspace state of the interview, oldest first. */
    getReplay: (id: string) =>
      request<ReplayDto>('GET', `/interviews/${encodeURIComponent(id)}/replay`, opts),
    /** The interview's problem, without the interviewer's notes; `null` when it has none. */
    getProblem: (id: string) =>
      request<ProblemDto | null>('GET', `/interviews/${encodeURIComponent(id)}/problem`, opts),
    /** Runs the candidate's code in the sandbox. Takes seconds; the server allows one run at a time. */
    execute: (id: string, body: ExecuteRequest) =>
      request<ExecutionResult>('POST', `/interviews/${encodeURIComponent(id)}/execute`, {
        ...opts,
        body,
      }),
    getSettings: () => request<Settings>('GET', '/settings', opts),
    patchSettings: (patch: SettingsPatch) =>
      request<Settings>('PATCH', '/settings', { ...opts, body: patch }),
  }
}

export type Api = ReturnType<typeof createApi>

/** The app-wide client. */
export const api: Api = createApi()
