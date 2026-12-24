import { readFileSync } from 'node:fs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  buildIndependentSolverPrompt,
  crossCheckWithIndependentSolver,
  finishPuzzle,
  synthesizeAndVerify,
  validateAndVerifyPuzzle,
} from '../../scripts/fetch-daily-leetcode.mjs';

// Regression fixture based on the 2026-12-17 daily (#3872). The generated reference solutions
// shared an off-by-one when joining two runs, so all three agreed with wrong expected values.

const correctJs = `function longestArithmetic(nums) {
  const n = nums.length;
  if (n <= 2) return n;
  const left = new Array(n).fill(1);
  const right = new Array(n).fill(1);
  left[1] = 2;
  for (let i = 2; i < n; i++) {
    left[i] = nums[i] - nums[i - 1] === nums[i - 1] - nums[i - 2] ? left[i - 1] + 1 : 2;
  }
  right[n - 2] = 2;
  for (let i = n - 3; i >= 0; i--) {
    right[i] = nums[i + 1] - nums[i] === nums[i + 2] - nums[i + 1] ? right[i + 1] + 1 : 2;
  }
  let best = Math.max(...left);
  for (let i = 0; i < n; i++) {
    if (i > 0) best = Math.max(best, left[i - 1] + 1);
    if (i < n - 1) best = Math.max(best, right[i + 1] + 1);
    if (i > 0 && i < n - 1 && (nums[i + 1] - nums[i - 1]) % 2 === 0) {
      const d = (nums[i + 1] - nums[i - 1]) / 2;
      const runLeft = i >= 2 && nums[i - 1] - nums[i - 2] === d ? left[i - 1] : 1;
      const runRight = i + 2 < n && nums[i + 2] - nums[i + 1] === d ? right[i + 1] : 1;
      best = Math.max(best, runLeft + 1 + runRight);
    }
  }
  return best;
}`;

const correctPy = `def longest_arithmetic(nums: List[int]) -> int:
    n = len(nums)
    if n <= 2:
        return n
    left = [1] * n
    right = [1] * n
    left[1] = 2
    for i in range(2, n):
        left[i] = left[i - 1] + 1 if nums[i] - nums[i - 1] == nums[i - 1] - nums[i - 2] else 2
    right[n - 2] = 2
    for i in range(n - 3, -1, -1):
        right[i] = right[i + 1] + 1 if nums[i + 1] - nums[i] == nums[i + 2] - nums[i + 1] else 2
    best = max(left)
    for i in range(n):
        if i > 0:
            best = max(best, left[i - 1] + 1)
        if i < n - 1:
            best = max(best, right[i + 1] + 1)
        if 0 < i < n - 1 and (nums[i + 1] - nums[i - 1]) % 2 == 0:
            d = (nums[i + 1] - nums[i - 1]) // 2
            run_left = left[i - 1] if i >= 2 and nums[i - 1] - nums[i - 2] == d else 1
            run_right = right[i + 1] if i + 2 < n and nums[i + 2] - nums[i + 1] == d else 1
            best = max(best, run_left + 1 + run_right)
    return best`;

// The shared bug: forgetting to count the replaced element when joining two runs.
const buggyJs = correctJs.replace('runLeft + 1 + runRight', 'runLeft + runRight');
const buggyPy = correctPy.replace('run_left + 1 + run_right', 'run_left + run_right');

// What an honest independent solver would write: try every subarray and every integer line.
const bruteForcePy = `def longest_arithmetic(nums):
    n = len(nums)
    best = min(n, 2)
    for l in range(n):
        for r in range(l + 2, n):
            ok = False
            for i in range(l, r + 1):
                for j in range(i + 1, r + 1):
                    if (nums[j] - nums[i]) % (j - i):
                        continue
                    d = (nums[j] - nums[i]) // (j - i)
                    base = nums[i] - d * (i - l)
                    if sum(1 for t in range(l, r + 1) if nums[t] != base + d * (t - l)) <= 1:
                        ok = True
                        break
                if ok:
                    break
            if ok:
                best = max(best, r - l + 1)
    return best`;

const meta = {
  name: 'longestArithmetic',
  params: [{ name: 'nums', type: 'integer[]' }],
  return: { type: 'integer' },
};

const question = {
  questionFrontendId: '3872',
  title: 'Longest Arithmetic Sequence After Changing At Most One Element',
  titleSlug: 'longest-arithmetic-sequence-after-changing-at-most-one-element',
  difficulty: 'Medium',
  isPaidOnly: false,
  content:
    '<p>You are given an integer array <code>nums</code>. You may replace at most one element with any integer. Return the length of the longest subarray whose consecutive differences are all equal.</p>',
  topicTags: [{ name: 'Array' }],
  codeSnippets: [],
  exampleTestcaseList: [],
  hints: [],
  metaData: JSON.stringify(meta),
};

