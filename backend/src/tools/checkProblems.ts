// `npm run problems:check -w @ip/backend [-- --starters] [-- <slug>...]`
//
// Verifies the problem banks against the real sandbox: every problem loads, its reference
// solution is accepted on every sample and hidden case, and (with `--starters`) the untouched
// starter of every language compiles and runs. For design problems every reference passes every
// test and stress scenario in each language, and every `unsafe` variant is caught by the stress
// run. Needs the Piston sandbox to be up.
import { getConfig } from '../../config/default'
import { testCases } from '../execution/cases'
import { runSolution } from '../execution/functionRun'
import { HARNESS_LANGUAGES } from '../execution/harness'
import { starterFor } from '../execution/harness/starters'
import { PistonRunner } from '../execution/pistonRunner'
import { runLldSolution } from '../execution/lld/run'
import { lldFacadeFile, hasLldStress, type LldTestLanguage } from '@ip/shared'
import { loadHldProblemBank } from '../rounds/hldProblemBank'
import { loadLldProblemBank, type LoadedLldProblem } from '../rounds/lldProblemBank'
import { loadProblemBank } from '../rounds/problemBank'

/** Runs one design problem's references, unsafe variants and (optionally) starters. */
async function checkLld(
  runner: PistonRunner,
  problem: LoadedLldProblem,
  withStarters: boolean,
): Promise<number> {
  const { slug } = problem.row
  const { spec } = problem
  let failures = 0
  const fail = (message: string): void => {
    failures++
    console.error(`FAIL  ${slug}: ${message}`)
  }
  const detail = (run: { compileOutput?: string; stderr: string }): string =>
    `${run.compileOutput ? `\n${run.compileOutput}` : ''}${run.stderr ? `\n${run.stderr}` : ''}`
  const failedNames = (run: {
    testResults?: { name: string; passed: boolean; error?: string }[]
  }) =>
    (run.testResults ?? [])
      .filter((t) => !t.passed)
      .map((t) => `${t.name}${t.error ? ` [${t.error}]` : ''}`)
      .join('; ')

  for (const language of spec.languages) {
    const file = lldFacadeFile(spec, language as LldTestLanguage)
    const reference = problem.references[language]
    if (reference === undefined) {
      fail(`reference.${language} is missing`)
      continue
    }
    const files = { [file]: { language, content: reference } }
    try {
      const tests = await runLldSolution(runner, spec, language, files, { mode: 'tests' })
      if (tests.verdict === 'Accepted') {
        console.log(
          `ok    ${slug}: ${language} reference passes ${spec.tests.length} tests (${tests.durationMs} ms)`,
        )
      } else {
        fail(`${language} reference got ${tests.verdict}: ${failedNames(tests)}${detail(tests)}`)
      }
      if (spec.stress.length > 0 && hasLldStress(language)) {
        const stress = await runLldSolution(runner, spec, language, files, { mode: 'stress' })
        if (stress.verdict === 'Accepted') {
          console.log(
            `ok    ${slug}: ${language} reference holds under stress (${stress.durationMs} ms)`,
          )
        } else {
          fail(
            `${language} reference got ${stress.verdict} under stress: ${failedNames(stress)}${detail(stress)}`,
          )
        }
        const unsafe = problem.unsafe[language]
        if (unsafe === undefined) {
          fail(`unsafe.${language} is missing, so the stress run is untested`)
        } else {
          const caught = await runLldSolution(
            runner,
            spec,
            language,
            { [file]: { language, content: unsafe } },
            { mode: 'stress' },
          )
          if (caught.verdict === 'Race Detected') {
            console.log(
              `ok    ${slug}: ${language} unsafe variant is caught (${failedNames(caught)})`,
            )
          } else {
            fail(
              `${language} unsafe variant got ${caught.verdict}, not Race Detected${detail(caught)}`,
            )
          }
        }
      }
      if (withStarters) {
        const { lldStarterFor } = await import('../execution/lld/starters')
        const starter = lldStarterFor(spec, language)
        const run = await runLldSolution(
          runner,
          spec,
          language,
          { [starter.path]: { language, content: starter.content } },
          { mode: 'tests' },
        )
        if (run.verdict === 'Compile Error' || run.verdict === 'TLE') {
          fail(`${language} starter gave ${run.verdict}${detail(run)}`)
        } else {
          console.log(`ok    ${slug}: ${language} starter runs (${run.verdict})`)
        }
      }
    } catch (err) {
      fail(`${language}: ${(err as Error).message}`)
    }
  }
  return failures
}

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

  const lldBank = loadLldProblemBank(config.lldProblemsDir)
  failures += lldBank.issues.length
  for (const issue of lldBank.issues) console.error(`FAIL  ${issue}`)
  const lldSelected = lldBank.problems.filter((p) => only.length === 0 || only.includes(p.row.slug))
  for (const problem of lldSelected) failures += await checkLld(runner, problem, withStarters)

  const hldBank = loadHldProblemBank(config.hldProblemsDir)
  failures += hldBank.issues.length
  for (const issue of hldBank.issues) console.error(`FAIL  ${issue}`)
  const hldSelected = hldBank.problems.filter((p) => only.length === 0 || only.includes(p.slug))
  for (const problem of hldSelected)
    console.log(`ok    ${problem.slug}: system design prompt loads`)

  console.log(
    `\n${selected.length + lldSelected.length + hldSelected.length} problem(s) checked, ${failures === 0 ? 'no failures' : `${failures} failure(s)`}`,
  )
  return failures === 0 ? 0 : 1
}

process.exit(await main())
