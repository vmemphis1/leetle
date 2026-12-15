import { Check, Lock, LockOpen, Minus, X } from 'lucide-react';
import type { AttemptRecord, TestCase, TileState } from '../types';
import { MAX_ATTEMPTS } from '../utils/gamification';

interface WordleGridProps {
  tests: [TestCase, TestCase, TestCase, TestCase, TestCase];
  attempts: AttemptRecord[];
  selectedTestIdx: number;
  animatingRowIdx: number | null;
  shakeRowIdx: number | null;
  status: 'playing' | 'won' | 'lost';
  onSelectTest: (index: number) => void;
}

const COL_SHORT = ['T1', 'T2', 'T3', 'T4', 'T5'];

function stateLabel(state: TileState): string {
  if (state === 'pass') return 'Passed';
  if (state === 'close') return 'Close (near miss)';
  if (state === 'fail') return 'Failed';
  return 'Pending';
}

export function WordleGrid({
  tests,
  attempts,
  selectedTestIdx,
  animatingRowIdx,
  shakeRowIdx,
  status,
  onSelectTest,
}: WordleGridProps) {
  const activeRow = status === 'playing' ? attempts.length : -1;

  // Determine whether a hidden column has been probed at least once
  const probedCount = (colIdx: number) => {
    let misses = 0;
    for (const att of attempts) {
      const r = att.results[colIdx];
      if (r && r.state !== 'pass') misses++;
    }
    return misses;
  };

  return (
    <section className="wordle-board" aria-label="Attempt grid">
      <div className="wordle-board__col-headers" role="row">
        <span className="wordle-board__row-num-head" aria-hidden="true">
          #
        </span>
        {tests.map((tc, colIdx) => {
          const isSelected = selectedTestIdx === colIdx;
          const unlocked = !tc.hidden || status !== 'playing' || probedCount(colIdx) > 0;
          return (
            <button
              key={tc.id}
              type="button"
              className={`wordle-col-head ${isSelected ? 'is-selected' : ''}`}
              onClick={() => onSelectTest(colIdx)}
              aria-pressed={isSelected}
              aria-label={`Inspect ${tc.label}${tc.hidden && !unlocked ? ' (hidden)' : ''}`}
            >
              <span>{COL_SHORT[colIdx]}</span>
              {tc.hidden &&
                (unlocked ? (
                  <LockOpen size={11} aria-hidden="true" className="wordle-col-head__lock is-open" />
                ) : (
                  <Lock size={11} aria-hidden="true" className="wordle-col-head__lock" />
                ))}
            </button>
          );
        })}
      </div>

      <div className="wordle-board__rows">
        {Array.from({ length: MAX_ATTEMPTS }, (_, rowIdx) => {
          const attempt = attempts[rowIdx];
          const isActive = rowIdx === activeRow;
          const isAnimating = rowIdx === animatingRowIdx;
          const isShaking = rowIdx === shakeRowIdx;

          return (
            <div
              key={rowIdx}
              className={`wordle-row ${isActive ? 'is-active' : ''} ${isShaking ? 'is-shaking' : ''}`}
              role="row"
              aria-label={`Attempt ${rowIdx + 1} of ${MAX_ATTEMPTS}`}
            >
              <span className="wordle-row__index" aria-hidden="true">
                {rowIdx + 1}
              </span>
              {tests.map((tc, colIdx) => {
                const res = attempt?.results[colIdx];
                const state: TileState = res ? res.state : 'empty';
                const isSelected = selectedTestIdx === colIdx;

                return (
                  <button
                    key={tc.id}
                    type="button"
                    className={`wordle-tile wordle-tile--${state} ${isSelected ? 'is-col-selected' : ''} ${isAnimating ? 'is-flipping' : ''}`}
                    style={{ '--tile-delay': `${colIdx * 115}ms` } as React.CSSProperties}
                    onClick={() => onSelectTest(colIdx)}
                    aria-label={`Attempt ${rowIdx + 1}, ${tc.label}: ${stateLabel(state)}`}
                  >
                    {state === 'pass' && <Check size={18} strokeWidth={3} aria-hidden="true" />}
                    {state === 'close' && <Minus size={18} strokeWidth={3} aria-hidden="true" />}
                    {state === 'fail' && <X size={18} strokeWidth={3} aria-hidden="true" />}
                    {state === 'empty' && (
                      <span className="wordle-tile__dot" aria-hidden="true">
                        {isActive ? '•' : ''}
                      </span>
                    )}
                  </button>
                );
              })}
            </div>
          );
        })}
      </div>
    </section>
  );
}
