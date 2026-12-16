export type Language = 'javascript' | 'typescript' | 'python';

export type Difficulty = 'Easy' | 'Medium' | 'Hard';

export type CompareMode = 'exact' | 'unordered' | 'unordered2d' | 'float';

export type TileState = 'empty' | 'pass' | 'close' | 'fail';

export interface TestCase {
  id: string;
  label: string;
  input: unknown[];
  inputDisplay: string;
  expected: unknown;
  expectedDisplay: string;
  hidden: boolean;
  clue: string;
}

export interface PuzzleExample {
  input: string;
  output: string;
  explanation?: string;
}

export interface Puzzle {
  id: string;
  slug: string;
  number: number;
  title: string;
  difficulty: Difficulty;
  topic: string;
  parAttempts: number;
  parSeconds: number;
  functionName: string;
  pythonFunctionName: string;
  description: string;
  examples?: PuzzleExample[];
  constraints: string[];
  hints: [string, string];
  compareMode: CompareMode;
  starterCode: Record<Language, string>;
  referenceSolution: Record<Language, string>;
  tests: [TestCase, TestCase, TestCase, TestCase, TestCase];
}

export interface TestRunResult {
  testId: string;
  state: Exclude<TileState, 'empty'>;
  actual?: unknown;
  actualDisplay: string;
  expectedDisplay: string;
  elapsedMs: number;
  reason?: string;
  logs: string[];
}

export interface AttemptRecord {
  attemptNumber: number;
  language: Language;
  results: TestRunResult[];
  timestamp: number;
  compileError?: string;
  totalMs: number;
}

export interface XpBreakdown {
  base: number;
  efficiency: number;
  speed: number;
  noHint: number;
  streakMultiplier: number;
  total: number;
}

export interface PuzzleProgress {
  puzzleId: string;
  mode: 'daily' | 'practice';
  dailyKey?: string;
  status: 'playing' | 'won' | 'lost';
  attempts: AttemptRecord[];
  drafts: Partial<Record<Language, string>>;
  language: Language;
  hintsUnlocked: number;
  elapsedSeconds: number;
  startedAt: number;
  completedAt?: number;
  xpEarned?: number;
  xpBreakdown?: XpBreakdown;
}

export type BadgeId =
  | 'one_shot'
  | 'speed_demon'
  | 'polyglot'
  | 'streak_3'
  | 'purist'
  | 'clutch_save'
  | 'decathlon';

export interface BadgeMeta {
  id: BadgeId;
  name: string;
  description: string;
  icon: string;
}

export interface PlayerStats {
  xp: number;
  totalSolved: number;
  totalPlayed: number;
  dailyStreak: number;
  maxStreak: number;
  lastDailySolvedKey: string | null;
  guessDistribution: [number, number, number, number, number, number];
  languagesSolved: Language[];
  solvedPuzzleIds: string[];
  badges: BadgeId[];
}

export interface RawTestExecution {
  testId: string;
  ok: boolean;
  output?: unknown;
  error?: string;
  elapsedMs: number;
  logs: string[];
}

export interface RunnerResponse {
  compileError?: string;
  executions: RawTestExecution[];
  totalMs: number;
}

export type PythonRuntimeStatus = 'idle' | 'loading' | 'ready' | 'error';
