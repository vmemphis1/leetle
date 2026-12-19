import { readFileSync, readdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const targets = { Easy: 5, Medium: 7, Hard: 2 };

function writeJson(path, value) {
  writeFileSync(path, JSON.stringify(value, null, 2) + '\n');
}

export function openBank(root, validate) {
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

  function pathFor(slug) {
    if (!/^[a-z0-9]+(-[a-z0-9]+)*$/.test(slug)) throw new Error('Invalid puzzle slug');
    return join(dir, slug + '.json');
  }

  function cached(slug) {
    if (!files.has(slug)) return null;
    try {
      const puzzle = read(pathFor(slug));
      if (puzzle.slug !== slug || puzzle.id !== slug) throw new Error('Mismatched puzzle ID');
      const errors = validate(puzzle);
      if (errors.length) throw new Error(errors.join(', '));
      return puzzle;
    } catch (error) {
      console.warn(`Ignoring invalid cached puzzle ${slug}: ${error.message}`);
      return null;
    }
  }

  function save(puzzle) {
    writeJson(pathFor(puzzle.slug), puzzle);
    files.add(puzzle.slug);
    excluded.add(puzzle.slug);
  }

  return {
    excluded,
    cached,
    hasDate: date => Boolean(history[date] || feed.byDate[date]),
    take() {
      while (queue.length) {
        const puzzle = cached(queue[0]);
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
    inventory() {
      return queue.map(cached).filter(Boolean);
    },
    stock(puzzles) {
      for (const puzzle of puzzles) {
        if (!files.has(puzzle.slug)) save(puzzle);
      }
      queue = puzzles.map(p => p.slug);
      writeJson(reservePath, queue);
    },
  };
}
