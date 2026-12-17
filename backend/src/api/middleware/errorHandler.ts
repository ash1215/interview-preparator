import type { ErrorRequestHandler, RequestHandler } from 'express'
import type { ErrorCode, ErrorEnvelope } from '@ip/shared'
import type { Logger } from '../../logger'
import { ApiError, notFound } from '../errors'

interface MappedError {
  status: number
  code: ErrorCode
  message: string
  details?: unknown
}

/** Known errors keep their message. Unknown errors become a generic 500 and are logged in full. */
export function mapError(err: unknown): MappedError {
  if (err instanceof ApiError) {
    return { status: err.status, code: err.code, message: err.message, details: err.details }
  }
  // body-parser errors (malformed JSON, body too large) arrive with a `type` field.
  const type = (err as { type?: unknown } | null)?.type
  if (type === 'entity.parse.failed') {
    return { status: 400, code: 'VALIDATION_ERROR', message: 'Request body is not valid JSON' }
  }
  if (type === 'entity.too.large') {
    return { status: 413, code: 'PAYLOAD_TOO_LARGE', message: 'Request body is too large' }
  }
  return { status: 500, code: 'INTERNAL_ERROR', message: 'Internal server error' }
}

export function errorHandler(log: Logger): ErrorRequestHandler {
  return (err, _req, res, next) => {
    if (res.headersSent) {
      next(err)
      return
    }
    const requestId = res.locals.requestId as string | undefined
    const mapped = mapError(err)
    if (mapped.status >= 500) {
      log.error({ reqId: requestId, err }, 'request failed')
    } else {
      log.warn({ reqId: requestId, status: mapped.status, code: mapped.code }, mapped.message)
    }
    const body: ErrorEnvelope = {
      error: {
        code: mapped.code,
        message: mapped.message,
        ...(mapped.details !== undefined ? { details: mapped.details } : {}),
        ...(requestId ? { requestId } : {}),
      },
    }
    res.status(mapped.status).json(body)
  }
}

/** Catch-all so unknown paths return the same JSON error shape as everything else. */
export const notFoundHandler: RequestHandler = (req, _res, next) => {
  next(notFound(`No route for ${req.method} ${req.path}`))
}
