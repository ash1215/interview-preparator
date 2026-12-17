import type { NextFunction, Request, Response } from 'express'
import type { z } from 'zod'
import { badRequest } from '../errors'

export type ValidationSource = 'body' | 'query' | 'params'

const MAX_ISSUES = 20

/** Maps Zod issues to `{ path, message }` pairs that are safe to return to the client. */
export function formatIssues(error: z.ZodError): { path: string; message: string }[] {
  return error.issues.slice(0, MAX_ISSUES).map((issue) => ({
    path: issue.path.map(String).join('.') || '(root)',
    message: issue.message,
  }))
}

/**
 * Validates one part of the request. A valid `body` replaces `req.body`. A valid `query` or
 * `params` is stored in `res.locals` (Express 5 makes `req.query` read-only); read it back with
 * `validated()`.
 */
export function validate<T extends z.ZodType>(source: ValidationSource, schema: T) {
  return (req: Request, res: Response, next: NextFunction): void => {
    const result = schema.safeParse(req[source])
    if (!result.success) {
      next(badRequest(`Invalid ${source}`, formatIssues(result.error)))
      return
    }
    if (source === 'body') req.body = result.data
    else res.locals[`validated_${source}`] = result.data
    next()
  }
}

export function validated<T>(res: Response, source: Exclude<ValidationSource, 'body'>): T {
  return res.locals[`validated_${source}`] as T
}
