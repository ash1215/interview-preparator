// Turns a function problem, the candidate's files and a list of cases into the files to run.
import type { FunctionProblemSpec, VirtualFile } from '@ip/shared'
import type { ExecutionFile } from '../types'
import { CASES_FILE, encodeCasesFile, type HarnessCase, type HarnessLanguage } from './common'
import { cppRunner } from './cpp'
import { GO_RUNNER_FILE, GO_SOLUTION_FILE, goRunner } from './go'
import { JAVA_RUNNER_FILE, JAVA_SOLUTION_FILE, javaRunner } from './java'
import { javascriptRunner } from './javascript'
import { PYTHON_RUNNER_FILE, PYTHON_SOLUTION_FILE, pythonRunner } from './python'

export * from './common'
export { starterFilesFor, starterFor } from './starters'

/** The file the candidate's function must live in, per language. */
export const SOLUTION_FILE: Readonly<Record<HarnessLanguage, string>> = {
  python: PYTHON_SOLUTION_FILE,
  typescript: 'solution.ts',
  javascript: 'solution.js',
  java: JAVA_SOLUTION_FILE,
  cpp: 'solution.cpp',
  go: GO_SOLUTION_FILE,
}

/** Names the harness writes itself; a workspace file with one of these names cannot be used. */
const RESERVED: Readonly<Record<HarnessLanguage, readonly string[]>> = {
  python: [PYTHON_RUNNER_FILE, CASES_FILE],
  typescript: [CASES_FILE],
  javascript: [CASES_FILE],
  java: [JAVA_RUNNER_FILE, CASES_FILE],
  cpp: [CASES_FILE],
  go: [GO_RUNNER_FILE, CASES_FILE],
}

/** The harness cannot be built from what the candidate has. Shown to them as is. */
export class HarnessError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'HarnessError'
  }
}

export interface BuildHarnessInput {
  spec: FunctionProblemSpec
  language: HarnessLanguage
  /** The candidate's workspace files. */
  files: Readonly<Record<string, VirtualFile>>
  cases: readonly HarnessCase[]
  delimiter: string
}

export interface BuiltHarness {
  /** First file is the entry point. */
  files: ExecutionFile[]
}

export function buildFunctionHarness(input: BuildHarnessInput): BuiltHarness {
  const { spec, language, files, cases, delimiter } = input
  const solutionPath = SOLUTION_FILE[language]
  const solution = files[solutionPath]
  if (!solution) {
    throw new HarnessError(
      `This problem is tested through ${solutionPath}, but that file is not in your workspace. Create it, or switch the language.`,
    )
  }
  for (const reserved of RESERVED[language]) {
    if (files[reserved]) {
      throw new HarnessError(`${reserved} is used by the test runner. Rename that file.`)
    }
  }
  const others: ExecutionFile[] = Object.entries(files)
    .filter(([path]) => path !== solutionPath)
    .map(([path, file]) => ({ name: path, content: file.content }))
  const cases$: ExecutionFile = { name: CASES_FILE, content: encodeCasesFile(cases) }

  switch (language) {
    case 'python':
      return {
        files: [
          { name: PYTHON_RUNNER_FILE, content: pythonRunner(spec, delimiter) },
          { name: solutionPath, content: solution.content },
          ...others,
          cases$,
        ],
      }
    case 'javascript':
    case 'typescript':
      return {
        files: [
          {
            name: solutionPath,
            content:
              solution.content + javascriptRunner(spec, delimiter, language === 'typescript'),
          },
          ...others,
          cases$,
        ],
      }
    case 'java':
      return {
        files: [
          { name: JAVA_RUNNER_FILE, content: javaRunner(spec, delimiter) },
          { name: solutionPath, content: solution.content },
          ...others,
          cases$,
        ],
      }
    case 'cpp':
      return {
        files: [
          { name: solutionPath, content: solution.content + cppRunner(spec, delimiter) },
          ...others,
          cases$,
        ],
      }
    case 'go':
      return {
        files: [
          { name: GO_RUNNER_FILE, content: goRunner(spec, delimiter) },
          { name: solutionPath, content: solution.content },
          ...others,
          cases$,
        ],
      }
  }
}
