// Runs every bundled design problem through a real Piston sandbox: the reference solution must pass
// the tests and the stress run, the thread-unsafe variant must be caught, and the untouched starter
// must compile. It needs the sandbox, so it only runs when `IP_TEST_PISTON_URL` is set.
import { describe, expect, it } from 'vitest'
import { LLD_STRESS_LANGUAGES, lldFacadeFile, type LldTestLanguage } from '@ip/shared'
import { DEFAULT_LLD_PROBLEMS_DIR } from '../../config/default'
import { lldStarterFilesFor } from '../../src/execution/lld/starters'
import { runLldSolution } from '../../src/execution/lld/run'
import { PistonRunner } from '../../src/execution/pistonRunner'
import { loadLldProblemBank } from '../../src/rounds/lldProblemBank'

const url = process.env.IP_TEST_PISTON_URL
const LANGUAGE_NAME: Record<LldTestLanguage, string> = {
  java: 'java',
  python: 'python',
  typescript: 'typescript',
}
const isStressLanguage = (l: LldTestLanguage): boolean =>
  (LLD_STRESS_LANGUAGES as readonly string[]).includes(l)

describe.skipIf(!url)('design problems against a real sandbox', () => {
  const runner = new PistonRunner({ baseUrl: url ?? '' })
  const { problems } = loadLldProblemBank(DEFAULT_LLD_PROBLEMS_DIR)

  for (const { row, spec, references, unsafe } of problems) {
    for (const language of spec.languages) {
      const files = (source: string) => ({
        [lldFacadeFile(spec, language)]: { language: LANGUAGE_NAME[language], content: source },
      })

      it(
        `${row.slug}: the ${language} reference passes every test`,
        { timeout: 60_000 },
        async () => {
          const result = await runLldSolution(
            runner,
            spec,
            language,
            files(references[language] ?? ''),
            {
              mode: 'tests',
            },
          )
          expect(result.compileOutput ?? '').toBe('')
          expect(result.testResults?.filter((t) => !t.passed)).toEqual([])
          expect(result.verdict).toBe('Accepted')
        },
      )

      it(
        `${row.slug}: the ${language} starter compiles and fails`,
        { timeout: 60_000 },
        async () => {
          const starter = lldStarterFilesFor(spec)[language]?.[0]
          const result = await runLldSolution(
            runner,
            spec,
            language,
            { [lldFacadeFile(spec, language)]: { language, content: starter?.content ?? '' } },
            { mode: 'tests' },
          )
          expect(result.verdict).toBe('Runtime Error')
        },
      )

      if (spec.stress.length > 0 && isStressLanguage(language)) {
        it(
          `${row.slug}: the ${language} reference holds under stress`,
          { timeout: 90_000 },
          async () => {
            const result = await runLldSolution(
              runner,
              spec,
              language,
              files(references[language] ?? ''),
              { mode: 'stress' },
            )
            expect(result.verdict).toBe('Accepted')
          },
        )

        it(
          `${row.slug}: the unsafe ${language} variant is a Race Detected`,
          { timeout: 90_000 },
          async () => {
            const result = await runLldSolution(
              runner,
              spec,
              language,
              files(unsafe[language] ?? ''),
              { mode: 'stress' },
            )
            expect(result.verdict).toBe('Race Detected')
          },
        )
      }
    }
  }
})
