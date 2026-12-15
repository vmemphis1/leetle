import {
  Award,
  Brain,
  Crown,
  Flame,
  Globe,
  LifeBuoy,
  Lock,
  Puzzle,
  Sparkles,
  Sprout,
  Target,
  Trees,
  Trophy,
  Zap,
} from 'lucide-react';
import type { BadgeId } from '../types';

export function BadgeIcon({ id, unlocked = true }: { id: BadgeId; unlocked?: boolean }) {
  if (!unlocked) {
    return <Lock size={16} aria-hidden="true" className="badge-svg badge-svg--locked" />;
  }
  switch (id) {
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
      return <Sparkles size={15} aria-hidden="true" />;
    case 'Algo Grandmaster':
      return <Crown size={15} aria-hidden="true" />;
    default:
      return <Award size={15} aria-hidden="true" />;
  }
}
