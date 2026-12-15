import type { Puzzle } from '../types';

// Launch epoch: Dec 15, 2026 = Leetle #1
const EPOCH_YEAR = 2026;
const EPOCH_MONTH = 11; // 0-indexed (December)
const EPOCH_DAY = 15;

export function getLocalDateKey(date: Date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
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
