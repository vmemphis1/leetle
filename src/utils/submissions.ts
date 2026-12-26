import { starterFor } from '../engine/compiled';
import { isLanguage, type Language, type Puzzle, type PuzzleProgress } from '../types';
import { loadAllLocalProgress } from './gamification';

export interface Submission {
  language: Language;
  code: string;
  timestamp: number;
  mode: PuzzleProgress['mode'];
  attempts: number;
}

export function winningSubmission(progress: PuzzleProgress): Submission | null {
  if (progress.status !== 'won') return null;
  // Players can browse other language tabs after winning.
  const last = progress.attempts.at(-1);
  const language = last?.language ?? progress.language;
  const code = progress.drafts[language];
  if (!isLanguage(language) || typeof code !== 'string' || !code.trim()) return null;
  return {
    language,
    code,
    timestamp: last?.timestamp ?? progress.completedAt ?? progress.startedAt,
    mode: progress.mode,
    attempts: progress.attempts.length,
  };
}

export function restoreWinningLanguage(progress: PuzzleProgress): PuzzleProgress {
  const submission = winningSubmission(progress);
  return submission ? { ...progress, language: submission.language } : progress;
}

// Drafts autosave on every keystroke. Only starters and successful submissions
// can be restored from the editor after a draft is replaced.
export function hasUnsavedChanges(
  puzzle: Puzzle,
  progress: PuzzleProgress,
  language: Language,
  submissions: Submission[],
): boolean {
  const draft = progress.drafts[language];
  if (progress.status !== 'playing' || draft === undefined || draft === starterFor(puzzle, language)) {
    return false;
  }
  return !submissions.some(saved => saved.language === language && saved.code === draft);
}

export function withSubmissionDraft(progress: PuzzleProgress, language: Language, code: string): PuzzleProgress {
  if (progress.status !== 'playing') return progress;
  return { ...progress, language, drafts: { ...progress.drafts, [language]: code } };
}

// Each replay gets a fresh practice document. Completed games stay intact in
// local storage and sync through the same Firestore path as the original run.
export function newReplayKey(): string {
  return `replay_${crypto.randomUUID()}`;
}

export function isReplayKey(key: string): boolean {
  return key.startsWith('replay_');
}

export type StoredProgressEntry = ReturnType<typeof loadAllLocalProgress>[number];

export function loadLatestPractice(puzzleId: string) {
  return loadAllLocalProgress()
    .filter(entry => entry.mode === 'practice' && entry.progress.puzzleId === puzzleId)
    .sort((a, b) => b.progress.startedAt - a.progress.startedAt)[0];
}

export function loadLatestCompleted(puzzleId: string): StoredProgressEntry | undefined {
  const wonEntries = loadAllLocalProgress().filter(
    entry => entry.progress.puzzleId === puzzleId && entry.progress.status === 'won',
  );
  if (wonEntries.length === 0) return undefined;

  const withCode = wonEntries
    .map(entry => ({ entry, submission: winningSubmission(entry.progress) }))
    .filter((item): item is { entry: StoredProgressEntry; submission: Submission } => item.submission !== null)
    .sort((a, b) => b.submission.timestamp - a.submission.timestamp);
  if (withCode.length > 0) return withCode[0].entry;

  const completedTimestamp = (progress: PuzzleProgress) =>
    progress.attempts.at(-1)?.timestamp ?? progress.completedAt ?? progress.startedAt;
  return wonEntries.sort((a, b) => completedTimestamp(b.progress) - completedTimestamp(a.progress))[0];
}

export function selectPracticeEntry(puzzleId: string): StoredProgressEntry | undefined {
  return loadLatestCompleted(puzzleId) ?? loadLatestPractice(puzzleId);
}

export function loadSubmissions(puzzleId: string): Submission[] {
  return loadAllLocalProgress()
    .filter(entry => entry.progress.puzzleId === puzzleId)
    .map(entry => winningSubmission(entry.progress))
    .filter(submission => submission !== null)
    .sort((a, b) => b.timestamp - a.timestamp);
}
