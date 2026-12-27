import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { History, Loader2, RotateCcw, Send } from 'lucide-react';
import { LANGUAGES, isLanguage } from './types';
import { starterFor } from './engine/compiled';
import { PUZZLES } from './data/puzzles';
import { evaluateTestResults } from './engine/evaluator';
import { codeRunner } from './engine/runner';
import type {
  AttemptRecord,
  BadgeId,
  Language,
  PlayerStats,
  Puzzle,
  PuzzleProgress,
  PythonRuntimeStatus,
} from './types';
import {
  type DailyPuzzleFeed,
  getDailyNumberForKey,
  loadDailyFeed,
  mergePuzzleBank,
  resolveDailyPuzzle,
} from './utils/daily';
import {
  applyCompletedGameToStats,
  getDailyStorageId,
  LANGUAGE_LABELS,
  loadPlayerStats,
  loadPuzzleProgress,
  MAX_ATTEMPTS,
  savePlayerStats,
  savePuzzleProgress,
} from './utils/gamification';
import { launchConfetti } from './utils/confetti';
import {
  hasUnsavedChanges,
  isReplayKey,
  loadLatestCompleted,
  loadSubmissions,
  newReplayKey,
  restoreWinningLanguage,
  selectPracticeEntry,
  type StoredProgressEntry,
  withSubmissionDraft,
  type Submission,
} from './utils/submissions';
import {
  pullAndMergeCloudData,
  pushProgressToCloud,
  pushStatsToCloud,
  signInWithGoogle,
  signOutUser,
  subscribeAuth,
} from './lib/cloudSync';
import { ArchiveModal } from './components/ArchiveModal';
import { CodeEditor } from './components/CodeEditor';
import { HeaderBar, type AuthUserSummary } from './components/HeaderBar';
import { ProblemPanel } from './components/ProblemPanel';
import { ResultsModal } from './components/ResultsModal';
import { StatsModal } from './components/StatsModal';
import { SubmissionsModal } from './components/SubmissionsModal';
import { TestInspector } from './components/TestInspector';
import { ToastHost, type ToastItem } from './components/ToastHost';

const THEME_STORAGE_KEY = 'leetle:color-scheme';
const LANG_PREF_KEY = 'leetle:preferred-lang';

function getInitialLanguage(): Language {
  try {
    const saved = localStorage.getItem(LANG_PREF_KEY);
    if (isLanguage(saved)) return saved;
  } catch {
    // ignore
  }
  return 'javascript';
}

function getEffectiveDark(): boolean {
  if (typeof window === 'undefined') return false;
  const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
  if (meta?.content === 'dark') return true;
  if (meta?.content === 'light') return false;
  return window.matchMedia('(prefers-color-scheme: dark)').matches;
}

function createFreshProgress(
  puzzle: Puzzle,
  mode: 'daily' | 'practice',
  language: Language,
  dailyKey?: string,
): PuzzleProgress {
  return {
    puzzleId: puzzle.id,
    mode,
    dailyKey,
    status: 'playing',
    attempts: [],
    drafts: { [language]: starterFor(puzzle, language) },
    language,
    hintsUnlocked: 0,
    elapsedSeconds: 0,
    startedAt: Date.now(),
  };
}

