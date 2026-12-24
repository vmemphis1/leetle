import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { GameUnavailableError } from '../../scripts/play-puzzle.mjs';
import { openBank, targets } from '../../scripts/puzzle-bank.mjs';
import { finishPuzzle, replenish, syncDaily } from '../../scripts/fetch-daily-leetcode.mjs';

const read = (file: string) => JSON.parse(readFileSync(file, 'utf8'));

// Stands in for the real game, which `npm run verify:puzzles` covers.
const play = vi.fn();
beforeEach(() => void play.mockReset().mockResolvedValue([]));

it('keeps the reserve verified, unique, within quota and separate from history', async () => {
  const queue = read('data/reserve.json');
  const bank = openBank(process.cwd(), (puzzle: unknown) => finishPuzzle(puzzle, play));
  const stock = await bank.inventory();
  expect(stock.map(p => p.slug)).toEqual(queue);
  for (const [difficulty, count] of Object.entries(targets)) {
    expect(stock.filter(p => p.difficulty === difficulty).length).toBeLessThanOrEqual(count);
  }
  for (const slug of Object.values(read('data/history.json'))) {
    expect(bank.excluded.has(slug)).toBe(true);
  }
});

describe('daily puzzle bank', () => {
  let root: string;
  const date = '2026-12-19';
  const request = vi.fn();
  const bank = () => openBank(root, (candidate: unknown) => finishPuzzle(candidate, play));
  const save = (path: string, data: unknown) => writeFileSync(join(root, path), JSON.stringify(data));
  const load = (path: string) => read(join(root, path));
  const puzzle = read('data/puzzles/contains-duplicate.json');
  const question = {
    titleSlug: puzzle.slug, title: puzzle.title, difficulty: puzzle.difficulty,
    questionFrontendId: '217', content: puzzle.description, topicTags: [], codeSnippets: [],
    metaData: JSON.stringify({ name: 'containsDuplicate', params: [{ name: 'nums', type: 'integer[]' }], return: { type: 'boolean' } }),
  };
  const other = { ...question, titleSlug: 'other' };
  const daily = (today = question) => Response.json({ data: { activeDailyCodingChallengeQuestion: { date, question: today } } });
  const gemini = (value: unknown) => Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(value) }] } }] });
  // A new puzzle takes three answers: the first draft, a brute-force solver, then everything else.
  const { explanation, referenceSolution: { javascript, typescript, python, ...compiled }, ...rest } = puzzle;
  const draft = { ...rest, referenceSolution: { javascript, typescript, python } };
  const solver = {
    rules: [{ rule: 'There is at least one number', check: 'def check(nums): return len(nums) > 0' }],
    python: 'def contains_duplicate(nums): return any(nums.count(x)>1 for x in nums)',
    inputs: [[1], [1, 1], [1, 2], [2, 1, 2], [0, -1], [-1, -1], [3, 4, 5], [5, 4, 4]].map(nums => ({ nums })),
  };
  const finishing = { ...compiled, explanation };

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'leetle-test-'));
    mkdirSync(join(root, 'data/puzzles'), { recursive: true });
    mkdirSync(join(root, 'public'));
    save('public/daily-puzzles.json', { byDate: {} });
    save('data/history.json', {});
    save('data/reserve.json', [puzzle.slug]);
    save('data/puzzles/contains-duplicate.json', puzzle);
    vi.stubGlobal('fetch', request.mockReset());
    vi.stubEnv('GEMINI_API_KEY', 'test');
    vi.stubEnv('GITHUB_STEP_SUMMARY', '');
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.unstubAllEnvs();
    rmSync(root, { recursive: true });
  });

  it('publishes once offline, then reuses the cached official puzzle without Gemini', async () => {
    request.mockRejectedValueOnce(new Error('offline')).mockResolvedValueOnce(daily());
    await syncDaily(bank(), {}, date);
    await syncDaily(bank(), {}, date);
    expect(request).toHaveBeenCalledTimes(1);
    expect(load('data/reserve.json')).toEqual([]);
    expect(load('data/history.json')).toEqual({ [date]: puzzle.slug });
    await syncDaily(bank(), { date: '2026-12-20' });
    expect(request).toHaveBeenCalledTimes(2);
    expect(load('public/daily-puzzles.json').byDate['2026-12-20']).toEqual(puzzle);
  });

  it('never substitutes a reserve puzzle for an explicit slug', async () => {
    request.mockRejectedValue(new Error('offline'));
    await expect(syncDaily(bank(), { slug: 'missing' }, date)).rejects.toThrow('offline');
    expect(load('data/reserve.json')).toEqual([puzzle.slug]);
  });

  it('skips invalid cached solutions and uses the reserve after malformed responses', async () => {
    save('data/puzzles/contains-duplicate.json', { ...puzzle, tests: [] });
    save('data/puzzles/jump-game.json', read('data/puzzles/jump-game.json'));
    save('data/reserve.json', [puzzle.slug, 'jump-game']);
    request.mockResolvedValueOnce(daily()).mockImplementation(async () =>
      Response.json({ candidates: [{ content: { parts: [{ text: '{' }] } }] }));
    await syncDaily(bank(), {}, date);
    expect(request).toHaveBeenCalledTimes(3);
    expect(load('data/history.json')[date]).toBe('jump-game');
  });

  it('retains history and cache beyond the 60-day public window', async () => {
    const store = bank();
    const verified = await store.cached(puzzle.slug);
    for (let i = 1; i <= 61; i++) store.publish(new Date(Date.UTC(2027, 0, i)).toISOString().slice(0, 10), verified);
    expect(Object.keys(load('public/daily-puzzles.json').byDate)).toHaveLength(60);
    expect(bank().hasDate('2027-01-01')).toBe(true);
    expect(await bank().cached(puzzle.slug)).toEqual(puzzle);
  });

  it('saves verified refills even if a later page fails, without publishing', async () => {
    request.mockResolvedValueOnce(Response.json({ data: { problemsetQuestionList: { questions: [other] } } }))
      .mockResolvedValueOnce(Response.json({ data: { question: other } }))
      .mockResolvedValueOnce(gemini(draft))
      .mockResolvedValueOnce(gemini(solver))
      .mockResolvedValueOnce(gemini(finishing))
      .mockRejectedValue(new Error('offline'));
    await expect(replenish(bank(), date)).rejects.toThrow('offline');
    expect(load('data/reserve.json')).toEqual([puzzle.slug, 'other']);
    expect(load('data/puzzles/other.json')).toEqual({ ...puzzle, id: 'other', slug: 'other' });
    expect(load('public/daily-puzzles.json').byDate).toEqual({});
  });

  it('refuses to publish or stock a puzzle that was not verified in this run', async () => {
    const store = bank();
    expect(() => store.publish(date, puzzle)).toThrow('has not been verified');
    expect(() => store.stock([puzzle])).toThrow('has not been verified');
    await store.cached(puzzle.slug);
    expect(() => store.publish(date, structuredClone(puzzle))).toThrow('has not been verified');
    expect(load('public/daily-puzzles.json').byDate).toEqual({});
  });

  it('turns to the reserve when the official daily fails in one of the six languages', async () => {
    play.mockImplementation(async ({ slug }) => slug === 'other' ? ['Java failed t1'] : []);
    request.mockResolvedValueOnce(daily(other))
      .mockResolvedValueOnce(gemini(draft))
      .mockResolvedValueOnce(gemini(solver))
      .mockImplementation(async () => gemini(finishing));
    await syncDaily(bank(), {}, date);
    expect(load('data/history.json')).toEqual({ [date]: puzzle.slug });
    expect(load('public/daily-puzzles.json').byDate[date]).toEqual(puzzle);
  });

  it.each([
    ['the official daily', daily],
    ['a reserve puzzle', () => Promise.reject(new Error('offline'))],
  ])('publishes nothing and keeps the reserve when the game breaks while checking %s', async (_, response) => {
    request.mockImplementationOnce(async () => response());
    play.mockRejectedValue(new GameUnavailableError('no browser'));
    await expect(syncDaily(bank(), {}, date)).rejects.toThrow('no browser');
    await expect(replenish(bank(), date)).rejects.toThrow('no browser');
    expect(load('data/reserve.json')).toEqual([puzzle.slug]);
    expect(load('data/history.json')).toEqual({});
    expect(load('public/daily-puzzles.json').byDate).toEqual({});
  });

  it('uses the reserve when the game recovers after a failed check', async () => {
    request.mockResolvedValueOnce(daily());
    play.mockRejectedValueOnce(new GameUnavailableError('download failed'));
    await syncDaily(bank(), {}, date);
    expect(load('data/history.json')).toEqual({ [date]: puzzle.slug });
  });

  it('does not look for live alternatives while the game is broken', async () => {
    save('data/reserve.json', []);
    request.mockResolvedValueOnce(daily()).mockRejectedValue(new Error('kept going'));
    play.mockRejectedValue(new GameUnavailableError('no browser'));
    await expect(syncDaily(bank(), {}, date)).rejects.toThrow('no browser');
  });

  it('stops a refill as soon as the game breaks', async () => {
    play.mockImplementation(async ({ slug }) => {
      if (slug === 'other') throw new GameUnavailableError('no browser');
      return [];
    });
    request.mockResolvedValueOnce(Response.json({ data: { problemsetQuestionList: { questions: [other] } } }))
      .mockResolvedValueOnce(Response.json({ data: { question: other } }))
      .mockResolvedValueOnce(gemini(draft))
      .mockResolvedValueOnce(gemini(solver))
      .mockRejectedValue(new Error('kept going'));
    await expect(replenish(bank(), date)).rejects.toThrow('no browser');
    expect(load('data/reserve.json')).toEqual([puzzle.slug]);
  });

  it('completes older stored puzzles and saves the result', async () => {
    save('data/puzzles/contains-duplicate.json', draft);
    request.mockResolvedValueOnce(gemini(finishing)).mockRejectedValue(new Error('offline'));
    await expect(replenish(bank(), date)).rejects.toThrow('offline');
    expect(load('data/puzzles/contains-duplicate.json')).toEqual(puzzle);
    expect(load('data/reserve.json')).toEqual([puzzle.slug]);
  });
});
