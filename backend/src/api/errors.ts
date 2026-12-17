import type { ErrorCode } from '@ip/shared'

/** An error that is safe to show to the client. Anything else becomes a generic 500. */
export class ApiError extends Error {
  readonly status: number
  readonly code: ErrorCode
  readonly details?: unknown

  constructor(status: number, code: ErrorCode, message: string, details?: unknown) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
    this.details = details
  }
}

export const badRequest = (message: string, details?: unknown): ApiError =>
  new ApiError(400, 'VALIDATION_ERROR', message, details)

export const notFound = (message = 'Not found'): ApiError => new ApiError(404, 'NOT_FOUND', message)

export const conflict = (message: string): ApiError => new ApiError(409, 'CONFLICT', message)
