import type { CompareMode, RawTestExecution, TestCase, TestRunResult } from '../types';

export function formatValue(value: unknown): string {
  if (value === undefined) return 'undefined';
  if (value === null) return 'null';
  if (typeof value === 'number' && Number.isNaN(value)) return 'NaN';
  if (typeof value === 'string') return JSON.stringify(value);
  try {
    const str = JSON.stringify(value);
    if (str.length > 96) {
      return `${str.slice(0, 93)}...`;
    }
    return str;
  } catch {
    return String(value);
  }
}

function canonicalSortKey(item: unknown): string {
  if (Array.isArray(item)) {
    return `[${item.map(canonicalSortKey).join(',')}]`;
  }
  if (item && typeof item === 'object') {
    const entries = Object.entries(item as Record<string, unknown>).toSorted(([a], [b]) =>
      a.localeCompare(b),
    );
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalSortKey(v)}`).join(',')}}`;
  }
  return JSON.stringify(item);
}

function normalizeForMode(value: unknown, mode: CompareMode): unknown {
  if (mode === 'unordered' && Array.isArray(value)) {
    return value.toSorted((a, b) => canonicalSortKey(a).localeCompare(canonicalSortKey(b)));
  }
  if (mode === 'unordered2d' && Array.isArray(value)) {
    return value
      .map((inner) =>
        Array.isArray(inner)
          ? inner.toSorted((a, b) => canonicalSortKey(a).localeCompare(canonicalSortKey(b)))
          : inner,
      )
      .toSorted((a, b) => canonicalSortKey(a).localeCompare(canonicalSortKey(b)));
  }
  return value;
}

