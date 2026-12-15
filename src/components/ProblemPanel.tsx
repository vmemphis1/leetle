import { Fragment } from 'react';
import { Clock, Lightbulb, Sparkles, Target } from 'lucide-react';
import type { AttemptRecord, Puzzle } from '../types';
import { formatDuration } from '../utils/daily';
import { WordleGrid } from './WordleGrid';

interface ProblemPanelProps {
  puzzle: Puzzle;
  mode: 'daily' | 'practice';
  dailyNumber: number;
  attempts: AttemptRecord[];
  status: 'playing' | 'won' | 'lost';
  elapsedSeconds: number;
  hintsUnlocked: number;
  selectedTestIdx: number;
  animatingRowIdx: number | null;
  shakeRowIdx: number | null;
  onSelectTest: (index: number) => void;
  onUnlockHint: () => void;
  onOpenResults: () => void;
}

function renderInlineCode(text: string) {
  const parts = text.split(/(`[^`]+`)/g);
  return parts.map((part, idx) => {
    if (part.startsWith('`') && part.endsWith('`') && part.length > 2) {
      return <code key={idx}>{part.slice(1, -1)}</code>;
    }
    return <Fragment key={idx}>{part}</Fragment>;
  });
}

export function ProblemPanel({
  puzzle,
  mode,
  dailyNumber,
  attempts,
  status,
  elapsedSeconds,
  hintsUnlocked,
  selectedTestIdx,
  animatingRowIdx,
  shakeRowIdx,
  onSelectTest,
  onUnlockHint,
  onOpenResults,
}: ProblemPanelProps) {
  const difficultyClass = puzzle.difficulty.toLowerCase();

  return (
    <section className="problem-pane" aria-labelledby="puzzle-heading">
      <div className="problem-header">
        <div className="problem-header__top">
          <div className="problem-header__badges">
            <span className="pill pill--mode">
              {mode === 'daily' ? `Daily #${dailyNumber}` : `Practice #${puzzle.number}`}
            </span>
            <span className={`pill pill--${difficultyClass}`}>{puzzle.difficulty}</span>
            <span className="pill pill--muted">{puzzle.topic}</span>
          </div>
          <div className="problem-header__metrics">
            <span className="metric-inline" aria-label={`Target par ${puzzle.parAttempts} attempts`}>
              <Target size={13} aria-hidden="true" />
              Par {puzzle.parAttempts}
            </span>
            <span className="metric-inline metric-inline--mono" aria-label={`Elapsed time ${formatDuration(elapsedSeconds)}`}>
              <Clock size={13} aria-hidden="true" />
              {formatDuration(elapsedSeconds)}
            </span>
          </div>
        </div>

        <div className="problem-header__title-row">
          <h1 id="puzzle-heading" tabIndex={-1} className="problem-title">
            {puzzle.title}
          </h1>
          {status !== 'playing' && (
            <button type="button" className="btn btn--subtle btn--sm" onClick={onOpenResults}>
              <Sparkles size={14} aria-hidden="true" />
              <span>Summary</span>
            </button>
          )}
        </div>
      </div>

      <WordleGrid
        tests={puzzle.tests}
        attempts={attempts}
        selectedTestIdx={selectedTestIdx}
        animatingRowIdx={animatingRowIdx}
        shakeRowIdx={shakeRowIdx}
        status={status}
        onSelectTest={onSelectTest}
      />

      <div className="problem-brief">
        <p className="problem-description">{renderInlineCode(puzzle.description)}</p>

        <div className="problem-examples">
          {puzzle.tests.slice(0, 2).map((tc, idx) => (
            <button
              key={tc.id}
              type="button"
              className={`example-card ${selectedTestIdx === idx ? 'is-selected' : ''}`}
              onClick={() => onSelectTest(idx)}
            >
              <span className="example-card__label">{tc.label}</span>
              <code className="example-card__io">
                {tc.inputDisplay} → <strong>{tc.expectedDisplay}</strong>
              </code>
            </button>
          ))}
        </div>

        <details className="disclosure">
          <summary className="disclosure__summary">Constraints</summary>
          <ul className="constraints-list">
            {puzzle.constraints.map((c) => (
              <li key={c}>
                <code>{c}</code>
              </li>
            ))}
          </ul>
        </details>

        <details className="disclosure">
          <summary className="disclosure__summary">
            <span className="disclosure__label-group">
              <Lightbulb size={14} aria-hidden="true" />
              <span>Hint Vault ({hintsUnlocked}/2)</span>
            </span>
            {hintsUnlocked === 0 && status === 'playing' && (
              <span className="disclosure__tag">+30 XP No-Hint Bonus active</span>
            )}
          </summary>
          <div className="hint-vault">
            {puzzle.hints.map((hint, idx) => {
              const isRevealed = idx < hintsUnlocked || status !== 'playing';
              return (
                <div key={idx} className={`hint-item ${isRevealed ? 'is-open' : ''}`}>
                  {isRevealed ? (
                    <p>
                      <strong>Hint {idx + 1}:</strong> {hint}
                    </p>
                  ) : idx === hintsUnlocked ? (
                    <button type="button" className="btn btn--subtle btn--sm" onClick={onUnlockHint}>
                      <Lightbulb size={14} aria-hidden="true" />
                      <span>
                        Reveal Hint {idx + 1}
                        {hintsUnlocked === 0 ? ' (forfeits +30 No-Hint XP)' : ''}
                      </span>
                    </button>
                  ) : (
                    <p className="hint-item__locked">Unlock Hint 1 first.</p>
                  )}
                </div>
              );
            })}
          </div>
        </details>
      </div>
    </section>
  );
}
