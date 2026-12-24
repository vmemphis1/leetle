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

function fakeSolver(...responses: Array<{ python?: string }>) {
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
    const solver = fakeSolver({ python: bruteForcePy });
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
    const solver = fakeSolver({ python: bruteForcePy });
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
    const recovers = fakeSolver({ python: 'def longest_arithmetic(nums):\n    return nums[99]' }, { python: bruteForcePy });
    const recovered = await crossCheckWithIndependentSolver(correctPuzzle, question, meta, recovers.generate);
    expect(recovered.ok).toBe(true);
    expect(recovers.prompts).toHaveLength(2);
    expect(recovers.prompts[1]).toContain('IndexError');

    const neverRuns = fakeSolver({ python: 'def longest_arithmetic(nums):\n    pass' });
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
    const solver = fakeSolver({ python: bruteForcePy });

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
    const solver = fakeSolver({ python: bruteForcePy });
    const result = await synthesizeAndVerify(question, meta, 2, {
      generatePuzzle: async () => structuredClone(buggyPuzzle),
      generateSolver: solver.generate,
    });
    expect(result.ok).toBe(false);
    expect(result.error).toContain('Independent check failed t4');
    expect(result.error).toContain('Independent check failed t5');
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
      .mockResolvedValueOnce(success({ python: bruteForcePy }));
    const result = synthesizeAndVerify(question, meta, 1);
    await vi.advanceTimersByTimeAsync(4999);
    expect(fetchMock).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5001);
    await expect(result).resolves.toMatchObject({ ok: true });
    const bodies = fetchMock.mock.calls.map(([, options]) => options.body);
    expect(bodies).toEqual([bodies[0], bodies[0], bodies[2], bodies[2]]);
    expect(bodies[0]).not.toEqual(bodies[2]);
  });

  it('stops after three retries even during independent verification', async () => {
    fetchMock.mockResolvedValueOnce(success(correctPuzzle))
      .mockImplementation(() => Promise.resolve(new Response('busy', { status: 503 })));
    const failure = expect(synthesizeAndVerify(question, meta)).rejects.toThrow('HTTP 503: busy');
    await vi.runAllTimersAsync();
    await failure;
    expect(fetchMock).toHaveBeenCalledTimes(5);
  });

  it('outlasts the limit on requests per minute', async () => {
    const start = Date.now();
    fetchMock.mockImplementation(async () =>
      Date.now() - start < 60_000 ? new Response('quota', { status: 429 }) : success(correctPuzzle));
    const result = synthesizeAndVerify(question, meta, 1, { generateSolver: async () => ({ python: bruteForcePy }) });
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
    generateSolver: async () => ({ python: bruteForcePy }),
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
