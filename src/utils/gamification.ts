import type {
  BadgeId,
  BadgeMeta,
  Difficulty,
  Language,
  PlayerStats,
  Puzzle,
  PuzzleProgress,
  XpBreakdown,
} from '../types';
import { formatDuration, getPreviousDateKey, getUtcDateKey } from './daily';

export const MAX_ATTEMPTS = 6;

const DATE_KEY_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const STREAK_BADGE_IDS = new Set<BadgeId>(['streak_3', 'streak_7', 'streak_30']);

export function getActiveDailyStreak(
  stats: Pick<PlayerStats, 'dailyStreak' | 'lastDailySolvedKey'>,
  todayKey: string = getUtcDateKey(),
): number {
  if (
    stats.dailyStreak <= 0 ||
    !stats.lastDailySolvedKey ||
    !DATE_KEY_RE.test(stats.lastDailySolvedKey)
  ) {
    return 0;
  }
  return stats.lastDailySolvedKey >= getPreviousDateKey(todayKey) ? stats.dailyStreak : 0;
}

export interface RankTier {
  title: string;
  minXp: number;
  icon: string;
}

export const RANK_TIERS: RankTier[] = [
  { title: 'Script Kid', minXp: 0, icon: '🌱' },
  { title: 'Loop Runner', minXp: 250, icon: '⚡' },
  { title: 'Bit Shifter', minXp: 650, icon: '🧩' },
  { title: 'Hash Slinger', minXp: 1300, icon: '🔥' },
  { title: 'Tree Whisperer', minXp: 2300, icon: '🌿' },
  { title: 'DP Wizard', minXp: 3800, icon: '✨' },
  { title: 'Algo Grandmaster', minXp: 6000, icon: '👑' },
];

export const BADGES: Record<BadgeId, BadgeMeta> = {
  first_win: {
    id: 'first_win',
    name: 'Hello, World!',
    description: 'Solve your first puzzle',
    icon: '👋',
    milestone: { goal: 1, value: stats => stats.totalSolved },
  },
  one_shot: {
    id: 'one_shot',
    name: 'One-Shot Ace',
    description: 'Solve a puzzle on Attempt 1/6',
    icon: '🎯',
  },
  speed_demon: {
    id: 'speed_demon',
    name: 'Speed Demon',
    description: 'Solve a puzzle in under 60 seconds',
    icon: '⚡',
  },
  polyglot: {
    id: 'polyglot',
    name: 'Polyglot',
    description: 'Solve puzzles in any 3 languages',
    icon: '🌍',
  },
  streak_3: {
    id: 'streak_3',
    name: 'On Fire',
    description: 'Hit a 3-day Daily Leetle streak',
    icon: '🔥',
  },
  purist: {
    id: 'purist',
    name: 'No-Hint Purist',
    description: 'Solve a Medium or Hard puzzle with 0 hints',
    icon: '🧠',
  },
  clutch_save: {
    id: 'clutch_save',
    name: 'Clutch Save',
    description: 'Solve a puzzle on your final try (6/6)',
    icon: '🛟',
  },
  decathlon: {
    id: 'decathlon',
    name: 'Decathlon',
    description: 'Solve 10 different Leetle puzzles',
    icon: '🏆',
  },
  streak_7: {
    id: 'streak_7',
    name: 'Full Week',
    description: 'Solve 7 dailies in a row',
    icon: '📅',
    milestone: { goal: 7, value: stats => stats.maxStreak },
  },
  streak_30: {
    id: 'streak_30',
    name: 'Unstoppable',
    description: 'Solve 30 dailies in a row',
    icon: '☄️',
    milestone: { goal: 30, value: stats => stats.maxStreak },
  },
  solve_25: {
    id: 'solve_25',
    name: 'Quarter Century',
    description: 'Solve 25 different puzzles',
    icon: '🥉',
    milestone: { goal: 25, value: stats => stats.solvedPuzzleIds.length },
  },
  solve_50: {
    id: 'solve_50',
    name: 'Half Century',
    description: 'Solve 50 different puzzles',
    icon: '🥈',
    milestone: { goal: 50, value: stats => stats.solvedPuzzleIds.length },
  },
  solve_100: {
    id: 'solve_100',
    name: 'Centurion',
    description: 'Solve 100 different puzzles',
    icon: '💯',
    milestone: { goal: 100, value: stats => stats.solvedPuzzleIds.length },
  },
  ten_aces: {
    id: 'ten_aces',
    name: 'Sharpshooter',
    description: 'Win on your first try 10 times',
    icon: '🏹',
    milestone: { goal: 10, value: stats => stats.guessDistribution[0] },
  },
  five_clutches: {
    id: 'five_clutches',
    name: 'Cool Under Pressure',
    description: 'Win on your last try 5 times',
    icon: '🧊',
    milestone: { goal: 5, value: stats => stats.guessDistribution[5] },
  },
  all_attempts: {
    id: 'all_attempts',
    name: 'Full House',
    description: 'Win at least once on each of tries 1–6',
    icon: '🎲',
    milestone: { goal: 6, value: stats => stats.guessDistribution.filter(count => count > 0).length },
  },
  grandmaster: {
    id: 'grandmaster',
    name: 'Hall of Fame',
    description: 'Reach Algo Grandmaster at 6,000 XP',
    icon: '👑',
    milestone: { goal: 6000, value: stats => stats.xp },
  },
};

