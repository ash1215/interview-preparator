// `npm run problems:check -w @ip/backend [-- --starters] [-- <slug>...]`
//
// Verifies the problem bank against the real sandbox: every problem loads, its reference
// solution is accepted on every sample and hidden case, and (with `--starters`) the untouched
// starter of every language compiles and runs. Needs the Piston sandbox to be up.
import { getConfig } from '../../config/default'
import { testCases } from '../execution/cases'
import { runSolution } from '../execution/functionRun'
import { HARNESS_LANGUAGES } from '../execution/harness'
import { starterFor } from '../execution/harness/starters'
import { PistonRunner } from '../execution/pistonRunner'
import { loadProblemBank } from '../rounds/problemBank'

async function main(): Promise<number> {
  const args = process.argv.slice(2).filter((a) => a !== '--')
  const withStarters = args.includes('--starters')
  const only = args.filter((a) => !a.startsWith('--'))
  const config = getConfig()
  const bank = loadProblemBank(config.problemsDir)
  let failures = bank.issues.length
  for (const issue of bank.issues) console.error(`FAIL  ${issue}`)

  const runner = new PistonRunner({ baseUrl: config.pistonUrl })
  const selected = bank.problems.filter((p) => only.length === 0 || only.includes(p.row.slug))
  for (const problem of selected) {
    const { slug } = problem.row
    const total = testCases(problem.spec, true).length
    if (problem.reference === null) {
      failures++
      console.error(`FAIL  ${slug}: reference.py is missing`)
      continue
    }
    try {
      const result = await runSolution(runner, problem.spec, 'python', problem.reference)
      if (result.verdict === 'Accepted') {
        console.log(`ok    ${slug}: reference accepted on ${total} cases (${result.durationMs} ms)`)
      } else {
        failures++
        const failed = result.testResults?.filter((t) => !t.passed).map((t) => t.name) ?? []
        console.error(
          `FAIL  ${slug}: reference got ${result.verdict}${failed.length ? ` (${failed.join(', ')})` : ''}` +
            `${result.compileOutput ? `\n${result.compileOutput}` : ''}${result.stderr ? `\n${result.stderr}` : ''}`,
        )
      }
      if (withStarters) {
        for (const language of HARNESS_LANGUAGES) {
          const starter = starterFor(problem.spec, language)
          const run = await runSolution(runner, problem.spec, language, starter.content, {
            includeHidden: false,
          })
          if (
            run.verdict === 'Compile Error' ||
            run.verdict === 'Runtime Error' ||
            run.verdict === 'TLE'
          ) {
            failures++
            console.error(
              `FAIL  ${slug}: ${language} starter gave ${run.verdict}\n${run.compileOutput ?? run.stderr}`,
            )
          } else {
            console.log(`ok    ${slug}: ${language} starter runs (${run.verdict})`)
          }
        }
      }
    } catch (err) {
      failures++
      console.error(`FAIL  ${slug}: ${(err as Error).message}`)
    }
  }
  console.log(
    `\n${selected.length} problem(s) checked, ${failures === 0 ? 'no failures' : `${failures} failure(s)`}`,
  )
  return failures === 0 ? 0 : 1
}

process.exit(await main())
