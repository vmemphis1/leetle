import { LANGUAGES } from '../types';
import type { BadgeId, PlayerStats } from '../types';
import { BADGES, getActiveDailyStreak, getRankForXp, LANGUAGE_LABELS } from '../utils/gamification';
import { BadgeIcon, RankIcon } from './BadgeIcon';
import { ModalDialog } from './ModalDialog';

interface StatsModalProps {
  open: boolean;
  onClose: () => void;
  stats: PlayerStats;
  dailyKey?: string;
}


const ALL_BADGE_IDS = Object.keys(BADGES) as BadgeId[];

export function StatsModal({ open, onClose, stats, dailyKey }: StatsModalProps) {
  const winRate = stats.totalPlayed > 0 ? Math.round((stats.totalSolved / stats.totalPlayed) * 100) : 0;
  const maxDist = Math.max(1, ...stats.guessDistribution);
  const { current: rank, next: nextRank, progressPct } = getRankForXp(stats.xp);
  const activeStreak = getActiveDailyStreak(stats, dailyKey);

  return (
    <ModalDialog open={open} onClose={onClose} title="Your Leetle Stats" subtitle={`${rank.title} · ${stats.xp} XP`} size="md">
      <div className="stats-stack">
        <div className="stats-kpi-grid">
          <div className="kpi-box">
            <span className="kpi-box__val">{stats.totalPlayed}</span>
            <span className="kpi-box__label">Played</span>
          </div>
          <div className="kpi-box">
            <span className="kpi-box__val">{winRate}%</span>
            <span className="kpi-box__label">Win %</span>
          </div>
          <div className="kpi-box">
            <span className="kpi-box__val">{activeStreak}</span>
            <span className="kpi-box__label">Daily Streak</span>
          </div>
          <div className="kpi-box">
            <span className="kpi-box__val">{stats.maxStreak}</span>
            <span className="kpi-box__label">Best Streak</span>
          </div>
        </div>

        <div className="rank-bar">
          <div className="rank-bar__track">
            <div className="rank-bar__fill" style={{ width: `${progressPct}%` }} />
          </div>
          <span className="rank-bar__meta rank-bar__meta--inline">
            <RankIcon title={nextRank ? nextRank.title : rank.title} />
            {nextRank
              ? `${stats.xp} / ${nextRank.minXp} XP to ${nextRank.title}`
              : `${stats.xp} XP · Grandmaster achieved!`}
          </span>
        </div>

        <div>
          <h2 className="section-label">Attempt Distribution</h2>
          <div className="dist-chart">
            {stats.guessDistribution.map((count, idx) => {
              const pct = Math.max(8, Math.round((count / maxDist) * 100));
              return (
                <div key={idx} className="dist-row">
                  <span className="dist-row__num">{idx + 1}</span>
                  <div className="dist-row__track">
                    <div
                      className={`dist-row__bar ${count > 0 ? 'has-val' : ''}`}
                      style={{ width: `${count > 0 ? pct : 7}%` }}
                    >
                      {count}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div>
          <h2 className="section-label">Languages Mastered</h2>
          <div className="lang-mastery-row">
            {LANGUAGES.map((lang) => {
              const done = stats.languagesSolved.includes(lang);
              return (
                <span key={lang} className={`pill ${done ? 'pill--pass' : 'pill--muted'}`}>
                  {done ? '✓ ' : ''}
                  {LANGUAGE_LABELS[lang]}
                </span>
              );
            })}
          </div>
        </div>

        <div>
          <h2 className="section-label">
            Badges ({stats.badges.length}/{ALL_BADGE_IDS.length})
          </h2>
          <div className="badges-grid">
            {ALL_BADGE_IDS.map((id) => {
              const badge = BADGES[id];
              const unlocked = stats.badges.includes(id);
              const milestone = !unlocked && badge.milestone && badge.milestone.goal > 1
                ? badge.milestone
                : null;
              return (
                <div key={id} className={`badge-pill ${unlocked ? 'is-unlocked' : 'is-locked'}`}>
                  <span className="badge-pill__icon" aria-hidden="true">
                    <BadgeIcon id={id} unlocked={unlocked} />
                  </span>
                  <div>
                    <strong>{badge.name}</strong>
                    <small>
                      {badge.description}
                      {milestone && ` · ${milestone.value(stats)}/${milestone.goal}`}
                    </small>
                    {milestone && (
                      <progress
                        aria-label={badge.name}
                        value={milestone.value(stats)}
                        max={milestone.goal}
                      />
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </div>
    </ModalDialog>
  );
}
