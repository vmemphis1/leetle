import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GameUnavailableError, playEveryLanguage } from '../../scripts/play-puzzle.mjs';
import { PUZZLES } from '../data/puzzles';
import { LANGUAGES, type Puzzle } from '../types';

const [control, puzzle] = PUZZLES;

describe('six-language check', () => {
  // play(puzzle, lang) resolves to an error, or null after a win.
  const play = vi.fn();
  const check = (candidate = puzzle) => playEveryLanguage(candidate, play, control);

  beforeEach(() => {
    play.mockReset().mockResolvedValue(null);
    vi.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => void vi.restoreAllMocks());

  it('plays every language once when they all win', async () => {
    expect(await check()).toEqual([]);
    expect(play.mock.calls).toEqual(LANGUAGES.map((lang) => [puzzle, lang]));
  });

  it('reports missing solutions without playing', async () => {
    const { java: _, ...solutions } = puzzle.referenceSolution;
    expect(await check({ ...puzzle, referenceSolution: solutions } as Puzzle)).toEqual(['Java has no solution']);
    expect(play).not.toHaveBeenCalled();
  });

  it('reports a language that fails twice while the control puzzle still wins', async () => {
    play.mockImplementation(async (p, lang) => p === puzzle && lang === 'cpp' ? 'C++ failed t2' : null);
    expect(await check()).toEqual(['C++ failed t2']);
    expect(play).toHaveBeenCalledWith(control, 'cpp');
  });

  it('accepts a language that wins on its second try', async () => {
    play.mockImplementationOnce(async () => 'timed out');
    expect(await check()).toEqual([]);
    expect(play).toHaveBeenCalledTimes(LANGUAGES.length + 1);
  });

  it('blames the game, not the puzzle, when the control puzzle fails too', async () => {
    play.mockImplementation(async (_, lang) => lang === 'python' ? 'Python did not run' : null);
    await expect(check()).rejects.toThrow(GameUnavailableError);
  });
});
