// Runs the candidate's code for an interview and records the result (PLAN P6.7, DESIGN §8).
//
// Steps: check the interview and its execution mode, apply the editor's latest content, build
// what to run (a function harness or the program as is), run it in the sandbox, turn the raw
// output into a verdict, store it, and make it the workspace's latest execution so the next
// AI turn can see it.
import {
  DsaRoundConfigSchema,
  FunctionProblemSpecSchema,
  checkValue,
  type ExecuteRequest,
  type ExecutionResult,
  type FunctionProblemSpec,
  type SupportedLanguage,
  type VirtualFile,
} from '@ip/shared'
import { ApiError, badRequest, conflict, notFound } from '../api/errors'
import { executionRowToResult } from '../context/snapshotMapper'
import { WorkspacePatchError } from '../context/workspaceMerge'
import type { LiveWorkspaceCache } from '../context/liveWorkspaceCache'
import type { Repositories } from '../db/repositories'
import type { Logger } from '../logger'
import { customCase, testCases, type SpecCase } from './cases'
import {
  buildFunctionHarness,
  hasHarness,
  HarnessError,
  newDelimiter as defaultDelimiter,
} from './harness'
import type { CodeRunnerRegistry } from './registry'
import {
  DEFAULT_LIMITS,
  SandboxError,
  type ExecutionFile,
  type ExecutionRequest,
  type RawExecutionOutput,
} from './types'
import { interpretFunctionRun, interpretScriptRun, type InterpretedRun } from './verdicts'

export interface ExecutionServiceDeps {
  repos: Pick<Repositories, 'interviews' | 'problems' | 'executions'>
  workspaces: LiveWorkspaceCache
  runners: CodeRunnerRegistry
  log: Logger
  /** Seam for tests that need to know the marker the runner will use. */
  newDelimiter?: () => string
}

/** Source file extensions per language, used to pick the program's entry file. */
const EXTENSIONS: Readonly<Record<SupportedLanguage, readonly string[]>> = {
  python: ['.py'],
  typescript: ['.ts'],
  javascript: ['.js'],
  java: ['.java'],
  cpp: ['.cpp', '.cc', '.cxx'],
  go: ['.go'],
  rust: ['.rs'],
}

export class ExecutionService {
  /** Interviews with a run in progress: one at a time, so results cannot arrive out of order. */
  private readonly running = new Set<string>()

  constructor(private readonly deps: ExecutionServiceDeps) {}

  async execute(
    interviewId: string,
    request: ExecuteRequest,
    signal?: AbortSignal,
  ): Promise<ExecutionResult> {
    const { repos, workspaces, runners, log } = this.deps
    const interview = repos.interviews.getById(interviewId)
    if (!interview) throw notFound('Interview not found')
    if (interview.status !== 'active') {
      throw new ApiError(409, 'INTERVIEW_NOT_ACTIVE', `The interview is ${interview.status}`)
    }
    if (interview.roundType !== 'dsa') {
      throw badRequest('Running code is available in DSA rounds only')
    }
    const config = DsaRoundConfigSchema.parse(interview.config)
    if (config.executionMode === 'dry_run_no_exec') {
      throw new ApiError(409, 'EXECUTION_DISABLED', 'Running code is turned off for this interview')
    }
    if (config.executionMode === 'runnable_custom_only' && request.runKind !== 'custom_stdin') {
      throw new ApiError(409, 'EXECUTION_DISABLED', 'Test runs are turned off for this interview')
    }

    const language = request.language ?? config.language
    const runner = runners.default
    if (!runner.supportsLanguage(language)) {
      throw new ApiError(
        422,
        'UNSUPPORTED_LANGUAGE',
        `The "${runner.id}" code runner cannot run ${language}`,
      )
    }

    if (this.running.has(interviewId)) throw conflict('A run is already in progress')
    this.running.add(interviewId)
    try {
      if (request.patch) {
        try {
          workspaces.applyPatch(interviewId, request.patch)
        } catch (err) {
          if (err instanceof WorkspacePatchError) throw badRequest(err.message)
          throw err
        }
      }
      const state = workspaces.get(interviewId)
      const spec = this.specFor(interview.problemId)
      if (request.runKind !== 'custom_stdin' && !spec) {
        throw badRequest('This problem has no tests. Use a custom run instead.')
      }
      if (request.runKind !== 'custom_stdin' && !hasHarness(language)) {
        throw new ApiError(
          422,
          'UNSUPPORTED_LANGUAGE',
          `Tests are not available for ${language} yet. Pick another language, or run your own input.`,
        )
      }

      const prepared = spec
        ? this.prepareFunctionRun(spec, language, request, state.files)
        : this.prepareScriptRun(language, request, state.files, state.activeFilePath)

      const raw = await this.runInSandbox(
        runner.id,
        runner.run.bind(runner),
        prepared.request,
        signal,
      )
      const interpreted = prepared.interpret(raw)
      const stored = repos.executions.create({
        interviewId,
        runKind: interpreted.runKind,
        runnerId: interpreted.runnerId,
        language: interpreted.language,
        verdict: interpreted.verdict,
        stdout: interpreted.stdout,
        stderr: interpreted.stderr,
        compileOutput: interpreted.compileOutput ?? null,
        testResults: interpreted.testResults ?? null,
        durationMs: interpreted.durationMs,
      })
      const result = executionRowToResult(stored)
      if (!result) throw new Error('a stored execution failed validation')
      workspaces.setLatestExecution(interviewId, result)
      log.info(
        {
          interviewId,
          runKind: result.runKind,
          language,
          verdict: result.verdict,
          ms: result.durationMs,
        },
        'code run finished',
      )
      return result
    } finally {
      this.running.delete(interviewId)
    }
  }

