import {
  GoogleAuthProvider,
  onAuthStateChanged,
  signInWithPopup,
  signOut,
  type User,
} from 'firebase/auth';
import {
  collection,
  doc,
  getDoc,
  getDocs,
  serverTimestamp,
  setDoc,
} from 'firebase/firestore';
import { LANGUAGES, isLanguage } from '../types';
import type { BadgeId, Language, PlayerStats, PuzzleProgress } from '../types';
import {
  createInitialStats,
  restoreBadges,
  loadAllLocalProgress,
  savePuzzleProgress,
} from '../utils/gamification';
import { getFirebaseServices } from './firebase';

// Firestore stores the original seven IDs. New milestones travel via their counters.
const STORED_BADGES: BadgeId[] = [
  'one_shot',
  'speed_demon',
  'polyglot',
  'streak_3',
  'purist',
  'clutch_save',
  'decathlon',
];
const DATE_KEY_RE = /^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$/;
const MAX_DRAFT_CHARS = 16_000;
const MAX_EPOCH_MS = 9_999_999_999_999;

export function toFirestoreProgressId(mode: 'daily' | 'practice', idOrDate: string): string {
  const safeId = idOrDate.replace(/[^a-zA-Z0-9_-]/g, '_').slice(0, 96);
  return `${mode}_${safeId}`;
}

export function parseFirestoreProgressId(
  docId: string,
): { mode: 'daily' | 'practice'; idOrDate: string } | null {
  if (docId.startsWith('daily_')) {
    return { mode: 'daily', idOrDate: docId.slice('daily_'.length) };
  }
  if (docId.startsWith('practice_')) {
    return { mode: 'practice', idOrDate: docId.slice('practice_'.length) };
  }
  return null;
}

export function mergePlayerStats(
  local: PlayerStats,
  remote: Partial<PlayerStats> | null,
): PlayerStats {
  if (!remote) return restoreBadges(local);
  const r = { ...createInitialStats(), ...remote };

  const solvedSet = new Set([...local.solvedPuzzleIds, ...r.solvedPuzzleIds]);
  const langSet = new Set<Language>(
    [...local.languagesSolved, ...r.languagesSolved].filter((l): l is Language =>
      LANGUAGES.includes(l),
    ),
  );
  const badgeSet = new Set<BadgeId>([...local.badges, ...r.badges]);

  // Pick the fresher daily streak based on lastDailySolvedKey (YYYY-MM-DD lexicographic order)
  let lastDailySolvedKey = local.lastDailySolvedKey;
  let dailyStreak = local.dailyStreak;
  if (r.lastDailySolvedKey && (!lastDailySolvedKey || r.lastDailySolvedKey > lastDailySolvedKey)) {
    lastDailySolvedKey = r.lastDailySolvedKey;
    dailyStreak = r.dailyStreak;
  } else if (r.lastDailySolvedKey && r.lastDailySolvedKey === lastDailySolvedKey) {
    dailyStreak = Math.max(local.dailyStreak, r.dailyStreak);
  }
  if (!lastDailySolvedKey) {
    dailyStreak = 0;
  }

  const guessDistribution = [0, 1, 2, 3, 4, 5].map((i) =>
    Math.max(local.guessDistribution[i] ?? 0, r.guessDistribution?.[i] ?? 0),
  ) as PlayerStats['guessDistribution'];

  const solvedFromDist = guessDistribution.reduce((sum, n) => sum + n, 0);

  return restoreBadges({
    xp: Math.max(local.xp, r.xp),
    totalSolved: Math.max(local.totalSolved, r.totalSolved, solvedSet.size, solvedFromDist),
    totalPlayed: Math.max(local.totalPlayed, r.totalPlayed, solvedSet.size),
    dailyStreak,
    maxStreak: Math.max(local.maxStreak, r.maxStreak, dailyStreak),
    lastDailySolvedKey,
    guessDistribution,
    languagesSolved: Array.from(langSet),
    solvedPuzzleIds: Array.from(solvedSet).slice(0, 500),
    badges: Array.from(badgeSet),
  });
}

function statusRank(status: PuzzleProgress['status']): number {
  if (status === 'won') return 3;
  if (status === 'lost') return 2;
  return 1;
}

