import { useState } from 'react';
import { CheckCircle2, ChevronDown } from 'lucide-react';
import { LANGUAGE_LABELS } from '../utils/gamification';
import type { Submission } from '../utils/submissions';
import { ModalDialog } from './ModalDialog';

interface SubmissionsModalProps {
  open: boolean;
  onClose: () => void;
  puzzleTitle: string;
  submissions: Submission[];
  onLoad: (submission: Submission) => void;
}

function SubmissionRow({ submission, initiallyOpen, onLoad }: {
  submission: Submission;
  initiallyOpen: boolean;
  onLoad: (submission: Submission) => void;
}) {
  const [expanded, setExpanded] = useState(initiallyOpen);
  const { timestamp, mode, language, attempts, code } = submission;
  const label = `${LANGUAGE_LABELS[language]} · ${mode === 'daily' ? 'Daily' : 'Practice'}`;
  const date = new Date(timestamp).toLocaleString();

  return (
    <li className="disclosure">
      <div className="submission-row">
        <button
          type="button"
          className="disclosure__summary submission-load"
          onClick={() => onLoad(submission)}
        >
          <span className="disclosure__label-group">
            <CheckCircle2 size={16} className="submission-check" aria-hidden="true" />
            <span>
              {label}
              <small>{date} · {attempts} {attempts === 1 ? 'try' : 'tries'}</small>
            </span>
          </span>
          <span className="submission-action">Load in editor</span>
        </button>
        <button
          type="button"
          className="icon-btn icon-btn--sm"
          aria-label={`Preview ${label} from ${date}`}
          aria-expanded={expanded}
          onClick={() => setExpanded(!expanded)}
        >
          <ChevronDown size={16} aria-hidden="true" />
        </button>
      </div>
      {expanded && <pre className="solution-pre" tabIndex={0}><code>{code}</code></pre>}
    </li>
  );
}

export function SubmissionsModal({ open, onClose, puzzleTitle, submissions, onLoad }: SubmissionsModalProps) {
  return (
    <ModalDialog open={open} onClose={onClose} title="Successful submissions" subtitle={puzzleTitle}>
      {open && (
        <ol className="submission-list">
          {submissions.map((submission, index) => (
            <SubmissionRow
              key={`${submission.mode}-${submission.timestamp}`}
              submission={submission}
              initiallyOpen={index === 0}
              onLoad={onLoad}
            />
          ))}
        </ol>
      )}
    </ModalDialog>
  );
}
