import { Router } from 'express'
import { z } from 'zod'
import {
  CreateInterviewRequestSchema,
  ListInterviewsQuerySchema,
  type CreateInterviewRequest,
  type ListInterviewsQuery,
} from '@ip/shared'
import { isKnownProviderId } from '../../ai/providerIds'
import { toInterviewDto, toTurnDto } from '../../db/mappers'
import { pickCuratedProblem } from '../../rounds/problemBank'
import { initialPhaseId } from '../../rounds/registry'
import { INTERVIEW_ID_PATTERN } from '../../storage/interviewFs'
import { badRequest, notFound } from '../errors'
import type { ApiDeps } from '../context'
import { validate, validated } from '../middleware/validate'

const IdParams = z.object({
  id: z.string().regex(INTERVIEW_ID_PATTERN, 'must be an interview id'),
})

export function interviewRoutes(deps: ApiDeps): Router {
  const { repos, interviewFs, orchestrator, log } = deps
  const router = Router()

  router.post('/interviews', validate('body', CreateInterviewRequestSchema), (req, res) => {
    const body = req.body as CreateInterviewRequest

    if (!isKnownProviderId(body.aiProviderId)) {
      throw badRequest('Unknown AI provider', [
        { path: 'aiProviderId', message: `"${body.aiProviderId}" is not a known provider` },
      ])
    }
    if (body.problemId !== undefined) {
      const problem = repos.problems.getById(body.problemId)
      if (!problem) {
        throw badRequest('Unknown problem', [{ path: 'problemId', message: 'no such problem' }])
      }
      if (problem.roundType !== body.roundType) {
        throw badRequest('Problem does not belong to this round type', [
          { path: 'problemId', message: `problem is a ${problem.roundType} problem` },
        ])
      }
    }

    // A DSA round on the curated bank gets a problem from it, unless the caller named one or
    // pasted their own. Otherwise the interviewer chooses (or invents) the problem itself.
    let problemId = body.problemId ?? null
    if (
      problemId === null &&
      body.roundType === 'dsa' &&
      body.config.problemSource === 'curated_bank' &&
      body.customPrompt === undefined
    ) {
      const picked = pickCuratedProblem(repos.problems.list({ roundType: 'dsa' }), body.config)
      problemId = picked?.id ?? null
    }

    const row = repos.interviews.create({
      roundType: body.roundType,
      status: 'active',
      problemId,
      customPrompt: body.customPrompt ?? null,
      config: body.config,
      aiProviderId: body.aiProviderId,
      aiModel: body.aiModel ?? null,
      // Empty until the first turn: the provider creates its session then (Cursor needs a real
      // `create-chat`). The coordinator stores the id and pins it for the interview's life.
      providerSessionId: '',
      voiceConfig: body.voice,
      currentPhase: initialPhaseId(body.roundType, body.config),
      twistInjected: false,
      elapsedActiveMs: 0,
    })

    try {
      interviewFs.ensure(row.id)
    } catch (err) {
      // Do not leave a row that points at a missing workspace.
      repos.interviews.delete(row.id)
      throw err
    }
    log.info({ interviewId: row.id, roundType: row.roundType }, 'interview created')
    res.status(201).json({ data: toInterviewDto(row) })
  })

  router.get('/interviews', validate('query', ListInterviewsQuerySchema), (_req, res) => {
    const query = validated<ListInterviewsQuery>(res, 'query')
    const rows = repos.interviews.list({
      status: query.status,
      roundType: query.roundType,
      limit: query.limit,
      offset: query.offset,
    })
    res.json({ data: rows.map(toInterviewDto) })
  })

  router.get('/interviews/:id', validate('params', IdParams), (_req, res) => {
    const { id } = validated<z.infer<typeof IdParams>>(res, 'params')
    const row = repos.interviews.getById(id)
    if (!row) throw notFound('Interview not found')
    const turns = repos.turns.listByInterview(id).map(toTurnDto)
    res.json({ data: { interview: toInterviewDto(row), turns } })
  })

  router.delete('/interviews/:id', validate('params', IdParams), async (_req, res) => {
    const { id } = validated<z.infer<typeof IdParams>>(res, 'params')
    if (!repos.interviews.getById(id)) throw notFound('Interview not found')
    // Stop the AI turn, the warm process and (Cursor) the workspace daemon before the files go.
    await orchestrator.dispose(id)
    // Files before the row: if removal fails, the row still exists and the user can retry.
    interviewFs.remove(id)
    repos.interviews.delete(id)
    log.info({ interviewId: id }, 'interview deleted')
    res.status(204).end()
  })

  return router
}
