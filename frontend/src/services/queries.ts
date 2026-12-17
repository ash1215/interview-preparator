// React Query hooks over the REST client (PLAN P5.1).
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { InterviewDetailDto } from '@ip/shared'
import type { ListInterviewsParams, CreateInterviewInput } from './api'
import { api } from './api'

export const queryKeys = {
  capabilities: ['capabilities'] as const,
  blueprints: ['blueprints'] as const,
  interviews: ['interviews'] as const,
}

export function useCapabilities() {
  return useQuery({
    queryKey: queryKeys.capabilities,
    queryFn: () => api.getCapabilities(),
    staleTime: 30_000,
    retry: false,
  })
}

/** Runs the checks again (the user installed or signed in to a CLI) and replaces the cached result. */
export function useRefreshCapabilities() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: () => api.getCapabilities(true),
    onSuccess: (data) => client.setQueryData(queryKeys.capabilities, data),
  })
}

export function useBlueprints() {
  return useQuery({
    queryKey: queryKeys.blueprints,
    queryFn: () => api.getBlueprints(),
    // The blueprints only change when the backend is redeployed.
    staleTime: Infinity,
    retry: false,
  })
}

export function useInterviews(params: ListInterviewsParams = {}) {
  return useQuery({
    queryKey: [...queryKeys.interviews, params],
    queryFn: () => api.listInterviews(params),
    retry: false,
  })
}

/** How often the report page asks again while the scorecard is being written. */
export const EVALUATION_POLL_MS = 2_000

/** How long to wait before asking again: only while the scorecard is being written. */
export function evaluationPollInterval(
  detail: Pick<InterviewDetailDto, 'evaluationState'> | undefined,
  pollMs: number,
): number | false {
  return detail?.evaluationState.state === 'running' ? pollMs : false
}

/**
 * The interview with its scorecard. While the scorecard is being written it asks again every
 * couple of seconds, and stops when it is ready, has failed, or the interview is not evaluating.
 */
export function useInterviewDetail(id: string, pollMs: number = EVALUATION_POLL_MS) {
  return useQuery({
    queryKey: [...queryKeys.interviews, 'detail', id],
    queryFn: () => api.getInterview(id),
    retry: false,
    refetchInterval: (query) => evaluationPollInterval(query.state.data, pollMs),
  })
}

export function useReplay(id: string, enabled: boolean) {
  return useQuery({
    queryKey: [...queryKeys.interviews, 'replay', id],
    queryFn: () => api.getReplay(id),
    enabled,
    retry: false,
    // Stored states never change once the interview is over.
    staleTime: Infinity,
  })
}

/** Ends the interview again to start a scorecard that failed. */
export function useRetryEvaluation(id: string) {
  const client = useQueryClient()
  return useMutation({
    mutationFn: () => api.endInterview(id),
    onSuccess: () => client.invalidateQueries({ queryKey: queryKeys.interviews }),
  })
}

export function useCreateInterview() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (input: CreateInterviewInput) => api.createInterview(input),
    onSuccess: () => client.invalidateQueries({ queryKey: queryKeys.interviews }),
  })
}

export function useDeleteInterview() {
  const client = useQueryClient()
  return useMutation({
    mutationFn: (id: string) => api.deleteInterview(id),
    onSuccess: () => client.invalidateQueries({ queryKey: queryKeys.interviews }),
  })
}