const testInputs: Array<[string, string, number[], string]> = [
  ['t1', 'Case 1', [3, 6, 9, 12], 'Already an arithmetic sequence.'],
  ['t2', 'Case 2', [1, 3, 10, 9, 11], 'Requires one modification to bridge segments.'],
  ['t3', 'Edge Case', [5, 5, 5, 5, 5], 'Zero difference everywhere.'],
  ['t4', 'Tricky Case', [1, 10, 3, 4, 5], 'Fixing the outlier at the start.'],
  ['t5', 'Stress Test', [2, 4, 6, 8, 10, 99, 14, 16, 18, 20], 'Single erroneous element in the middle.'],
];

function makePuzzle(expected: number[], js: string, py: string) {
  return {
    id: question.titleSlug,
    slug: question.titleSlug,
    number: 3872,
    title: question.title,
    difficulty: 'Medium',
    topic: 'Array Enumeration',
    parAttempts: 3,
    parSeconds: 300,
    functionName: 'longestArithmetic',
    pythonFunctionName: 'longest_arithmetic',
    description: 'Replace at most one element, then find the longest arithmetic subarray.',
    examples: [],
    constraints: ['4 <= nums.length <= 10^5'],
    hints: ['Look left and right.', 'Join two runs.'],
    compareMode: 'exact',
    starterCode: { javascript: '//', typescript: '//', python: '#' },
    referenceSolution: { javascript: js, typescript: js, python: py },
    tests: testInputs.map(([id, label, nums, clue], i) => ({
      id,
      label,
      input: [nums],
      inputDisplay: `nums = [${nums.join(', ')}]`,
      expected: expected[i],
      expectedDisplay: String(expected[i]),
      hidden: i >= 2,
      clue,
    })),
  };
}

const buggyPuzzle = makePuzzle([4, 3, 5, 4, 9], buggyJs, buggyPy);
const correctPuzzle = makePuzzle([4, 3, 5, 5, 10], correctJs, correctPy);

const solverResponse = (python: string) => ({
  python: `${python}\n\ndef meets_constraints(nums):\n    return len(nums) >= 4`,
  inputs: [
    [1, 2, 3, 4], [4, 3, 2, 1], [7, 7, 7, 7], [0, 5, 1, 7], [9, 2, 4, 6], [1, 1, 2, 2], [-3, -1, 1, 3], [3, 1, 4, 1, 5],
  ].map((nums) => ({ nums })),
});

function fakeSolver(...responses: object[]) {
  const prompts: string[] = [];
  const generate = async (prompt: string) => {
    prompts.push(prompt);
    return responses[Math.min(prompts.length, responses.length) - 1];
  };
  return { generate, prompts };
}

describe('Daily sync: independent brute-force cross-check', () => {
  it('reproduces the original gap: the self-consistency check alone accepts the buggy puzzle', () => {
    expect(validateAndVerifyPuzzle(buggyPuzzle)).toEqual([]);
    expect(validateAndVerifyPuzzle(correctPuzzle)).toEqual([]);
  });

  it('rejects a puzzle whose tests only agree with its own reference solutions', async () => {
    const solver = fakeSolver(solverResponse(bruteForcePy));
    const result = await crossCheckWithIndependentSolver(buggyPuzzle, question, meta, solver.generate);
    expect(result.ok).toBe(false);
    expect(result.errors).toHaveLength(2);
    expect(result.errors[0]).toContain('t4 (Tricky Case)');
    expect(result.errors[0]).toContain('returned 5');
    expect(result.errors[0]).toContain('expects 4');
    expect(result.errors[1]).toContain('t5 (Stress Test)');
    expect(result.errors[1]).toContain('returned 10');
    expect(result.errors[1]).toContain('expects 9');
  });

  it('accepts a puzzle whose expected values match the independent solver', async () => {
    const solver = fakeSolver(solverResponse(bruteForcePy));
    const result = await crossCheckWithIndependentSolver(correctPuzzle, question, meta, solver.generate);
    expect(result).toEqual({ ok: true, errors: [] });
  });

  it('never shows the solver the expected values, clues or reference solutions', () => {
    const prompt = buildIndependentSolverPrompt(question, meta, buggyPuzzle.tests);
    expect(prompt).toContain(JSON.stringify([[2, 4, 6, 8, 10, 99, 14, 16, 18, 20]]));
    expect(prompt).not.toContain('expected');
    expect(prompt).not.toContain(buggyPuzzle.referenceSolution.python);
    expect(prompt).not.toContain(buggyPuzzle.referenceSolution.javascript);
    expect(prompt).not.toContain(buggyPuzzle.description);
    for (const tc of buggyPuzzle.tests) {
      expect(prompt).not.toContain(tc.clue);
    }
  });

  it('regenerates a solver that crashes, and rejects the puzzle if no solver ever runs', async () => {
    const recovers = fakeSolver(
      solverResponse('def longest_arithmetic(nums):\n    return nums[99]'),
      solverResponse(bruteForcePy),
    );
    const recovered = await crossCheckWithIndependentSolver(correctPuzzle, question, meta, recovers.generate);
    expect(recovered.ok).toBe(true);
    expect(recovers.prompts).toHaveLength(2);
    expect(recovers.prompts[1]).toContain('IndexError');

    const neverRuns = fakeSolver(solverResponse('def longest_arithmetic(nums):\n    pass'));
    const unverified = await crossCheckWithIndependentSolver(correctPuzzle, question, meta, neverRuns.generate);
    expect(unverified.ok).toBe(false);
    expect(unverified.errors[0]).toContain('could not run');
  });

  it('feeds the disagreement into the existing retry and publishes only the corrected attempt', async () => {
    const puzzlePrompts: string[] = [];
    const generatePuzzle = async (prompt: string) => {
      puzzlePrompts.push(prompt);
      return structuredClone(puzzlePrompts.length === 1 ? buggyPuzzle : correctPuzzle);
    };
    const solver = fakeSolver(solverResponse(bruteForcePy));

    const result = await synthesizeAndVerify(question, meta, 2, {
      generatePuzzle,
      generateSolver: solver.generate,
    });

    expect(result.ok).toBe(true);
    expect(result.puzzle.tests.map((t: { expected: number }) => t.expected)).toEqual([4, 3, 5, 5, 10]);
    expect(puzzlePrompts).toHaveLength(2);
    expect(puzzlePrompts[1]).toContain('PREVIOUS GENERATION FAILED VERIFICATION');
    expect(puzzlePrompts[1]).toContain('Independent check failed t4');
  });

  it('fails the problem after the last retry so the caller moves on to a fallback', async () => {
    const solver = fakeSolver(solverResponse(bruteForcePy));
    const result = await synthesizeAndVerify(question, meta, 2, {
      generatePuzzle: async () => structuredClone(buggyPuzzle),
      generateSolver: solver.generate,
    });
    expect(result.ok).toBe(false);
    expect(result.error).toContain('Independent check failed t4');
    expect(result.error).toContain('Independent check failed t5');
  });
});

