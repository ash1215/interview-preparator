import type { Config } from '../../config/default'
import type { DatabaseHandle } from '../db/client'
import type { Repositories } from '../db/repositories'
import type { CapabilityService } from '../capabilities'
import type { ExecutionService } from '../execution/executionService'
import type { Orchestrator } from '../orchestrator/orchestrator'
import type { Logger } from '../logger'
import type { OriginPolicy } from '../security/originPolicy'
import type { InterviewFs } from '../storage/interviewFs'

/** Everything a route handler may use. Passed in once, so tests can substitute any part. */
export interface ApiDeps {
  config: Config
  database: DatabaseHandle
  repos: Repositories
  interviewFs: InterviewFs
  capabilities: CapabilityService
  policy: OriginPolicy
  orchestrator: Orchestrator
  execution: ExecutionService
  log: Logger
}