export function App() {
  const [dailyFeed, setDailyFeed] = useState<DailyPuzzleFeed | null>();
  const allPuzzles = useMemo(() => mergePuzzleBank(PUZZLES, dailyFeed ?? null), [dailyFeed]);
  const allPuzzlesRef = useRef(allPuzzles);
  allPuzzlesRef.current = allPuzzles;
  const dailyInfo = useMemo(() => resolveDailyPuzzle(PUZZLES, dailyFeed ?? null), [dailyFeed]);
  const [mode, setMode] = useState<'daily' | 'practice'>('daily');
  const modeRef = useRef(mode);
  modeRef.current = mode;
  const [activePuzzleId, setActivePuzzleId] = useState<string>(dailyInfo.puzzle.id);
  const [stats, setStats] = useState<PlayerStats>(() => loadPlayerStats());
  const statsRef = useRef(stats);
  statsRef.current = stats;

  const [authAvailable, setAuthAvailable] = useState(false);
  const [authUser, setAuthUser] = useState<AuthUserSummary | null>(null);
  const [authBusy, setAuthBusy] = useState(false);
  const authUserRef = useRef<AuthUserSummary | null>(null);
  authUserRef.current = authUser;

  const activePuzzle = useMemo(
    () => allPuzzles.find((p) => p.id === activePuzzleId) ?? dailyInfo.puzzle,
    [allPuzzles, activePuzzleId, dailyInfo.puzzle],
  );

  const [practiceEntry, setPracticeEntry] = useState<{
    mode: 'daily' | 'practice';
    idOrDate: string;
  }>({ mode: 'practice', idOrDate: '' });
  const dailyPuzzleId = mode === 'daily' ? activePuzzle.id : dailyInfo.puzzle.id;
  const dailyStorageId = useMemo(
    () => getDailyStorageId(dailyInfo.dailyKey, dailyPuzzleId),
    [dailyInfo.dailyKey, dailyPuzzleId],
  );
  const storageMode: 'daily' | 'practice' = mode === 'daily' ? 'daily' : practiceEntry.mode;
  const storageModeRef = useRef(storageMode);
  storageModeRef.current = storageMode;
  const storageId = mode === 'daily' ? dailyStorageId : practiceEntry.idOrDate;
  const storageIdRef = useRef(storageId);
  storageIdRef.current = storageId;

  const [progress, setProgress] = useState<PuzzleProgress>(() => {
    const existing = loadPuzzleProgress('daily', dailyStorageId);
    if (existing && existing.puzzleId === dailyInfo.puzzle.id) return restoreWinningLanguage(existing);
    return createFreshProgress(dailyInfo.puzzle, 'daily', getInitialLanguage(), dailyInfo.dailyKey);
  });
  const progressRef = useRef(progress);
  progressRef.current = progress;

  // Load live daily LeetCode feed (published daily via GitHub Actions) with safe fallback
  useEffect(() => {
    let active = true;
    void loadDailyFeed().then((feed) => {
      if (!active) return;
      setDailyFeed(feed);
      if (!feed) return;
      const resolved = resolveDailyPuzzle(PUZZLES, feed);
      if (!resolved.isLiveDaily || modeRef.current !== 'daily') return;

      const prev = progressRef.current;
      if (prev.puzzleId === resolved.puzzle.id) return;

      const liveKey = getDailyStorageId(resolved.dailyKey, resolved.puzzle.id);
      const savedLive = loadPuzzleProgress('daily', liveKey);
      if (savedLive && savedLive.puzzleId === resolved.puzzle.id) {
        setActivePuzzleId(resolved.puzzle.id);
        setProgress(restoreWinningLanguage(savedLive));
        return;
      }

      const fallbackPuzzle = PUZZLES.find((p) => p.id === prev.puzzleId);
      const untouched =
        prev.attempts.length === 0 &&
        Object.entries(prev.drafts).every(
          ([lang, code]) => !code || code === (fallbackPuzzle && isLanguage(lang) && starterFor(fallbackPuzzle, lang)),
        );
      if (untouched) {
        setActivePuzzleId(resolved.puzzle.id);
        setProgress(createFreshProgress(resolved.puzzle, 'daily', prev.language, resolved.dailyKey));
      }
    });
    return () => {
      active = false;
    };
  }, []);

  const [selectedTestIdx, setSelectedTestIdx] = useState(0);
  const [liveCompileError, setLiveCompileError] = useState<string | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  const [animatingRowIdx, setAnimatingRowIdx] = useState<number | null>(null);
  const [shakeRowIdx, setShakeRowIdx] = useState<number | null>(null);
  const [pyStatus, setPyStatus] = useState<PythonRuntimeStatus>('idle');
  const [isDark, setIsDark] = useState<boolean>(() => getEffectiveDark());

  // Modals
  const [resultsOpen, setResultsOpen] = useState(false);
  const [statsOpen, setStatsOpen] = useState(false);
  const [archiveOpen, setArchiveOpen] = useState(false);
  const [submissionsOpen, setSubmissionsOpen] = useState(false);
  const [submissions, setSubmissions] = useState<Submission[]>([]);
  const [latestCompleted, setLatestCompleted] = useState<StoredProgressEntry | null>(null);
  const [newlyEarnedBadges, setNewlyEarnedBadges] = useState<BadgeId[]>([]);

  // Toasts
  const [toasts, setToasts] = useState<ToastItem[]>([]);
  const toastSeq = useRef(1);

  const pushToast = useCallback((message: string, tone: ToastItem['tone'] = 'info') => {
    const id = toastSeq.current++;
    setToasts((prev) => [...prev.slice(-2), { id, message, tone }]);
  }, []);

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  // Subscribe to Firebase Auth & automatically merge/sync progress across devices
  useEffect(() => {
    let active = true;
    let unsubscribe = () => {};

    void subscribeAuth((user, available) => {
      if (!active) return;
      setAuthAvailable(available);

      if (!user) {
        setAuthUser(null);
        return;
      }

      const summary: AuthUserSummary = {
        uid: user.uid,
        displayName: user.displayName,
        email: user.email,
        photoURL: user.photoURL,
      };
      setAuthUser(summary);
      setAuthBusy(true);

      void pullAndMergeCloudData(user.uid, statsRef.current)
        .then(({ mergedStats, mergedProgressByKey }) => {
          if (!active) return;
          setStats(mergedStats);
          const currentPuzzleId = progressRef.current.puzzleId;
          const latestSubmissions = loadSubmissions(currentPuzzleId);
          setSubmissions(latestSubmissions);
          const latestWon = loadLatestCompleted(currentPuzzleId) ?? null;
          setLatestCompleted(latestWon);
          const currentKey = `${storageModeRef.current}:${storageIdRef.current}`;
          const mergedActive = mergedProgressByKey.get(currentKey);
          if (mergedActive && mergedActive.puzzleId === currentPuzzleId) {
            setProgress(restoreWinningLanguage(mergedActive));
          } else if (
            latestWon &&
            modeRef.current === 'practice' &&
            progressRef.current.status === 'playing' &&
            progressRef.current.attempts.length === 0
          ) {
            const currentPuzzle = allPuzzlesRef.current.find((p) => p.id === currentPuzzleId);
            const untouched =
              !currentPuzzle ||
              !hasUnsavedChanges(
                currentPuzzle,
                progressRef.current,
                progressRef.current.language,
                latestSubmissions,
              );
            if (untouched) {
              setPracticeEntry({ mode: latestWon.mode, idOrDate: latestWon.idOrDate });
              setProgress(restoreWinningLanguage(latestWon.progress));
            }
          }
        })
        .catch(() => {
          // Local storage remains the safe fallback if Firestore is temporarily offline
        })
        .finally(() => {
          if (active) setAuthBusy(false);
        });
    }).then((unsub) => {
      if (active) unsubscribe = unsub;
      else unsub();
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, []);

  // Track Python worker status
  useEffect(() => {
    return codeRunner.onPythonStatusChange(setPyStatus);
  }, []);

  // Warm up Python WASM immediately when user selects Python
  useEffect(() => {
    if (progress.language === 'python') {
      codeRunner.warmupPython();
    }
  }, [progress.language]);

  // Keep page title updated with current puzzle
  useEffect(() => {
    document.title = `${activePuzzle.title} | Leetle`;
  }, [activePuzzle.title]);

  // Listen to OS theme changes & cross-tab storage sync (per Modern Web Guidance dark-mode-toggle)
  useEffect(() => {
    const mq = window.matchMedia('(prefers-color-scheme: dark)');
    const sync = () => setIsDark(getEffectiveDark());
    mq.addEventListener('change', sync);

    const onStorage = (e: StorageEvent) => {
      if (e.key !== THEME_STORAGE_KEY) return;
      const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
      if (meta) {
        meta.content = e.newValue === 'light' || e.newValue === 'dark' ? e.newValue : 'light dark';
      }
      sync();
    };
    window.addEventListener('storage', onStorage);
    return () => {
      mq.removeEventListener('change', sync);
      window.removeEventListener('storage', onStorage);
    };
  }, []);

  // Save puzzle progress whenever it updates
  useEffect(() => {
    // The provisional static puzzle shares today's key with the live puzzle.
    if (mode === 'daily' && dailyFeed === undefined && !progress.attempts.length) return;
    if (!storageId) return;
    savePuzzleProgress(storageMode, storageId, progress);
  }, [mode, storageMode, storageId, progress, dailyFeed]);

  useEffect(() => {
    setSubmissions(loadSubmissions(activePuzzle.id));
    setLatestCompleted(loadLatestCompleted(activePuzzle.id) ?? null);
  }, [activePuzzle.id, progress.status]);

  // Save player stats whenever they update
  useEffect(() => {
    savePlayerStats(stats);
  }, [stats]);

  // Don't charge players for downloading a compiler or waiting for tests.
  useEffect(() => {
    if (isRunning || progress.status !== 'playing') return;
    const id = window.setInterval(() => {
      if (document.visibilityState !== 'visible') return;
      setProgress((prev) =>
        prev.status === 'playing' ? { ...prev, elapsedSeconds: prev.elapsedSeconds + 1 } : prev,
      );
    }, 1000);
    return () => window.clearInterval(id);
  }, [isRunning, progress.status]);

  const loadPuzzleView = useCallback(
    (nextMode: 'daily' | 'practice', puzzle: Puzzle, replay?: { language: Language; code?: string }) => {
      const practice = nextMode === 'practice' && !replay ? selectPracticeEntry(puzzle.id) : null;
      const saved = nextMode === 'daily'
        ? loadPuzzleProgress('daily', getDailyStorageId(dailyInfo.dailyKey, puzzle.id))
        : practice?.progress;
      const loaded =
        saved && saved.puzzleId === puzzle.id
          ? restoreWinningLanguage(saved)
          : createFreshProgress(
              puzzle,
              nextMode,
              replay?.language ?? getInitialLanguage(),
              nextMode === 'daily' ? dailyInfo.dailyKey : undefined,
            );

      setMode(nextMode);
      if (nextMode === 'practice') {
        if (replay) {
          setPracticeEntry({ mode: 'practice', idOrDate: newReplayKey() });
        } else if (practice) {
          setPracticeEntry({ mode: practice.mode, idOrDate: practice.idOrDate });
        } else {
          setPracticeEntry({ mode: 'practice', idOrDate: puzzle.id });
        }
      }
      setActivePuzzleId(puzzle.id);
      setProgress(replay?.code !== undefined ? withSubmissionDraft(loaded, replay.language, replay.code) : loaded);
      setSelectedTestIdx(0);
      setLiveCompileError(null);
      setAnimatingRowIdx(null);
      setShakeRowIdx(null);
      setNewlyEarnedBadges([]);
      setResultsOpen(false);
    },
    [dailyInfo.dailyKey],
  );

  const handleSelectDaily = () => {
    loadPuzzleView('daily', dailyInfo.puzzle);
  };

  const handleSelectPracticePuzzle = (puzzleId: string) => {
    const found = allPuzzles.find((p) => p.id === puzzleId);
    if (!found) return;
    loadPuzzleView('practice', found);
  };

  const handlePickRandomPractice = () => {
    const unsolved = allPuzzles.filter(
      (p) => !stats.solvedPuzzleIds.includes(p.id) && p.id !== activePuzzle.id,
    );
    const pool =
      unsolved.length > 0 ? unsolved : allPuzzles.filter((p) => p.id !== activePuzzle.id);
    const pick = pool[Math.floor(Math.random() * pool.length)] ?? allPuzzles[0];
    loadPuzzleView('practice', pick);
  };

  const handleRetryPractice = () => {
    if (mode !== 'practice') return;
    const fresh = createFreshProgress(activePuzzle, 'practice', progress.language);
    setPracticeEntry({
      mode: 'practice',
      idOrDate: storageMode === 'practice' && storageId ? storageId : activePuzzle.id,
    });
    setProgress(fresh);
    setLiveCompileError(null);
    setSelectedTestIdx(0);
    setResultsOpen(false);
  };

  const currentCode =
    progress.drafts[progress.language] ?? starterFor(activePuzzle, progress.language);

  const handleCodeChange = useCallback((nextCode: string) => {
    setProgress((prev) => prev.status !== 'playing' ? prev : {
      ...prev,
      drafts: { ...prev.drafts, [prev.language]: nextCode },
    });
  }, []);

  const handleLanguageChange = (nextLang: Language) => {
    try {
      localStorage.setItem(LANG_PREF_KEY, nextLang);
    } catch {
      // ignore
    }
    setProgress((prev) => ({
      ...prev,
      language: nextLang,
      drafts: {
        ...prev.drafts,
        [nextLang]: prev.drafts[nextLang] ?? starterFor(activePuzzle, nextLang),
      },
    }));
    setLiveCompileError(null);
  };

  const handleLoadSubmission = (submission: Submission) => {
    if (isRunning) return;
    if (progress.status === 'playing') {
      const target = LANGUAGE_LABELS[submission.language];
      if (hasUnsavedChanges(activePuzzle, progress, submission.language, submissions)) {
        if (!window.confirm(`Replace your unsaved ${target} changes with this submission?`)) return;
      } else if (submission.language !== progress.language &&
                 hasUnsavedChanges(activePuzzle, progress, progress.language, submissions)) {
        const current = LANGUAGE_LABELS[progress.language];
        if (!window.confirm(`Load this ${target} submission? Your unsaved ${current} changes will stay in the ${current} tab.`)) return;
      }
      setProgress(prev => withSubmissionDraft(prev, submission.language, submission.code));
      setLiveCompileError(null);
    } else {
      loadPuzzleView('practice', activePuzzle, submission);
    }
    setSubmissionsOpen(false);
  };

  const handleResetStarter = () => {
    if (progress.status === 'won') {
      loadPuzzleView('practice', activePuzzle, { language: progress.language });
      pushToast('New practice run. Your solution is saved in Submissions.');
      return;
    }
    setProgress((prev) => ({
      ...prev,
      drafts: { ...prev.drafts, [prev.language]: starterFor(activePuzzle, prev.language) },
    }));
    setLiveCompileError(null);
    pushToast('Reset to starter template.');
  };

  const handleToggleTheme = () => {
    const meta = document.querySelector<HTMLMetaElement>('meta[name="color-scheme"]');
    if (!meta) return;
    const systemDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
    const currentRendered =
      meta.content === 'dark' || meta.content === 'light'
        ? meta.content
        : systemDark
          ? 'dark'
          : 'light';
    const target = currentRendered === 'dark' ? 'light' : 'dark';
    const matchesSystem = (target === 'dark') === systemDark;

    if (matchesSystem) {
      try {
        localStorage.removeItem(THEME_STORAGE_KEY);
      } catch {
        // ignore
      }
      meta.content = 'light dark';
    } else {
      try {
        localStorage.setItem(THEME_STORAGE_KEY, target);
      } catch {
        // ignore
      }
      meta.content = target;
    }
    setIsDark(getEffectiveDark());
  };

  const handleSignIn = async () => {
    setAuthBusy(true);
    try {
      await signInWithGoogle();
      pushToast('Signed in — syncing progress across devices.', 'success');
    } catch (err) {
      const code = (err as { code?: string })?.code ?? '';
      if (code === 'auth/popup-closed-by-user' || code === 'auth/cancelled-popup-request') {
        return;
      }
      if (code === 'auth/unauthorized-domain') {
        pushToast('Add this domain to Firebase Auth Authorized Domains.', 'warn');
      } else {
        pushToast('Sign-in failed. Please try again.', 'warn');
      }
    } finally {
      setAuthBusy(false);
    }
  };

  const handleSignOut = async () => {
    try {
      await signOutUser();
      pushToast('Signed out.');
    } catch {
      pushToast('Could not sign out.', 'warn');
    }
  };

  const handleUnlockHint = () => {
    if (progress.hintsUnlocked >= activePuzzle.hints.length) return;
    const nextProgress: PuzzleProgress = {
      ...progress,
      hintsUnlocked: Math.min(activePuzzle.hints.length, progress.hintsUnlocked + 1),
    };
    setProgress(nextProgress);
    if (authUserRef.current) {
      void pushProgressToCloud(authUserRef.current.uid, storageMode, storageId, nextProgress).catch(() => {});
    }
  };

  const fnNameForLang =
    progress.language === 'python'
      ? activePuzzle.pythonFunctionName
      : activePuzzle.functionName;

  const handleSubmitAttempt = useCallback(async () => {
    if (isRunning || progress.status !== 'playing') return;
    if (progress.attempts.length >= MAX_ATTEMPTS) return;

    setIsRunning(true);
    setLiveCompileError(null);

    try {
      const response = await codeRunner.run(
        progress.language,
        currentCode,
        fnNameForLang,
        activePuzzle,
      );

      // A cold compiler download can outlast a switch to another puzzle.
      if (storageIdRef.current !== storageId || storageModeRef.current !== storageMode ||
          progressRef.current.puzzleId !== activePuzzle.id) return;

      // Syntax/compile errors don't consume an attempt — they shake the active row so players fix typos fairly!
      if (response.compileError) {
        setLiveCompileError(response.compileError);
        const rowIdx = progress.attempts.length;
        setShakeRowIdx(rowIdx);
        window.setTimeout(() => setShakeRowIdx(null), 500);
        pushToast('Could not run code — no attempt spent.', 'warn');
        return;
      }

      const evaluated = evaluateTestResults(
        activePuzzle.tests,
        response.executions,
        activePuzzle.compareMode,
      );

      const attemptNumber = progress.attempts.length + 1;
      const attemptRecord: AttemptRecord = {
        attemptNumber,
        language: progress.language,
        results: evaluated,
        timestamp: Date.now(),
        totalMs: response.totalMs,
      };

      const allPassed = evaluated.every((r) => r.state === 'pass');
      const outOfTries = attemptNumber >= MAX_ATTEMPTS;
      const nextStatus: PuzzleProgress['status'] = allPassed
        ? 'won'
        : outOfTries
          ? 'lost'
          : 'playing';

      const rowIndex = attemptNumber - 1;
      setAnimatingRowIdx(rowIndex);

      const firstNonPass = evaluated.findIndex((r) => r.state !== 'pass');
      if (firstNonPass >= 0) {
        setSelectedTestIdx(firstNonPass);
      }

      const isDailyRun = mode === 'daily' && storageMode === 'daily';
      let nextProgress: PuzzleProgress = {
        ...progress,
        mode: isDailyRun ? 'daily' : 'practice',
        dailyKey: isDailyRun ? (progress.dailyKey ?? dailyInfo.dailyKey) : undefined,
        drafts: { ...progress.drafts, [progress.language]: currentCode },
        status: nextStatus,
        attempts: [...progress.attempts, attemptRecord],
        completedAt: nextStatus !== 'playing' ? Date.now() : undefined,
      };

      if (nextStatus !== 'playing') {
        // Replaying a solved question shouldn't award the same XP twice.
        if (!isReplayKey(storageId)) {
          const outcome = applyCompletedGameToStats(stats, activePuzzle, nextProgress);
          if (outcome.xpBreakdown) {
            nextProgress = {
              ...nextProgress,
              xpEarned: outcome.xpBreakdown.total,
              xpBreakdown: outcome.xpBreakdown,
            };
          }
          setStats(outcome.nextStats);
          setNewlyEarnedBadges(outcome.newBadges);

          if (authUserRef.current) {
            void pushStatsToCloud(authUserRef.current.uid, outcome.nextStats).catch(() => {});
          }
        }

        if (nextStatus === 'won') {
          window.setTimeout(() => launchConfetti(), 560);
        }
        window.setTimeout(() => {
          if (progressRef.current.completedAt === nextProgress.completedAt) setResultsOpen(true);
        }, 880);
      } else {
        const passCount = evaluated.filter((r) => r.state === 'pass').length;
        const closeCount = evaluated.filter((r) => r.state === 'close').length;
        const msg =
          closeCount > 0
            ? `${passCount}/5 green, ${closeCount} yellow close — inspect tiles for clues!`
            : `${passCount}/5 tests passed — ${MAX_ATTEMPTS - attemptNumber} tries left.`;
        window.setTimeout(() => pushToast(msg, closeCount > 0 ? 'info' : 'warn'), 550);
      }

      setProgress(nextProgress);
      if (authUserRef.current) {
        void pushProgressToCloud(authUserRef.current.uid, storageMode, storageId, nextProgress).catch(() => {});
      }
      window.setTimeout(() => setAnimatingRowIdx(null), 950);
    } finally {
      setIsRunning(false);
    }
  }, [activePuzzle, currentCode, dailyInfo.dailyKey, fnNameForLang, isRunning, mode, storageMode, progress, pushToast, stats, storageId]);

  const latestAttempt = progress.attempts.at(-1) ?? null;
  const inspectorResults = latestAttempt?.results ?? null;
  const anyModalOpen = resultsOpen || statsOpen || archiveOpen || submissionsOpen;
  const resetLabel = progress.status === 'won'
    ? 'Reset to starter template in a new practice run'
    : 'Reset code to starter template';

  const dailySaved =
    storageMode === 'daily' && storageId === dailyStorageId
      ? progress
      : loadPuzzleProgress('daily', dailyStorageId);
  const dailyCompleted = dailySaved?.status === 'won';

  const summaryProgress =
    progress.status !== 'playing' ? progress : latestCompleted?.progress ?? null;
  const summaryDailyNumber =
    (summaryProgress?.dailyKey && getDailyNumberForKey(summaryProgress.dailyKey)) ||
    dailyInfo.dailyNumber;

  return (
    <div className="app-shell">
      <a href="#puzzle-heading" className="skip-link visually-hidden">
        Skip to puzzle
      </a>

      <HeaderBar
        mode={mode}
        dailyCompleted={Boolean(dailyCompleted)}
        dailyKey={dailyInfo.dailyKey}
        stats={stats}
        isDark={isDark}
        authAvailable={authAvailable}
        authUser={authUser}
        authBusy={authBusy}
        onSelectDaily={handleSelectDaily}
        onOpenArchive={() => setArchiveOpen(true)}
        onToggleTheme={handleToggleTheme}
        onOpenStats={() => setStatsOpen(true)}
        onSignIn={handleSignIn}
        onSignOut={handleSignOut}
      />

      <main className="workspace">
        <ProblemPanel
          puzzle={activePuzzle}
          attempts={progress.attempts}
          status={progress.status}
          elapsedSeconds={progress.elapsedSeconds}
          hintsUnlocked={progress.hintsUnlocked}
          selectedTestIdx={selectedTestIdx}
          animatingRowIdx={animatingRowIdx}
          shakeRowIdx={shakeRowIdx}
          onSelectTest={setSelectedTestIdx}
          onUnlockHint={handleUnlockHint}
          onOpenResults={() => setResultsOpen(true)}
          canViewSummary={summaryProgress !== null}
        />

        <section className="editor-pane" aria-label="Code editor and test runner">
          <div className="editor-toolbar">
            <div className="lang-switcher" role="group" aria-label="Programming language">
              {LANGUAGES.map((lang) => (
                <button
                  key={lang}
                  type="button"
                  className={`lang-pill ${progress.language === lang ? 'is-active' : ''}`}
                  aria-pressed={progress.language === lang}
                  disabled={isRunning}
                  onClick={() => handleLanguageChange(lang)}
                >
                  {LANGUAGE_LABELS[lang]}
                </button>
              ))}
            </div>

            <div className="editor-toolbar__right">
              {progress.language === 'python' && (
                <span className={`runtime-badge runtime-badge--${pyStatus}`}>
                  {pyStatus === 'loading' && (
                    <>
                      <Loader2 size={12} className="spin" aria-hidden="true" />
                      <span>Loading Py3…</span>
                    </>
                  )}
                  {pyStatus === 'ready' && <span>Py3 Ready</span>}
                  {pyStatus === 'error' && <span>Py3 Offline</span>}
                  {pyStatus === 'idle' && <span>Py3 WASM</span>}
                </span>
              )}

              <button
                type="button"
                className="icon-btn icon-btn--sm"
                onClick={handleResetStarter}
                disabled={isRunning || progress.status === 'lost'}
                aria-label={resetLabel}
                title={resetLabel}
              >
                <RotateCcw size={15} aria-hidden="true" />
              </button>
            </div>
          </div>

          <div className="editor-frame">
            <CodeEditor
              key={`${storageMode}:${storageId}:${activePuzzle.id}:${progress.language}`}
              value={currentCode}
              language={progress.language}
              isDark={isDark}
              readOnly={isRunning || progress.status !== 'playing'}
              onChange={handleCodeChange}
              onSubmitShortcut={handleSubmitAttempt}
            />
          </div>

          <div className="action-bar">
            {submissions.length > 0 && (
              <button
                type="button"
                className="btn btn--subtle"
                disabled={isRunning}
                onClick={() => setSubmissionsOpen(true)}
              >
                <History size={15} aria-hidden="true" />
                <span>Submissions ({submissions.length})</span>
              </button>
            )}
            <button
              type="button"
              className="btn btn--primary"
              onClick={handleSubmitAttempt}
              disabled={isRunning || progress.status !== 'playing'}
            >
              {isRunning ? (
                <Loader2 size={15} className="spin" aria-hidden="true" />
              ) : (
                <Send size={15} aria-hidden="true" />
              )}
              <span>
                {isRunning ? 'Running tests…' : progress.status === 'won'
                  ? 'Solved!'
                  : progress.status === 'lost'
                    ? 'Out of Tries'
                    : `Submit Attempt (${progress.attempts.length + 1}/${MAX_ATTEMPTS})`}
              </span>
            </button>
          </div>

          <TestInspector
            tests={activePuzzle.tests}
            selectedIdx={selectedTestIdx}
            onSelect={setSelectedTestIdx}
            latestResults={inspectorResults}
            compileError={liveCompileError}
            attempts={progress.attempts}
            status={progress.status}
          />
        </section>
      </main>

      <ToastHost toasts={toasts} onDismiss={dismissToast} suppressed={anyModalOpen} />

      <ResultsModal
        open={resultsOpen && summaryProgress !== null}
        onClose={() => setResultsOpen(false)}
        puzzle={activePuzzle}
        progress={summaryProgress ?? progress}
        stats={stats}
        dailyNumber={summaryDailyNumber}
        newlyEarnedBadges={newlyEarnedBadges}
        onPlayRandomPractice={handlePickRandomPractice}
        onRetryPractice={handleRetryPractice}
      />

      <StatsModal open={statsOpen} onClose={() => setStatsOpen(false)} stats={stats} dailyKey={dailyInfo.dailyKey} />

      <SubmissionsModal
        open={submissionsOpen}
        onClose={() => setSubmissionsOpen(false)}
        puzzleTitle={activePuzzle.title}
        submissions={submissions}
        onLoad={handleLoadSubmission}
      />

      <ArchiveModal
        open={archiveOpen}
        onClose={() => setArchiveOpen(false)}
        puzzles={allPuzzles}
        activePuzzleId={activePuzzle.id}
        solvedIds={stats.solvedPuzzleIds}
        dailyPuzzleId={dailyInfo.puzzle.id}
        onSelectPuzzle={handleSelectPracticePuzzle}
        onPickRandom={handlePickRandomPractice}
      />
    </div>
  );
}
