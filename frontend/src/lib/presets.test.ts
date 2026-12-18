import { ROUND_CONFIG_SCHEMAS, type RoundType } from '@ip/shared'
import { describe, expect, it } from 'vitest'
import { ROUND_PRESETS, presetsFor } from './presets'

describe('round presets', () => {
  it.each(ROUND_PRESETS.map((p) => [p.label, p] as const))(
    '%s is a valid config for its round',
    (_label, preset) => {
      const parsed = ROUND_CONFIG_SCHEMAS[preset.roundType].safeParse(preset.config)
      // A failure lists the field, so a schema change says what to fix.
      expect(parsed.success ? [] : parsed.error.issues.map((i) => i.path.join('.'))).toEqual([])
    },
  )

  it('has unique ids and labels, and a description for each', () => {
    const ids = ROUND_PRESETS.map((p) => p.id)
    expect(new Set(ids).size).toBe(ids.length)
    for (const preset of ROUND_PRESETS) {
      expect(preset.label.trim()).not.toBe('')
      expect(preset.description.trim()).not.toBe('')
    }
  })

  it('offers only the presets whose round the server has', () => {
    const onlyDsa: RoundType[] = ['dsa']
    expect(presetsFor(onlyDsa).map((p) => p.roundType)).toEqual(['dsa'])
    expect(presetsFor([])).toEqual([])
    expect(presetsFor(['dsa', 'lld', 'hld']).map((p) => p.id)).toEqual(
      ROUND_PRESETS.map((p) => p.id),
    )
  })
})
