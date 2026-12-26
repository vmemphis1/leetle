import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { ProblemPanel } from '../components/ProblemPanel';
import { ResultsModal } from '../components/ResultsModal';
import { PUZZLES } from '../data/puzzles';
import type { Language, Puzzle, PuzzleProgress } from '../types';
import { createInitialStats } from '../utils/gamification';

const [puzzle] = PUZZLES;
const text = (html: string) => html.replace(/<[^>]+>/g, '');

function render(
  status: 'won' | 'lost',
  mode: PuzzleProgress['mode'],
  { shown = puzzle, language = 'java' as Language, open = true } = {},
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
