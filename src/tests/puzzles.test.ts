import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { PUZZLES } from '../data/puzzles';
import { evaluateTestResults } from '../engine/evaluator';
import { transpileTypeScript } from '../engine/runner';
import { LANGUAGES, type Puzzle, type RawTestExecution } from '../types';
import {
  type DailyPuzzleFeed,
  getDailyNumber,
  getDailyNumberForKey,
  getDailyPuzzle,
  getLocalDateKey,
  mergePuzzleBank,
  resolveDailyPuzzle,
} from '../utils/daily';
import {
  applyCompletedGameToStats,
  buildShareText,
  createInitialStats,
} from '../utils/gamification';
import {
  mergePlayerStats,
  mergePuzzleProgress,
  parseFirestoreProgressId,
  toFirestoreProgressId,
} from '../lib/cloudSync';
import { explanationErrors } from '../../scripts/fetch-daily-leetcode.mjs';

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

  it('has a solution in all six languages and an explanation for every puzzle', () => {
    for (const p of PUZZLES) {
      expect(LANGUAGES.filter((lang) => !p.referenceSolution[lang]), p.slug).toEqual([]);
      expect(explanationErrors(p.explanation), p.slug).toEqual([]);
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
    const launch = new Date(Date.UTC(2026, 11, 15, 12, 0, 0));
    expect(getDailyNumber(launch)).toBe(1);
    const { puzzle, dailyKey } = getDailyPuzzle(PUZZLES, launch);
    expect(dailyKey).toBe('2026-12-15');
    expect(puzzle.id).toBe('two-sum');
  });

  it('computes the daily number from a UTC date key and rejects invalid keys', () => {
    expect(getDailyNumberForKey('2026-12-15')).toBe(1);
    expect(getDailyNumberForKey('2026-12-25')).toBe(11);
    expect(getDailyNumberForKey('2026-12-26')).toBe(12);
    expect(getDailyNumberForKey('invalid')).toBeNull();
  });

  it('awards XP, increments daily streak, unlocks badges, and formats Wordle share card', () => {
    const puzzle = PUZZLES[0];
    const stats = createInitialStats();
    const progress = {
      puzzleId: puzzle.id,
      mode: 'daily' as const,
      dailyKey: getLocalDateKey(new Date(Date.UTC(2026, 11, 15, 12, 0, 0))),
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
    expect(newBadges).toContain('first_win');
    const repeat = applyCompletedGameToStats(nextStats, puzzle, progress);
    expect(repeat.newBadges).toEqual([]);
    expect(newBadges).toContain('one_shot');
    expect(newBadges).toContain('speed_demon');

    const share = buildShareText(puzzle, { ...progress, xpEarned: xpBreakdown?.total }, 1);
    expect(share).toContain('LEETLE #1 — Two Sum');
    expect(share).toContain('1/6 (Python)');
    expect(share).toContain('🟩🟩🟩🟩🟩');
    expect(share).not.toContain('🔥');
    expect(share).not.toContain('XP');
  });

  it('prefers live daily-puzzles.json feed entry and merges into archive without duplicates', () => {
    const launch = new Date(Date.UTC(2026, 11, 15, 12, 0, 0));
    const customDaily: Puzzle = { ...PUZZLES[1], id: 'custom-live-daily', slug: 'custom-live-daily' };
    const feed: DailyPuzzleFeed = {
      updatedAt: '2026-12-15T00:05:00Z',
      byDate: { '2026-12-15': customDaily },
    };

    const resolved = resolveDailyPuzzle(PUZZLES, feed, launch);
    expect(resolved.isLiveDaily).toBe(true);
    expect(resolved.puzzle.id).toBe('custom-live-daily');

    const merged = mergePuzzleBank(PUZZLES, feed);
    expect(merged.length).toBe(PUZZLES.length + 1);
    expect(merged[0].id).toBe('custom-live-daily');
  });

  it('merges local guest stats and cloud stats without losing streaks, badges, or attempts', () => {
    const local = {
      ...createInitialStats(),
      xp: 300,
      totalSolved: 2,
      totalPlayed: 2,
      dailyStreak: 2,
      maxStreak: 2,
      lastDailySolvedKey: '2026-12-16',
      guessDistribution: [1, 1, 0, 0, 0, 0] as [number, number, number, number, number, number],
      languagesSolved: ['javascript' as const],
      solvedPuzzleIds: ['two-sum', 'valid-parentheses'],
      badges: ['one_shot' as const],
    };
    const remote = {
      ...createInitialStats(),
      xp: 450,
      totalSolved: 3,
      totalPlayed: 4,
      dailyStreak: 1,
      maxStreak: 4,
      lastDailySolvedKey: '2026-12-15',
      guessDistribution: [0, 2, 1, 0, 0, 0] as [number, number, number, number, number, number],
      languagesSolved: ['python' as const],
      solvedPuzzleIds: ['two-sum', 'coin-change'],
      badges: ['speed_demon' as const],
    };

    const merged = mergePlayerStats(local, remote);
    expect(merged.xp).toBe(450);
    expect(merged.dailyStreak).toBe(2); // Newer lastDailySolvedKey wins
    expect(merged.maxStreak).toBe(4);
    expect(merged.lastDailySolvedKey).toBe('2026-12-16');
    expect(merged.languagesSolved).toEqual(expect.arrayContaining(['javascript', 'python']));
    expect(merged.solvedPuzzleIds).toEqual(
      expect.arrayContaining(['two-sum', 'valid-parentheses', 'coin-change']),
    );
    expect(merged.badges).toEqual(expect.arrayContaining(['one_shot', 'speed_demon']));

    const docId = toFirestoreProgressId('daily', '2026-12-16');
    expect(docId).toBe('daily_2026-12-16');
    expect(parseFirestoreProgressId(docId)).toEqual({ mode: 'daily', idOrDate: '2026-12-16' });

    const playing = {
      puzzleId: 'two-sum',
      mode: 'daily' as const,
      dailyKey: '2026-12-16',
      status: 'playing' as const,
      attempts: [],
      drafts: { javascript: '// draft' },
      language: 'javascript' as const,
      hintsUnlocked: 0,
      elapsedSeconds: 12,
      startedAt: 1000,
    };
    const won = {
      ...playing,
      status: 'won' as const,
      drafts: { python: 'def two_sum(): pass' },
      hintsUnlocked: 1,
      completedAt: 2000,
    };
    const mergedProg = mergePuzzleProgress(playing, won);
    expect(mergedProg?.status).toBe('won');
    expect(mergedProg?.drafts.javascript).toBe('// draft');
    expect(mergedProg?.drafts.python).toBe('def two_sum(): pass');
    expect(mergedProg?.hintsUnlocked).toBe(1);
  });
});