// These achievements can be reconstructed from saved counters, including on older accounts.
function earnedMilestones(stats: PlayerStats): BadgeId[] {
  return Object.values(BADGES)
    .filter(({ milestone }) => milestone && milestone.value(stats) >= milestone.goal)
    .map(({ id }) => id);
}

export function restoreBadges(stats: PlayerStats): PlayerStats {
  const saved = stats.badges.filter(id => Object.hasOwn(BADGES, id));
  return { ...stats, badges: [...new Set([...saved, ...earnedMilestones(stats)])] };
}

export const LANGUAGE_LABELS: Record<Language, string> = {
  javascript: 'JavaScript',
  typescript: 'TypeScript',
  python: 'Python',
  c: 'C',
  cpp: 'C++',
  java: 'Java',
};

const BASE_XP_BY_DIFFICULTY: Record<Difficulty, number> = {
  Easy: 100,
  Medium: 160,
  Hard: 240,
};

export function getRankForXp(xp: number): {
  current: RankTier;
  next: RankTier | null;
  progressPct: number;
} {
  let idx = 0;
  for (let i = 0; i < RANK_TIERS.length; i++) {
    if (xp >= RANK_TIERS[i].minXp) idx = i;
  }
  const current = RANK_TIERS[idx];
  const next = RANK_TIERS[idx + 1] ?? null;
  if (!next) {
    return { current, next: null, progressPct: 100 };
  }
  const span = next.minXp - current.minXp;
  const pct = Math.min(100, Math.max(0, Math.round(((xp - current.minXp) / span) * 100)));
  return { current, next, progressPct: pct };
}

export function calculateXp(
  puzzle: Puzzle,
  attemptsUsed: number,
  elapsedSeconds: number,
  hintsUnlocked: number,
  effectiveStreak: number,
): XpBreakdown {
  const base = BASE_XP_BY_DIFFICULTY[puzzle.difficulty];
  const unusedAttempts = Math.max(0, MAX_ATTEMPTS - attemptsUsed);
  const efficiency = unusedAttempts * 25;
  const speed = elapsedSeconds <= puzzle.parSeconds ? 40 : 0;
  const noHint = hintsUnlocked === 0 ? 30 : 0;
  const streakMultiplier = Number(Math.min(2, 1 + Math.max(0, effectiveStreak - 1) * 0.1).toFixed(2));
  const rawTotal = base + efficiency + speed + noHint;
  const total = Math.round(rawTotal * streakMultiplier);
  return {
    base,
    efficiency,
    speed,
    noHint,
    streakMultiplier,
    total,
  };
}

export function createInitialStats(): PlayerStats {
  return {
    xp: 0,
    totalSolved: 0,
    totalPlayed: 0,
    dailyStreak: 0,
    maxStreak: 0,
    lastDailySolvedKey: null,
    guessDistribution: [0, 0, 0, 0, 0, 0],
    languagesSolved: [],
    solvedPuzzleIds: [],
    badges: [],
  };
}

