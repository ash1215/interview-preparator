// Starter code generated from a problem's signature, so one spec gives every language a skeleton
// (PLAN P6.8). The files are the ones the harness expects to find (`solution.py`, `Solution.java`...).
import type { FunctionProblemSpec, SpecType, SupportedLanguage } from '@ip/shared'
import type { StarterFile } from '../../db/schema'
import { snakeCase } from './common'
import { CPP_TYPE } from './cpp'
import { GO_SOLUTION_FILE, GO_TYPE } from './go'
import { JAVA_SOLUTION_FILE, JAVA_TYPE } from './java'
import { PYTHON_SOLUTION_FILE } from './python'

const PY_TYPE: Readonly<Record<SpecType, string>> = {
  int: 'int',
  bool: 'bool',
  string: 'str',
  'int[]': 'List[int]',
  'string[]': 'List[str]',
  'int[][]': 'List[List[int]]',
}

const TS_TYPE: Readonly<Record<SpecType, string>> = {
  int: 'number',
  bool: 'boolean',
  string: 'string',
  'int[]': 'number[]',
  'string[]': 'string[]',
  'int[][]': 'number[][]',
}

const RUST_TYPE: Readonly<Record<SpecType, string>> = {
  int: 'i32',
  bool: 'bool',
  string: 'String',
  'int[]': 'Vec<i32>',
  'string[]': 'Vec<String>',
  'int[][]': 'Vec<Vec<i32>>',
}

/** A return value of the right type, so the untouched starter compiles. */
const DEFAULT_RETURN: Readonly<
  Record<'java' | 'cpp' | 'go' | 'ts' | 'rust', Record<SpecType, string>>
> = {
  java: {
    int: '0',
    bool: 'false',
    string: '""',
    'int[]': 'new int[0]',
    'string[]': 'new String[0]',
    'int[][]': 'new int[0][]',
  },
  cpp: { int: '0', bool: 'false', string: '""', 'int[]': '{}', 'string[]': '{}', 'int[][]': '{}' },
  go: {
    int: '0',
    bool: 'false',
    string: '""',
    'int[]': 'nil',
    'string[]': 'nil',
    'int[][]': 'nil',
  },
  ts: { int: '0', bool: 'false', string: "''", 'int[]': '[]', 'string[]': '[]', 'int[][]': '[]' },
  rust: {
    int: '0',
    bool: 'false',
    string: 'String::new()',
    'int[]': 'vec![]',
    'string[]': 'vec![]',
    'int[][]': 'vec![]',
  },
}

const TODO = 'your code here'

function python(spec: FunctionProblemSpec): StarterFile {
  const needsList = [...spec.params.map((p) => p.type), spec.returns].some((t) => t.endsWith('[]'))
  const params = spec.params.map((p) => `${snakeCase(p.name)}: ${PY_TYPE[p.type]}`).join(', ')
  const content = `${needsList ? 'from typing import List\n\n\n' : ''}def ${snakeCase(spec.function)}(${params}) -> ${PY_TYPE[spec.returns]}:\n    # ${TODO}\n    pass\n`
  return { path: PYTHON_SOLUTION_FILE, language: 'python', content }
}

function typescript(spec: FunctionProblemSpec): StarterFile {
  const params = spec.params.map((p) => `${p.name}: ${TS_TYPE[p.type]}`).join(', ')
  return {
    path: 'solution.ts',
    language: 'typescript',
    content: `function ${spec.function}(${params}): ${TS_TYPE[spec.returns]} {\n  // ${TODO}\n  return ${DEFAULT_RETURN.ts[spec.returns]}\n}\n`,
  }
}

function javascript(spec: FunctionProblemSpec): StarterFile {
  const params = spec.params.map((p) => p.name).join(', ')
  return {
    path: 'solution.js',
    language: 'javascript',
    content: `function ${spec.function}(${params}) {\n  // ${TODO}\n}\n`,
  }
}

function java(spec: FunctionProblemSpec): StarterFile {
  const params = spec.params.map((p) => `${JAVA_TYPE[p.type]} ${p.name}`).join(', ')
  return {
    path: JAVA_SOLUTION_FILE,
    language: 'java',
    content: `import java.util.*;\n\nclass Solution {\n    public ${JAVA_TYPE[spec.returns]} ${spec.function}(${params}) {\n        // ${TODO}\n        return ${DEFAULT_RETURN.java[spec.returns]};\n    }\n}\n`,
  }
}

function cpp(spec: FunctionProblemSpec): StarterFile {
  const params = spec.params
    .map(
      (p) =>
        `${CPP_TYPE[p.type].replaceAll('std::', '')}${p.type.endsWith('[]') ? '&' : ''} ${p.name}`,
    )
    .join(', ')
  const returns = CPP_TYPE[spec.returns].replaceAll('std::', '')
  return {
    path: 'solution.cpp',
    language: 'cpp',
    content: `#include <bits/stdc++.h>\nusing namespace std;\n\nclass Solution {\npublic:\n    ${returns} ${spec.function}(${params}) {\n        // ${TODO}\n        return ${DEFAULT_RETURN.cpp[spec.returns]};\n    }\n};\n`,
  }
}

function go(spec: FunctionProblemSpec): StarterFile {
  const params = spec.params.map((p) => `${p.name} ${GO_TYPE[p.type]}`).join(', ')
  return {
    path: GO_SOLUTION_FILE,
    language: 'go',
    content: `package main\n\nfunc ${spec.function}(${params}) ${GO_TYPE[spec.returns]} {\n\t// ${TODO}\n\treturn ${DEFAULT_RETURN.go[spec.returns]}\n}\n`,
  }
}

function rust(spec: FunctionProblemSpec): StarterFile {
  const params = spec.params.map((p) => `${snakeCase(p.name)}: ${RUST_TYPE[p.type]}`).join(', ')
  return {
    path: 'solution.rs',
    language: 'rust',
    content: `fn ${snakeCase(spec.function)}(${params}) -> ${RUST_TYPE[spec.returns]} {\n    // ${TODO}\n    ${DEFAULT_RETURN.rust[spec.returns]}\n}\n`,
  }
}

const BUILDERS: Readonly<Record<SupportedLanguage, (spec: FunctionProblemSpec) => StarterFile>> = {
  python,
  typescript,
  javascript,
  java,
  cpp,
  go,
  rust,
}

export function starterFor(spec: FunctionProblemSpec, language: SupportedLanguage): StarterFile {
  return BUILDERS[language](spec)
}

/** One starter file per supported language, in the shape the `problems` table stores. */
export function starterFilesFor(spec: FunctionProblemSpec): Record<string, StarterFile[]> {
  const out: Record<string, StarterFile[]> = {}
  for (const language of Object.keys(BUILDERS) as SupportedLanguage[]) {
    out[language] = [starterFor(spec, language)]
  }
  return out
}