export function mergePuzzleProgress(
  local: PuzzleProgress | null,
  remote: PuzzleProgress | null,
): PuzzleProgress | null {
  if (!local) return remote;
  if (!remote) return local;
  if (local.puzzleId !== remote.puzzleId) {
    // Prefer whichever has real attempts or was completed
    return statusRank(remote.status) > statusRank(local.status) ||
      remote.attempts.length > local.attempts.length
      ? remote
      : local;
  }

  const localWins =
    statusRank(local.status) > statusRank(remote.status) ||
    (statusRank(local.status) === statusRank(remote.status) &&
      (local.attempts.length > remote.attempts.length ||
        (local.attempts.length === remote.attempts.length &&
          (local.completedAt ?? local.startedAt) >= (remote.completedAt ?? remote.startedAt))));

  const primary = localWins ? local : remote;
  const secondary = localWins ? remote : local;

  return {
    ...primary,
    drafts: { ...secondary.drafts, ...primary.drafts },
    hintsUnlocked: Math.max(local.hintsUnlocked, remote.hintsUnlocked),
  };
}

function sanitizeStatsForFirestore(stats: PlayerStats) {
  const clampedInt = (n: number, max: number) =>
    Math.max(0, Math.min(max, Math.floor(Number.isFinite(n) ? n : 0)));

  return {
    xp: clampedInt(stats.xp, 10_000_000),
    totalSolved: clampedInt(stats.totalSolved, 100_000),
    totalPlayed: clampedInt(stats.totalPlayed, 100_000),
    dailyStreak: clampedInt(stats.dailyStreak, 10_000),
    maxStreak: clampedInt(stats.maxStreak, 10_000),
    lastDailySolvedKey:
      typeof stats.lastDailySolvedKey === 'string' && DATE_KEY_RE.test(stats.lastDailySolvedKey)
        ? stats.lastDailySolvedKey
        : null,
    guessDistribution: [0, 1, 2, 3, 4, 5].map((i) =>
      clampedInt(stats.guessDistribution[i] ?? 0, 100_000),
    ),
    languagesSolved: [...new Set(stats.languagesSolved.filter(isLanguage))],
    solvedPuzzleIds: stats.solvedPuzzleIds
      .filter((id) => typeof id === 'string' && id.length > 0)
      .map((id) => id.slice(0, 120))
      .slice(0, 500),
    badges: stats.badges.filter((b) => STORED_BADGES.includes(b)),
    updatedAt: serverTimestamp(),
  };
}

function sanitizeProgressForFirestore(progress: PuzzleProgress) {
  const safeDrafts: Partial<Record<Language, string>> = {};
  for (const lang of LANGUAGES) {
    const code = progress.drafts?.[lang];
    if (typeof code === 'string') {
      safeDrafts[lang] = code.slice(0, MAX_DRAFT_CHARS);
    }
  }

  return {
    puzzleId: progress.puzzleId.slice(0, 120),
    mode: progress.mode,
    dailyKey:
      progress.mode === 'daily' &&
      typeof progress.dailyKey === 'string' &&
      DATE_KEY_RE.test(progress.dailyKey)
        ? progress.dailyKey
        : null,
    status: progress.status,
    attempts: progress.attempts.slice(0, 6).map((att, idx) => ({
      attemptNumber: Math.max(1, Math.min(6, Math.floor(att.attemptNumber || idx + 1))),
      language: LANGUAGES.includes(att.language) ? att.language : 'javascript',
      timestamp: Math.max(0, Math.min(MAX_EPOCH_MS, Math.floor(att.timestamp || Date.now()))),
      totalMs: Math.max(0, Math.min(600_000, Math.round((att.totalMs || 0) * 10) / 10)),
      results: att.results.slice(0, 5).map((r) => ({
        testId: r.testId,
        state: r.state,
        actualDisplay: String(r.actualDisplay ?? '').slice(0, 200),
        expectedDisplay: String(r.expectedDisplay ?? '').slice(0, 200),
        elapsedMs: Math.round((r.elapsedMs || 0) * 10) / 10,
        ...(r.reason ? { reason: String(r.reason).slice(0, 200) } : {}),
        logs: Array.isArray(r.logs) ? r.logs.slice(0, 8).map((l) => String(l).slice(0, 160)) : [],
      })),
    })),
    drafts: safeDrafts,
    language: LANGUAGES.includes(progress.language) ? progress.language : 'javascript',
    hintsUnlocked: Math.max(0, Math.min(2, Math.floor(progress.hintsUnlocked))),
    elapsedSeconds: Math.max(0, Math.min(86_400, Math.floor(progress.elapsedSeconds))),
    startedAt: Math.max(0, Math.min(MAX_EPOCH_MS, Math.floor(progress.startedAt || Date.now()))),
    completedAt:
      typeof progress.completedAt === 'number'
        ? Math.max(0, Math.min(MAX_EPOCH_MS, Math.floor(progress.completedAt)))
        : null,
    xpEarned:
      typeof progress.xpEarned === 'number'
        ? Math.max(0, Math.min(10_000, Math.floor(progress.xpEarned)))
        : null,
    xpBreakdown: progress.xpBreakdown ?? null,
    updatedAt: serverTimestamp(),
  };
}

