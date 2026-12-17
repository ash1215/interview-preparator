import type { FunctionProblemSpec } from '@ip/shared'
import { CASES_FILE, fill, snakeCase } from './common'

/** The candidate's module. The runner imports it, so line numbers in errors stay the candidate's. */
export const PYTHON_SOLUTION_FILE = 'solution.py'
export const PYTHON_RUNNER_FILE = '__runner__.py'

const TEMPLATE = String.raw`import json
import sys
import traceback

# A recursive DFS over a large input is a normal solution; CPython's default of 1000 frames is not.
sys.setrecursionlimit(20000)

DELIM = "@@DELIM@@"
MODE = "@@MODE@@"


def emit(payload):
    sys.stdout.write("\n" + DELIM + json.dumps(payload, separators=(",", ":")) + "\n")
    sys.stdout.flush()


def dump(value):
    return json.dumps(value, separators=(",", ":"))


def canon(value, mode):
    if mode == "exact" or not isinstance(value, (list, tuple)):
        return dump(value)
    items = list(value)
    if mode == "unordered_deep":
        items = [sorted(x) if isinstance(x, (list, tuple)) else x for x in items]
    if any(isinstance(x, (list, tuple)) for x in items):
        items.sort(key=dump)
    else:
        items.sort()
    return dump(items)


def describe(error):
    text = type(error).__name__ + ": " + str(error)
    frames = [f for f in traceback.extract_tb(error.__traceback__) if f.filename.endswith("solution.py")]
    if frames:
        text += " (solution.py, line " + str(frames[-1].lineno) + ")"
    return text


def main():
    try:
        import solution
    except SyntaxError as error:
        emit({"compileError": describe(error) + "\n" + str(error.text or "").strip()})
        return
    except BaseException as error:
        emit({"fatal": describe(error)})
        return
    function = getattr(solution, "@@FUNCTION@@", None)
    if not callable(function):
        emit({"fatal": "solution.py must define a function named @@FUNCTION@@"})
        return
    with open("@@CASES@@", encoding="utf-8") as handle:
        for line in handle:
            index, _, raw = line.rstrip("\n").partition("\t")
            try:
                result = function(*json.loads(raw))
                emit({"i": int(index), "actual": canon(result, MODE)})
            except Exception as error:
                emit({"i": int(index), "error": describe(error)})
    emit({"done": True})


main()
`

export function pythonRunner(spec: FunctionProblemSpec, delimiter: string): string {
  return fill(TEMPLATE, {
    DELIM: delimiter,
    MODE: spec.compare,
    FUNCTION: snakeCase(spec.function),
    CASES: CASES_FILE,
  })
}
