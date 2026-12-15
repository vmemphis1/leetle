import { Check, Minus, X } from 'lucide-react';
import { ModalDialog } from './ModalDialog';

interface HelpModalProps {
  open: boolean;
  onClose: () => void;
}

export function HelpModal({ open, onClose }: HelpModalProps) {
  return (
    <ModalDialog
      open={open}
      onClose={onClose}
      title="How to Play Leetle"
      subtitle="Crack today’s coding puzzle in 6 attempts."
      size="sm"
    >
      <div className="help-stack">
        <ol className="help-steps">
          <li>
            Choose <strong>JavaScript</strong>, <strong>TypeScript</strong>, or <strong>Python</strong> and write your solution.
          </li>
          <li>
            Use <strong>Test Samples</strong> freely to check the 2 visible examples without spending an attempt.
          </li>
          <li>
            Hit <strong>Submit Attempt</strong> to test all <strong>5 test cases</strong> (2 visible + 3 hidden edge &amp; stress tests) and flip your Wordle row!
          </li>
        </ol>

        <div className="help-legend">
          <h2 className="section-label">Tile Colors</h2>
          <div className="legend-row">
            <span className="legend-tile wordle-tile--pass" aria-hidden="true">
              <Check size={15} strokeWidth={3} />
            </span>
            <div>
              <strong>Green — Passed</strong>
              <p>Exact match! Test case nailed.</p>
            </div>
          </div>
          <div className="legend-row">
            <span className="legend-tile wordle-tile--close" aria-hidden="true">
              <Minus size={15} strokeWidth={3} />
            </span>
            <div>
              <strong>Yellow — Close</strong>
              <p>Near miss (off-by-one, wrong order, wrong sign, or partial match). Click the tile for a clue!</p>
            </div>
          </div>
          <div className="legend-row">
            <span className="legend-tile wordle-tile--fail" aria-hidden="true">
              <X size={15} strokeWidth={3} />
            </span>
            <div>
              <strong>Gray — Failed</strong>
              <p>Wrong answer or runtime error. Missing a hidden test progressively unlocks clues.</p>
            </div>
          </div>
        </div>

        <div className="help-shortcuts">
          <h2 className="section-label">Shortcuts &amp; XP</h2>
          <p>
            Press <kbd>⌘/Ctrl</kbd> + <kbd>Enter</kbd> to submit, or <kbd>⌘/Ctrl</kbd> +{' '}
            <kbd>Shift</kbd> + <kbd>Enter</kbd> to test samples. Fewer tries, fast solves, daily streaks, and avoiding hints multiply your XP!
          </p>
        </div>
      </div>
    </ModalDialog>
  );
}