const stored = (slug: string) => JSON.parse(readFileSync(`data/puzzles/${slug}.json`, 'utf8'));

/** A puzzle whose solutions return their input, for rules about how answers are compared. */
function echoPuzzle(values: unknown[], compareMode: string) {
  const javascript = 'function echo(value) { return value; }';
  return {
    ...correctPuzzle,
    functionName: 'echo',
    pythonFunctionName: 'echo',
    compareMode,
    referenceSolution: { javascript, typescript: javascript, python: 'def echo(value):\n    return value' },
    tests: correctPuzzle.tests.map((tc, i) => ({ ...tc, input: [values[i]], expected: values[i] })),
  };
}

it('reports a solution that does not even load', () => {
  const referenceSolution = { ...correctPuzzle.referenceSolution, javascript: 'throw "boom";' };
  expect(validateAndVerifyPuzzle({ ...correctPuzzle, referenceSolution })).toEqual(['JavaScript execution failed: boom']);
});

describe('Daily sync: tests that all expect the same value', () => {
  it('rejects them even though every solution passes', () => {
    // The first tests of this puzzle. All five addresses are invalid, so always returning "Neither" won.
    const invalid = ['256.256.256.256', '192.168.01.1', '2001:0db8:85a3:0:0:8A2E:0370:7334:extra', '1e1.4.5.5', '2001:0db8:85a3::8A2E:037j:7334'];
    const puzzle = stored('validate-ip-address');
    const tests = puzzle.tests.map((tc: object, i: number) => ({ ...tc, input: [invalid[i]], expected: 'Neither' }));
    expect(validateAndVerifyPuzzle({ ...puzzle, tests })).toEqual([
      expect.stringContaining('Every test expects "Neither"'),
    ]);
    expect(validateAndVerifyPuzzle(puzzle)).toEqual([]);
  });

  it.each([
    ['unordered', [1, 2], [2, 1]],
    ['unordered2d', [[1, 2], [3]], [[3], [2, 1]]],
    ['float', 0.3, 0.1 + 0.2],
  ])('in %s mode, rejects answers that only look different', (compareMode, a, b) => {
    const values = [a, b, a, b, a];
    expect(validateAndVerifyPuzzle(echoPuzzle(values, 'exact'))).toEqual([]);
    expect(validateAndVerifyPuzzle(echoPuzzle(values, compareMode))).toEqual([
      expect.stringContaining('Every test expects'),
    ]);
  });

  it('states the rule in the prompt, and what was wrong in the next one', async () => {
    const tests = correctPuzzle.tests.map((tc) => ({ ...tc, input: [[1, 2, 3, 4]], expected: 4 }));
    const generatePuzzle = vi.fn()
      .mockResolvedValueOnce({ ...correctPuzzle, tests })
      .mockResolvedValueOnce(structuredClone(correctPuzzle));
    const result = await synthesizeAndVerify(question, meta, 2, {
      generatePuzzle,
      generateSolver: async () => solverResponse(bruteForcePy),
    });
    expect(result.ok).toBe(true);
    const [[first], [second]] = generatePuzzle.mock.calls;
    expect(first).toContain('The 5 `expected` values MUST NOT all be the same');
    expect(first).not.toContain('Every test expects');
    expect(second).toContain('Every test expects 4');
  });
});

