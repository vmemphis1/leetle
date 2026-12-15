import { Flame, HelpCircle, Library, Moon, Sun, Trophy, Volume2, VolumeX } from 'lucide-react';
import type { PlayerStats } from '../types';
import { getRankForXp } from '../utils/gamification';

interface HeaderBarProps {
  mode: 'daily' | 'practice';
  dailyNumber: number;
  dailyCompleted: boolean;
  stats: PlayerStats;
  isDark: boolean;
  onSelectDaily: () => void;
  onOpenArchive: () => void;
  onToggleSound: () => void;
  onToggleTheme: () => void;
  onOpenStats: () => void;
  onOpenHelp: () => void;
}

export function HeaderBar({
  mode,
  dailyNumber,
  dailyCompleted,
  stats,
  isDark,
  onSelectDaily,
  onOpenArchive,
  onToggleSound,
  onToggleTheme,
  onOpenStats,
  onOpenHelp,
}: HeaderBarProps) {
  const { current: rank } = getRankForXp(stats.xp);

  return (
    <header className="topbar">
      <div className="topbar__left">
        <nav aria-label="Game modes" className="mode-switch">
          <button
            type="button"
            className={`mode-switch__btn ${mode === 'daily' ? 'is-active' : ''}`}
            onClick={onSelectDaily}
            aria-current={mode === 'daily' ? 'page' : undefined}
          >
            <span>Daily #{dailyNumber}</span>
            {dailyCompleted && <span className="mode-switch__dot" aria-label="Solved" />}
          </button>
          <button
            type="button"
            className={`mode-switch__btn ${mode === 'practice' ? 'is-active' : ''}`}
            onClick={onOpenArchive}
            aria-current={mode === 'practice' ? 'page' : undefined}
          >
            <Library size={14} aria-hidden="true" />
            <span>Practice</span>
          </button>
        </nav>
      </div>

      <div className="topbar__brand" aria-label="Leetle">
        <span className="brand-tiles" aria-hidden="true">
          <span className="brand-tile brand-tile--green">L</span>
          <span className="brand-tile brand-tile--green">E</span>
          <span className="brand-tile brand-tile--yellow">E</span>
          <span className="brand-tile brand-tile--green">T</span>
          <span className="brand-tile brand-tile--slate">L</span>
          <span className="brand-tile brand-tile--green">E</span>
        </span>
      </div>

      <div className="topbar__right">
        <button
          type="button"
          className="stat-chip"
          onClick={onOpenStats}
          aria-label={`Streak ${stats.dailyStreak} days, ${stats.xp} XP, rank ${rank.title}. Open statistics.`}
        >
          <Flame size={15} className={`stat-chip__flame ${stats.dailyStreak > 0 ? 'is-lit' : ''}`} aria-hidden="true" />
          <span className="stat-chip__num">{stats.dailyStreak}</span>
          <span className="stat-chip__sep" aria-hidden="true">
            ·
          </span>
          <span className="stat-chip__xp">{stats.xp} XP</span>
        </button>

        <button
          type="button"
          className="icon-btn"
          onClick={onToggleSound}
          aria-pressed={stats.soundEnabled}
          aria-label={stats.soundEnabled ? 'Mute sound effects' : 'Enable sound effects'}
        >
          {stats.soundEnabled ? (
            <Volume2 size={17} aria-hidden="true" />
          ) : (
            <VolumeX size={17} aria-hidden="true" />
          )}
        </button>

        <button
          type="button"
          className="icon-btn"
          onClick={onToggleTheme}
          aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
        >
          {isDark ? <Sun size={17} aria-hidden="true" /> : <Moon size={17} aria-hidden="true" />}
        </button>

        <button type="button" className="icon-btn" onClick={onOpenStats} aria-label="View statistics and badges">
          <Trophy size={17} aria-hidden="true" />
        </button>

        <button type="button" className="icon-btn" onClick={onOpenHelp} aria-label="How to play">
          <HelpCircle size={17} aria-hidden="true" />
        </button>
      </div>
    </header>
  );
}
