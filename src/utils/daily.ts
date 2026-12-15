import type { Puzzle } from '../types';

// Launch epoch: Dec 15, 2026 = Leetle #1
const EPOCH_YEAR = 2026;
const EPOCH_MONTH = 11; // 0-indexed (December)
const EPOCH_DAY = 15;

export interface DailyPuzzleFeed {
  updatedAt: string | null;
  byDate: Record<string, Puzzle>;
}

export function getLocalDateKey(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getUtcDateKey(date: Date = new Date()): string {
  const y = date.getUTCFullYear();
  const m = String(date.getUTCMonth() + 1).padStart(2, '0');
  const d = String(date.getUTCDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getPreviousDateKey(dateKey: string): string {
  const [y, m, d] = dateKey.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  dt.setDate(dt.getDate() - 1);
  return getLocalDateKey(dt);
}

export function getDailyNumber(date: Date = new Date()): number {
  const utcToday = Date.UTC(date.getFullYear(), date.getMonth(), date.getDate());
  const utcEpoch = Date.UTC(EPOCH_YEAR, EPOCH_MONTH, EPOCH_DAY);
  const diffDays = Math.floor((utcToday - utcEpoch) / 86_400_000);
  return Math.max(1, diffDays + 1);
}

export function getDailyPuzzle(puzzles: Puzzle[], date: Date = new Date()): {
  puzzle: Puzzle;
  dailyNumber: number;
  dailyKey: string;
} {
  const dailyNumber = getDailyNumber(date);
  const idx = (dailyNumber - 1) % puzzles.length;
  return {
    puzzle: puzzles[idx],
    dailyNumber,
    dailyKey: getLocalDateKey(date),
  };
}

export function resolveDailyPuzzle(
  staticPuzzles: Puzzle[],
  feed: DailyPuzzleFeed | null,
  date: Date = new Date(),
): {
  puzzle: Puzzle;
  dailyNumber: number;
  dailyKey: string;
  isLiveDaily: boolean;
} {
  const fallback = getDailyPuzzle(staticPuzzles, date);
  const utcKey = getUtcDateKey(date);
  const live = feed?.byDate?.[fallback.dailyKey] ?? feed?.byDate?.[utcKey] ?? null;

  if (live && live.id && Array.isArray(live.tests) && live.tests.length === 5) {
    return {
      puzzle: live,
      dailyNumber: fallback.dailyNumber,
      dailyKey: fallback.dailyKey,
      isLiveDaily: true,
    };
  }

  return {
    ...fallback,
    isLiveDaily: false,
  };
}

export function mergePuzzleBank(
  staticPuzzles: Puzzle[],
  feed: DailyPuzzleFeed | null,
): Puzzle[] {
  if (!feed?.byDate) return staticPuzzles;
  const seenIds = new Set(staticPuzzles.map((p) => p.id));
  const extras: Puzzle[] = [];
  const sortedDates = Object.keys(feed.byDate).toSorted().toReversed();

  for (const dateKey of sortedDates) {
    const p = feed.byDate[dateKey];
    if (!p || !p.id || seenIds.has(p.id) || !Array.isArray(p.tests) || p.tests.length !== 5) {
      continue;
    }
    seenIds.add(p.id);
    extras.push(p);
  }

  return extras.length > 0 ? [...extras, ...staticPuzzles] : staticPuzzles;
}

export async function loadDailyFeed(): Promise<DailyPuzzleFeed | null> {
  try {
    const res = await fetch('/daily-puzzles.json', {
      cache: 'no-cache',
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as Partial<DailyPuzzleFeed>;
    if (!data || typeof data.byDate !== 'object' || data.byDate === null) return null;
    return {
      updatedAt: typeof data.updatedAt === 'string' ? data.updatedAt : null,
      byDate: data.byDate,
    };
  } catch {
    return null;
  }
}

export function getTimeUntilNextDaily(now: Date = new Date()): string {
  const nextMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 0);
  const diffSec = Math.max(0, Math.floor((nextMidnight.getTime() - now.getTime()) / 1000));
  const hrs = String(Math.floor(diffSec / 3600)).padStart(2, '0');
  const mins = String(Math.floor((diffSec % 3600) / 60)).padStart(2, '0');
  const secs = String(diffSec % 60).padStart(2, '0');
  return `${hrs}:${mins}:${secs}`;
}

export function formatDuration(seconds: number): string {
  const clamped = Math.max(0, Math.floor(seconds));
  const mins = Math.floor(clamped / 60);
  const secs = clamped % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}
