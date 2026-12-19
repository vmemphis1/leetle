import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { openBank, targets } from '../../scripts/puzzle-bank.mjs';
import { replenish, syncDaily, validateAndVerifyPuzzle } from '../../scripts/fetch-daily-leetcode.mjs';

const read = (file: string) => JSON.parse(readFileSync(file, 'utf8'));

it('keeps the reserve verified, unique, within quota and separate from history', () => {
  const queue = read('data/reserve.json');
  const bank = openBank(process.cwd(), validateAndVerifyPuzzle);
  const stock = bank.inventory();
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
  const bank = () => openBank(root, validateAndVerifyPuzzle);
  const save = (path: string, data: unknown) => writeFileSync(join(root, path), JSON.stringify(data));
  const load = (path: string) => read(join(root, path));
  const puzzle = read('data/puzzles/contains-duplicate.json');
  const question = {
    titleSlug: puzzle.slug, title: puzzle.title, difficulty: puzzle.difficulty,
    questionFrontendId: '217', content: puzzle.description, topicTags: [], codeSnippets: [],
    metaData: JSON.stringify({ name: 'containsDuplicate', params: [{ name: 'nums', type: 'integer[]' }], return: { type: 'boolean' } }),
  };
  const daily = () => Response.json({ data: { activeDailyCodingChallengeQuestion: { date, question } } });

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

  it('retains history and cache beyond the 60-day public window', () => {
    const store = bank();
    for (let i = 1; i <= 61; i++) store.publish(new Date(Date.UTC(2027, 0, i)).toISOString().slice(0, 10), puzzle);
    expect(Object.keys(load('public/daily-puzzles.json').byDate)).toHaveLength(60);
    expect(bank().hasDate('2027-01-01')).toBe(true);
    expect(bank().cached(puzzle.slug)).toEqual(puzzle);
  });

  it('saves verified refills even if a later page fails, without publishing', async () => {
    const candidate = { ...question, titleSlug: 'other' };
    const response = (value: unknown) => Response.json({ candidates: [{ content: { parts: [{ text: JSON.stringify(value) }] } }] });
    request.mockResolvedValueOnce(Response.json({ data: { problemsetQuestionList: { questions: [candidate] } } }))
      .mockResolvedValueOnce(Response.json({ data: { question: candidate } }))
      .mockResolvedValueOnce(response(puzzle))
      .mockResolvedValueOnce(response({ python: 'def contains_duplicate(nums): return any(nums.count(x)>1 for x in nums)' }))
      .mockRejectedValue(new Error('offline'));
    await expect(replenish(bank(), date)).rejects.toThrow('offline');
    expect(load('data/reserve.json')).toEqual([puzzle.slug, 'other']);
    expect(load('public/daily-puzzles.json').byDate).toEqual({});
  });
});