export async function subscribeAuth(
  onChange: (user: User | null, available: boolean) => void,
): Promise<() => void> {
  const services = await getFirebaseServices();
  if (!services) {
    onChange(null, false);
    return () => {};
  }
  return onAuthStateChanged(services.auth, (user) => {
    onChange(user, true);
  });
}

export async function signInWithGoogle(): Promise<User> {
  const services = await getFirebaseServices();
  if (!services) {
    throw new Error('Firebase Auth is not configured on this host.');
  }
  const provider = new GoogleAuthProvider();
  provider.setCustomParameters({ prompt: 'select_account' });
  const result = await signInWithPopup(services.auth, provider);
  return result.user;
}

export async function signOutUser(): Promise<void> {
  const services = await getFirebaseServices();
  if (!services) return;
  await signOut(services.auth);
}

export async function pushStatsToCloud(uid: string, stats: PlayerStats): Promise<void> {
  const services = await getFirebaseServices();
  if (!services) return;
  await setDoc(doc(services.db, 'users', uid), sanitizeStatsForFirestore(stats));
}

export async function pushProgressToCloud(
  uid: string,
  mode: 'daily' | 'practice',
  idOrDate: string,
  progress: PuzzleProgress,
): Promise<void> {
  const services = await getFirebaseServices();
  if (!services) return;
  const docId = toFirestoreProgressId(mode, idOrDate);
  await setDoc(
    doc(services.db, 'users', uid, 'progress', docId),
    sanitizeProgressForFirestore(progress),
  );
}

