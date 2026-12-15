import { useState } from 'react';
import { CheckCircle2, Shuffle } from 'lucide-react';
import type { Difficulty, Puzzle } from '../types';
import { ModalDialog } from './ModalDialog';

interface ArchiveModalProps {
  open: boolean;
  onClose: () => void;
  puzzles: Puzzle[];
  activePuzzleId: string;
  solvedIds: string[];
  dailyPuzzleId: string;
  onSelectPuzzle: (puzzleId: string) => void;
  onPickRandom: () => void;
}

const FILTERS: Array<'All' | Difficulty> = ['All', 'Easy', 'Medium', 'Hard'];

export function ArchiveModal({
  open,
  onClose,
  puzzles,
  activePuzzleId,
  solvedIds,
  dailyPuzzleId,
  onSelectPuzzle,
  onPickRandom,
}: ArchiveModalProps) {
  const [filter, setFilter] = useState<'All' | Difficulty>('All');

  const filtered =
    filter === 'All' ? puzzles : puzzles.filter((p) => p.difficulty === filter);

  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title="Practice Archive"
      subtitle={`${solvedIds.length}/${puzzles.length} puzzles solved`}
      size="md"
    >
      <div className="archive-stack">
        <div className="archive-toolbar">
          <div className="filter-pills" role="group" aria-label="Filter by difficulty">
            {FILTERS.map((f) => (
              <button
                key={f}
                type="button"
                className={`filter-pill ${filter === f ? 'is-active' : ''}`}
                aria-pressed={filter === f}
                onClick={() => setFilter(f)}
              >
                {f}
              </button>
            ))}
          </div>

          <button
            type="button"
            className="btn btn--primary btn--sm"
            onClick={() => {
              onPickRandom();
              onClose();
            }}
          >
            <Shuffle size={14} aria-hidden="true" />
            <span>Surprise Me</span>
          </button>
        </div>

        <ul className="archive-list">
          {filtered.map((puzzle) => {
            const solved = solvedIds.includes(puzzle.id);
            const isCurrent = puzzle.id === activePuzzleId;
            const isToday = puzzle.id === dailyPuzzleId;

            return (
              <li key={puzzle.id}>
                <button
                  type="button"
                  className={`archive-item ${isCurrent ? 'is-current' : ''}`}
                  onClick={() => {
                    onSelectPuzzle(puzzle.id);
                    onClose();
                  }}
                >
                  <span className="archive-item__num">#{puzzle.number}</span>
                  <span className="archive-item__info">
                    <span className="archive-item__title">
                      {puzzle.title}
                      {isToday && <span className="pill pill--mode">Today</span>}
                    </span>
                    <span className="archive-item__topic">{puzzle.topic}</span>
                  </span>
                  <span className={`pill pill--${puzzle.difficulty.toLowerCase()}`}>
                    {puzzle.difficulty}
                  </span>
                  <span className="archive-item__status" aria-label={solved ? 'Solved' : 'Unsolved'}>
                    {solved ? (
                      <CheckCircle2 size={17} className="archive-item__check" aria-hidden="true" />
                    ) : (
                      <span className="archive-item__dot" aria-hidden="true" />
                    )}
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      </div>
    </ModalDialog>
  );
}
