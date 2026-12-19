import { describe, expect, it, vi } from 'vitest';
import { BADGES, createInitialStats, loadPlayerStats, restoreBadges } from '../utils/gamification';
import { mergePlayerStats } from '../lib/cloudSync';
import type { PlayerStats } from '../types';

const veteran: PlayerStats = {
  ...createInitialStats(),
  xp: 6000,
  maxStreak: 30,
  totalSolved: 100,
  totalPlayed: 100,
  solvedPuzzleIds: Array.from({ length: 100 }, (_, i) => String(i)),
  guessDistribution: [10, 40, 20, 15, 10, 5],
  badges: ['one_shot', 'speed_demon', 'polyglot', 'streak_3', 'purist', 'clutch_save', 'decathlon'],
};

describe('achievement milestones', () => {
  it('restores every achievement from existing cloud stats without storing extra IDs', () => {
    const merged = mergePlayerStats(createInitialStats(), veteran);
    expect(merged.badges.toSorted()).toEqual(Object.keys(BADGES).sort());
    expect(mergePlayerStats(merged, veteran).badges).toEqual(merged.badges);
  });

  it('backfills old local stats before the next game', () => {
    vi.stubGlobal('localStorage', { getItem: () => JSON.stringify(veteran) });
    try {
      expect(loadPlayerStats().badges).toHaveLength(17);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('uses best streak, distinct solves and every attempt bucket', () => {
    const stats = restoreBadges({
      ...veteran,
      badges: [],
      xp: 5999,
      maxStreak: 7,
      solvedPuzzleIds: veteran.solvedPuzzleIds.slice(0, 49),
      guessDistribution: [9, 40, 20, 0, 27, 4],
    });
    expect(stats.badges.toSorted()).toEqual(['first_win', 'solve_25', 'streak_7']);
    expect(restoreBadges(createInitialStats()).badges).toEqual([]);
  });
});