describe('Live Daily Feed Integrity (public/daily-puzzles.json)', () => {
  const feedPath = resolve(process.cwd(), 'public/daily-puzzles.json');
  const feed = JSON.parse(readFileSync(feedPath, 'utf8')) as DailyPuzzleFeed;
  const entries = Object.entries(feed.byDate ?? {});

  it('has valid JSON feed structure', () => {
    expect(feed).toHaveProperty('byDate');
    expect(typeof feed.byDate).toBe('object');
  });

  for (const [dateKey, puzzle] of entries) {
    it(`daily ${dateKey} (${puzzle.title}) passes all 5 tests in JS, TS, and Python 3`, async () => {
      expect(puzzle.tests).toHaveLength(5);
      const jsEval = evaluateTestResults(
        puzzle.tests,
        executeJsSync(puzzle.referenceSolution.javascript, puzzle),
        puzzle.compareMode,
      );
      expect(jsEval.every((r) => r.state === 'pass')).toBe(true);

      const tsCode = await transpileTypeScript(puzzle.referenceSolution.typescript);
      const tsEval = evaluateTestResults(
        puzzle.tests,
        executeJsSync(tsCode, puzzle),
        puzzle.compareMode,
      );
      expect(tsEval.every((r) => r.state === 'pass')).toBe(true);

      const pyEval = evaluateTestResults(
        puzzle.tests,
        executePythonSync(puzzle.referenceSolution.python, puzzle),
        puzzle.compareMode,
      );
      expect(pyEval.every((r) => r.state === 'pass')).toBe(true);
    });
  }
});