describe('Daily sync: extra inputs', () => {
  // The 16 December puzzle. As first published, its solutions never tried replacing the number
  // just before a run, so they returned 3 instead of 4 for [5, 1, 2, 3].
  const puzzle = stored('longest-non-decreasing-subarray-after-replacing-at-most-one-element');
  const { referenceSolution: correct } = puzzle;
  const jsStep = '    if (i < n - 1) best = Math.max(best, right[i + 1] + 1);\n';
  const pyStep = '        if i < n - 1:\n            best = max(best, right[i + 1] + 1)\n';
  const faulty = {
    javascript: correct.javascript.replace(jsStep, ''),
    typescript: correct.typescript.replace(jsStep, ''),
    python: correct.python.replace(pyStep, ''),
  };
  const puzzleMeta = { ...meta, name: puzzle.functionName };
  const solver = {
    python: `def longest_subarray(nums):
    best = 0
    for start in range(len(nums)):
        for end in range(start, len(nums)):
            for replaced in range(start, end + 1):
                rest = nums[start:replaced] + nums[replaced + 1:end + 1]
                if rest == sorted(rest):
                    best = max(best, end - start + 1)
    return best

def meets_constraints(nums):
    return len(nums) >= 1`,
    inputs: [[5, 1, 2, 3], [1], [2, 1], [1, 1], [3, 2, 1], [1, 2, 3], [1, 3, 2], [2, 9, 3, 4], [0, -1, 0]].map((nums) => ({ nums })),
  };
  // What Gemini really made up for this puzzle. The faulty solutions get every one of them right.
  const tidyInputs = [
    [1, 2, 3, 1, 2], [2, 2, 2, 2, 2], [5, 4, 3, 2, 1], [1, 3, 2, 4, 5], [1, 2, 3, 0, 5, 6, 7, 2, 3, 4], [1], [1, 2], [2, 1],
    [1, 2, 3], [3, 2, 1], [1, 3, 2], [-1, -2, -3], [0, 0, 0], [10, 1, 10], [1, 5, 2, 5, 3], [5, 1, 5], [1, 2, 1, 2, 1],
    [4, 2, 30, 40], [10, 9, 8, 7], [1, 1, 2, 2, 3, 3], [2, 1, 2, 1, 2], [1, 10, 2, 9, 3], [7], [1, 2, 1, 2],
  ].map((nums) => ({ nums }));
  const check = (referenceSolution: object, response: object = solver, options = {}) =>
    crossCheckWithIndependentSolver({ ...puzzle, referenceSolution }, question, puzzleMeta, async () => response, {
      maxSolverAttempts: 1,
      ...options,
    });

  it('catches the faulty 16 December solutions, which pass all five tests', async () => {
    expect(validateAndVerifyPuzzle({ ...puzzle, referenceSolution: faulty })).toEqual([]);
    const result = await check(faulty);
    expect(result.ok).toBe(false);
    expect(result.errors).toEqual([expect.stringMatching(/on \d+ of \d+ extra inputs/)]);
    expect(result.errors[0]).toContain(
      'nums = [5,1,2,3]: the solver gave 4, JavaScript gave 3, TypeScript gave 3, Python gave 3',
    );
    expect(await check(correct)).toEqual({ ok: true, errors: [] });
  });

  it('catches them with small changes to the inputs, even when every input misses the fault', async () => {
    const { ok, errors } = await check(faulty, { ...solver, inputs: tidyInputs });
    expect(ok).toBe(false);
    for (const { nums } of tidyInputs) expect(errors[0]).not.toContain(`nums = ${JSON.stringify(nums)}:`);
    expect(await check(correct, { ...solver, inputs: tidyInputs })).toEqual({ ok: true, errors: [] });
  });

  it.each([
    ['javascript', 'JavaScript gave 3, TypeScript gave 4, Python gave 4'],
    ['typescript', 'JavaScript gave 4, TypeScript gave 3, Python gave 4'],
    ['python', 'JavaScript gave 4, TypeScript gave 4, Python gave 3'],
  ] as const)('rejects the puzzle when only the %s solution is wrong', async (lang, answers) => {
    const { ok, errors } = await check({ ...correct, [lang]: faulty[lang] });
    expect(ok).toBe(false);
    expect(errors[0]).toContain(answers);
  });

  it.each([
    ['crashes', 'nums[1]', 'IndexError'],
    ['exits', 'n > 1 or exit()', 'SystemExit'],
  ])('rejects a solution that %s on an extra input', async (_, line, error) => {
    const python = correct.python.replace('    n = len(nums)\n', `    n = len(nums)\n    ${line}\n`);
    const { ok, errors } = await check({ ...correct, python });
    expect(ok).toBe(false);
    expect(errors[0]).toContain(`nums = [1]: the solver gave 1, JavaScript gave 1, TypeScript gave 1, Python gave ${error}`);
  });

  it.each([
    ['unordered', 'value[::-1]', (n: number) => [n, n + 1]],
    ['unordered2d', '[row[::-1] for row in value[::-1]]', (n: number) => [[n, n + 1], [n + 2]]],
    ['float', 'value + 1e-9', (n: number) => n / 10],
  ])('compares answers the way the game does in %s mode', async (compareMode, answer, value) => {
    const tests = [0, 1, 2, 3, 4].map(value);
    const response = {
      python: `def echo(value):
    return value if value in ${JSON.stringify(tests)} else ${answer}

def meets_constraints(value):
    return True`,
      inputs: Array.from({ length: 8 }, (_, n) => ({ nums: value(n + 5) })),
    };
    const compare = (mode: string) =>
      crossCheckWithIndependentSolver(echoPuzzle(tests, mode), question, meta, async () => response);
    expect(await compare(compareMode)).toEqual({ ok: true, errors: [] });
    expect((await compare('exact')).errors).toEqual([expect.stringContaining('extra inputs')]);
  });

  it('leaves out inputs that break the constraints', async () => {
    // The faulty solutions are right for sorted numbers, so only a broken rule could fail them.
    const python = solver.python.replace('len(nums) >= 1', 'nums == sorted(nums)');
    const sorted = [[1], [1, 1], [1, 2], [0, 5], [1, 2, 3], [2, 2, 9], [-1, 0, 0], [-3, 1, 4, 4]].map((nums) => ({ nums }));
    expect(await check(faulty, { python, inputs: [...solver.inputs, ...sorted] })).toEqual({ ok: true, errors: [] });
  });

  /**
   * Responds as the solver, and then as a referee who judges every disputed input. The faulty
   * solutions always return too small a number, so the larger of the two answers is the right one.
   */
  function withReferee(judge: (right: string, wrong: string, number: number) => object) {
    const prompts: string[] = [];
    const generate = async (prompt: string) => {
      if (prompts.push(prompt) === 1) return solver;
      const disputes = [...prompt.matchAll(/^(\d)\. nums = .*\n {3}A: (\d+)\n {3}B: (\d+)$/gm)];
      expect(disputes).toHaveLength(8);
      return {
        verdicts: disputes.map(([, number, a, b]) => {
          const [right, wrong] = Number(a) > Number(b) ? ['A', 'B'] : ['B', 'A'];
          return { number: Number(number), ...judge(right, wrong, Number(number)) };
        }),
      };
    };
    const verify = (referenceSolution: object = faulty) =>
      crossCheckWithIndependentSolver({ ...puzzle, referenceSolution }, question, puzzleMeta, generate);
    return { prompts, verify };
  }

  it('has a referee judge the inputs on which they disagree, without telling who gave which answer', async () => {
    const { prompts, verify } = withReferee((right) => ({ allowed: true, correct: [right] }));
    const { ok, errors } = await verify();
    expect(ok).toBe(false);
    expect(errors[0].match(/^- nums = /gm)).toHaveLength(8);
    expect(prompts).toHaveLength(2);
    expect(prompts[1]).toContain(question.title);
    expect(prompts[1]).toContain('\n1. nums = [5,1,2,3]\n   A: 4\n   B: 3\n2. nums = ');
    const answers = [...prompts[1].matchAll(/A: (\d+)\n {3}B: (\d+)/g)];
    expect(answers.map(([, a, b]) => Number(a) > Number(b))).toEqual([true, false, true, false, true, false, true, false]);
    // Half of them are the first and smallest ones, and the others are spread over the rest.
    expect(prompts[1]).toMatch(/^4\. nums = \[(-?\d+,){2}-?\d+\]$/m);
    expect(prompts[1]).toMatch(/^8\. nums = \[(-?\d+,){3}/m);
    expect(prompts[1]).not.toMatch(/JavaScript|TypeScript|Python|solver/);
  });

  it.each([
    ['the inputs break a rule', (right: string) => ({ allowed: false, correct: [right] })],
    ['the solver is wrong', (_: string, wrong: string) => ({ allowed: true, correct: [wrong] })],
    ['both answers are right', (...letters: unknown[]) => ({ allowed: true, correct: letters.slice(0, 2) })],
  ])('accepts the puzzle when the referee says that %s', async (_, judge) => {
    expect(await withReferee(judge).verify()).toEqual({ ok: true, errors: [] });
  });

  it('rejects the puzzle for a single mistake, and only reports that one', async () => {
    const { verify } = withReferee((right, _, number) => ({ allowed: number === 1, correct: [right] }));
    const { ok, errors } = await verify();
    expect(ok).toBe(false);
    expect(errors[0].match(/^- .*$/gm)).toEqual([
      '- nums = [5,1,2,3]: the solver gave 4, JavaScript gave 3, TypeScript gave 3, Python gave 3',
    ]);
  });

  it.each(['javascript', 'typescript', 'python'] as const)('rejects a mistake that only the %s solution makes', async (lang) => {
    const { verify } = withReferee((right) => ({ allowed: true, correct: [right] }));
    expect((await verify({ ...correct, [lang]: faulty[lang] })).ok).toBe(false);
  });

  it.each([
    ['accepts none of the answers', () => ({ allowed: true, correct: [] })],
    ['leaves out what is correct', () => ({ allowed: true })],
    ['skips an input', (_: string, wrong: string, number: number) => ({ number: number % 8, correct: [wrong] })],
  ])('rejects the puzzle when the referee %s', async (_, judge) => {
    expect((await withReferee(judge).verify()).ok).toBe(false);
  });

  it('also understands a referee who leaves out the object around the verdicts', async () => {
    const verdicts = Array.from({ length: 8 }, (_, i) => ({ number: i + 1, allowed: false, correct: [] }));
    const generate = vi.fn().mockResolvedValueOnce(solver).mockResolvedValueOnce(verdicts);
    const result = await crossCheckWithIndependentSolver(
      { ...puzzle, referenceSolution: faulty }, question, puzzleMeta, generate,
    );
    expect(result).toEqual({ ok: true, errors: [] });
  });

  it('rejects the puzzle when the referee gives no verdicts at all', async () => {
    for (const response of [{}, null, { verdicts: 'none' }, new SyntaxError('bad JSON')]) {
      const generate = vi.fn().mockResolvedValueOnce(solver);
      if (response instanceof Error) generate.mockRejectedValueOnce(response);
      else generate.mockResolvedValueOnce(response);
      const result = await crossCheckWithIndependentSolver(
        { ...puzzle, referenceSolution: faulty }, question, puzzleMeta, generate,
      );
      expect(result.ok).toBe(false);
      expect(generate).toHaveBeenCalledTimes(2);
    }
  });

  it('neither asks a referee about enormous answers nor repeats them in full', async () => {
    const tests = [0, 1, 2, 3, 4];
    const generate = vi.fn().mockResolvedValue({
      python: `def echo(value):\n    return value if value in ${JSON.stringify(tests)} else 'x' * 99999\n\ndef meets_constraints(value):\n    return True`,
      inputs: Array.from({ length: 8 }, (_, n) => ({ nums: n + 5 })),
    });
    const { ok, errors } = await crossCheckWithIndependentSolver(echoPuzzle(tests, 'exact'), question, meta, generate);
    expect(ok).toBe(false);
    expect(errors[0].length).toBeLessThan(20_000);
    expect(generate).toHaveBeenCalledTimes(1);
  });

  it('copes with a rule check that changes its arguments', async () => {
    const python = solver.python.replace('len(nums) >= 1', 'nums.sort() is None');
    expect(await check(correct, { ...solver, python })).toEqual({ ok: true, errors: [] });
  });

  it('uses the answers that a slow solver had ready when its time was up', async () => {
    // Only variations can have seven numbers.
    const python = solver.python.replace('    best = 0\n', '    while len(nums) == 7: pass\n    best = 0\n');
    const slow = { python, inputs: tidyInputs };
    const options = { variationsTimeoutMs: 1000 };
    expect(await check(correct, slow, options)).toEqual({ ok: true, errors: [] });
    expect((await check(faulty, slow, options)).ok).toBe(false);
  });

  it.each([
    ['javascript', 'JavaScript gave Script execution timed out after 1000ms, TypeScript gave 4, Python gave 4'],
    ['python', 'JavaScript gave 4, TypeScript gave 4, Python gave timed out after 1s'],
  ] as const)('blames a hanging %s solution for the first input only, and gives up', async (lang, answers) => {
    const hang = {
      javascript: 'function longestSubarray(nums) { while (nums.length > 1); return 1; }',
      python: 'def longest_subarray(nums):\n    while len(nums) > 1: pass\n    return 1',
    };
    const { errors } = await check({ ...correct, [lang]: hang[lang] }, solver, { solutionsTimeoutMs: 1000 });
    expect(errors).toEqual([expect.stringMatching(/on 1 of \d+ extra inputs/)]);
    expect(errors[0]).toContain(`nums = [5,1,2,3]: the solver gave 4, ${answers}`);
  });

  it('asks again when inputs are missing or repeated, and never skips the check', async () => {
    const recovers = fakeSolver(
      { python: solver.python },
      { ...solver, inputs: Array(20).fill({ nums: [1, 2] }) },
      solver,
    );
    const recovered = await crossCheckWithIndependentSolver(puzzle, question, puzzleMeta, recovers.generate, {
      maxSolverAttempts: 3,
    });
    expect(recovered.ok).toBe(true);
    expect(recovers.prompts[1]).toContain('did not contain an "inputs" array');
    expect(recovers.prompts[2]).toContain('Only 1 of the 20 "inputs"');

    const unverified = await check(correct, { ...solver, inputs: solver.inputs.map(({ nums }) => [nums]) });
    expect(unverified.ok).toBe(false);
    expect(unverified.errors[0]).toContain('could not run');
    expect(unverified.errors[0]).toContain('Only 0 of the 9 "inputs" are different objects that name every parameter');
  });

  it('asks for them in the right shape, with the constraints that end a long statement', () => {
    const content = `<p>${'An example. '.repeat(500)}</p><p>Constraints:</p><li>1 &lt;= k &lt;= nums.length &lt;= 2 * 10<sup>5</sup></li>`;
    const params = [...meta.params, { name: 'k', type: 'integer' }];
    const prompt = buildIndependentSolverPrompt({ ...question, content }, { ...meta, params }, correctPuzzle.tests);
    expect(prompt).toContain('"inputs": [{ "nums": <integer[]>, "k": <integer> }, ...]');
    expect(prompt).toContain('"inputs" holds 20 more');
    expect(prompt).toContain('def meets_constraints(...)');
    // In Python, 10^5 would mean 15.
    expect(prompt).toContain('1 <= k <= nums.length <= 2 * 100000');
  });

  it('sends the input that failed back with the next attempt', async () => {
    const generatePuzzle = vi.fn()
      .mockResolvedValueOnce({ ...puzzle, referenceSolution: faulty })
      .mockResolvedValueOnce(structuredClone(puzzle));
    const result = await synthesizeAndVerify(question, puzzleMeta, 2, { generatePuzzle, generateSolver: async () => solver });
    expect(result.ok).toBe(true);
    expect(generatePuzzle.mock.calls[1][0]).toContain('nums = [5,1,2,3]: the solver gave 4, JavaScript gave 3');
  });
});

describe('Daily sync Gemini requests', () => {
  const fetchMock = vi.fn();
  const success = (value: unknown) =>
    Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(value) }] } }] });

  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubEnv('GEMINI_API_KEY', 'test');
    vi.stubGlobal('fetch', fetchMock.mockReset());
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
  });

  it('retries the same puzzle and verifier prompts within one verification attempt', async () => {
    fetchMock
      .mockResolvedValueOnce(new Response('busy', { status: 503 }))
      .mockResolvedValueOnce(success(correctPuzzle))
      .mockResolvedValueOnce(new Response('busy', { status: 503 }))
      .mockResolvedValueOnce(success(solverResponse(bruteForcePy)));
    const result = synthesizeAndVerify(question, meta, 1);
    await vi.advanceTimersByTimeAsync(4999);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5001);
    await expect(result).resolves.toMatchObject({ ok: true });
    const bodies = fetchMock.mock.calls.map(([, options]) => options.body);
    expect(bodies).toEqual([bodies[0], bodies[0], bodies[2], bodies[2]]);
    expect(bodies[0]).not.toEqual(bodies[2]);
  });

  it.each(['solver', 'referee'])('stops after three retries even when it needs the %s', async (role) => {
    const known = JSON.stringify(correctPuzzle.tests.map((tc) => tc.input[0]));
    const wrongElsewhere = `${bruteForcePy}\nsolve = longest_arithmetic\ndef longest_arithmetic(nums):\n    return solve(nums) if nums in ${known} else 0`;
    fetchMock.mockResolvedValueOnce(success(correctPuzzle));
    if (role === 'referee') fetchMock.mockResolvedValueOnce(success(solverResponse(wrongElsewhere)));
    fetchMock.mockImplementation(() => Promise.resolve(new Response('busy', { status: 503 })));
    const failure = expect(synthesizeAndVerify(question, meta)).rejects.toThrow('HTTP 503: busy');
    await vi.runAllTimersAsync();
    await failure;
    expect(fetchMock).toHaveBeenCalledTimes(role === 'referee' ? 6 : 5);
  });

  it('outlasts the limit on requests per minute', async () => {
    const start = Date.now();
    fetchMock.mockImplementation(async () =>
      Date.now() - start < 60_000 ? new Response('quota', { status: 429 }) : success(correctPuzzle));
    const result = synthesizeAndVerify(question, meta, 1, { generateSolver: async () => solverResponse(bruteForcePy) });
    await vi.runAllTimersAsync();
    await expect(result).resolves.toMatchObject({ ok: true });
  });

  it('fails immediately on invalid credentials', async () => {
    fetchMock.mockResolvedValueOnce(new Response('denied', { status: 403 }));
    await expect(synthesizeAndVerify(question, meta)).rejects.toThrow('HTTP 403: denied');
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

it('regenerates malformed JSON before verifying the puzzle', async () => {
  const generatePuzzle = vi.fn().mockRejectedValueOnce(new SyntaxError('bad JSON')).mockResolvedValue(correctPuzzle);
  const result = await synthesizeAndVerify(question, meta, 2, {
    generatePuzzle,
    generateSolver: async () => solverResponse(bruteForcePy),
  });
  expect(result.ok).toBe(true);
  expect(generatePuzzle).toHaveBeenCalledTimes(2);
});

describe('Daily sync: six languages and the explanation', () => {
  const complete = JSON.parse(readFileSync('data/puzzles/number-of-islands.json', 'utf8'));
  const { explanation, referenceSolution: { javascript, typescript, python, c, cpp, java }, ...rest } = complete;
  const draft = { ...rest, referenceSolution: { javascript, typescript, python } };
  const answer = { c, cpp, java, workings: 'Each cell is visited a few times.', explanation };
  const play = vi.fn();
  const generateRest = vi.fn();

  beforeEach(() => {
    play.mockReset().mockResolvedValue([]);
    generateRest.mockReset().mockResolvedValue(answer);
  });

  it('plays a complete puzzle without writing anything new', async () => {
    await expect(finishPuzzle(complete, play, { generateRest })).resolves.toBe(complete);
    expect(play).toHaveBeenCalledExactlyOnceWith(complete);
    expect(generateRest).not.toHaveBeenCalled();
  });

  it('adds the missing languages and explanation from the verified solution and exact signatures', async () => {
    play.mockResolvedValueOnce(['C has no solution']);
    await expect(finishPuzzle(draft, play, { generateRest })).resolves.toEqual(complete);
    expect(play).toHaveBeenLastCalledWith(complete);
    const [prompt] = generateRest.mock.calls[0];
    expect(prompt).toContain(python);
    // This test is displayed as "5x5 checkerboard-like pattern", which says too little to write code from.
    expect(prompt).toContain(`t5: ${JSON.stringify(draft.tests[4].input[0])}`);
    expect(prompt).toContain('int numIslands(char*** grid, int gridSize, int* gridColSize)');
    expect(prompt).toContain('int numIslands(vector<vector<string>>& grid)');
    expect(prompt).toContain('public int numIslands(String[][] grid)');
    expect(prompt).not.toContain('YOUR PREVIOUS ANSWER');
  });

  it('returns a failed answer with its errors so it can be corrected', async () => {
    const broken = { ...answer, java: 'class Solution {}', explanation: { ...explanation, time: { order: 'linear', reason: 'One pass.' } } };
    generateRest.mockResolvedValueOnce(broken);
    play.mockResolvedValueOnce(['C has no solution']).mockResolvedValueOnce(['Java did not run: cannot find symbol']);
    await expect(finishPuzzle(draft, play, { generateRest })).resolves.toEqual(complete);
    const [prompt] = generateRest.mock.calls[1];
    expect(prompt).toContain('YOUR PREVIOUS ANSWER');
    expect(prompt).toContain('class Solution {}');
    expect(prompt).toContain('Java did not run: cannot find symbol');
    expect(prompt).toContain('explanation.time.order must look like O(n)');
  });

  it('tries again after malformed JSON', async () => {
    generateRest.mockRejectedValueOnce(new SyntaxError('bad JSON'));
    await expect(finishPuzzle(draft, play, { generateRest })).resolves.toEqual(complete);
    expect(generateRest).toHaveBeenCalledTimes(2);
  });

  it('rejects a puzzle that never passes in every language', async () => {
    play.mockResolvedValue(['C++ failed t2']);
    await expect(finishPuzzle(draft, play, { generateRest })).rejects.toThrow('C++ failed t2');
    expect(generateRest).toHaveBeenCalledTimes(3);
  });

  it('rejects inputs that a language cannot hold before opening the game', async () => {
    const cube = { ...draft, tests: draft.tests.map((tc: { input: unknown[] }) => ({ ...tc, input: [[tc.input[0]]] })) };
    cube.referenceSolution = {
      ...draft.referenceSolution,
      javascript: `${javascript}\nconst flat = numIslands; numIslands = (cube) => flat(cube[0]);`,
      typescript: `${typescript}\nconst flat: any = numIslands; (numIslands as any) = (cube: any) => flat(cube[0]);`,
      python: `${python}\nflat = num_islands\nnum_islands = lambda cube: flat(cube[0])`,
    };
    await expect(finishPuzzle(cube, play, { generateRest })).rejects.toThrow('C supports up to two array dimensions');
    expect(play).not.toHaveBeenCalled();
    expect(generateRest).not.toHaveBeenCalled();
  });
});
