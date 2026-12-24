/// <reference lib="webworker" />

interface PyWarmupMessage {
  type: 'warmup';
}

interface PyRunMessage {
  type: 'run';
  runId: number;
  code: string;
  functionName: string;
  tests: Array<{ id: string; input: unknown[] }>;
}

type PyWorkerMessage = PyWarmupMessage | PyRunMessage;

interface PyodideInstance {
  runPythonAsync: (code: string) => Promise<unknown>;
  globals: {
    set: (name: string, value: unknown) => void;
    delete: (name: string) => void;
  };
}

const PYODIDE_BASE = 'https://cdn.jsdelivr.net/pyodide/v0.26.4/full/';

let pyodidePromise: Promise<PyodideInstance> | null = null;

async function ensurePyodide(): Promise<PyodideInstance> {
  if (!pyodidePromise) {
    self.postMessage({ type: 'status', status: 'loading' });
    pyodidePromise = (async () => {
      try {
        const mod = (await import(/* @vite-ignore */ `${PYODIDE_BASE}pyodide.mjs`)) as {
          loadPyodide: (opts: { indexURL: string }) => Promise<PyodideInstance>;
        };
        const instance = await mod.loadPyodide({ indexURL: PYODIDE_BASE });
        self.postMessage({ type: 'status', status: 'ready' });
        return instance;
      } catch (err) {
        pyodidePromise = null;
        // Players only see that Python did not load, so keep the reason in the console
        console.error('Python failed to load:', err);
        self.postMessage({ type: 'status', status: 'error' });
        throw err;
      }
    })();
  }
  return pyodidePromise;
}

const PYTHON_HARNESS = `
import io
import json
import sys
import time
import traceback
import collections
import heapq
import bisect
import itertools
import functools
import math
import re
from typing import List, Dict, Set, Tuple, Optional, Any

def _leetle_normalize(val):
    if isinstance(val, tuple):
        return [_leetle_normalize(x) for x in val]
    if isinstance(val, list):
        return [_leetle_normalize(x) for x in val]
    if isinstance(val, dict):
        return {str(k): _leetle_normalize(v) for k, v in val.items()}
    return val

def _leetle_run(user_code, fn_name, tests_json):
    t_total_start = time.perf_counter()
    ns = {
        "__builtins__": __builtins__,
        "collections": collections,
        "Counter": collections.Counter,
        "defaultdict": collections.defaultdict,
        "deque": collections.deque,
        "heapq": heapq,
        "bisect": bisect,
        "itertools": itertools,
        "functools": functools,
        "math": math,
        "re": re,
        "List": List,
        "Dict": Dict,
        "Set": Set,
        "Tuple": Tuple,
        "Optional": Optional,
        "Any": Any,
    }
    try:
        compiled = compile(user_code, "<solution.py>", "exec")
        exec(compiled, ns, ns)
    except SyntaxError as e:
        line_info = f" (line {e.lineno})" if e.lineno else ""
        return json.dumps({
            "compileError": f"SyntaxError{line_info}: {e.msg}",
            "executions": [],
            "totalMs": (time.perf_counter() - t_total_start) * 1000.0
        })
    except Exception as e:
        return json.dumps({
            "compileError": f"{type(e).__name__}: {e}",
            "executions": [],
            "totalMs": (time.perf_counter() - t_total_start) * 1000.0
        })

    fn = ns.get(fn_name)
    if not callable(fn):
        return json.dumps({
            "compileError": f'Expected a function named "{fn_name}". Keep the def signature intact.',
            "executions": [],
            "totalMs": (time.perf_counter() - t_total_start) * 1000.0
        })

    tests = json.loads(tests_json)
    executions = []

    for tc in tests:
        buf = io.StringIO()
        old_stdout = sys.stdout
        sys.stdout = buf
        t0 = time.perf_counter()
        try:
            args = json.loads(json.dumps(tc["input"]))
            res = fn(*args)
            elapsed_ms = (time.perf_counter() - t0) * 1000.0
            sys.stdout = old_stdout
            logs = [line for line in buf.getvalue().splitlines()][:24]
            executions.append({
                "testId": tc["id"],
                "ok": True,
                "output": _leetle_normalize(res),
                "elapsedMs": elapsed_ms,
                "logs": logs,
            })
        except Exception as e:
            elapsed_ms = (time.perf_counter() - t0) * 1000.0
            sys.stdout = old_stdout
            logs = [line for line in buf.getvalue().splitlines()][:24]
            tb = traceback.extract_tb(e.__traceback__)
            user_frames = [f for f in tb if f.filename == "<solution.py>"]
            loc = f" (line {user_frames[-1].lineno})" if user_frames else ""
            executions.append({
                "testId": tc["id"],
                "ok": False,
                "error": f"{type(e).__name__}{loc}: {e}",
                "elapsedMs": elapsed_ms,
                "logs": logs,
            })

    return json.dumps({
        "executions": executions,
        "totalMs": (time.perf_counter() - t_total_start) * 1000.0
    })
`;

let harnessInstalled = false;

self.onmessage = async (event: MessageEvent<PyWorkerMessage>) => {
  const msg = event.data;

  if (msg.type === 'warmup') {
    try {
      const py = await ensurePyodide();
      if (!harnessInstalled) {
        await py.runPythonAsync(PYTHON_HARNESS);
        harnessInstalled = true;
      }
    } catch {
      // Status error was already emitted
    }
    return;
  }

  const { runId, code, functionName, tests } = msg;
  try {
    const py = await ensurePyodide();
    if (!harnessInstalled) {
      await py.runPythonAsync(PYTHON_HARNESS);
      harnessInstalled = true;
    }

    py.globals.set('_leetle_user_code', code);
    py.globals.set('_leetle_fn_name', functionName);
    py.globals.set('_leetle_tests_json', JSON.stringify(tests));

    const rawJson = (await py.runPythonAsync(
      '_leetle_run(_leetle_user_code, _leetle_fn_name, _leetle_tests_json)',
    )) as string;

    py.globals.delete('_leetle_user_code');
    py.globals.delete('_leetle_fn_name');
    py.globals.delete('_leetle_tests_json');

    const parsed = JSON.parse(rawJson);
    self.postMessage({ type: 'result', runId, ...parsed });
  } catch (err) {
    const message =
      err instanceof Error
        ? `Python runtime error: ${err.message}`
        : `Python runtime error: ${String(err)}`;
    self.postMessage({
      type: 'result',
      runId,
      compileError: message,
      executions: [],
      totalMs: 0,
    });
  }
};
