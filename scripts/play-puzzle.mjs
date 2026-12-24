/**
 * Plays puzzles the way a person would. It builds the real site, opens it in Chrome and submits
 * a puzzle's solution in every language, so the compilers, test runner and marking that players
 * get are the ones that decide whether the puzzle can be published.
 *
 * Needs Google Chrome, or CHROME_PATH pointing at another Chromium browser.
 */

import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { PUZZLES_PART_1 } from '../src/data/puzzlesPart1.ts';
import { LANGUAGES } from '../src/types.ts';

const ROOT_DIR = fileURLToPath(new URL('..', import.meta.url));
const PYODIDE_CDN = 'https://cdn.jsdelivr.net/pyodide/';

export const languageNames = {
  javascript: 'JavaScript',
  typescript: 'TypeScript',
  python: 'Python',
  c: 'C',
  cpp: 'C++',
  java: 'Java',
};

/** The game or this machine is broken, which says nothing about the puzzle. */
export class GameUnavailableError extends Error {}

/**
 * Returns what went wrong in each language, or an empty list when all six pass.
 * play(puzzle, lang) plays one game and resolves to an error message, or null after a win.
 */
export async function playEveryLanguage(puzzle, play, control = PUZZLES_PART_1[0]) {
  const missing = LANGUAGES.filter((lang) => !puzzle.referenceSolution?.[lang]);
  if (missing.length > 0) return missing.map((lang) => `${languageNames[lang]} has no solution`);

  const firstTry = await Promise.all(LANGUAGES.map((lang) => play(puzzle, lang)));
  const errors = [];
  for (const [i, lang] of LANGUAGES.entries()) {
    if (!firstTry[i]) continue;
    // Six compilers at once can overload a small machine, so a failure has to repeat on its own.
    const error = await play(puzzle, lang);
    if (!error) {
      console.warn(`${languageNames[lang]} passed on the second try. First try: ${firstTry[i]}`);
      continue;
    }
    // When a known good puzzle fails too, the fault is not in this puzzle.
    const gameError = await play(control, lang);
    if (gameError) throw new GameUnavailableError(`The game is not working. ${gameError}`);
    errors.push(error);
  }
  return errors;
}

/** Nothing is built or launched until the first puzzle is played. Always close it afterwards. */
export function openGame() {
  const cleanUps = [];
  const downloads = new Map();
  let site;

  async function start() {
    console.log('Building the game and opening it in Chrome...');
    try {
      const [{ chromium }, { build, preview }] = await Promise.all([import('playwright-core'), import('vite')]);
      const dist = mkdtempSync(join(tmpdir(), 'leetle-game-'));
      cleanUps.push(() => rmSync(dist, { recursive: true, force: true }));

      execFileSync(process.execPath, ['scripts/prepare-compilers.mjs'], { cwd: ROOT_DIR });
      const config = { root: ROOT_DIR, logLevel: 'error', build: { outDir: dist } };
      await build(config);
      const server = await preview({ ...config, preview: { host: '127.0.0.1', port: 0 } });
      cleanUps.push(() => server.close());

      const executablePath = process.env.CHROME_PATH;
      const browser = await chromium.launch(executablePath ? { executablePath } : { channel: 'chrome' });
      cleanUps.push(() => browser.close());
      return { browser, origin: new URL(server.resolvedUrls.local[0]).origin };
    } catch (error) {
      throw new GameUnavailableError(`Could not start the game. ${error.message}`, { cause: error });
    }
  }

  async function download(url) {
    const response = await fetch(url, { signal: AbortSignal.timeout(60_000) });
    if (!response.ok) throw new Error(`HTTP ${response.status} from ${url}`);
    return {
      body: Buffer.from(await response.arrayBuffer()),
      contentType: response.headers.get('content-type') ?? undefined,
      headers: { 'access-control-allow-origin': '*' },
    };
  }

  // Python comes from a CDN. Everything else outside the site is blocked, so a check never
  // reaches the live database. Filtering requests turns the browser cache off, hence the copy here.
  async function serveOutsideRequest(route) {
    const url = route.request().url();
    if (!url.startsWith(PYODIDE_CDN)) return route.abort();
    if (!downloads.has(url)) downloads.set(url, download(url));
    try {
      await route.fulfill(await downloads.get(url));
    } catch (error) {
      console.warn(`Python download failed: ${error.message}`);
      downloads.delete(url);
      await route.abort();
    }
  }

  async function play(puzzle, lang) {
    const today = new Date().toISOString().slice(0, 10);
    const storageKey = `leetle:progress:v1:daily:${today}`;
    // The game restores this as a player's unfinished attempt at today's puzzle.
    const progress = {
      puzzleId: puzzle.id,
      mode: 'daily',
      dailyKey: today,
      status: 'playing',
      attempts: [],
      drafts: { [lang]: puzzle.referenceSolution[lang] },
      language: lang,
      hintsUnlocked: 0,
      elapsedSeconds: 0,
      startedAt: Date.now(),
    };
    let context;
    try {
      context = await site.browser.newContext();
      await context.route((url) => url.origin !== site.origin, serveOutsideRequest);
      await context.route('**/daily-puzzles.json', (route) => route.fulfill({ json: { byDate: { [today]: puzzle } } }));
      await context.addInitScript(([key, value]) => localStorage.setItem(key, value), [storageKey, JSON.stringify(progress)]);

      const page = await context.newPage();
      await page.goto(site.origin);
      await page.getByRole('heading', { name: puzzle.title, exact: true }).waitFor();
      await page.getByRole('button', { name: /^Submit Attempt/ }).click();
      // The game gives up on a slow compiler after 110 seconds, so this only expires if it hangs.
      const outcome = await page.waitForFunction(
        (key) => {
          const crash = document.querySelector('.inspector__error code');
          if (crash) return { crash: crash.textContent };
          const { status, attempts } = JSON.parse(localStorage.getItem(key));
          return attempts.length > 0 && { status, results: attempts[0].results };
        },
        storageKey,
        { timeout: 120_000 },
      );
      const { crash, status, results } = await outcome.jsonValue();
      if (crash) return `${languageNames[lang]} did not run: ${crash.trim().slice(0, 1500)}`;
      if (status === 'won') return null;
      return results
        .map((result, i) => ({ ...result, test: puzzle.tests[i] }))
        .filter((result) => result.state !== 'pass')
        // The reason for a near miss is a guess to help players, and it can send Gemini the wrong way.
        .map(({ test, state, actualDisplay, reason }) =>
          `${languageNames[lang]} failed ${test.id} (${test.label}): got ${actualDisplay}, expected ${JSON.stringify(test.expected)}.${state === 'close' ? '' : ` ${reason}`}`)
        .join('\n');
    } catch (error) {
      return `${languageNames[lang]} could not be played: ${error.message}`;
    } finally {
      await context?.unrouteAll({ behavior: 'ignoreErrors' }).catch(() => {});
      await context?.close().catch(() => {});
    }
  }

  let starting;
  return {
    async play(puzzle) {
      site = await (starting ??= start());
      return playEveryLanguage(puzzle, play);
    },
    async close() {
      for (const cleanUp of cleanUps.splice(0).reverse()) await cleanUp();
    },
  };
}
