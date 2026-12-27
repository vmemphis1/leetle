import { Cloud, Flame, LogOut, Moon, Sun } from 'lucide-react';
import type { PlayerStats } from '../types';
import { getActiveDailyStreak, getRankForXp } from '../utils/gamification';

export interface AuthUserSummary {
  uid: string;
  displayName: string | null;
  email: string | null;
  photoURL: string | null;
}

interface HeaderBarProps {
  mode: 'daily' | 'practice';
  dailyCompleted: boolean;
  dailyKey?: string;
  stats: PlayerStats;
  isDark: boolean;
  authAvailable: boolean;
  authUser: AuthUserSummary | null;
  authBusy: boolean;
  onSelectDaily: () => void;
  onOpenArchive: () => void;
  onToggleTheme: () => void;
  onOpenStats: () => void;
  onSignIn: () => void;
  onSignOut: () => void;
}

export function HeaderBar({
  mode,
  dailyCompleted,
  dailyKey,
  stats,
  isDark,
  authAvailable,
  authUser,
  authBusy,
  onSelectDaily,
  onOpenArchive,
  onToggleTheme,
  onOpenStats,
  onSignIn,
  onSignOut,
}: HeaderBarProps) {
  const { current: rank } = getRankForXp(stats.xp);
  const activeStreak = getActiveDailyStreak(stats, dailyKey);
  const initial = (authUser?.displayName || authUser?.email || 'U').slice(0, 1).toUpperCase();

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
            <span>Daily</span>
            {dailyCompleted && <span className="mode-switch__dot" aria-label="Solved" />}
          </button>
          <button
            type="button"
            className={`mode-switch__btn ${mode === 'practice' ? 'is-active' : ''}`}
            onClick={onOpenArchive}
            aria-current={mode === 'practice' ? 'page' : undefined}
          >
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
          aria-label={`Daily streak ${activeStreak} days, ${stats.xp} XP, rank ${rank.title}. Open statistics.`}
        >
          <Flame size={15} className={`stat-chip__flame ${activeStreak > 0 ? 'is-lit' : ''}`} aria-hidden="true" />
          <span className="stat-chip__num">{activeStreak}</span>
          <span className="stat-chip__sep" aria-hidden="true">
            ·
          </span>
          <span className="stat-chip__xp">{stats.xp} XP</span>
        </button>

        <button
          type="button"
          className="icon-btn"
          onClick={onToggleTheme}
          aria-label={isDark ? 'Switch to light theme' : 'Switch to dark theme'}
        >
          {isDark ? <Sun size={17} aria-hidden="true" /> : <Moon size={17} aria-hidden="true" />}
        </button>

        {authAvailable && !authUser && (
          <button
            type="button"
            className="auth-btn"
            onClick={onSignIn}
            disabled={authBusy}
          >
            {authBusy ? 'Signing in…' : 'Sign in'}
          </button>
        )}

        {authAvailable && authUser && (
          <>
            <button
              type="button"
              className="avatar-btn"
              popoverTarget="leetle-account-popover"
              aria-label={`Account: ${authUser.displayName || authUser.email || 'Signed in'}`}
            >
              {authUser.photoURL ? (
                <img
                  src={authUser.photoURL}
                  alt=""
                  width={26}
                  height={26}
                  referrerPolicy="no-referrer"
                  className="avatar-btn__img"
                />
              ) : (
                <span className="avatar-btn__fallback" aria-hidden="true">
                  {initial}
                </span>
              )}
              <span className="avatar-btn__sync-dot" aria-hidden="true" />
            </button>

            <div
              id="leetle-account-popover"
              className="account-popover"
              {...({ popover: 'auto' } as Record<string, string>)}
            >
              <div className="account-popover__info">
                <strong>{authUser.displayName || 'Player'}</strong>
                {authUser.email && <span>{authUser.email}</span>}
              </div>
              <div className="account-popover__status">
                <Cloud size={13} aria-hidden="true" />
                <span>{authBusy ? 'Syncing…' : 'Synced across devices'}</span>
              </div>
              <button
                type="button"
                className="btn btn--subtle btn--sm account-popover__signout"
                popoverTarget="leetle-account-popover"
                popoverTargetAction="hide"
                onClick={onSignOut}
              >
                <LogOut size={14} aria-hidden="true" />
                <span>Sign out</span>
              </button>
            </div>
          </>
        )}
      </div>
    </header>
  );
}
