import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PUZZLES } from '../data/puzzles';
import type { PythonRuntimeStatus, RunnerResponse } from '../types';

const timeLimit: RunnerResponse = {
  compileError: 'Time Limit Exceeded (>4.5s) — check for infinite loops.',
  executions: [],
  totalMs: 4500,
};
const loadingProblem: RunnerResponse = {
  compileError: 'Python WebAssembly timed out while loading. Check your internet connection and retry.',
  executions: [],
  totalMs: 28000,
};
const success: RunnerResponse = { compileError: undefined, executions: [], totalMs: 1 };

// Stands in for pyWorker.ts. It never runs any code, so each test decides what Python reports.
class FakeWorker extends EventTarget {
  static started: FakeWorker[] = [];
  terminated = false;
  private runId?: number;

  constructor() {
    super();
    FakeWorker.started.push(this);
  }

  postMessage(message: { type: string; runId?: number }) {
    this.runId = message.runId;
  }

  terminate() {
    this.terminated = true;
  }

  report(status: PythonRuntimeStatus) {
    this.send({ type: 'status', status });
  }

  finish(response = success) {
    this.send({ type: 'result', runId: this.runId, ...response });
  }

  // Browsers give no message when the worker's own script could not be downloaded.
  crash(message?: string) {
    this.dispatchEvent(Object.assign(new Event('error'), { message }));
  }

  private send(data: object) {
    if (!this.terminated) this.dispatchEvent(new MessageEvent('message', { data }));
  }
}

describe('Python time limits and loading problems', () => {
  let codeRunner: typeof import('../engine/runner').codeRunner;

  beforeEach(async () => {
    // The runner keeps its worker between submissions, so each test loads a new runner.
    vi.resetModules();
    ({ codeRunner } = await import('../engine/runner'));
    FakeWorker.started = [];
    vi.stubGlobal('Worker', FakeWorker);
    vi.stubGlobal('window', globalThis);
    vi.useFakeTimers();
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  function submit() {
    const answer = vi.fn<(response: RunnerResponse) => void>();
    void codeRunner.run('python', 'while True: pass', 'two_sum', PUZZLES[0]).then(answer);
    return { answer, worker: FakeWorker.started.at(-1)! };
  }

  it('reports the time limit when the very first submission loops forever', async () => {
    codeRunner.warmupPython();
    const { answer, worker } = submit();
    worker.report('loading');
    await vi.advanceTimersByTimeAsync(10_000);
    worker.report('ready');

    await vi.advanceTimersByTimeAsync(4_499);
    expect(answer).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(answer).toHaveBeenCalledExactlyOnceWith(timeLimit);
    expect(worker.terminated).toBe(true);
  });

  it('reports the time limit when a later submission loops forever', async () => {
    const first = submit();
    first.worker.report('ready');
    first.worker.finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(first.answer).toHaveBeenCalledExactlyOnceWith(success);

    const second = submit();
    expect(second.worker).toBe(first.worker);
    await vi.advanceTimersByTimeAsync(4_499);
    expect(second.answer).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(second.answer).toHaveBeenCalledExactlyOnceWith(timeLimit);

    // The stuck worker is gone, so the next submission has to load Python again.
    const third = submit();
    expect(third.worker).not.toBe(second.worker);
    third.worker.report('loading');
    await vi.advanceTimersByTimeAsync(2_000);
    third.worker.report('ready');
    await vi.advanceTimersByTimeAsync(4_500);
    expect(third.answer).toHaveBeenCalledExactlyOnceWith(timeLimit);
  });

  it('reports a loading problem when the download never finishes', async () => {
    const { answer, worker } = submit();
    worker.report('loading');

    await vi.advanceTimersByTimeAsync(27_999);
    expect(answer).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);
    expect(answer).toHaveBeenCalledExactlyOnceWith(loadingProblem);
    expect(worker.terminated).toBe(true);
  });

  it('reports a loading problem when the download failed earlier and the retry never finishes', async () => {
    codeRunner.warmupPython();
    FakeWorker.started[0].report('loading');
    FakeWorker.started[0].report('error');

    const { answer, worker } = submit();
    worker.report('loading');
    await vi.advanceTimersByTimeAsync(28_000);
    expect(answer).toHaveBeenCalledExactlyOnceWith(loadingProblem);
  });

  it('reports a loading problem straight away when the download is refused', async () => {
    const showStatus = vi.fn();
    codeRunner.onPythonStatusChange(showStatus);
    const { answer, worker } = submit();
    worker.report('loading');
    worker.report('error');
    worker.finish({ compileError: 'Python runtime error: Failed to fetch', executions: [], totalMs: 0 });
    await vi.advanceTimersByTimeAsync(0);
    expect(answer).toHaveBeenCalledExactlyOnceWith({ ...loadingProblem, totalMs: 0 });
    expect(showStatus).toHaveBeenLastCalledWith('error');

    const retry = submit();
    expect(retry.worker).not.toBe(worker);
    expect(worker.terminated).toBe(true);
    retry.worker.report('loading');
    retry.worker.report('ready');
    retry.worker.finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(retry.answer).toHaveBeenCalledExactlyOnceWith(success);
  });

  it('lets a submission use its own second try when the warm-up download failed', async () => {
    codeRunner.warmupPython();
    const { answer, worker } = submit();
    worker.report('loading');
    worker.report('error');
    worker.report('loading');
    worker.report('ready');
    worker.finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(answer).toHaveBeenCalledExactlyOnceWith(success);
  });

  it('reports a loading problem straight away while offline and recovers afterwards', async () => {
    codeRunner.warmupPython();
    FakeWorker.started[0].crash();

    const offline = submit();
    offline.worker.crash();
    await vi.advanceTimersByTimeAsync(0);
    expect(offline.answer).toHaveBeenCalledExactlyOnceWith({ ...loadingProblem, totalMs: 0 });

    const online = submit();
    online.worker.report('ready');
    online.worker.finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(online.answer).toHaveBeenCalledExactlyOnceWith(success);
    expect(FakeWorker.started.map((worker) => worker.terminated)).toEqual([true, true, false]);
  });

  it('keeps the real reason for an error once Python has loaded', async () => {
    const syntaxError = { compileError: 'SyntaxError (line 1): invalid syntax', executions: [], totalMs: 1 };
    const first = submit();
    first.worker.report('ready');
    first.worker.finish(syntaxError);
    await vi.advanceTimersByTimeAsync(0);
    expect(first.answer).toHaveBeenCalledExactlyOnceWith(syntaxError);

    const second = submit();
    second.worker.crash('Uncaught RangeError: out of memory');
    await vi.advanceTimersByTimeAsync(0);
    expect(second.answer).toHaveBeenCalledExactlyOnceWith({
      compileError: 'Uncaught RangeError: out of memory',
      executions: [],
      totalMs: 0,
    });
    expect(second.worker.terminated).toBe(true);
  });

  it('gives code its full time limit after a slow download', async () => {
    const { answer, worker } = submit();
    worker.report('loading');
    await vi.advanceTimersByTimeAsync(27_000);
    worker.report('ready');
    await vi.advanceTimersByTimeAsync(4_000);
    worker.finish();

    await vi.advanceTimersByTimeAsync(60_000);
    expect(answer).toHaveBeenCalledExactlyOnceWith(success);
    expect(worker.terminated).toBe(false);
  });
});
