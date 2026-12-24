import { runCompiled } from './compiled';
import type { Language, Puzzle, PythonRuntimeStatus, RunnerResponse } from '../types';

export async function transpileTypeScript(code: string): Promise<string> {
  const { transform } = await import('sucrase');
  const result = transform(code, {
    transforms: ['typescript'],
    disableESTransforms: true,
  });
  return result.code;
}

const PYTHON_NOT_LOADED =
  'Python WebAssembly timed out while loading. Check your internet connection and retry.';

class CodeRunner {
  private jsWorker: Worker | null = null;
  private pyWorker: Worker | null = null;
  private pyStatus: PythonRuntimeStatus = 'idle';
  private pyListeners = new Set<(status: PythonRuntimeStatus) => void>();
  private nextRunId = 1;

  onPythonStatusChange(listener: (status: PythonRuntimeStatus) => void): () => void {
    this.pyListeners.add(listener);
    listener(this.pyStatus);
    return () => {
      this.pyListeners.delete(listener);
    };
  }

  private setPythonStatus(status: PythonRuntimeStatus) {
    this.pyStatus = status;
    for (const listener of this.pyListeners) {
      listener(status);
    }
  }

  private getJsWorker(): Worker {
    if (!this.jsWorker) {
      this.jsWorker = new Worker(new URL('./jsWorker.ts', import.meta.url), {
        type: 'module',
      });
    }
    return this.jsWorker;
  }

  private resetJsWorker() {
    if (this.jsWorker) {
      this.jsWorker.terminate();
      this.jsWorker = null;
    }
  }

  private getPyWorker(): Worker {
    // A worker that failed to load may be dead or may remember the failure, so start a new one
    if (this.pyStatus === 'error') this.resetPyWorker();
    if (!this.pyWorker) {
      this.pyWorker = new Worker(new URL('./pyWorker.ts', import.meta.url), {
        type: 'module',
      });
      this.pyWorker.addEventListener('message', (event: MessageEvent<{ type?: string; status?: PythonRuntimeStatus }>) => {
        if (event.data?.type === 'status' && event.data.status) {
          this.setPythonStatus(event.data.status);
        }
      });
      // The worker can't report a status when its own script fails to download
      this.pyWorker.addEventListener('error', () => {
        if (this.pyStatus !== 'ready') this.setPythonStatus('error');
      });
    }
    return this.pyWorker;
  }

  private resetPyWorker() {
    if (this.pyWorker) {
      this.pyWorker.terminate();
      this.pyWorker = null;
    }
    this.setPythonStatus('idle');
  }

  warmupPython(): void {
    if (this.pyStatus === 'ready' || this.pyStatus === 'loading') return;
    const worker = this.getPyWorker();
    worker.postMessage({ type: 'warmup' });
  }

  async run(
    language: Language,
    code: string,
    functionName: string,
    puzzle: Puzzle,
  ): Promise<RunnerResponse> {
    if (language === 'java' || language === 'c' || language === 'cpp') {
      return runCompiled(puzzle, language, code);
    }
    const minimalTests = puzzle.tests.map((t) => ({ id: t.id, input: t.input }));

    if (language === 'typescript') {
      let transpiled: string;
      try {
        transpiled = await transpileTypeScript(code);
      } catch (err) {
        const message = err instanceof Error ? `TypeScript ${err.message}` : String(err);
        return {
          compileError: message,
          executions: [],
          totalMs: 0,
        };
      }
      return this.runInJsWorker(transpiled, functionName, minimalTests);
    }

    if (language === 'javascript') {
      return this.runInJsWorker(code, functionName, minimalTests);
    }

    return this.runInPyWorker(code, functionName, minimalTests);
  }