export async function pullAndMergeCloudData(
  uid: string,
  localStats: PlayerStats,
): Promise<{
  mergedStats: PlayerStats;
  mergedProgressByKey: Map<string, PuzzleProgress>;
}> {
  const services = await getFirebaseServices();
  if (!services) {
    return { mergedStats: localStats, mergedProgressByKey: new Map() };
  }

  const userRef = doc(services.db, 'users', uid);
  const progressCol = collection(services.db, 'users', uid, 'progress');

  const [userSnap, progressSnap] = await Promise.all([getDoc(userRef), getDocs(progressCol)]);

  const remoteStats = userSnap.exists() ? (userSnap.data() as Partial<PlayerStats>) : null;
  const mergedStats = mergePlayerStats(localStats, remoteStats);

  // Build map of remote progress docs
  const remoteMap = new Map<
    string,
    { mode: 'daily' | 'practice'; idOrDate: string; progress: PuzzleProgress }
  >();
  progressSnap.forEach((snap) => {
    const parsedId = parseFirestoreProgressId(snap.id);
    if (!parsedId) return;
    const raw = snap.data() as Record<string, unknown>;
    if (typeof raw.puzzleId !== 'string') return;
    const prog: PuzzleProgress = {
      puzzleId: raw.puzzleId,
      mode: parsedId.mode,
      dailyKey: parsedId.mode === 'daily' && typeof raw.dailyKey === 'string' ? raw.dailyKey : undefined,
      status:
        raw.status === 'won' || raw.status === 'lost' || raw.status === 'playing'
          ? raw.status
          : 'playing',
      attempts: Array.isArray(raw.attempts) ? (raw.attempts as PuzzleProgress['attempts']) : [],
      drafts: (raw.drafts && typeof raw.drafts === 'object' ? raw.drafts : {}) as PuzzleProgress['drafts'],
      language: isLanguage(raw.language) ? raw.language : 'javascript',
      hintsUnlocked: typeof raw.hintsUnlocked === 'number' ? raw.hintsUnlocked : 0,
      elapsedSeconds: typeof raw.elapsedSeconds === 'number' ? raw.elapsedSeconds : 0,
      startedAt: typeof raw.startedAt === 'number' ? raw.startedAt : Date.now(),
      completedAt: typeof raw.completedAt === 'number' ? raw.completedAt : undefined,
      xpEarned: typeof raw.xpEarned === 'number' ? raw.xpEarned : undefined,
      xpBreakdown:
        raw.xpBreakdown && typeof raw.xpBreakdown === 'object'
          ? (raw.xpBreakdown as PuzzleProgress['xpBreakdown'])
          : undefined,
    };
    remoteMap.set(`${parsedId.mode}:${parsedId.idOrDate}`, {
      mode: parsedId.mode,
      idOrDate: parsedId.idOrDate,
      progress: prog,
    });
  });

  // Merge all local progress with remote progress
  const localEntries = loadAllLocalProgress();
  const allKeys = new Set<string>([
    ...remoteMap.keys(),
    ...localEntries.map((e) => `${e.mode}:${e.idOrDate}`),
  ]);
  const localMap = new Map(localEntries.map((e) => [`${e.mode}:${e.idOrDate}`, e]));
  const mergedProgressByKey = new Map<string, PuzzleProgress>();
  const pendingUploads: Array<Promise<void>> = [];

  for (const key of allKeys) {
    const localEntry = localMap.get(key) ?? null;
    const remoteEntry = remoteMap.get(key) ?? null;
    const mode = localEntry?.mode ?? remoteEntry?.mode;
    const idOrDate = localEntry?.idOrDate ?? remoteEntry?.idOrDate;
    if (!mode || !idOrDate) continue;

    const merged = mergePuzzleProgress(localEntry?.progress ?? null, remoteEntry?.progress ?? null);
    if (!merged) continue;

    savePuzzleProgress(mode, idOrDate, merged);
    mergedProgressByKey.set(key, merged);

    // Upload only if local had meaningful activity (attempts/hints) that remote lacked or trailed
    const hasMeaningfulProgress = merged.attempts.length > 0 || merged.hintsUnlocked > 0;
    const remoteBehind =
      !remoteEntry ||
      statusRank(merged.status) > statusRank(remoteEntry.progress.status) ||
      merged.attempts.length > remoteEntry.progress.attempts.length ||
      merged.hintsUnlocked > remoteEntry.progress.hintsUnlocked;

    if (hasMeaningfulProgress && remoteBehind) {
      pendingUploads.push(pushProgressToCloud(uid, mode, idOrDate, merged));
    }
  }

  // Push merged stats if remote didn't exist or local improved them
  const remoteNeedsStats =
    !remoteStats ||
    mergedStats.xp > (remoteStats.xp ?? 0) ||
    mergedStats.totalSolved > (remoteStats.totalSolved ?? 0) ||
    mergedStats.dailyStreak > (remoteStats.dailyStreak ?? 0) ||
    mergedStats.solvedPuzzleIds.length > (remoteStats.solvedPuzzleIds?.length ?? 0) ||
    mergedStats.languagesSolved.length > (remoteStats.languagesSolved?.length ?? 0) ||
    mergedStats.maxStreak > (remoteStats.maxStreak ?? 0) ||
    mergedStats.guessDistribution.some((count, i) => count > (remoteStats.guessDistribution?.[i] ?? 0)) ||
    mergedStats.badges.some(id => STORED_BADGES.includes(id) && !remoteStats.badges?.includes(id));

  if (remoteNeedsStats) {
    pendingUploads.push(pushStatsToCloud(uid, mergedStats));
  }

  if (pendingUploads.length > 0) {
    await Promise.allSettled(pendingUploads);
  }

  return { mergedStats, mergedProgressByKey };
}
