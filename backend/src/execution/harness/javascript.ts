import type { FunctionProblemSpec } from '@ip/shared'
import { CASES_FILE, fill } from './common'

// JavaScript and TypeScript run as one file: the candidate's code first, the runner appended, so
// line numbers in errors and compiler messages are the candidate's own.

const TS_PRELUDE = `declare function require(name: string): any
`

const TEMPLATE = String.raw`

// ---- runner: not part of your solution -------------------------------------------------
;(function () {
  const IP_DELIM = '@@DELIM@@'
  const IP_MODE = '@@MODE@@'
  const emit = (payload@@ANY@@) => console.log('\n' + IP_DELIM + JSON.stringify(payload))
  const dump = (value@@ANY@@) => {
    const text = JSON.stringify(value)
    return text === undefined ? 'undefined' : text
  }
  const compareText = (a@@STR@@, b@@STR@@) => (a < b ? -1 : a > b ? 1 : 0)
  const canon = (value@@ANY@@, mode@@STR@@) => {
    if (mode === 'exact' || !Array.isArray(value)) return dump(value)
    let items@@ANY@@ = value.slice()
    if (mode === 'unordered_deep') {
      items = items.map((x@@ANY@@) => (Array.isArray(x) ? x.slice().sort((a@@ANY@@, b@@ANY@@) => a - b) : x))
    }
    if (items.some((x@@ANY@@) => Array.isArray(x))) {
      items.sort((a@@ANY@@, b@@ANY@@) => compareText(dump(a), dump(b)))
    } else if (items.every((x@@ANY@@) => typeof x === 'number')) {
      items.sort((a@@ANY@@, b@@ANY@@) => a - b)
    } else {
      items.sort((a@@ANY@@, b@@ANY@@) => compareText(String(a), String(b)))
    }
    return dump(items)
  }
  const invoke = (fn@@ANY@@, args@@ANY@@) => fn(...args)
  const describe = (error@@ANY@@) =>
    error && error.name ? error.name + ': ' + error.message : String(error)

  if (typeof @@FUNCTION@@ !== 'function') {
    emit({ fatal: '@@FUNCTION@@ is not defined: your solution must declare a function named @@FUNCTION@@' })
    return
  }
  const lines@@STRS@@ = require('fs').readFileSync('@@CASES@@', 'utf8').split('\n')
  for (const line of lines) {
    if (line === '') continue
    const tab = line.indexOf('\t')
    const index = Number(line.slice(0, tab))
    try {
      const result = invoke(@@FUNCTION@@, JSON.parse(line.slice(tab + 1)))
      emit({ i: index, actual: canon(result, IP_MODE) })
    } catch (error) {
      emit({ i: index, error: describe(error) })
    }
  }
  emit({ done: true })
})()
`

export function javascriptRunner(
  spec: FunctionProblemSpec,
  delimiter: string,
  typescript: boolean,
): string {
  const body = fill(TEMPLATE, {
    DELIM: delimiter,
    MODE: spec.compare,
    FUNCTION: spec.function,
    CASES: CASES_FILE,
    ANY: typescript ? ': any' : '',
    STR: typescript ? ': string' : '',
    STRS: typescript ? ': string[]' : '',
  })
  return typescript ? TS_PRELUDE + body : body
}
