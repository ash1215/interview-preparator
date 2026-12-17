import { randomUUID } from 'node:crypto'
import type { NextFunction, Request, Response } from 'express'
import type { Logger } from '../../logger'

export const REQUEST_ID_HEADER = 'X-Request-Id'

/** Assigns a request id (echoed in the response header and in error bodies) and logs the outcome. */
export function requestLogger(log: Logger) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const requestId = randomUUID()
    res.locals.requestId = requestId
    res.setHeader(REQUEST_ID_HEADER, requestId)
    const started = performance.now()

    res.on('finish', () => {
      // Path only: query strings can carry user input, and bodies are never logged.
      const path = (req.originalUrl ?? req.url).split('?')[0]
      const fields = {
        reqId: requestId,
        method: req.method,
        path,
        status: res.statusCode,
        durationMs: Math.round(performance.now() - started),
      }
      // Health polling would otherwise drown out real traffic.
      if (path === '/api/v1/health') log.debug(fields, 'request')
      else log.info(fields, 'request')
    })
    next()
  }
}
