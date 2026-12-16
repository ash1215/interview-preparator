// @ip/shared — contracts shared by backend and frontend.
// Phase 0 only exports the health payload; later phases add rounds, workspace, wsProtocol, apiTypes.

export const SERVICE_API_VERSION = 'v1' as const

export interface HealthResponse {
  status: 'ok'
  service: 'backend'
  apiVersion: typeof SERVICE_API_VERSION
}
