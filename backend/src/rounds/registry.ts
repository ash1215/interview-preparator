// Round definitions the backend knows about. Phase 4 replaces this with full RoundBlueprints
// (context collectors, prompts, rubrics); for now only the fields the API exposes live here.
import {
  ROUND_CONFIG_SCHEMAS,
  ROUND_TYPES,
  parseRoundConfig,
  type RoundBlueprintDto,
  type RoundType,
} from '@ip/shared'
import { z } from 'zod'

export interface RoundDefinition {
  roundType: RoundType
  label: string
  initialPhase: string
}

export const ROUND_DEFINITIONS: Readonly<Record<RoundType, RoundDefinition>> = {
  dsa: { roundType: 'dsa', label: 'DSA / coding', initialPhase: 'clarify' },
  lld: { roundType: 'lld', label: 'Low-level design', initialPhase: 'requirements' },
  hld: { roundType: 'hld', label: 'High-level design', initialPhase: 'requirements' },
}

export function getRoundDefinition(roundType: RoundType): RoundDefinition {
  return ROUND_DEFINITIONS[roundType]
}

export function listRoundBlueprints(): RoundBlueprintDto[] {
  return ROUND_TYPES.map((roundType) => {
    const definition = getRoundDefinition(roundType)
    return {
      roundType,
      label: definition.label,
      initialPhase: definition.initialPhase,
      defaults: { ...parseRoundConfig(roundType, {}) },
      configSchema: z.toJSONSchema(ROUND_CONFIG_SCHEMAS[roundType]) as Record<string, unknown>,
    }
  })
}
