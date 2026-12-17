import { Router } from 'express'
import { z } from 'zod'
import { ExecuteRequestSchema, type ExecuteRequest } from '@ip/shared'
import { toProblemDto } from '../../db/mappers'
import { INTERVIEW_ID_PATTERN } from '../../storage/interviewFs'
import { notFound } from '../errors'
import type { ApiDeps } from '../context'
import { validate, validated } from '../middleware/validate'

const IdParams = z.object({
  id: z.string().regex(INTERVIEW_ID_PATTERN, 'must be an interview id'),
})

/** Running code and reading the problem of an interview. */
export function executionRoutes(deps: ApiDeps): Router {
  const { repos, execution } = deps
  const router = Router()

  router.post(
    '/interviews/:id/execute',
    validate('params', IdParams),
    validate('body', ExecuteRequestSchema),
    async (req, res) => {
      const { id } = validated<z.infer<typeof IdParams>>(res, 'params')
      // A closed connection ends the run: the sandbox call is aborted with it.
      const abort = new AbortController()
      res.on('close', () => {
        if (!res.writableFinished) abort.abort()
      })
      const result = await execution.execute(id, req.body as ExecuteRequest, abort.signal)
      res.json({ data: result })
    },
  )

  router.get('/interviews/:id/problem', validate('params', IdParams), (_req, res) => {
    const { id } = validated<z.infer<typeof IdParams>>(res, 'params')
    const interview = repos.interviews.getById(id)
    if (!interview) throw notFound('Interview not found')
    const problem = interview.problemId ? repos.problems.getById(interview.problemId) : undefined
    res.json({ data: problem ? toProblemDto(problem) : null })
  })

  return router
}
