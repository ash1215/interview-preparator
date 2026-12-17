// Starter code for an LLD problem: the facade class with every method stubbed (PLAN P8.9). The
// same stub serves every code expectation: what changes is how much of it the candidate is
// asked to finish and which tests run, not the files they start from.
import {
  LLD_TEST_LANGUAGES,
  lldFacadeFile,
  lldSnakeCase,
  type LldMethod,
  type LldProblemSpec,
  type LldReturnType,
  type LldTestLanguage,
  type SpecType,
} from '@ip/shared'
import type { StarterFile } from '../../db/schema'

const JAVA_TYPE: Readonly<Record<LldReturnType, string>> = {
  int: 'int',
  bool: 'boolean',
  string: 'String',
  'int[]': 'int[]',
  'string[]': 'String[]',
  'int[][]': 'int[][]',
  void: 'void',
}

const PY_TYPE: Readonly<Record<LldReturnType, string>> = {
  int: 'int',
  bool: 'bool',
  string: 'str',
  'int[]': 'List[int]',
  'string[]': 'List[str]',
  'int[][]': 'List[List[int]]',
  void: 'None',
}

const TS_TYPE: Readonly<Record<LldReturnType, string>> = {
  int: 'number',
  bool: 'boolean',
  string: 'string',
  'int[]': 'number[]',
  'string[]': 'string[]',
  'int[][]': 'number[][]',
  void: 'void',
}

type Pair = { name: string; type: SpecType }

function docLine(method: LldMethod): string | null {
  return method.doc ?? null
}

function java(spec: LldProblemSpec): StarterFile {
  const params = (list: readonly Pair[]): string =>
    list.map((p) => `${JAVA_TYPE[p.type]} ${p.name}`).join(', ')
  const methods = spec.methods.map((m) => {
    const doc = docLine(m)
    return [
      ...(doc ? [`    /** ${doc} */`] : []),
      `    public ${JAVA_TYPE[m.returns]} ${m.name}(${params(m.params)}) {`,
      '        throw new UnsupportedOperationException("TODO");',
      '    }',
    ].join('\n')
  })
  const content = [
    'import java.util.*;',
    '',
    `public class ${spec.className} {`,
    '    // Add the classes and interfaces your design needs: in this file or in new ones.',
    '',
    `    public ${spec.className}(${params(spec.constructorParams)}) {`,
    '        // TODO',
    '    }',
    '',
    methods.join('\n\n'),
    '}',
    '',
  ].join('\n')
  return { path: lldFacadeFile(spec, 'java'), language: 'java', content }
}

function python(spec: LldProblemSpec): StarterFile {
  const needsList = [...spec.methods.flatMap((m) => [m.returns, ...m.params.map((p) => p.type)])]
    .concat(spec.constructorParams.map((p) => p.type))
    .some((t) => t.endsWith('[]'))
  const params = (list: readonly Pair[]): string =>
    list.map((p) => `, ${lldSnakeCase(p.name)}: ${PY_TYPE[p.type]}`).join('')
  const methods = spec.methods.map((m) => {
    const doc = docLine(m)
    return [
      `    def ${lldSnakeCase(m.name)}(self${params(m.params)}) -> ${PY_TYPE[m.returns]}:`,
      ...(doc ? [`        """${doc}"""`] : []),
      '        raise NotImplementedError("TODO")',
    ].join('\n')
  })
  const content = [
    ...(needsList ? ['from typing import List', '', ''] : []),
    `class ${spec.className}:`,
    '    # Add the classes your design needs: in this file or in new ones.',
    '',
    `    def __init__(self${params(spec.constructorParams)}) -> None:`,
    '        # TODO',
    '        pass',
    '',
    methods.join('\n\n'),
    '',
  ].join('\n')
  return { path: lldFacadeFile(spec, 'python'), language: 'python', content }
}

function typescript(spec: LldProblemSpec): StarterFile {
  const params = (list: readonly Pair[]): string =>
    list.map((p) => `${p.name}: ${TS_TYPE[p.type]}`).join(', ')
  const methods = spec.methods.map((m) => {
    const doc = docLine(m)
    return [
      ...(doc ? [`  /** ${doc} */`] : []),
      `  ${m.name}(${params(m.params)}): ${TS_TYPE[m.returns]} {`,
      "    throw new Error('TODO')",
      '  }',
    ].join('\n')
  })
  const content = [
    `export class ${spec.className} {`,
    '  // Add the classes and interfaces your design needs: in this file or in new ones.',
    '',
    `  constructor(${params(spec.constructorParams)}) {`,
    '    // TODO',
    '  }',
    '',
    methods.join('\n\n'),
    '}',
    '',
  ].join('\n')
  return { path: lldFacadeFile(spec, 'typescript'), language: 'typescript', content }
}

const BUILDERS: Readonly<Record<LldTestLanguage, (spec: LldProblemSpec) => StarterFile>> = {
  java,
  python,
  typescript,
}

export function lldStarterFor(spec: LldProblemSpec, language: LldTestLanguage): StarterFile {
  return BUILDERS[language](spec)
}

/** Starters for the languages the facade is tested in; other languages start from a blank file. */
export function lldStarterFilesFor(spec: LldProblemSpec): Record<string, StarterFile[]> {
  const out: Record<string, StarterFile[]> = {}
  for (const language of LLD_TEST_LANGUAGES) {
    if (spec.languages.includes(language)) out[language] = [lldStarterFor(spec, language)]
  }
  return out
}
