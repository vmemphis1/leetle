import {
  Award,
  PartyPopper,
  CalendarCheck,
  Rocket,
  Medal,
  ShieldCheck,
  Gem,
  Crosshair,
  Snowflake,
  Dices,
  Brain,
  Crown,
  Flame,
  Globe,
  LifeBuoy,
  Lock,
  Puzzle,
  Sprout,
  Target,
  Trees,
  Trophy,
  Wand2,
  Zap,
} from 'lucide-react';
import type { BadgeId } from '../types';

export function BadgeIcon({ id, unlocked = true }: { id: BadgeId; unlocked?: boolean }) {
  if (!unlocked) {
    return <Lock size={16} aria-hidden="true" className="badge-svg badge-svg--locked" />;
  }
  switch (id) {
    case 'first_win':
      return <PartyPopper size={16} aria-hidden="true" className="badge-svg" />;
    case 'streak_7':
      return <CalendarCheck size={16} aria-hidden="true" className="badge-svg" />;
    case 'streak_30':
      return <Rocket size={16} aria-hidden="true" className="badge-svg" />;
    case 'solve_25':
      return <Medal size={16} aria-hidden="true" className="badge-svg" />;
    case 'solve_50':
      return <ShieldCheck size={16} aria-hidden="true" className="badge-svg" />;
    case 'solve_100':
      return <Gem size={16} aria-hidden="true" className="badge-svg" />;
    case 'ten_aces':
      return <Crosshair size={16} aria-hidden="true" className="badge-svg" />;
    case 'five_clutches':
      return <Snowflake size={16} aria-hidden="true" className="badge-svg" />;
    case 'all_attempts':
      return <Dices size={16} aria-hidden="true" className="badge-svg" />;
    case 'grandmaster':
      return <Crown size={16} aria-hidden="true" className="badge-svg" />;
    case 'one_shot':
      return <Target size={16} aria-hidden="true" className="badge-svg" />;
    case 'speed_demon':
      return <Zap size={16} aria-hidden="true" className="badge-svg" />;
    case 'polyglot':
      return <Globe size={16} aria-hidden="true" className="badge-svg" />;
    case 'streak_3':
      return <Flame size={16} aria-hidden="true" className="badge-svg" />;
    case 'purist':
      return <Brain size={16} aria-hidden="true" className="badge-svg" />;
    case 'clutch_save':
      return <LifeBuoy size={16} aria-hidden="true" className="badge-svg" />;
    case 'decathlon':
      return <Trophy size={16} aria-hidden="true" className="badge-svg" />;
  }
}

export function RankIcon({ title }: { title: string }) {
  switch (title) {
    case 'Script Kid':
      return <Sprout size={15} aria-hidden="true" />;
    case 'Loop Runner':
      return <Zap size={15} aria-hidden="true" />;
    case 'Bit Shifter':
      return <Puzzle size={15} aria-hidden="true" />;
    case 'Hash Slinger':
      return <Flame size={15} aria-hidden="true" />;
    case 'Tree Whisperer':
      return <Trees size={15} aria-hidden="true" />;
    case 'DP Wizard':
      return <Wand2 size={15} aria-hidden="true" />;
    case 'Algo Grandmaster':
      return <Crown size={15} aria-hidden="true" />;
    default:
      return <Award size={15} aria-hidden="true" />;
  }
}
