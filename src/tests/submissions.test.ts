import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { PUZZLES } from '../data/puzzles';
import type { PuzzleProgress } from '../types';
import { parseFirestoreProgressId, toFirestoreProgressId } from '../lib/cloudSync';
import { getDailyStorageId, loadPuzzleProgress, savePuzzleProgress } from '../utils/gamification';
import {
  hasUnsavedChanges,
  isReplayKey,
  loadLatestPractice,
  loadSubmissions,
  newReplayKey,
  restoreWinningLanguage,
  withSubmissionDraft,
} from '../utils/submissions';

const won: PuzzleProgress = {
  puzzleId: 'two-sum',
  mode: 'practice',
  status: 'won',
  language: 'python',
  drafts: { javascript: '// my answer\n', python: '# another draft' },
  attempts: [{ attemptNumber: 1, language: 'javascript', results: [], timestamp: 200, totalMs: 1 }],
  hintsUnlocked: 0,
  elapsedSeconds: 1,
  startedAt: 100,
  completedAt: 201,
};

describe('successful submissions', () => {
  beforeEach(() => {
    const storage = new Map<string, string>();
    vi.stubGlobal('localStorage', {
      get length() { return storage.size; },
      key: (i: number) => [...storage.keys()][i],
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('recovers existing wins in the submitted language after switching tabs', () => {
    savePuzzleProgress('practice', won.puzzleId, won);
    const saved = loadLatestPractice(won.puzzleId)!.progress;
    expect(restoreWinningLanguage(saved).language).toBe('javascript');
    expect(loadSubmissions(won.puzzleId)).toEqual([{
      mode: 'practice', attempts: 1, language: 'javascript', timestamp: 200, code: '// my answer\n',
    }]);
  });

  it('loads a saved answer without changing attempts, other drafts or the original win', () => {
    const active: PuzzleProgress = {
      ...won, status: 'playing', completedAt: undefined, drafts: { python: '# work in progress' },
    };
    const code = '// earlier answer\n';
    expect(withSubmissionDraft(active, 'javascript', code)).toEqual({
      ...active, language: 'javascript', drafts: { python: '# work in progress', javascript: code },
    });
    expect(active.drafts.javascript).toBeUndefined();
    expect(withSubmissionDraft(won, 'javascript', code)).toBe(won);
    expect(won.drafts.javascript).toBe('// my answer\n');
  });

  it('protects edited drafts across languages, including a cleared editor', () => {
    const puzzle = PUZZLES.find(p => p.id === won.puzzleId)!;
    savePuzzleProgress('practice', won.puzzleId, won);
    const saved = loadSubmissions(puzzle.id);
    const active: PuzzleProgress = {
      ...won, status: 'playing', completedAt: undefined,
      drafts: { javascript: '// my answer\n', python: puzzle.starterCode.python },
    };
    expect(hasUnsavedChanges(puzzle, active, 'javascript', saved)).toBe(false);
    expect(hasUnsavedChanges(puzzle, active, 'python', saved)).toBe(false);
    expect(hasUnsavedChanges(puzzle, active, 'cpp', saved)).toBe(false);
    active.drafts.javascript += '// editing';
    active.drafts.python = '';
    expect(hasUnsavedChanges(puzzle, active, 'javascript', saved)).toBe(true);
    expect(hasUnsavedChanges(puzzle, active, 'python', saved)).toBe(true);
    expect(hasUnsavedChanges(puzzle, won, 'python', saved)).toBe(false);
  });

  it('keeps daily and practice wins newest first across multiple resets', () => {
    const dailyKey = '2026-12-21';
    savePuzzleProgress('daily', dailyKey, { ...won, mode: 'daily', dailyKey });
    const firstReplay = newReplayKey();
    savePuzzleProgress('practice', firstReplay, {
      ...won, startedAt: 300, completedAt: 400,
      attempts: [{ ...won.attempts[0], timestamp: 400, language: 'cpp' }],
      drafts: { cpp: 'class Solution {};' },
    });
    const nextReplay = newReplayKey();
    savePuzzleProgress('practice', nextReplay, {
      ...won, startedAt: 500, status: 'playing', attempts: [], drafts: { cpp: '// editing' },
    });
    expect(loadLatestPractice(won.puzzleId)?.idOrDate).toBe(nextReplay);
    expect(loadSubmissions(won.puzzleId).map(s => s.code)).toEqual(['class Solution {};', '// my answer\n']);
    expect(loadPuzzleProgress('daily', dailyKey)?.status).toBe('won');
    const synced = parseFirestoreProgressId(toFirestoreProgressId('practice', firstReplay));
    expect(synced).toEqual({ mode: 'practice', idOrDate: firstReplay });
    expect(isReplayKey(synced!.idOrDate)).toBe(true);
    expect(isReplayKey(won.puzzleId)).toBe(false);
  });

  it('excludes losses, unrelated wins and missing submitted code', () => {
    savePuzzleProgress('practice', 'other', { ...won, puzzleId: 'other' });
    savePuzzleProgress('practice', won.puzzleId, { ...won, status: 'lost' });
    savePuzzleProgress('practice', newReplayKey(), { ...won, drafts: { python: '# draft' } });
    expect(loadSubmissions(won.puzzleId)).toEqual([]);
  });

  it('keeps a live daily solution if the fallback puzzle loads on the same date', () => {
    const date = '2026-12-21';
    savePuzzleProgress('daily', date, { ...won, mode: 'daily', dailyKey: date });
    const fallback = getDailyStorageId(date, 'fallback');
    savePuzzleProgress('daily', fallback, {
      ...won, mode: 'daily', dailyKey: date, puzzleId: 'fallback', status: 'playing',
    });
    expect(loadPuzzleProgress('daily', getDailyStorageId(date, won.puzzleId))?.status).toBe('won');
    expect(loadSubmissions(won.puzzleId)).toHaveLength(1);
  });
});