export function deepEqual(a: unknown, b: unknown, floatTolerance = 0): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a === 'number' && typeof b === 'number') {
    if (Number.isNaN(a) && Number.isNaN(b)) return true;
    if (floatTolerance > 0) return Math.abs(a - b) <= floatTolerance;
    return a === b;
  }
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') {
    return false;
  }
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a) && Array.isArray(b)) {
    if (a.length !== b.length) return false;
    for (let i = 0; i < a.length; i++) {
      if (!deepEqual(a[i], b[i], floatTolerance)) return false;
    }
    return true;
  }
  const aKeys = Object.keys(a as Record<string, unknown>);
  const bKeys = Object.keys(b as Record<string, unknown>);
  if (aKeys.length !== bKeys.length) return false;
  for (const key of aKeys) {
    if (!Object.hasOwn(b, key)) return false;
    if (
      !deepEqual(
        (a as Record<string, unknown>)[key],
        (b as Record<string, unknown>)[key],
        floatTolerance,
      )
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Determines whether a wrong output is "close" (Wordle Yellow tile) and returns a helpful diagnostic clue.
 */
function detectCloseness(actual: unknown, expected: unknown, mode: CompareMode): string | null {
  if (actual === undefined || actual === null) return null;

  // Numeric near-miss: off by 1..2, sign flip, or within 10%
  if (typeof actual === 'number' && typeof expected === 'number' && Number.isFinite(actual)) {
    const diff = Math.abs(actual - expected);
    if (diff === 1) return 'Off by 1 — check boundary condition';
    if (diff === 2) return 'Off by 2 — check loop bounds';
    if (expected !== 0 && actual === -expected) return 'Right magnitude, wrong sign';
    if (expected !== 0 && diff / Math.abs(expected) <= 0.15) {
      return 'Very close numeric result';
    }
    return null;
  }

  // String near-miss: case difference, extra whitespace, reversed, or off by 1 char
  if (typeof actual === 'string' && typeof expected === 'string') {
    if (actual.toLowerCase() === expected.toLowerCase()) {
      return 'Matches ignoring letter case';
    }
    if (actual.trim() === expected.trim()) {
      return 'Matches after trimming whitespace';
    }
    if (Array.from(actual).toReversed().join('') === expected && expected.length > 1) {
      return 'Output is reversed';
    }
    if (Math.abs(actual.length - expected.length) <= 1 && expected.length >= 2) {
      let matching = 0;
      const minLen = Math.min(actual.length, expected.length);
      for (let i = 0; i < minLen; i++) {
        if (actual[i] === expected[i]) matching++;
      }
      if (matching / Math.max(actual.length, expected.length) >= 0.6) {
        return 'Mostly right characters — check edge index';
      }
    }
    return null;
  }

  // Array near-miss: same items in different order, off-by-one length, or >= 50% element overlap
  if (Array.isArray(actual) && Array.isArray(expected)) {
    if (expected.length === 0 && actual.length === 1) {
      return 'Expected empty array, got 1 extra item';
    }
    if (actual.length === expected.length && expected.length > 0) {
      const sortedActual = normalizeForMode(actual, mode === 'unordered2d' ? 'unordered2d' : 'unordered');
      const sortedExpected = normalizeForMode(
        expected,
        mode === 'unordered2d' ? 'unordered2d' : 'unordered',
      );
      if (deepEqual(sortedActual, sortedExpected)) {
        return 'Right elements, wrong order';
      }
      let sameAtPos = 0;
      for (let i = 0; i < expected.length; i++) {
        if (deepEqual(actual[i], expected[i])) sameAtPos++;
      }
      if (sameAtPos > 0 && sameAtPos / expected.length >= 0.5) {
        return `${sameAtPos}/${expected.length} positions match`;
      }
    }
    if (
      expected.length > 1 &&
      Math.abs(actual.length - expected.length) === 1 &&
      actual.length > 0
    ) {
      const expectedKeys = new Set(expected.map(canonicalSortKey));
      let overlap = 0;
      for (const item of actual) {
        if (expectedKeys.has(canonicalSortKey(item))) overlap++;
      }
      if (overlap >= Math.min(actual.length, expected.length)) {
        return actual.length < expected.length
          ? 'Missing 1 element (check bounds)'
          : '1 extra element (check bounds)';
      }
    }
    return null;
  }

  // Type mismatch where stringified value matches (e.g. "42" vs 42 or [1] vs 1)
  if (typeof actual !== typeof expected && String(actual) === String(expected)) {
    return `Right value, wrong type (${typeof actual} vs ${typeof expected})`;
  }

  return null;
}

export function evaluateTestResults(
  tests: TestCase[],
  executions: RawTestExecution[],
  compareMode: CompareMode,
  compileError?: string,
): TestRunResult[] {
  const execById = new Map(executions.map((e) => [e.testId, e]));

  return tests.map((tc) => {
    if (compileError) {
      return {
        testId: tc.id,
        state: 'fail',
        actualDisplay: '—',
        expectedDisplay: tc.expectedDisplay,
        elapsedMs: 0,
        reason: compileError,
        logs: [],
      };
    }

    const exec = execById.get(tc.id);
    if (!exec) {
      return {
        testId: tc.id,
        state: 'fail',
        actualDisplay: '—',
        expectedDisplay: tc.expectedDisplay,
        elapsedMs: 0,
        reason: 'Test did not execute',
        logs: [],
      };
    }

    if (!exec.ok) {
      return {
        testId: tc.id,
        state: 'fail',
        actualDisplay: 'Error',
        expectedDisplay: tc.expectedDisplay,
        elapsedMs: exec.elapsedMs,
        reason: exec.error ?? 'Runtime error',
        logs: exec.logs,
      };
    }

    const normActual = normalizeForMode(exec.output, compareMode);
    const normExpected = normalizeForMode(tc.expected, compareMode);
    const floatTol = compareMode === 'float' ? 1e-5 : 0;

    if (deepEqual(normActual, normExpected, floatTol)) {
      return {
        testId: tc.id,
        state: 'pass',
        actual: exec.output,
        actualDisplay: formatValue(exec.output),
        expectedDisplay: tc.expectedDisplay,
        elapsedMs: exec.elapsedMs,
        logs: exec.logs,
      };
    }

    const closenessReason = detectCloseness(exec.output, tc.expected, compareMode);
    return {
      testId: tc.id,
      state: closenessReason ? 'close' : 'fail',
      actual: exec.output,
      actualDisplay: formatValue(exec.output),
      expectedDisplay: tc.expectedDisplay,
      elapsedMs: exec.elapsedMs,
      reason: closenessReason ?? 'Wrong answer',
      logs: exec.logs,
    };
  });
}
