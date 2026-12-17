import type { LldProblemSpec } from '@ip/shared'
import { fill } from '../harness/common'
import { LLD_TESTS_FILE } from './common'

export const TS_LLD_RUNNER_FILE = 'IpLldRunner.ts'

// Node runs one thread, so TypeScript has the tests but no stress runs. The runner is its own
// module: the candidate's files are compiled beside it and loaded with `require`.
const TEMPLATE = String.raw`declare function require(name: string): any
declare const process: any

const IP_DELIM = '@@DELIM@@'
const emit = (payload: any): void => console.log('\n' + IP_DELIM + JSON.stringify(payload))
const describe = (error: any): string =>
  error && error.name ? error.name + (error.message ? ': ' + error.message : '') : String(error)

function main(): void {
  let loaded: any
  try {
    loaded = require('./@@MODULE@@')
  } catch (error) {
    emit({ fatal: describe(error) })
    return
  }
  const Facade = loaded['@@CLASS@@'] ?? loaded.default
  if (typeof Facade !== 'function') {
    emit({ fatal: '@@MODULE@@.ts must export a class named @@CLASS@@' })
    return
  }
  const lines: string[] = require('fs').readFileSync('@@DATA@@', 'utf8').split('\n')
  for (const line of lines) {
    if (line.trim() === '') continue
    const test = JSON.parse(line)
    let instance: any
    try {
      instance = new Facade(...test.construct)
    } catch (error) {
      emit({ i: test.i, ctorError: describe(error) })
      continue
    }
    const steps: any[] = []
    for (const step of test.steps) {
      try {
        const result = instance[step.call](...step.args)
        const text = JSON.stringify(result)
        steps.push({ r: text === undefined ? 'null' : text })
      } catch (error) {
        steps.push({ e: describe(error) })
      }
    }
    emit({ i: test.i, steps })
  }
  emit({ done: true })
}

main()
`

export function typescriptLldRunner(spec: Pick<LldProblemSpec, 'className'>, delimiter: string) {
  return fill(TEMPLATE, {
    DELIM: delimiter,
    CLASS: spec.className,
    MODULE: spec.className,
    DATA: LLD_TESTS_FILE,
  })
}
