// React Query hooks over the REST client (PLAN P5.1).
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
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
