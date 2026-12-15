/// <reference lib="webworker" />

interface JsWorkerRequest {
  runId: number;
  code: string;
  functionName: string;
  tests: Array<{ id: string; input: unknown[] }>;
}

interface RawTestExecution {
  testId: string;
  ok: boolean;
  output?: unknown;
  error?: string;
  elapsedMs: number;
  logs: string[];
}

function stringifyArg(arg: unknown): string {
  if (typeof arg === 'string') return arg;
  if (arg === undefined) return 'undefined';
  try {
    return JSON.stringify(arg);
  } catch {
    return String(arg);
  }
}

self.onmessage = (event: MessageEvent<JsWorkerRequest>) => {
  const { runId, code, functionName, tests } = event.data;
  const startTotal = performance.now();

  let activeLogs: string[] = [];
  const capturedConsole = {
    log: (...args: unknown[]) => {
      if (activeLogs.length < 24) activeLogs.push(args.map(stringifyArg).join(' '));
    },
    info: (...args: unknown[]) => {
      if (activeLogs.length < 24) activeLogs.push(args.map(stringifyArg).join(' '));
    },
    warn: (...args: unknown[]) => {
      if (activeLogs.length < 24) activeLogs.push(`⚠ ${args.map(stringifyArg).join(' ')}`);
    },
    error: (...args: unknown[]) => {
      if (activeLogs.length < 24) activeLogs.push(`✕ ${args.map(stringifyArg).join(' ')}`);
    },
  };

  let solutionFn: ((...args: unknown[]) => unknown) | null = null;

  try {
    const factory = new Function(
      'console',
      `"use strict";\n${code}\n;return typeof ${functionName} === "function" ? ${functionName} : null;`,
    );
    solutionFn = factory(capturedConsole);
  } catch (err) {
    const message = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
    self.postMessage({
      runId,
      compileError: message,
      executions: [],
      totalMs: performance.now() - startTotal,
    });
    return;
  }

  if (typeof solutionFn !== 'function') {
    self.postMessage({
      runId,
      compileError: `Expected a function named "${functionName}". Keep the function signature intact.`,
      executions: [],
      totalMs: performance.now() - startTotal,
    });
    return;
  }

  const executions: RawTestExecution[] = [];

  for (const tc of tests) {
    activeLogs = [];
    const args = structuredClone(tc.input);
    const t0 = performance.now();
    try {
      const output = solutionFn(...args);
      const elapsedMs = performance.now() - t0;
      let safeOutput: unknown;
      try {
        safeOutput = structuredClone(output);
      } catch {
        safeOutput = JSON.parse(JSON.stringify(output));
      }
      executions.push({
        testId: tc.id,
        ok: true,
        output: safeOutput,
        elapsedMs,
        logs: activeLogs,
      });
    } catch (err) {
      const elapsedMs = performance.now() - t0;
      const message = err instanceof Error ? `${err.name}: ${err.message}` : String(err);
      executions.push({
        testId: tc.id,
        ok: false,
        error: message,
        elapsedMs,
        logs: activeLogs,
      });
    }
  }

  self.postMessage({
    runId,
    executions,
    totalMs: performance.now() - startTotal,
  });
};