export function applyCompletedGameToStats(
  stats: PlayerStats,
  puzzle: Puzzle,
  progress: PuzzleProgress,
): { nextStats: PlayerStats; xpBreakdown?: XpBreakdown; newBadges: BadgeId[] } {
  const next: PlayerStats = {
    ...stats,
    guessDistribution: [...stats.guessDistribution] as PlayerStats['guessDistribution'],
    languagesSolved: [...stats.languagesSolved],
    solvedPuzzleIds: [...stats.solvedPuzzleIds],
    badges: [...stats.badges],
  };

  next.totalPlayed += 1;

  const isValidDaily =
    progress.mode === 'daily' &&
    typeof progress.dailyKey === 'string' &&
    DATE_KEY_RE.test(progress.dailyKey);

  if (progress.status !== 'won') {
    if (
      progress.mode === 'daily' &&
      (!progress.dailyKey || !next.lastDailySolvedKey || progress.dailyKey > next.lastDailySolvedKey)
    ) {
      next.dailyStreak = 0;
    }
    return { nextStats: next, newBadges: [] };
  }

  const attemptsUsed = progress.attempts.length;
  const lang = progress.attempts.at(-1)?.language ?? progress.language;

  next.totalSolved += 1;
  if (attemptsUsed >= 1 && attemptsUsed <= MAX_ATTEMPTS) {
    next.guessDistribution[attemptsUsed - 1] += 1;
  }

  if (!next.languagesSolved.includes(lang)) {
    next.languagesSolved.push(lang);
  }
  if (!next.solvedPuzzleIds.includes(puzzle.id)) {
    next.solvedPuzzleIds.push(puzzle.id);
  }

  // Update daily streak only when completing a daily challenge
  let effectiveStreak = 1;
  if (isValidDaily) {
    const dailyKey = progress.dailyKey!;
    if (next.lastDailySolvedKey === dailyKey) {
      // Already counted today
      effectiveStreak = Math.max(1, next.dailyStreak);
    } else if (next.lastDailySolvedKey && dailyKey < next.lastDailySolvedKey) {
      // Earlier daily than latest solved date: leave current streak intact without applying bonus
      effectiveStreak = 1;
    } else if (next.lastDailySolvedKey === getPreviousDateKey(dailyKey)) {
      next.dailyStreak += 1;
      next.lastDailySolvedKey = dailyKey;
      effectiveStreak = Math.max(1, next.dailyStreak);
    } else {
      next.dailyStreak = 1;
      next.lastDailySolvedKey = dailyKey;
      effectiveStreak = 1;
    }
    next.maxStreak = Math.max(next.maxStreak, next.dailyStreak);
  }

  const xpBreakdown = calculateXp(
    puzzle,
    attemptsUsed,
    progress.elapsedSeconds,
    progress.hintsUnlocked,
    effectiveStreak,
  );
  next.xp += xpBreakdown.total;

  // Evaluate newly earned badges
  const candidateBadges = earnedMilestones(next).filter(
    (id) => isValidDaily || !STREAK_BADGE_IDS.has(id),
  );
  if (attemptsUsed === 1) candidateBadges.push('one_shot');
  if (progress.elapsedSeconds <= 60) candidateBadges.push('speed_demon');
  if (next.languagesSolved.length >= 3) {
    candidateBadges.push('polyglot');
  }
  if (isValidDaily && next.dailyStreak >= 3) candidateBadges.push('streak_3');
  if ((puzzle.difficulty === 'Medium' || puzzle.difficulty === 'Hard') && progress.hintsUnlocked === 0) {
    candidateBadges.push('purist');
  }
  if (attemptsUsed === MAX_ATTEMPTS) candidateBadges.push('clutch_save');
  if (next.solvedPuzzleIds.length >= 10) candidateBadges.push('decathlon');

  const newBadges: BadgeId[] = [];
  for (const id of candidateBadges) {
    if (!next.badges.includes(id)) {
      next.badges.push(id);
      newBadges.push(id);
    }
  }

  return { nextStats: next, xpBreakdown, newBadges };
}

