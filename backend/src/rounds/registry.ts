// The round blueprints the backend knows about (PLAN P4.1). Adding a round means writing its
// blueprint and adding one entry to `BLUEPRINTS`.
import {
  ROUND_CONFIG_SCHEMAS,
  ROUND_TYPES,
  parseRoundConfig,
  type RoundBlueprintDto,
  type RoundConfigByType,
  type RoundType,
} from '@ip/shared'
import { z } from 'zod'
import { dsaBlueprint } from './dsaBlueprint'
import { hldBlueprint } from './hldBlueprint'
import { lldBlueprint } from './lldBlueprint'
import { assertValidPhases } from './phases'
import type { BoundRound, RoundBlueprint } from './types'

const BLUEPRINTS: { [K in RoundType]: RoundBlueprint<RoundConfigByType[K]> } = {
  dsa: dsaBlueprint,
  lld: lldBlueprint,
  hld: hldBlueprint,
}

export function getBlueprint<K extends RoundType>(
  roundType: K,
): RoundBlueprint<RoundConfigByType[K]> {
  return BLUEPRINTS[roundType]
}

function bindWith<TConfig>(blueprint: RoundBlueprint<TConfig>, config: TConfig): BoundRound {
  const phases = blueprint.getPhases(config)
  assertValidPhases(phases)
  const twist = blueprint.getMidRoundTwistDirective
  return {
    roundType: blueprint.roundType,
    displayName: blueprint.displayName,
    durationMs: blueprint.durationMinutes(config) * 60_000,
    phases,
    constraints: blueprint.describeConstraints(config),
    buildInitialWorkspace: (problem) => blueprint.buildInitialWorkspace(problem, config),
    buildSystemPrompt: ({ problem, voiceActive }) =>
      blueprint.buildSystemPrompt({ config, problem, voiceActive }),
    twistDirective: (problem) => (twist ? twist(config, problem) : null),
    evaluationRubric: (problem) => blueprint.getEvaluationRubric(config, problem),
    targetLevel:
      typeof (config as { targetLevel?: unknown }).targetLevel === 'string'
        ? (config as { targetLevel: string }).targetLevel
        : null,
  }
}

/**
 * Applies a stored config to its round's blueprint. The config is parsed again, so a row that
 * predates a new field still gets its default.
 */
export function bindRound(roundType: RoundType, rawConfig: unknown): BoundRound {
  switch (roundType) {
    case 'dsa':
      return bindWith(dsaBlueprint, parseRoundConfig('dsa', rawConfig))
    case 'lld':
      return bindWith(lldBlueprint, parseRoundConfig('lld', rawConfig))
    case 'hld':
      return bindWith(hldBlueprint, parseRoundConfig('hld', rawConfig))
  }
}

/** The phase a new interview starts in. */
export function initialPhaseId(roundType: RoundType, rawConfig: unknown): string {
  const first = bindRound(roundType, rawConfig).phases[0]
  if (!first) throw new Error(`round "${roundType}" has no phases`)
  return first.id
}

export function listRoundBlueprints(): RoundBlueprintDto[] {
  return ROUND_TYPES.map((roundType) => {
    const defaults = parseRoundConfig(roundType, {})
    return {
      roundType,
      label: BLUEPRINTS[roundType].displayName,
      initialPhase: initialPhaseId(roundType, defaults),
      defaults: { ...defaults },
      configSchema: z.toJSONSchema(ROUND_CONFIG_SCHEMAS[roundType]) as Record<string, unknown>,
    }
  })
}
