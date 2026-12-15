import { execFileSync } from 'node:child_process';
import { describe, expect, it } from 'vitest';
import { PUZZLES } from '../data/puzzles';
import { evaluateTestResults } from '../engine/evaluator';
import { transpileTypeScript } from '../engine/runner';
import type { Puzzle, RawTestExecution } from '../types';
import { getDailyNumber, getDailyPuzzle, getLocalDateKey } from '../utils/daily';
import {
  applyCompletedGameToStats,
  buildShareText,
  createInitialStats,
} from '../utils/gamification';

function executeJsSync(code: string, puzzle: Puzzle): RawTestExecution[] {
  const factory = new Function(
    `"use strict";\n${code}\n;return typeof ${puzzle.functionName} === "function" ? ${puzzle.functionName} : null;`,
  );
  const fn = factory();
  if (typeof fn !== 'function') {
    throw new Error(`Missing function ${puzzle.functionName}`);
  }
  return puzzle.tests.map((tc) => {
    const args = structuredClone(tc.input);
    const out = fn(...args);
    return {
      testId: tc.id,
      ok: true,
      output: out,
      elapsedMs: 0.1,
      logs: [],
    };
  });
}

function executePythonSync(code: string, puzzle: Puzzle): RawTestExecution[] {
  const driver = `
import json, collections, heapq, bisect, itertools, functools, math, re
from typing import List, Dict, Set, Tuple, Optional, Any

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
exec(${JSON.stringify(code)}, ns, ns)
fn = ns[${JSON.stringify(puzzle.pythonFunctionName)}]
tests = json.loads(${JSON.stringify(JSON.stringify(puzzle.tests.map((t) => ({ id: t.id, input: t.input }))))})
out = []
for tc in tests:
    res = fn(*tc["input"])
    out.append({"testId": tc["id"], "ok": True, "output": res, "elapsedMs": 0.1, "logs": []})
print(json.dumps(out))
`;
  const stdout = execFileSync('python3', ['-c', driver], { encoding: 'utf8' });
  return JSON.parse(stdout) as RawTestExecution[];
}

describe('Puzzle Bank Integrity (all 18 puzzles × 3 languages × 5 tests)', () => {
  it('contains 18 uniquely identified puzzles with exactly 5 test cases each', () => {
    expect(PUZZLES.length).toBe(18);
    const ids = new Set(PUZZLES.map((p) => p.id));
    expect(ids.size).toBe(18);
    for (const p of PUZZLES) {
      expect(p.tests).toHaveLength(5);
      expect(p.tests.filter((t) => !t.hidden)).toHaveLength(2);
      expect(p.tests.filter((t) => t.hidden)).toHaveLength(3);
    }
  });

  for (const puzzle of PUZZLES) {
    it(`#${puzzle.number} ${puzzle.title} passes all 5 tests in JavaScript`, () => {
      const execs = executeJsSync(puzzle.referenceSolution.javascript, puzzle);
      const evaluated = evaluateTestResults(puzzle.tests, execs, puzzle.compareMode);
      for (const r of evaluated) {
        expect(r.state, `${puzzle.id} ${r.testId}: got ${r.actualDisplay}, expected ${r.expectedDisplay}`).toBe('pass');
      }
    });

    it(`#${puzzle.number} ${puzzle.title} passes all 5 tests in TypeScript`, async () => {
      const jsCode = await transpileTypeScript(puzzle.referenceSolution.typescript);
      const execs = executeJsSync(jsCode, puzzle);
      const evaluated = evaluateTestResults(puzzle.tests, execs, puzzle.compareMode);
      for (const r of evaluated) {
        expect(r.state, `${puzzle.id} TS ${r.testId}: got ${r.actualDisplay}`).toBe('pass');
      }
    });

    it(`#${puzzle.number} ${puzzle.title} passes all 5 tests in Python 3`, () => {
      const execs = executePythonSync(puzzle.referenceSolution.python, puzzle);
      const evaluated = evaluateTestResults(puzzle.tests, execs, puzzle.compareMode);
      for (const r of evaluated) {
        expect(r.state, `${puzzle.id} PY ${r.testId}: got ${r.actualDisplay}`).toBe('pass');
      }
    });
  }
});

