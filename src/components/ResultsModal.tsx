import { useEffect, useState } from 'react';
import { Check, Copy, Shuffle, Zap } from 'lucide-react';
import type { BadgeId, PlayerStats, Puzzle, PuzzleProgress } from '../types';
import { formatDuration, getTimeUntilNextDaily } from '../utils/daily';
import {
  BADGES,
  buildShareText,
  getRankForXp,
  LANGUAGE_LABELS,
  MAX_ATTEMPTS,
} from '../utils/gamification';
import { BadgeIcon, RankIcon } from './BadgeIcon';
import { ExplanationPanel } from './ExplanationPanel';
import { ModalDialog } from './ModalDialog';

interface ResultsModalProps {
  open: boolean;
  onClose: () => void;
  puzzle: Puzzle;
  progress: PuzzleProgress;
  stats: PlayerStats;
  dailyNumber: number;
  newlyEarnedBadges: BadgeId[];
  onPlayRandomPractice: () => void;
  onRetryPractice: () => void;
}

export function ResultsModal({
  open,
  onClose,
  puzzle,
  progress,
  stats,
  dailyNumber,
  newlyEarnedBadges,
  onPlayRandomPractice,
  onRetryPractice,
}: ResultsModalProps) {
  const [copied, setCopied] = useState(false);
  const [countdown, setCountdown] = useState(() => getTimeUntilNextDaily());

  useEffect(() => {
    if (!open) {
      setCopied(false);
      return;
    }
    const timer = window.setInterval(() => {
      setCountdown(getTimeUntilNextDaily());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [open]);

  const won = progress.status === 'won';
  const lang = progress.attempts.at(-1)?.language ?? progress.language;
  const referenceLang = puzzle.referenceSolution[lang] ? lang : 'python';
  const { current: rank, next: nextRank, progressPct } = getRankForXp(stats.xp);
  const shareText = buildShareText(puzzle, progress, dailyNumber);

  const handleCopy = async () => {
    try {
      await navigator.clipboard.writeText(shareText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      try {
        const ta = document.createElement('textarea');
        ta.value = shareText;
        ta.setAttribute('readonly', '');
        ta.style.position = 'fixed';
        ta.style.opacity = '0';
        document.body.appendChild(ta);
        ta.select();
        document.execCommand('copy');
        ta.remove();
        setCopied(true);
        window.setTimeout(() => setCopied(false), 2200);
      } catch {
        setCopied(false);
      }
    }
  };

  const title = won
    ? progress.attempts.length === 1
      ? 'One-Shot Genius!'
      : progress.attempts.length <= puzzle.parAttempts
        ? 'Cracked Under Par!'
        : 'Puzzle Solved!'
    : 'Out of Attempts';

  const subtitle = `${progress.mode === 'daily' ? `Daily #${dailyNumber}` : `Practice #${puzzle.number}`} · ${puzzle.title}`;

  return (
    <ModalDialog open={open} onClose={onClose} title={title} subtitle={subtitle} size="md">
      <div className="results-stack">
        <div className="results-hero">
          <div className="results-emoji-grid" aria-label="Attempt result grid">
            {progress.attempts.map((att) => (
              <div key={att.attemptNumber} className="results-emoji-row">
                {att.results.map((r) => (
                  <span key={r.testId} className={`mini-tile mini-tile--${r.state}`} aria-hidden="true" />
                ))}
              </div>
            ))}
          </div>

          <div className="results-kpi-row">
            <div className="kpi-box">
              <span className="kpi-box__val">
                {won ? `${progress.attempts.length}/${MAX_ATTEMPTS}` : `X/${MAX_ATTEMPTS}`}
              </span>
              <span className="kpi-box__label">Tries</span>
            </div>
            <div className="kpi-box">
              <span className="kpi-box__val">{formatDuration(progress.elapsedSeconds)}</span>
              <span className="kpi-box__label">Time</span>
            </div>
            <div className="kpi-box">
              <span className="kpi-box__val">{LANGUAGE_LABELS[lang]}</span>
              <span className="kpi-box__label">Language</span>
            </div>
          </div>
        </div>

        {won && progress.xpBreakdown && (
          <div className="xp-card">
            <div className="xp-card__top">
              <span className="xp-card__title">
                <Zap size={15} aria-hidden="true" />
                <span>+{progress.xpBreakdown.total} XP Earned</span>
              </span>
              <span className="xp-card__rank">
                <RankIcon title={rank.title} />
                <span>{rank.title}</span>
              </span>
            </div>

            <div className="xp-pills">
              <span>Base +{progress.xpBreakdown.base}</span>
              {progress.xpBreakdown.efficiency > 0 && (
                <span>Efficiency +{progress.xpBreakdown.efficiency}</span>
              )}
              {progress.xpBreakdown.speed > 0 && <span>Speed +{progress.xpBreakdown.speed}</span>}
              {progress.xpBreakdown.noHint > 0 && <span>No-Hint +{progress.xpBreakdown.noHint}</span>}
              {progress.mode === 'daily' && progress.xpBreakdown.streakMultiplier > 1 && (
                <span>Streak ×{progress.xpBreakdown.streakMultiplier}</span>
              )}
            </div>

            <div className="rank-bar">
              <div className="rank-bar__track">
                <div className="rank-bar__fill" style={{ width: `${progressPct}%` }} />
              </div>
              <span className="rank-bar__meta">
                {nextRank
                  ? `${stats.xp} / ${nextRank.minXp} XP to ${nextRank.title}`
                  : `${stats.xp} XP · Max Rank`}
              </span>
            </div>
          </div>
        )}

        {newlyEarnedBadges.length > 0 && (
          <div className="new-badges">
            <h2 className="section-label">New Badges Unlocked</h2>
            <div className="new-badges__list">
              {newlyEarnedBadges.map((id) => {
                const badge = BADGES[id];
                return (
                  <div key={id} className="badge-pill is-unlocked">
                    <span className="badge-pill__icon" aria-hidden="true">
                      <BadgeIcon id={id} unlocked />
                    </span>
                    <div>
                      <strong>{badge.name}</strong>
                      <small>{badge.description}</small>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {progress.mode === 'daily' && (
          <div className="countdown-bar">
            <span>Next Daily Leetle in</span>
            <strong className="countdown-bar__clock">{countdown}</strong>
          </div>
        )}

        <div className="results-actions">
          <button type="button" className="btn btn--primary" onClick={handleCopy}>
            {copied ? <Check size={16} aria-hidden="true" /> : <Copy size={16} aria-hidden="true" />}
            <span>{copied ? 'Copied Share Card!' : 'Share Result'}</span>
          </button>
          <button type="button" className="btn btn--subtle" onClick={onPlayRandomPractice}>
            <Shuffle size={16} aria-hidden="true" />
            <span>Next Practice</span>
          </button>
          {progress.mode === 'practice' && !won && (
            <button type="button" className="btn btn--subtle" onClick={onRetryPractice}>
              Retry
            </button>
          )}
        </div>

        {/* Rendered only while open, so a section left open never spoils the next puzzle. */}
        {open && (
          <>
            {puzzle.explanation && (
              // A lost practice puzzle can be retried, so its explanation starts closed.
              <details className="disclosure" open={won || progress.mode === 'daily'}>
                <summary className="disclosure__summary">How It Works</summary>
                <ExplanationPanel explanation={puzzle.explanation} />
              </details>
            )}
            <details className="disclosure">
              <summary className="disclosure__summary">
                View Reference Solution ({LANGUAGE_LABELS[referenceLang]})
              </summary>
              <pre className="solution-pre" tabIndex={0} role="region" aria-label="Optimal reference solution">
                <code>{puzzle.referenceSolution[referenceLang]}</code>
              </pre>
            </details>
          </>
        )}
      </div>
    </ModalDialog>
  );
}
