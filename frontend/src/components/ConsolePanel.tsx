import { useEffect, useState } from 'react'
import type { ExecutionResult, TestCaseResult } from '@ip/shared'

export type ConsoleTab = 'input' | 'output' | 'tests'

export interface ConsolePanelProps {
  execution: ExecutionResult | null
  running: boolean
  /** Why the last run request failed (the sandbox is down, a run is already going, ...). */
  runError: string | null
  input: string
  onInputChange(value: string): void
  /** `true` when the problem has tests; the Tests tab is only shown then. */
  hasTests: boolean
  /** What the input box expects, for example the argument list of the function. */
  inputHint: string
}

const GOOD = new Set(['Accepted', 'ok'])

function TestRow({ test }: { test: TestCaseResult }) {
  return (
    <li className={`test test--${test.passed ? 'pass' : 'fail'}`}>
      <div className="test__head">
        <span aria-hidden="true">{test.passed ? '✓' : '✗'}</span>
        <span className="test__name">{test.name}</span>
        <span className="muted">
          {test.hidden ? 'hidden case · ' : ''}
          {test.passed ? 'passed' : 'failed'}
        </span>
      </div>
      {!test.passed && !test.hidden && (
        <dl className="test__detail">
          {test.error !== undefined && (
            <>
              <dt>Error</dt>
              <dd>
                <pre>{test.error}</pre>
              </dd>
            </>
          )}
          {test.expected !== undefined && (
            <>
              <dt>Expected</dt>
              <dd>
                <pre>{test.expected}</pre>
              </dd>
            </>
          )}
          {test.actual !== undefined && (
            <>
              <dt>Actual</dt>
              <dd>
                <pre>{test.actual}</pre>
              </dd>
            </>
          )}
        </dl>
      )}
    </li>
  )
}

/** Input, program output and test results of the latest run. */
export function ConsolePanel(props: ConsolePanelProps) {
  const { execution, running, runError, input, onInputChange, hasTests, inputHint } = props
  const [tab, setTab] = useState<ConsoleTab>('input')

  // A new result shows what matters: the tests when it ran tests, otherwise the output.
  const executionId = execution?.id
  const ranTests =
    (execution?.testResults?.length ?? 0) > 0 && execution?.runKind !== 'custom_stdin'
  useEffect(() => {
    if (executionId === undefined) return
    setTab(ranTests ? 'tests' : 'output')
  }, [executionId, ranTests])

  const tests = execution?.testResults ?? []
  // A custom run of a function problem has no stdout to speak of: show what the function returned.
  const customResult = execution?.runKind === 'custom_stdin' ? tests[0] : undefined
  const passed = tests.filter((t) => t.passed).length
  const tabs: ConsoleTab[] = hasTests ? ['input', 'output', 'tests'] : ['input', 'output']

  return (
    <section className="console" aria-label="Console">
      <div className="console__bar">
        <div role="tablist" aria-label="Console views" className="tabs">
          {tabs.map((id) => (
            <button
              key={id}
              role="tab"
              type="button"
              aria-selected={tab === id}
              className={`tab${tab === id ? ' tab--active' : ''}`}
              onClick={() => setTab(id)}
            >
              {id === 'input' ? 'Input' : id === 'output' ? 'Output' : 'Tests'}
            </button>
          ))}
        </div>
        <span className="console__status" aria-live="polite">
          {running ? (
            'Running…'
          ) : execution ? (
            <span
              className={
                GOOD.has(execution.verdict) ? 'verdict verdict--good' : 'verdict verdict--bad'
              }
            >
              {execution.verdict}
              <span className="muted"> · {execution.durationMs} ms</span>
            </span>
          ) : null}
        </span>
      </div>

      <div className="console__body" role="tabpanel" tabIndex={0}>
        {runError && <p role="alert">{runError}</p>}

        {tab === 'input' && (
          <label className="console__input">
            <span className="muted">{inputHint}</span>
            <textarea
              value={input}
              onChange={(e) => onInputChange(e.target.value)}
              spellCheck={false}
              rows={3}
              aria-label="Custom input"
            />
          </label>
        )}

        {tab === 'output' &&
          (execution ? (
            <>
              {execution.compileOutput && (
                <>
                  <h4>Compiler</h4>
                  <pre className="console__text console__text--error">
                    {execution.compileOutput}
                  </pre>
                </>
              )}
              {customResult && (
                <>
                  <h4>{customResult.error !== undefined ? 'Error' : 'Returned'}</h4>
                  <pre
                    className={`console__text${customResult.error !== undefined ? ' console__text--error' : ''}`}
                  >
                    {customResult.error ?? customResult.actual ?? ''}
                  </pre>
                </>
              )}
              {execution.stdout && (
                <>
                  <h4>Output</h4>
                  <pre className="console__text">{execution.stdout}</pre>
                </>
              )}
              {execution.stderr && (
                <>
                  <h4>Errors</h4>
                  <pre className="console__text console__text--error">{execution.stderr}</pre>
                </>
              )}
              {!execution.compileOutput &&
                !execution.stdout &&
                !execution.stderr &&
                !customResult && <p className="muted">The program printed nothing.</p>}
            </>
          ) : (
            <p className="muted">Run your code to see its output here.</p>
          ))}

        {tab === 'tests' &&
          (tests.length > 0 ? (
            <>
              <p>
                <strong>
                  {passed} of {tests.length} passed
                </strong>
              </p>
              <ul className="tests">
                {tests.map((test) => (
                  <TestRow key={test.name} test={test} />
                ))}
              </ul>
            </>
          ) : (
            <p className="muted">Run the tests to see each case here.</p>
          ))}
      </div>
    </section>
  )
}