describe('Wordle Yellow Near-Miss Closeness Evaluator', () => {
  const sampleTest = {
    id: 't1',
    label: 'Sample 1',
    input: [[1, 2]],
    inputDisplay: '[1, 2]',
    expected: 10,
    expectedDisplay: '10',
    hidden: false,
    clue: 'clue',
  };

  it('flags off-by-1 numeric outputs as close (yellow)', () => {
    const [res] = evaluateTestResults(
      [sampleTest],
      [{ testId: 't1', ok: true, output: 9, elapsedMs: 1, logs: [] }],
      'exact',
    );
    expect(res.state).toBe('close');
    expect(res.reason).toContain('Off by 1');
  });

  it('flags right array elements in wrong order as close (yellow) in exact mode', () => {
    const arrTest = { ...sampleTest, expected: [1, 2, 3], expectedDisplay: '[1,2,3]' };
    const [res] = evaluateTestResults(
      [arrTest],
      [{ testId: 't1', ok: true, output: [3, 1, 2], elapsedMs: 1, logs: [] }],
      'exact',
    );
    expect(res.state).toBe('close');
    expect(res.reason).toContain('wrong order');
  });

  it('flags far-off answers as fail (gray)', () => {
    const [res] = evaluateTestResults(
      [sampleTest],
      [{ testId: 't1', ok: true, output: 999, elapsedMs: 1, logs: [] }],
      'exact',
    );
    expect(res.state).toBe('fail');
  });
});

describe('Daily Schedule & Gamification', () => {
  it('assigns Daily #1 on launch date 2026-12-15 to Two Sum', () => {
    const launch = new Date(2026, 11, 15, 12, 0, 0);
    expect(getDailyNumber(launch)).toBe(1);
    const { puzzle, dailyKey } = getDailyPuzzle(PUZZLES, launch);
    expect(dailyKey).toBe('2026-12-15');
    expect(puzzle.id).toBe('two-sum');
  });

  it('awards XP, increments daily streak, unlocks badges, and formats Wordle share card', () => {
    const puzzle = PUZZLES[0];
    const stats = createInitialStats();
    const progress = {
      puzzleId: puzzle.id,
      mode: 'daily' as const,
      dailyKey: getLocalDateKey(new Date(2026, 11, 15)),
      status: 'won' as const,
      language: 'python' as const,
      drafts: {},
      hintsUnlocked: 0,
      elapsedSeconds: 42,
      startedAt: Date.now() - 42000,
      attempts: [
        {
          attemptNumber: 1,
          language: 'python' as const,
          timestamp: Date.now(),
          totalMs: 1.2,
          results: puzzle.tests.map((t) => ({
            testId: t.id,
            state: 'pass' as const,
            actualDisplay: t.expectedDisplay,
            expectedDisplay: t.expectedDisplay,
            elapsedMs: 0.2,
            logs: [],
          })),
        },
      ],
    };

    const { nextStats, xpBreakdown, newBadges } = applyCompletedGameToStats(stats, puzzle, progress);
    expect(nextStats.dailyStreak).toBe(1);
    expect(nextStats.xp).toBeGreaterThan(200);
    expect(xpBreakdown?.noHint).toBe(30);
    expect(xpBreakdown?.speed).toBe(40);
    expect(newBadges).toContain('one_shot');
    expect(newBadges).toContain('speed_demon');

    const share = buildShareText(puzzle, { ...progress, xpEarned: xpBreakdown?.total }, nextStats, 1);
    expect(share).toContain('LEETLE #1 — Two Sum');
    expect(share).toContain('1/6 (Python)');
    expect(share).toContain('🟩🟩🟩🟩🟩');
  });
});
