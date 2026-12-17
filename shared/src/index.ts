export const SERVICE_API_VERSION = 'v1' as const
export interface HealthResponse {
  status: 'ok'
  service: 'backend'
  apiVersion: typeof SERVICE_API_VERSION
}

export * from './rounds'
export * from './workspace'
export * from './apiTypes'
export * from './wsProtocol'
export * from './scorecard'
export * from './problemSpec'
export * from './lldSpec'