export function buildShareText(
  puzzle: Puzzle,
  progress: PuzzleProgress,
  dailyNumber?: number,
): string {
  const headerTag =
    progress.mode === 'daily' && dailyNumber
      ? `LEETLE #${dailyNumber}`
      : `LEETLE Practice #${puzzle.number}`;
  const score = progress.status === 'won' ? `${progress.attempts.length}/${MAX_ATTEMPTS}` : `X/${MAX_ATTEMPTS}`;
  const lang = LANGUAGE_LABELS[progress.attempts.at(-1)?.language ?? progress.language];

  const rows = progress.attempts
    .map((attempt) =>
      attempt.results
        .map((r) => (r.state === 'pass' ? '🟩' : r.state === 'close' ? '🟨' : '⬛'))
        .join(''),
    )
    .join('\n');

  return `${headerTag} — ${puzzle.title}\n${score} (${lang}) • ${formatDuration(progress.elapsedSeconds)}\n\n${rows}`;
}

const STATS_KEY = 'leetle:stats:v1';
const PROGRESS_PREFIX = 'leetle:progress:v1:';

export function loadPlayerStats(): PlayerStats {
  try {
    const raw = localStorage.getItem(STATS_KEY);
    if (!raw) return createInitialStats();
    const parsed = JSON.parse(raw) as Partial<PlayerStats>;
    return restoreBadges({
      ...createInitialStats(),
      ...parsed,
      guessDistribution:
        Array.isArray(parsed.guessDistribution) && parsed.guessDistribution.length === 6
          ? (parsed.guessDistribution as PlayerStats['guessDistribution'])
          : [0, 0, 0, 0, 0, 0],
    });
  } catch {
    return createInitialStats();
  }
}

export function savePlayerStats(stats: PlayerStats): void {
  try {
    localStorage.setItem(STATS_KEY, JSON.stringify(stats));
  } catch {
    // Ignore storage quota / private mode failures
  }
}

export function getProgressStorageKey(mode: 'daily' | 'practice', idOrDate: string): string {
  return `${PROGRESS_PREFIX}${mode}:${idOrDate}`;
}

// A failed feed request can show a different puzzle on the same UTC date.
// Keep the original date key for existing saves and isolate the other game.
export function getDailyStorageId(date: string, puzzleId: string): string {
  const existing = loadPuzzleProgress('daily', date);
  return existing && existing.puzzleId !== puzzleId
    ? `${date}_${puzzleId}`.slice(0, 96)
    : date;
}

export function loadPuzzleProgress(
  mode: 'daily' | 'practice',
  idOrDate: string,
): PuzzleProgress | null {
  try {
    const raw = localStorage.getItem(getProgressStorageKey(mode, idOrDate));
    if (!raw) return null;
    const parsed = JSON.parse(raw) as PuzzleProgress;
    if (mode === 'practice' && (parsed.mode !== 'practice' || parsed.dailyKey !== undefined)) {
      const { dailyKey: _ignored, ...rest } = parsed;
      return { ...rest, mode: 'practice' };
    }
    return parsed;
  } catch {
    return null;
  }
}

export function savePuzzleProgress(
  mode: 'daily' | 'practice',
  idOrDate: string,
  progress: PuzzleProgress,
): void {
  try {
    localStorage.setItem(getProgressStorageKey(mode, idOrDate), JSON.stringify(progress));
  } catch {
    // Ignore storage failures
  }
}

export function loadAllLocalProgress(): Array<{
  mode: 'daily' | 'practice';
  idOrDate: string;
  progress: PuzzleProgress;
}> {
  const entries: Array<{
    mode: 'daily' | 'practice';
    idOrDate: string;
    progress: PuzzleProgress;
  }> = [];
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || !key.startsWith(PROGRESS_PREFIX)) continue;
      const rest = key.slice(PROGRESS_PREFIX.length);
      const colonIdx = rest.indexOf(':');
      if (colonIdx <= 0) continue;
      const mode = rest.slice(0, colonIdx);
      const idOrDate = rest.slice(colonIdx + 1);
      if ((mode !== 'daily' && mode !== 'practice') || !idOrDate) continue;
      const parsed = loadPuzzleProgress(mode, idOrDate);
      if (parsed && typeof parsed.puzzleId === 'string') {
        entries.push({ mode, idOrDate, progress: parsed });
      }
    }
  } catch {
    // Ignore storage access errors
  }
  return entries;
}
