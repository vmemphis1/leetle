import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { HeaderBar } from '../components/HeaderBar';
import { ProblemPanel } from '../components/ProblemPanel';
import { ResultsModal } from '../components/ResultsModal';
import { StatsModal } from '../components/StatsModal';
import { PUZZLES } from '../data/puzzles';
import type { Language, PlayerStats, Puzzle, PuzzleProgress, XpBreakdown } from '../types';
import { createInitialStats } from '../utils/gamification';

const [puzzle] = PUZZLES;
const text = (html: string) => html.replace(/<[^>]+>/g, '');

function render(
  status: 'won' | 'lost',
  mode: PuzzleProgress['mode'],
  {
    shown = puzzle,
    language = 'java' as Language,
    open = true,
    xpBreakdown,
  }: {
    shown?: Puzzle;
    language?: Language;
    open?: boolean;
    xpBreakdown?: XpBreakdown;
  } = {},
) {
  const progress: PuzzleProgress = {
    puzzleId: shown.id,
    mode,
    status,
    language,
    drafts: {},
    attempts: [{ attemptNumber: 1, language, results: [], timestamp: 200, totalMs: 1 }],
    hintsUnlocked: 0,
    elapsedSeconds: 1,
    startedAt: 100,
    completedAt: 200,
    xpBreakdown,
  };
  return renderToStaticMarkup(
    createElement(ResultsModal, {
      open,
      onClose: vi.fn(),
      puzzle: shown,
      progress,
      stats: createInitialStats(),
      dailyNumber: 1,
      newlyEarnedBadges: [],
      onPlayRandomPractice: vi.fn(),
      onRetryPractice: vi.fn(),
    }),
  );
}

describe('results window', () => {
  it('explains the algorithm with its time and space complexity', () => {
    const { approach, steps, time, space } = puzzle.explanation!;
    const html = text(render('won', 'daily'));
    for (const part of [approach, ...steps, time.order, time.reason, space.order, space.reason]) {
      expect(html).toContain(text(renderToStaticMarkup(part.replaceAll('`', ''))));
    }
  });

  it.each([
    ['won', 'daily', true],
    ['won', 'practice', true],
    ['lost', 'daily', true],
    ['lost', 'practice', false],
  ] as const)('after a %s %s puzzle, the explanation starts open: %s', (status, mode, open) => {
    expect(render(status, mode)).toContain(
      `<details class="disclosure"${open ? ' open=""' : ''}><summary class="disclosure__summary">How It Works`,
    );
  });

  it.each(['c', 'cpp', 'java', 'python'] as const)('shows the reference solution in %s', (language) => {
    const html = render('won', 'daily', { language });
    expect(html).toContain(renderToStaticMarkup(puzzle.referenceSolution[language]!));
  });

  it('falls back to Python and leaves out the explanation for puzzles saved earlier', () => {
    const { javascript, typescript, python } = puzzle.referenceSolution;
    const older: Puzzle = { ...puzzle, referenceSolution: { javascript, typescript, python }, explanation: undefined };
    const html = render('won', 'daily', { shown: older });
    expect(html).toContain('View Reference Solution (Python)');
    expect(html).toContain(renderToStaticMarkup(python));
    expect(html).not.toContain('How It Works');
  });

  it('keeps answers out of the page until it opens', () => {
    const html = render('won', 'daily', { open: false });
    expect(html).not.toContain('How It Works');
    expect(html).not.toContain('Reference Solution');
  });

  it('shows the streak multiplier pill only for daily wins', () => {
    const xpBreakdown: XpBreakdown = {
      base: 100,
      efficiency: 125,
      speed: 40,
      noHint: 30,
      streakMultiplier: 1.2,
      total: 354,
    };
    expect(text(render('won', 'daily', { xpBreakdown }))).toContain('Streak ×1.2');
    expect(text(render('won', 'practice', { xpBreakdown }))).not.toContain('Streak ×');
  });
});

describe('active daily streak display', () => {
  const renderHeader = (stats: PlayerStats, dailyKey: string) =>
    renderToStaticMarkup(
      createElement(HeaderBar, {
        mode: 'daily',
        dailyCompleted: false,
        dailyKey,
        stats,
        isDark: false,
        authAvailable: false,
        authUser: null,
        authBusy: false,
        onSelectDaily: vi.fn(),
        onOpenArchive: vi.fn(),
        onToggleTheme: vi.fn(),
        onOpenStats: vi.fn(),
        onSignIn: vi.fn(),
        onSignOut: vi.fn(),
      }),
    );

  const renderStats = (stats: PlayerStats, dailyKey: string) =>
    renderToStaticMarkup(
      createElement(StatsModal, {
        open: true,
        onClose: vi.fn(),
        stats,
        dailyKey,
      }),
    );

  it('shows active daily streak when last solved today or yesterday, and 0 when expired', () => {
    const base: PlayerStats = {
      ...createInitialStats(),
      dailyStreak: 4,
      maxStreak: 6,
      lastDailySolvedKey: '2026-12-27',
    };

    for (const todayKey of ['2026-12-27', '2026-12-28']) {
      const headerHtml = renderHeader(base, todayKey);
      expect(headerHtml).toContain('Daily streak 4 days');
      expect(headerHtml).toContain('stat-chip__flame is-lit');
      expect(headerHtml).toContain('<span class="stat-chip__num">4</span>');

      const statsHtml = renderStats(base, todayKey);
      expect(statsHtml).toContain('<span class="kpi-box__val">4</span><span class="kpi-box__label">Daily Streak</span>');
      expect(statsHtml).toContain('<span class="kpi-box__val">6</span><span class="kpi-box__label">Best Streak</span>');
    }

    const expiredHeader = renderHeader(base, '2026-12-29');
    expect(expiredHeader).toContain('Daily streak 0 days');
    expect(expiredHeader).not.toContain('is-lit');
    expect(expiredHeader).toContain('<span class="stat-chip__num">0</span>');

    const expiredStats = renderStats(base, '2026-12-29');
    expect(expiredStats).toContain('<span class="kpi-box__val">0</span><span class="kpi-box__label">Daily Streak</span>');
    expect(expiredStats).toContain('<span class="kpi-box__val">6</span><span class="kpi-box__label">Best Streak</span>');
  });
});

describe('problem panel summary button', () => {
  const renderPanel = (canViewSummary: boolean) =>
    renderToStaticMarkup(
      createElement(ProblemPanel, {
        puzzle,
        attempts: [],
        status: 'playing',
        elapsedSeconds: 0,
        hintsUnlocked: 0,
        selectedTestIdx: 0,
        animatingRowIdx: null,
        shakeRowIdx: null,
        onSelectTest: vi.fn(),
        onUnlockHint: vi.fn(),
        onOpenResults: vi.fn(),
        canViewSummary,
      }),
    );

  it('shows the Summary button while playing when a completed summary exists', () => {
    expect(renderPanel(true)).toContain('>Summary<');
  });

  it('hides the Summary button while playing when no completed summary exists', () => {
    expect(renderPanel(false)).not.toContain('>Summary<');
  });
});
