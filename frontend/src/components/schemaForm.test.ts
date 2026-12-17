import { describe, expect, it } from 'vitest'
import { describeFields, humanizeKey, humanizeOption, toggleOption } from './schemaForm'

describe('humanize', () => {
  it('turns keys and option values into labels', () => {
    expect(humanizeKey('executionMode')).toBe('Execution mode')
    expect(humanizeKey('runnable_with_tests')).toBe('Runnable with tests')
    expect(humanizeKey('dsa')).toBe('DSA')
    expect(humanizeKey('dp')).toBe('DP')
    expect(humanizeKey('faang_neutral')).toBe('FAANG neutral')
    expect(humanizeKey('ai_generated')).toBe('AI generated')
    expect(humanizeKey('cpp')).toBe('C++')
    expect(humanizeKey('sliding_window')).toBe('Sliding window')
    expect(humanizeKey('umlMermaid')).toBe('UML mermaid')
    expect(humanizeOption(45)).toBe('45')
    expect(humanizeOption('stress_bar_raiser')).toBe('Stress bar raiser')
  })
})

describe('describeFields', () => {
  it('maps enum, number-literal union, boolean and enum-array properties', () => {
    const fields = describeFields({
      type: 'object',
      properties: {
        difficulty: { type: 'string', enum: ['easy', 'hard'] },
        durationMinutes: {
          anyOf: [
            { type: 'number', const: 30 },
            { type: 'number', const: 45 },
          ],
        },
        extensibilityTwist: { type: 'boolean' },
        topics: {
          type: 'array',
          minItems: 1,
          items: { type: 'string', enum: ['arrays', 'graphs'] },
        },
      },
    })
    expect(fields).toEqual([
      { kind: 'select', key: 'difficulty', label: 'Difficulty', options: ['easy', 'hard'] },
      { kind: 'select', key: 'durationMinutes', label: 'Duration minutes', options: [30, 45] },
      { kind: 'boolean', key: 'extensibilityTwist', label: 'Extensibility twist' },
      { kind: 'multi', key: 'topics', label: 'Topics', options: ['arrays', 'graphs'], min: 1 },
    ])
  })

  it('skips shapes it cannot render instead of guessing', () => {
    expect(
      describeFields({
        properties: {
          free: { type: 'string' },
          mixed: { enum: ['a', { x: 1 }] },
          objectArray: { type: 'array', items: { type: 'object' } },
          unionWithType: { anyOf: [{ const: 1 }, { type: 'string' }] },
          notAnObject: 'nope',
        },
      }),
    ).toEqual([])
  })

  it('returns no fields for a schema without properties', () => {
    expect(describeFields({})).toEqual([])
    expect(describeFields({ properties: [] })).toEqual([])
  })
})

describe('toggleOption', () => {
  it('adds and removes, keeping the schema order', () => {
    const all = ['a', 'b', 'c']
    expect(toggleOption(['c'], 'a', all)).toEqual(['a', 'c'])
    expect(toggleOption(['a', 'c'], 'a', all)).toEqual(['c'])
    expect(toggleOption([], 'b', all)).toEqual(['b'])
  })
})