  private specFor(problemId: string | null): FunctionProblemSpec | null {
    if (!problemId) return null
    const problem = this.deps.repos.problems.getById(problemId)
    if (!problem?.testHarness) return null
    const parsed = FunctionProblemSpecSchema.safeParse(problem.testHarness)
    if (!parsed.success) {
      this.deps.log.error({ problemId }, 'problem has an invalid test harness')
      return null
    }
    return parsed.data
  }

  private async runInSandbox(
    runnerId: string,
    run: (request: ExecutionRequest, signal?: AbortSignal) => Promise<RawExecutionOutput>,
    request: ExecutionRequest,
    signal?: AbortSignal,
  ): Promise<RawExecutionOutput> {
    try {
      return await run(request, signal)
    } catch (err) {
      if (err instanceof SandboxError) {
        this.deps.log.warn({ runnerId, code: err.code }, 'code runner failed')
        throw new ApiError(err.code === 'SANDBOX_TIMEOUT' ? 504 : 503, err.code, err.message)
      }
      throw err
    }
  }

  private limits(language: SupportedLanguage) {
    return {
      compileTimeoutMs: DEFAULT_LIMITS.compileTimeoutMs,
      runTimeoutMs: DEFAULT_LIMITS.runTimeoutMs,
      memoryLimitBytes:
        language === 'java' ? DEFAULT_LIMITS.javaMemoryLimitBytes : DEFAULT_LIMITS.memoryLimitBytes,
    }
  }

  /** A function problem: run the candidate's function on sample, hidden or custom cases. */
  private prepareFunctionRun(
    spec: FunctionProblemSpec,
    language: SupportedLanguage,
    request: ExecuteRequest,
    files: Readonly<Record<string, VirtualFile>>,
  ): { request: ExecutionRequest; interpret: (raw: RawExecutionOutput) => InterpretedRun } {
    const { runners } = this.deps
    if (!hasHarness(language)) {
      // Custom runs of a problem in a language without a harness run the file as a program.
      return this.prepareScriptRun(language, request, files, null)
    }
    const cases = this.casesFor(spec, request)
    const delimiter = (this.deps.newDelimiter ?? defaultDelimiter)()
    let built
    try {
      built = buildFunctionHarness({
        spec,
        language,
        files,
        cases: cases.map(({ index, name, hidden, args }) => ({ index, name, hidden, args })),
        delimiter,
      })
    } catch (err) {
      if (err instanceof HarnessError) throw badRequest(err.message)
      throw err
    }
    const limits = this.limits(language)
    return {
      request: { language, files: built.files, ...limits },
      interpret: (raw) =>
        interpretFunctionRun({
          raw,
          runnerId: runners.default.id,
          language,
          runKind: request.runKind,
          delimiter,
          cases,
          runTimeoutMs: limits.runTimeoutMs,
        }),
    }
  }

  private casesFor(spec: FunctionProblemSpec, request: ExecuteRequest): SpecCase[] {
    if (request.runKind === 'custom_stdin') {
      return [customCase(this.customArgs(spec, request.customInput))]
    }
    return testCases(spec, request.runKind === 'hidden_tests')
  }

  private customArgs(spec: FunctionProblemSpec, input: string | undefined): unknown[] {
    if (input === undefined || input.trim() === '') return spec.samples[0]?.args ?? []
    let parsed: unknown
    try {
      parsed = JSON.parse(input)
    } catch {
      throw badRequest(`The input must be a JSON array of ${spec.params.length} argument(s)`)
    }
    if (!Array.isArray(parsed) || parsed.length !== spec.params.length) {
      throw badRequest(
        `The input must be a JSON array of ${spec.params.length} argument(s): ${spec.params
          .map((p) => `${p.name}: ${p.type}`)
          .join(', ')}`,
      )
    }
    spec.params.forEach((param, i) => {
      const problem = checkValue(param.type, parsed[i])
      if (problem) throw badRequest(`Argument ${i + 1} (${param.name}: ${param.type}): ${problem}`)
    })
    return parsed
  }

  /** No signature: run the program the way the candidate wrote it, with the given standard input. */
  private prepareScriptRun(
    language: SupportedLanguage,
    request: ExecuteRequest,
    files: Readonly<Record<string, VirtualFile>>,
    activePath: string | null,
  ): { request: ExecutionRequest; interpret: (raw: RawExecutionOutput) => InterpretedRun } {
    if (request.runKind !== 'custom_stdin') throw badRequest('Only custom runs are possible here')
    const extensions = EXTENSIONS[language]
    const isSource = (name: string): boolean => extensions.some((ext) => name.endsWith(ext))
    const entry =
      activePath && files[activePath] && isSource(activePath)
        ? activePath
        : Object.keys(files).find(isSource)
    if (!entry) throw badRequest(`There is no ${language} file in the workspace to run`)
    const list: ExecutionFile[] = [
      { name: entry, content: files[entry]?.content ?? '' },
      ...Object.entries(files)
        .filter(([name]) => name !== entry)
        .map(([name, file]) => ({ name, content: file.content })),
    ]
    const limits = this.limits(language)
    const runnerId = this.deps.runners.default.id
    return {
      request: { language, files: list, stdin: request.customInput, ...limits },
      interpret: (raw) =>
        interpretScriptRun(raw, { runnerId, language, runTimeoutMs: limits.runTimeoutMs }),
    }
  }
}
