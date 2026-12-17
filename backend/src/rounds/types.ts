// Declarative round framework (DESIGN §5.2, PLAN P4.1). A blueprint describes one round type. The
// coordinator, context engine and system-prompt builder read blueprints and never branch on the
// round type themselves, so adding a round touches its own folder plus a registry entry.
import type { z } from 'zod'
import type { RoundType, WorkspaceState } from '@ip/shared'
import type { ProblemRow } from '../db/schema'

export interface PhaseDefinition {
  /** Stable id stored in `interviews.current_phase`. */
  id: string
  label: string
  /** Fraction of the round duration, in [0, 1], at which the phase normally starts. */
  startFraction: number
  endFraction: number
  /** What the interviewer should be doing in this phase. Sent every turn. */
  interviewerDirective: string
}

export interface RoundPromptInput<TConfig> {
  config: TConfig
  problem: ProblemRow | null
  voiceActive: boolean
}

export interface RubricDimension {
  /** Stable id; the scorecard has exactly one score per id. */
  id: string
  label: string
  /** What good looks like, for the evaluator. */
  guidance: string
}

/** What a round is scored on, and what its reference solution should contain. */
export interface EvaluationRubric {
  scale: string
  dimensions: RubricDimension[]
  referenceSolution: string
}

export interface RoundBlueprint<TConfig> {
  readonly roundType: RoundType
  readonly displayName: string
  readonly configSchema: z.ZodType<TConfig>
  readonly defaultConfig: TConfig

  durationMinutes(config: TConfig): number
  buildInitialWorkspace(problem: ProblemRow | null, config: TConfig): WorkspaceState
  /** Contiguous phases covering [0, 1]. */
  getPhases(config: TConfig): PhaseDefinition[]
  /** Short key/value pairs echoed in every turn as `<round_constraints>`. */
  describeConstraints(config: TConfig): ReadonlyArray<readonly [string, string]>
  /** The round-specific part of the interviewer system prompt. */
  buildSystemPrompt(input: RoundPromptInput<TConfig>): string
  /** One-time mid-round requirement change, or `null` when this round has none. */
  getMidRoundTwistDirective?(config: TConfig, problem: ProblemRow | null): string | null
  /** The dimensions the post-interview scorecard must cover (PLAN P7.1). */
  getEvaluationRubric(config: TConfig, problem: ProblemRow | null): EvaluationRubric
}

/**
 * A blueprint with its config already applied. The coordinator works with this, so it never
 * needs to know the config type of the round it is running.
 */
export interface BoundRound {
  readonly roundType: RoundType
  readonly displayName: string
  readonly durationMs: number
  readonly phases: readonly PhaseDefinition[]
  readonly constraints: ReadonlyArray<readonly [string, string]>
  buildInitialWorkspace(problem: ProblemRow | null): WorkspaceState
  buildSystemPrompt(input: { problem: ProblemRow | null; voiceActive: boolean }): string
  twistDirective(problem: ProblemRow | null): string | null
  evaluationRubric(problem: ProblemRow | null): EvaluationRubric
  /** The target seniority when the round has one (`l5_senior`), for calibrating the scorecard. */
  readonly targetLevel: string | null
}
