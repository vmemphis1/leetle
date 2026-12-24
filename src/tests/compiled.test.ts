import { describe, expect, it } from 'vitest';
import { readFileSync, readdirSync } from 'node:fs';
import { PUZZLES } from '../data/puzzles';
import { buildProgram, parseOutput, starterFor } from '../engine/compiled';
import { LANGUAGES, type Puzzle } from '../types';
import { createInitialStats, applyCompletedGameToStats } from '../utils/gamification';
import { mergePlayerStats } from '../lib/cloudSync';

const bank = readdirSync('data/puzzles').filter(file => file.endsWith('.json'))
  .map(file => JSON.parse(readFileSync('data/puzzles/' + file, 'utf8')) as Puzzle);

describe('compiled language adapters', () => {
  it.each(['c', 'cpp', 'java'] as const)('generates %s starters and five calls for every puzzle', lang => {
    for (const puzzle of [...PUZZLES, ...bank]) {
      const code = starterFor(puzzle, lang);
      expect(code).toContain(puzzle.functionName + '(');
      const program = buildProgram(puzzle, lang, code);
      expect(program.split('__LEETLE_RESULT__')).toHaveLength(6);
      expect(program).not.toContain('undefined');
    }
  });

  it('uses C output sizes, C++ references and Java arrays', () => {
    const matrix = PUZZLES.find(p => p.id === 'merge-intervals')!;
    expect(starterFor(matrix, 'c')).toContain('int** mergeIntervals(int** intervals, int intervalsSize, int* intervalsColSize, int* returnSize, int** returnColumnSizes)');
    expect(starterFor(matrix, 'cpp')).toContain('vector<vector<int>> mergeIntervals(vector<vector<int>>& intervals)');
    expect(starterFor(matrix, 'java')).toContain('int[][] mergeIntervals(int[][] intervals)');
    expect(starterFor(PUZZLES.at(-1)!, 'java')).toContain('double findMedianSortedArrays');
  });

  it('supplies its own headers and std names when a player removes the starter lines', () => {
    const [puzzle] = PUZZLES;
    expect(buildProgram(puzzle, 'c', 'CODE')).toMatch(/^#include <stdbool\.h>[^]*#line 1\nCODE\n/);
    expect(buildProgram(puzzle, 'cpp', 'CODE')).toMatch(/^#include <vector>[^]*#line 1\nCODE\nusing namespace std;\nint main/);
    expect(buildProgram(puzzle, 'java', 'CODE')).toMatch(/^CODE\n/);
  });

  it('separates console logs and decodes nested strings without losing Unicode', () => {
    const puzzle = PUZZLES.find(p => p.id === 'group-anagrams')!;
    for (const lang of ['java', 'cpp', 'c'] as const) {
      const bytes = lang === 'java' ? [233] : [195, 169];
      const data = puzzle.tests.map(() => 'debug\n__LEETLE_RESULT__' + JSON.stringify([[bytes]]) + '\n').join('');
      const response = parseOutput(puzzle, lang, data, 10);
      expect(response.executions[0]).toMatchObject({ output: [['é']], logs: ['debug'] });
      expect(() => parseOutput(puzzle, lang, '', 0)).toThrow();
    }
  });

  it('keeps six languages across sync and awards Polyglot for any three', () => {
    const stats = createInitialStats();
    stats.languagesSolved = ['c', 'cpp'];
    const { nextStats, newBadges } = applyCompletedGameToStats(stats, PUZZLES[0], {
      mode: 'practice', status: 'won', language: 'java', puzzleId: PUZZLES[0].id, drafts: {},
      elapsedSeconds: 90, hintsUnlocked: 0, startedAt: 0,
      attempts: [{ attemptNumber: 1, language: 'java', results: [], totalMs: 1, timestamp: 1 }],
    });
    expect(newBadges).toContain('polyglot');
    const merged = mergePlayerStats(nextStats, { languagesSolved: ['javascript', 'typescript', 'python'] });
    expect(merged.languagesSolved.toSorted()).toEqual([...LANGUAGES].sort());
  });
});
