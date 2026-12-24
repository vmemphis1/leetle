import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { GameUnavailableError } from './play-puzzle.mjs';

export const targets = { Easy: 5, Medium: 7, Hard: 2 };

function writeJson(path, value) {
  writeFileSync(path, JSON.stringify(value, null, 2) + '\n');
}

/** finish(puzzle) resolves to a puzzle that is ready to publish, or rejects. */
export function openBank(root, finish) {
  const dir = join(root, 'data/puzzles');
  const historyPath = join(root, 'data/history.json');
  const reservePath = join(root, 'data/reserve.json');
  const feedPath = join(root, 'public/daily-puzzles.json');
  const read = path => JSON.parse(readFileSync(path, 'utf8'));
  const history = read(historyPath);
  const reserve = read(reservePath);
  const feed = read(feedPath);
  const files = new Set(readdirSync(dir).filter(f => f.endsWith('.json')).map(f => f.slice(0, -5)));
  const published = new Set([...Object.values(history), ...Object.values(feed.byDate).map(p => p.slug)]);
  let queue = [...new Set(reserve)].filter(slug => !published.has(slug));

  const excluded = new Set([...files, ...published]);
  // Puzzles that passed every check in this run. Nothing else can be saved or published.
  const verified = new WeakSet();

  function pathFor(slug) {
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) throw new Error('Invalid puzzle slug');
    return join(dir, slug + '.json');
  }

  async function verify(puzzle) {
    const finished = await finish(puzzle);
    verified.add(finished);
    return finished;
  }

  async function cached(slug) {
    if (!files.has(slug)) return null;
    try {
      const puzzle = read(pathFor(slug));
      if (puzzle.slug !== slug || puzzle.id !== slug) throw new Error('Mismatched puzzle ID');
      return await verify(puzzle);
    } catch (error) {
      if (error instanceof GameUnavailableError) throw error;
      console.warn(`Ignoring invalid cached puzzle ${slug}: ${error.message}`);
      return null;
    }
  }

  function save(puzzle) {
    if (!verified.has(puzzle)) throw new Error(`${puzzle.slug} has not been verified`);
    writeJson(pathFor(puzzle.slug), puzzle);
    files.add(puzzle.slug);
    excluded.add(puzzle.slug);
  }

  return {
    excluded,
    verify,
    cached,
    hasDate: date => Boolean(history[date] || feed.byDate[date]),
    async take() {
      while (queue.length) {
        const puzzle = await cached(queue[0]);
        if (puzzle) return puzzle;
        queue.shift();
      }
      return null;
    },
    publish(date, puzzle) {
      save(puzzle);
      history[date] = puzzle.slug;
      feed.byDate[date] = puzzle;
      writeJson(historyPath, history);
      queue = queue.filter(s => s !== puzzle.slug);
      writeJson(reservePath, queue);
      const dates = Object.keys(feed.byDate).sort().slice(-60);
      writeJson(feedPath, {
        updatedAt: new Date().toISOString(),
        byDate: Object.fromEntries(dates.map(d => [d, feed.byDate[d]])),
      });
    },
    async inventory() {
      const puzzles = [];
      for (const slug of queue) {
        const puzzle = await cached(slug);
        if (puzzle) puzzles.push(puzzle);
      }
      return puzzles;
    },
    stock(puzzles) {
      puzzles.forEach(save);
      queue = puzzles.map(p => p.slug);
      writeJson(reservePath, queue);
    },
  };
}
