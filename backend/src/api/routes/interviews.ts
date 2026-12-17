import { Router } from 'express'
import { z } from 'zod'
import {
  CreateInterviewRequestSchema,
  EndInterviewRequestSchema,
  ListInterviewsQuerySchema,
  HldRoundConfigSchema,
  LldRoundConfigSchema,
  type CreateInterviewRequest,
  type EndInterviewRequest,
  type EndInterviewResponse,
  type InterviewDetailDto,
  type ListInterviewsQuery,
  type ReplayDto,
} from '@ip/shared'
import { isKnownProviderId } from '../../ai/providerIds'
import { redactForClient, snapshotToState } from '../../context/snapshotMapper'
import { readWhiteboardImage } from '../../context/whiteboardImages'
import { toInterviewDto, toInterviewSummaryDto, toTurnDto } from '../../db/mappers'
import { evaluationRowToScorecard } from '../../db/repositories/evaluationRepo'
import { EndInterviewError } from '../../orchestrator/orchestrator'
import { pickHldProblem } from '../../rounds/hldProblemBank'
import { pickLldProblem } from '../../rounds/lldProblemBank'
import { pickCuratedProblem } from '../../rounds/problemBank'
import { initialPhaseId } from '../../rounds/registry'
import { INTERVIEW_ID_PATTERN } from '../../storage/interviewFs'
import { badRequest, conflict, notFound } from '../errors'
import type { ApiDeps } from '../context'
import { validate, validated } from '../middleware/validate'

const IdParams = z.object({
  id: z.string().regex(INTERVIEW_ID_PATTERN, 'must be an interview id'),
})

const SnapshotParams = IdParams.extend({ snapshotId: z.string().min(1).max(100) })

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
    // A design round takes one from the design bank the same way; with none, the interviewer
    // chooses a classic problem.
    if (problemId === null && body.roundType === 'lld' && body.customPrompt === undefined) {
      const config = LldRoundConfigSchema.parse(body.config)
      const picked = pickLldProblem(repos.problems.list({ roundType: 'lld' }), config)
      problemId = picked?.id ?? null
    }

    // A system-design round takes a prompt from its bank: the domain asked for, at a level-sized
    // difficulty. With an empty bank the interviewer chooses one.
    if (problemId === null && body.roundType === 'hld' && body.customPrompt === undefined) {
      const config = HldRoundConfigSchema.parse(body.config)
      const picked = pickHldProblem(repos.problems.list({ roundType: 'hld' }), config)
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
    const rows = repos.interviews.listSummaries({
      status: query.status,
      roundType: query.roundType,
      hireSignal: query.hireSignal,
      from: query.from,
      to: query.to,
      limit: query.limit,
      offset: query.offset,
    })
    res.json({ data: rows.map(toInterviewSummaryDto) })
  })

  router.get('/interviews/:id', validate('params', IdParams), (_req, res) => {
    const { id } = validated<z.infer<typeof IdParams>>(res, 'params')
    const row = repos.interviews.getById(id)
    if (!row) throw notFound('Interview not found')
    const turns = repos.turns.listByInterview(id).map(toTurnDto)
    const evaluationRow = repos.evaluations.get(id)
    const problem = row.problemId ? repos.problems.getById(row.problemId) : undefined
    const detail: InterviewDetailDto = {
      interview: toInterviewDto(row),
      turns,
      evaluationState: orchestrator.evaluationState(id),
      evaluation: evaluationRow ? evaluationRowToScorecard(evaluationRow) : null,
      problemTitle: problem?.title ?? null,
    }
    res.json({ data: detail })
  })

  router.post(
    '/interviews/:id/end',
    validate('params', IdParams),
    validate('body', EndInterviewRequestSchema),
    (req, res) => {
      const { id } = validated<z.infer<typeof IdParams>>(res, 'params')
      const body = req.body as EndInterviewRequest
      try {
        const outcome = orchestrator.endInterview(id, { patch: body.patch })
        const row = repos.interviews.getById(id)
        if (!row) throw notFound('Interview not found')
        const response: EndInterviewResponse = {
          interview: toInterviewDto(row),
          evaluationState: outcome.evaluation,
        }
        // 202: the scorecard is still being made; the client polls `GET /interviews/:id`.
        res.status(outcome.evaluation.state === 'running' ? 202 : 200).json({ data: response })
      } catch (err) {
        if (!(err instanceof EndInterviewError)) throw err
        if (err.kind === 'not_found') throw notFound(err.message)
        if (err.kind === 'bad_patch') throw badRequest(err.message)
        throw conflict(err.message)
      }
    },
  )

  /** Every stored workspace state, oldest first, for the report's timeline replay. */
  router.get('/interviews/:id/replay', validate('params', IdParams), (_req, res) => {
    const { id } = validated<z.infer<typeof IdParams>>(res, 'params')
    if (!repos.interviews.getById(id)) throw notFound('Interview not found')
    const loadExecution = (executionId: string) => repos.executions.getById(executionId)
    const replay: ReplayDto = {
      snapshots: repos.snapshots.listByInterview(id).map((row) => ({
        id: row.id,
        revision: row.revision,
        createdAt: row.createdAt,
        whiteboardImage: row.whiteboardImageRelpath !== null,
        state: redactForClient(snapshotToState(row, loadExecution)),
      })),
    }
    res.json({ data: replay })
  })

  /** The picture of the whiteboard stored with one snapshot. */
  router.get(
    '/interviews/:id/snapshots/:snapshotId/whiteboard.png',
    validate('params', SnapshotParams),
    async (_req, res) => {
      const { id, snapshotId } = validated<z.infer<typeof SnapshotParams>>(res, 'params')
      const snapshot = repos.snapshots.getById(snapshotId)
      if (!snapshot || snapshot.interviewId !== id || !snapshot.whiteboardImageRelpath) {
        throw notFound('No whiteboard picture for this snapshot')
      }
      const bytes = await readWhiteboardImage(interviewFs, id, snapshot.whiteboardImageRelpath)
      if (!bytes) throw notFound('The whiteboard picture is no longer stored')
      // Stored pictures never change (the name carries the scene version), so they can be cached.
      res.type('image/png').set('Cache-Control', 'private, max-age=3600').send(bytes)
    },
  )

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
