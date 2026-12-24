#!/usr/bin/env node
/**
 * Plays every puzzle that players can open, and the ones waiting in the reserve, in all six
 * languages. It uses the real game in Chrome. See play-puzzle.mjs.
 *
 * Usage:
 *   npm run verify:puzzles
 *   npm run verify:puzzles -- two-sum jump-game
 *   npm run verify:puzzles -- --shard 1/4
 */

import { readFileSync } from 'node:fs';
import { PUZZLES_PART_1 } from '../src/data/puzzlesPart1.ts';
import { PUZZLES_PART_2 } from '../src/data/puzzlesPart2.ts';
import { openGame } from './play-puzzle.mjs';

const read = (path) => JSON.parse(readFileSync(new URL(`../${path}`, import.meta.url), 'utf8'));
const stored = (slug) => read(`data/puzzles/${slug}.json`);

let puzzles = [
  ...PUZZLES_PART_1,
  ...PUZZLES_PART_2,
  ...Object.values(read('public/daily-puzzles.json').byDate),
  ...read('data/reserve.json').map(stored),
];

const args = process.argv.slice(2);
if (args[0] === '--shard') {
  const [shard, total] = args[1].split('/').map(Number);
  puzzles = puzzles.filter((_, i) => i % total === shard - 1);
} else if (args.length > 0) {
  puzzles = args.map((slug) => puzzles.find((p) => p.slug === slug) ?? stored(slug));
}
if (puzzles.length === 0) throw new Error('No puzzles to check.');

const game = openGame();
let failed = 0;
try {
  for (const puzzle of puzzles) {
    const start = Date.now();
    const errors = await game.play(puzzle);
    const seconds = ((Date.now() - start) / 1000).toFixed(1);
    console.log(`${errors.length > 0 ? 'FAIL' : 'ok  '} ${puzzle.slug} (${seconds}s)`);
    for (const error of errors) console.log(`     ${error.replaceAll('\n', '\n     ')}`);
    if (errors.length > 0) failed++;
  }
} finally {
  await game.close();
}
console.log(`${puzzles.length - failed} of ${puzzles.length} puzzles pass in all six languages.`);
if (failed > 0) process.exitCode = 1;
