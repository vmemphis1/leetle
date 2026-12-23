import { CheckCircle2, ChevronDown } from 'lucide-react';
import { LANGUAGE_LABELS } from '../utils/gamification';
import type { Submission } from '../utils/submissions';
import { ModalDialog } from './ModalDialog';

interface SubmissionsModalProps {
  open: boolean;
  onClose: () => void;
  puzzleTitle: string;
  submissions: Submission[];
}

export function SubmissionsModal({ open, onClose, puzzleTitle, submissions }: SubmissionsModalProps) {
  return (
    <ModalDialog open={open} onClose={onClose} title="Successful submissions" subtitle={puzzleTitle}>
      {open && (
        <ol className="submission-list">
          {submissions.map(({ timestamp, mode, language, attempts, code }, index) => (
            <li key={`${mode}-${timestamp}`}>
              <details className="disclosure" open={index === 0}>
                <summary className="disclosure__summary">
                  <span className="disclosure__label-group">
                    <CheckCircle2 size={16} className="submission-check" aria-hidden="true" />
                    <span>
                      {LANGUAGE_LABELS[language]} · {mode === 'daily' ? 'Daily' : 'Practice'}
                      <small>
                        {new Date(timestamp).toLocaleString()} · {attempts} {attempts === 1 ? 'try' : 'tries'}
                      </small>
                    </span>
                  </span>
                  <ChevronDown className="submission-chevron" size={16} aria-hidden="true" />
                </summary>
                <pre className="solution-pre" tabIndex={0}><code>{code}</code></pre>
              </details>
            </li>
          ))}
        </ol>
      )}
    </ModalDialog>
  );
}
