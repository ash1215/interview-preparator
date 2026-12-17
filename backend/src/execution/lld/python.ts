import { lldSnakeCase, type LldProblemSpec } from '@ip/shared'
import { fill } from '../harness/common'
import { LLD_STRESS_FILE, LLD_TESTS_FILE, type LldMode } from './common'

export const PYTHON_LLD_RUNNER_FILE = '__lld_runner__.py'

const TEMPLATE = String.raw`import importlib
import json
import os
import sys
import threading
import time
import traceback

DELIM = "@@DELIM@@"
CLASS_NAME = "@@CLASS@@"
MODULE = "@@MODULE@@"
MODE = "@@MODE@@"
DATA = "@@DATA@@"
NAMES = json.loads('@@NAMES@@')
ROUND_TIMEOUT = 3.0
SCENARIO_BUDGET = 2.5
RUNNER = os.path.basename(__file__)


def emit(payload):
    sys.stdout.write("\n" + DELIM + json.dumps(payload, separators=(",", ":")) + "\n")
    sys.stdout.flush()


def canon(value):
    return json.dumps(value, separators=(",", ":"))


def describe(error):
    text = type(error).__name__ + (": " + str(error) if str(error) else "")
    for frame in reversed(traceback.extract_tb(error.__traceback__)):
        name = os.path.basename(frame.filename)
        if name == RUNNER or frame.filename.startswith(sys.prefix) or "/lib/python" in frame.filename:
            continue
        return text + " (" + name + ", line " + str(frame.lineno) + ")"
    return text


def method_of(instance, name):
    return getattr(instance, NAMES[name])


def run_tests(cls):
    with open(DATA, encoding="utf-8") as handle:
        for line in handle:
            if not line.strip():
                continue
            test = json.loads(line)
            index = test["i"]
            try:
                instance = cls(*test["construct"])
            except BaseException as error:
                emit({"i": index, "ctorError": describe(error)})
                continue
            steps = []
            for step in test["steps"]:
                try:
                    steps.append({"r": canon(method_of(instance, step["call"])(*step["args"]))})
                except BaseException as error:
                    steps.append({"e": describe(error)})
            emit({"i": index, "steps": steps})


def stuck_reason():
    return "the threads did not finish within " + str(int(ROUND_TIMEOUT * 1000)) + " ms (a deadlock or an endless wait)"


def stress_round(cls, sc, number):
    instance = cls(*sc["construct"])
    for step in sc["setup"]:
        method_of(instance, step["call"])(*step["args"])
    threads = sc["threads"]
    iterations = sc["iterations"]
    ops = sc["ops"]
    barrier = threading.Barrier(threads)
    results = []
    errors = []
    lock = threading.Lock()

    def work(position):
        op = ops[position % len(ops)]
        try:
            barrier.wait(ROUND_TIMEOUT)
        except BaseException:
            return
        call = method_of(instance, op["call"])
        for _ in range(iterations):
            try:
                value = canon(call(*op["args"]))
                with lock:
                    results.append(value)
            except BaseException as error:
                with lock:
                    errors.append(describe(error))

    workers = [threading.Thread(target=work, args=(t,), daemon=True) for t in range(threads)]
    for worker in workers:
        worker.start()
    deadline = time.time() + ROUND_TIMEOUT
    for worker in workers:
        worker.join(max(0.001, deadline - time.time()))
        if worker.is_alive():
            return "round " + str(number + 1) + ": " + stuck_reason()
    if errors:
        return "round " + str(number + 1) + ": " + str(len(errors)) + " call(s) threw while the threads ran together; the first: " + errors[0]
    count = sc.get("resultCount")
    if count:
        seen = sum(1 for r in results if r == count["value"])
        if seen != count["times"]:
            return "round " + str(number + 1) + ": " + str(seen) + " of " + str(len(results)) + " calls returned " + count["value"] + ", but exactly " + str(count["times"]) + " must"
    for check in sc["final"]:
        got = canon(method_of(instance, check["call"])(*check["args"]))
        if got != check["expect"]:
            return "round " + str(number + 1) + ": after the threads finished " + check["call"] + " returned " + got + ", expected " + check["expect"]
    return None


def run_stress(cls):
    # Threads switch very often, so an unprotected read-then-write is caught within a few rounds.
    sys.setswitchinterval(1e-6)
    with open(DATA, encoding="utf-8") as handle:
        for line in handle:
            if not line.strip():
                continue
            sc = json.loads(line)
            index = sc["i"]
            try:
                instance = cls(*sc["construct"])
                for step in sc["setup"]:
                    method_of(instance, step["call"])(*step["args"])
                for op in sc["ops"]:
                    method_of(instance, op["call"])(*op["args"])
            except BaseException as error:
                emit({"i": index, "error": "before any threading: " + describe(error)})
                continue
            started = time.time()
            failure = None
            done = 0
            try:
                for number in range(sc["rounds"]):
                    if number > 0 and time.time() - started > SCENARIO_BUDGET:
                        break
                    failure = stress_round(cls, sc, number)
                    done += 1
                    if failure is not None:
                        break
            except BaseException as error:
                failure = describe(error)
            if failure is None:
                emit({"i": index, "ok": True, "detail": str(done) + " round(s) held"})
            else:
                emit({"i": index, "ok": False, "detail": failure})


def main():
    try:
        module = importlib.import_module(MODULE)
    except SyntaxError as error:
        emit({"compileError": describe(error) + "\n" + str(error.text or "").strip()})
        return
    except BaseException as error:
        emit({"fatal": describe(error)})
        return
    cls = getattr(module, CLASS_NAME, None)
    if cls is None:
        emit({"fatal": MODULE + ".py must define a class named " + CLASS_NAME})
        return
    if MODE == "stress":
        run_stress(cls)
    else:
        run_tests(cls)
    emit({"done": True})
    sys.stdout.flush()
    # Worker threads of a deadlocked round may still be alive.
    os._exit(0)


main()
`

export function pythonLldRunner(
  spec: Pick<LldProblemSpec, 'className' | 'methods'>,
  mode: LldMode,
  delimiter: string,
): string {
  const names = Object.fromEntries(spec.methods.map((m) => [m.name, lldSnakeCase(m.name)]))
  return fill(TEMPLATE, {
    DELIM: delimiter,
    CLASS: spec.className,
    MODULE: lldSnakeCase(spec.className),
    MODE: mode,
    DATA: mode === 'stress' ? LLD_STRESS_FILE : LLD_TESTS_FILE,
    NAMES: JSON.stringify(names),
  })
}