  private runInJsWorker(
    code: string,
    functionName: string,
    tests: Array<{ id: string; input: unknown[] }>,
  ): Promise<RunnerResponse> {
    const worker = this.getJsWorker();
    const runId = this.nextRunId++;
    const timeoutMs = 2500;
    const { promise, resolve } = Promise.withResolvers<RunnerResponse>();

    let settled = false;

    const cleanup = () => {
      worker.removeEventListener('message', onMessage);
      worker.removeEventListener('error', onError);
      window.clearTimeout(timer);
    };

    const onMessage = (event: MessageEvent<RunnerResponse & { runId: number }>) => {
      if (event.data.runId !== runId || settled) return;
      settled = true;
      cleanup();
      resolve({
        compileError: event.data.compileError,
        executions: event.data.executions,
        totalMs: event.data.totalMs,
      });
    };

    const onError = (err: ErrorEvent) => {
      if (settled) return;
      settled = true;
      cleanup();
      this.resetJsWorker();
      resolve({
        compileError: err.message || 'Worker execution error',
        executions: [],
        totalMs: 0,
      });
    };

    const timer = window.setTimeout(() => {
      if (settled) return;
      settled = true;
      cleanup();
      this.resetJsWorker();
      resolve({
        compileError: 'Time Limit Exceeded (>2.5s) — check for infinite loops or slow recursion.',
        executions: [],
        totalMs: timeoutMs,
      });
    }, timeoutMs);

    worker.addEventListener('message', onMessage);
    worker.addEventListener('error', onError);
    worker.postMessage({ runId, code, functionName, tests });

    return promise;
  }

  private runInPyWorker(
    code: string,
    functionName: string,
    tests: Array<{ id: string; input: unknown[] }>,
  ): Promise<RunnerResponse> {
    const worker = this.getPyWorker();
    const runId = this.nextRunId++;
    const { promise, resolve } = Promise.withResolvers<RunnerResponse>();

    let settled = false;
    let timer: number | undefined;

    const cleanup = () => {
      worker.removeEventListener('message', onMessage);
      worker.removeEventListener('error', onError);
      window.clearTimeout(timer);
    };

    const onMessage = (
      event: MessageEvent<
        RunnerResponse & { type?: string; runId?: number; status?: PythonRuntimeStatus }
      >,
    ) => {
      if (settled) return;
      // Python finished loading while this submission waited, so the player's code starts now
      if (event.data?.type === 'status' && event.data.status === 'ready') startTimer(true);
      if (event.data?.type !== 'result' || event.data.runId !== runId) return;
      settled = true;
      cleanup();
      resolve({
        // The worker's own message is too technical when Python could not be downloaded
        compileError: this.pyStatus === 'error' ? PYTHON_NOT_LOADED : event.data.compileError,
        executions: event.data.executions,
        totalMs: event.data.totalMs,
      });
    };

    const onError = (err: ErrorEvent) => {
      if (settled) return;
      settled = true;
      cleanup();
      const loaded = this.pyStatus === 'ready';
      // A worker that never loaded is replaced on the next try
      if (loaded) this.resetPyWorker();
      resolve({
        compileError: loaded ? err.message || 'Python worker crashed' : PYTHON_NOT_LOADED,
        executions: [],
        totalMs: 0,
      });
    };

    // Allow 28s for Pyodide WASM to download, then 4.5s for the player's code.
    // The message is picked before resetPyWorker() clears the status it depends on.
    const startTimer = (loaded: boolean) => {
      const timeoutMs = loaded ? 4500 : 28000;
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (settled) return;
        settled = true;
        cleanup();
        this.resetPyWorker();
        resolve({
          compileError: loaded
            ? 'Time Limit Exceeded (>4.5s) — check for infinite loops.'
            : PYTHON_NOT_LOADED,
          executions: [],
          totalMs: timeoutMs,
        });
      }, timeoutMs);
    };

    worker.addEventListener('message', onMessage);
    worker.addEventListener('error', onError);
    startTimer(this.pyStatus === 'ready');
    worker.postMessage({ type: 'run', runId, code, functionName, tests });

    return promise;
  }
}

export const codeRunner = new CodeRunner();
