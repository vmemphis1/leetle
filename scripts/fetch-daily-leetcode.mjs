#!/usr/bin/env node
/**
 * Fetches today's LeetCode Daily Coding Challenge (or a specific --slug),
 * automatically falls back to a fresh compatible live LeetCode problem if today's daily
 * uses unsupported types (TreeNode/ListNode/class design) or fails verification,
 * strictly verifies all 5 test cases across JS / TS / Python 3, and updates public/daily-puzzles.json.
 *
 * Verification has two independent layers:
 *   1. The generated reference solutions (JS / TS / Python) must reproduce every expected value.
 *   2. A separate model call writes a brute-force Python solver from the original LeetCode statement
 *      and the test inputs only (it never sees the expected values or the reference solutions).
 *      Its outputs must match every expected value too. This catches tests that only agree with a
 *      bug shared by all three generated reference solutions.
 *
 * Usage:
 *   GEMINI_API_KEY=... node scripts/fetch-daily-leetcode.mjs [--slug two-sum] [--date YYYY-MM-DD] [--force]
 *
 * Optional: GEMINI_MODEL picks the puzzle model, GEMINI_VERIFIER_MODEL picks the model that writes
 * the independent brute-force solver (defaults to GEMINI_MODEL).
 */

import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import vm from 'node:vm';
import { transform } from 'sucrase';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(__dirname, '..');
const FEED_PATH = resolve(ROOT_DIR, 'public/daily-puzzles.json');
const MAX_STORED_DAYS = 60;

const LEETCODE_GRAPHQL = 'https://leetcode.com/graphql';
const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
const GEMINI_VERIFIER_MODEL = process.env.GEMINI_VERIFIER_MODEL || GEMINI_MODEL;
const INDEPENDENT_SOLVER_TIMEOUT_MS = 20_000;

const SUPPORTED_SCALAR_TYPES = new Set([
  'integer',
  'long',
  'double',
  'float',
  'boolean',
  'string',
  'character',
]);

function isSupportedLeetCodeType(rawType) {
  if (typeof rawType !== 'string') return false;
  const t = rawType.trim().toLowerCase();
  if (SUPPORTED_SCALAR_TYPES.has(t)) return true;
  if (t.endsWith('[]')) {
    return isSupportedLeetCodeType(t.slice(0, -2));
  }
  const listMatch = t.match(/^list<(.+)>$/);
  if (listMatch) {
    return isSupportedLeetCodeType(listMatch[1]);
  }
  return false;
}

function writeStepSummary(markdown) {
  const summaryPath = process.env.GITHUB_STEP_SUMMARY;
  if (!summaryPath) return;
  try {
    appendFileSync(summaryPath, `${markdown}\n`, 'utf8');
  } catch {
    // Ignore summary write failures outside GitHub Actions
  }
}

function parseCliArgs(argv) {
  const opts = { slug: null, date: null, force: false };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--force') opts.force = true;
    else if (arg === '--slug' && argv[i + 1]) opts.slug = argv[++i].trim();
    else if (arg === '--date' && argv[i + 1]) opts.date = argv[++i].trim();
  }
  return opts;
}

function loadStaticBuiltInSlugs() {
  const slugs = new Set();
  for (const rel of ['src/data/puzzlesPart1.ts', 'src/data/puzzlesPart2.ts']) {
    try {
      const src = readFileSync(resolve(ROOT_DIR, rel), 'utf8');
      for (const m of src.matchAll(/slug:\s*'([^']+)'/g)) {
        slugs.add(m[1]);
      }
    } catch {
      // ignore
    }
  }
  return slugs;
}

function stripHtml(html) {
  return String(html || '')
    .replace(/<sup[^>]*>(.*?)<\/sup>/gi, '^$1')
    .replace(/<pre[^>]*>/gi, '\n')
    .replace(/<\/pre>/gi, '\n')
    .replace(/<li[^>]*>/gi, '\n- ')
    .replace(/<\/(p|div|li|h\d|br)>/gi, '\n')
    .replace(/<code[^>]*>(.*?)<\/code>/gi, '`$1`')
    .replace(/<[^>]+>/g, '')
    .replace(/&nbsp;/g, ' ')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

async function queryLeetCode(query, variables = {}) {
  const res = await fetch(LEETCODE_GRAPHQL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Referer: 'https://leetcode.com',
      'User-Agent': 'LeetleDailyBot/1.0 (+https://leetle-daily.web.app)',
    },
    body: JSON.stringify({ query, variables }),
    signal: AbortSignal.timeout(15_000),
  });
  if (!res.ok) {
    throw new Error(`LeetCode GraphQL HTTP ${res.status}`);
  }
  const json = await res.json();
  if (json.errors?.length) {
    throw new Error(`LeetCode GraphQL error: ${json.errors[0].message}`);
  }
  return json.data;
}

const QUESTION_FIELDS = `
  questionFrontendId
  title
  titleSlug
  difficulty
  isPaidOnly
  content
  topicTags { name }
  codeSnippets { langSlug code }
  exampleTestcaseList
  hints
  metaData
`;

async function fetchQuestionBySlug(titleSlug) {
  const data = await queryLeetCode(
    `query questionBySlug($titleSlug: String!) {
      question(titleSlug: $titleSlug) {
        ${QUESTION_FIELDS}
      }
    }`,
    { titleSlug },
  );
  return data?.question ?? null;
}

async function fetchLeetCodeDaily() {
  const data = await queryLeetCode(
    `query questionOfToday {
      activeDailyCodingChallengeQuestion {
        date
        question {
          ${QUESTION_FIELDS}
        }
      }
    }`,
  );
  const daily = data?.activeDailyCodingChallengeQuestion;
  if (!daily?.question) {
    throw new Error('LeetCode returned no active daily challenge');
  }
  return { date: daily.date, question: daily.question };
}

function hashDateSeed(dateStr) {
  let h = 2166136261;
  for (let i = 0; i < dateStr.length; i++) {
    h ^= dateStr.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h);
}

/**
 * Fetches a deterministic pool of free, non-tree/non-linked-list live LeetCode candidates
 * so that even when LeetCode's official daily uses TreeNode/ListNode/Design classes,
 * Leetle still publishes a brand-new verified real LeetCode problem every single day.
 */
async function fetchFallbackCandidateSlugs(targetDate, excludedSlugs) {
  const skip = (hashDateSeed(targetDate) % 28) * 20;
  const data = await queryLeetCode(
    `query problemsetQuestionList($categorySlug: String, $limit: Int, $skip: Int, $filters: QuestionListFilterInput) {
      problemsetQuestionList: questionList(
        categorySlug: $categorySlug
        limit: $limit
        skip: $skip
        filters: $filters
      ) {
        questions: data {
          titleSlug
          isPaidOnly
          topicTags { slug }
        }
      }
    }`,
    {
      categorySlug: 'algorithms',
      limit: 30,
      skip,
      filters: {},
    },
  );

  const rawList = data?.problemsetQuestionList?.questions ?? [];
  const skipTags = new Set([
    'tree',
    'binary-tree',
    'binary-search-tree',
    'linked-list',
    'design',
    'interactive',
    'database',
    'shell',
    'concurrency',
  ]);

  const preferred = [];
  const secondary = [];

  for (const q of rawList) {
    if (!q?.titleSlug || q.isPaidOnly || excludedSlugs.has(q.titleSlug)) continue;
    const tags = (q.topicTags || []).map((t) => t.slug);
    if (tags.some((t) => skipTags.has(t))) {
      secondary.push(q.titleSlug);
    } else {
      preferred.push(q.titleSlug);
    }
  }

  return [...preferred, ...secondary].slice(0, 8);
}

function checkCompatibility(question) {
  if (question.isPaidOnly) {
    return { ok: false, reason: 'Premium / paid-only question.' };
  }
  if (!question.content || !question.metaData) {
    return { ok: false, reason: 'Missing question content or metadata.' };
  }
  let meta;
  try {
    meta = JSON.parse(question.metaData);
  } catch {
    return { ok: false, reason: 'Unparseable LeetCode metaData JSON.' };
  }

  if (
    meta.classname ||
    meta.systemdesign ||
    !meta.name ||
    !/^[A-Za-z_$][A-Za-z0-9_$]*$/.test(meta.name) ||
    !Array.isArray(meta.params)
  ) {
    return {
      ok: false,
      reason: 'Class/system-design problem (requires stateful methods, not a pure function).',
    };
  }

  const returnType = meta.return?.type;
  if (!returnType || returnType.toLowerCase() === 'void') {
    return { ok: false, reason: 'Void / in-place mutation return type.' };
  }

  if (!isSupportedLeetCodeType(returnType)) {
    return { ok: false, reason: `Unsupported return type "${returnType}".` };
  }

  for (const param of meta.params) {
    if (!isSupportedLeetCodeType(param.type)) {
      return {
        ok: false,
        reason: `Unsupported parameter "${param.name}" of type "${param.type}".`,
      };
    }
  }

  return { ok: true, meta };
}

function toSnakeCase(name) {
  return name
    .replace(/([A-Z])/g, '_$1')
    .replace(/^_/, '')
    .toLowerCase();
}

function buildGeminiPrompt(question, meta, previousError = null) {
  const fnName = meta.name;
  const pyFnName = toSnakeCase(fnName);
  const snippets = Object.fromEntries(
    (question.codeSnippets || []).map((s) => [s.langSlug, s.code]),
  );

  const retrySection = previousError
    ? `\n\nPREVIOUS GENERATION FAILED VERIFICATION:\n${previousError}\nFix the exact mismatch so ALL 5 tests pass identically in JavaScript, TypeScript, and Python 3.`
    : '';

  return `You convert a LeetCode problem into a compact, verified "Leetle" puzzle JSON object.

SOURCE PROBLEM:
- LeetCode #${question.questionFrontendId}: ${question.title}
- Slug: ${question.titleSlug}
- Difficulty: ${question.difficulty}
- Topics: ${(question.topicTags || []).map((t) => t.name).join(', ')}
- Standalone function name (JS/TS): ${fnName}
- Standalone function name (Python): ${pyFnName}
- Params: ${JSON.stringify(meta.params)}
- Return: ${JSON.stringify(meta.return)}
- Example test inputs: ${JSON.stringify(question.exampleTestcaseList || [])}
- Official JS snippet (convert to standalone function, no class): ${snippets.javascript || 'N/A'}
- Official Python3 snippet (convert to standalone def, no class Solution/self): ${snippets.python3 || 'N/A'}
- Statement:
${stripHtml(question.content).slice(0, 3200)}

STRICT REQUIREMENTS:
1. Return ONLY a single valid JSON object matching this exact TypeScript schema:
{
  "id": "${question.titleSlug}",
  "slug": "${question.titleSlug}",
  "number": ${Number(question.questionFrontendId) || 999},
  "title": "${question.title}",
  "difficulty": "${question.difficulty}",
  "topic": "<single primary topic, 1-3 words>",
  "parAttempts": 2 | 3,
  "parSeconds": 180 | 240 | 300 | 360,
  "functionName": "${fnName}",
  "pythonFunctionName": "${pyFnName}",
  "description": "<concise 2-4 sentence summary with backtick inline code; self-contained without needing example images>",
  "examples": [
    { "input": "<param = value>", "output": "<expected>", "explanation": "<optional brief 1-line explanation>" },
    { "input": "<param = value>", "output": "<expected>", "explanation": "<optional brief 1-line explanation>" }
  ],
  "constraints": ["<constraint 1>", "<constraint 2>"],
  "hints": ["<hint 1>", "<hint 2>"],
  "compareMode": "exact" | "unordered" | "unordered2d" | "float",
  "starterCode": {
    "javascript": "function ${fnName}(...) {\\n  // ...\\n  \\n}",
    "typescript": "function ${fnName}(...): ... {\\n  // ...\\n  return ...;\\n}",
    "python": "def ${pyFnName}(...) -> ...:\\n    # ...\\n    pass\\n"
  },
  "referenceSolution": {
    "javascript": "<complete optimal standalone function ${fnName}>",
    "typescript": "<complete optimal standalone typed function ${fnName}>",
    "python": "<complete optimal standalone def ${pyFnName}>"
  },
  "tests": [
    { "id": "t1", "label": "Case 1", "input": [...args], "inputDisplay": "...", "expected": ..., "expectedDisplay": "...", "hidden": false, "clue": "<Wordle fog-of-war hint>" },
    { "id": "t2", "label": "Case 2", "input": [...args], "inputDisplay": "...", "expected": ..., "expectedDisplay": "...", "hidden": false, "clue": "<Wordle fog-of-war hint>" },
    { "id": "t3", "label": "Edge Case", "input": [...args], "inputDisplay": "...", "expected": ..., "expectedDisplay": "...", "hidden": true, "clue": "<Wordle fog-of-war hint without spoiling the exact answer>" },
    { "id": "t4", "label": "Tricky Case", "input": [...args], "inputDisplay": "...", "expected": ..., "expectedDisplay": "...", "hidden": true, "clue": "<Wordle fog-of-war hint>" },
    { "id": "t5", "label": "Stress Test", "input": [...args], "inputDisplay": "...", "expected": ..., "expectedDisplay": "...", "hidden": true, "clue": "<Wordle fog-of-war hint>" }
  ]
}
2. Standalone functions ONLY — NEVER wrap in \`class Solution\` or use \`self\`.
3. \`examples\` MUST contain 2 concise illustrative examples shown in the prompt, and NONE of the 5 hidden \`tests\` (t1-t5) may reuse the exact same inputs as \`examples\` — all 5 real test cases must be distinct hidden cases.
4. Every test's \`input\` MUST be an array of positional arguments matching the function parameters (even if there is only 1 parameter, wrap it in a 1-element array, e.g. \`[[1, 2, 3]]\`).
5. Keep t5 Stress Test reasonably sized (<= 250 elements) so JSON stays compact and browser execution finishes in <50ms.
6. Every \`referenceSolution\` must run cleanly with zero external imports beyond standard JS/Python builtins (Python harness pre-imports collections, Counter, defaultdict, deque, heapq, bisect, itertools, functools, math, re, List, Dict, Set, Tuple, Optional, Any).
7. Double-check all 5 \`expected\` values mathematically so all 3 reference solutions agree 100%.
8. Derive every \`expected\` value from the problem statement itself, not from your reference solution: each one is also checked against a separately written brute-force solver, and any disagreement rejects the puzzle.${retrySection}`;
}

/**
 * Prompt for the independent cross-check. It deliberately carries only the original LeetCode
 * statement, the signature and the test inputs: never the expected values, the generated
 * reference solutions, or the generated description, so a mistake in those cannot leak in.
 */
export function buildIndependentSolverPrompt(question, meta, tests, previousError = null) {
  const pyFnName = toSnakeCase(meta.name);
  const inputs = tests.map((tc) => `- ${tc.id}: ${JSON.stringify(tc.input)}`).join('\n');
  const retrySection = previousError
    ? `\n\nYOUR PREVIOUS SOLVER COULD NOT BE USED:\n${previousError}\nReturn a corrected solver.`
    : '';

  return `Write a brute-force reference solver for a LeetCode problem. Its outputs will be used to audit test cases that someone else wrote, so being correct matters far more than being fast.

PROBLEM:
- LeetCode #${question.questionFrontendId}: ${question.title}
- Parameters, in order: ${JSON.stringify(meta.params)}
- Return type: ${JSON.stringify(meta.return)}
- Statement:
${stripHtml(question.content).slice(0, 3200)}

THE FUNCTION WILL BE CALLED WITH THESE POSITIONAL ARGUMENTS:
${inputs}

REQUIREMENTS:
1. Return ONLY a JSON object of the form { "python": "<complete standalone def ${pyFnName}(...)>" }.
2. Python 3, one standalone function named exactly ${pyFnName}. No class, no self, no imports. These names are already available: collections, Counter, defaultdict, deque, heapq, bisect, itertools, functools, math, re, List, Dict, Set, Tuple, Optional, Any.
3. Follow the statement literally: enumerate every candidate (every subarray, subset, choice, replacement or ordering the rules allow) and check each one directly against the rules. Avoid clever shortcuts such as greedy choices, two pointers or tricky dynamic programming, unless plain enumeration could not finish within 2 seconds on the arguments above. In that case use the simplest method that can.
4. Respect every rule in the statement exactly, including limits on values (integers versus real numbers, distinct versus repeated, inclusive versus exclusive bounds).
5. Return a plain JSON-serialisable value of the stated return type. Never hardcode answers for the arguments above: the function must work for any valid input.${retrySection}`;
}

class GeminiHttpError extends Error {}

// Keep service outages separate from attempts to correct a generated puzzle or solver.
async function requestGemini(url, body, model) {
  const delays = [5_000, 15_000, 45_000];
  for (let attempt = 0; ; attempt++) {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
      signal: AbortSignal.timeout(45_000),
    });
    if (response.ok) return response.json();

    const detail = await response.text();
    const delay = delays[attempt];
    if (!delay || ![500, 502, 503, 504].includes(response.status)) {
      throw new GeminiHttpError(`Gemini API HTTP ${response.status}: ${detail.slice(0, 300)}`);
    }
    console.warn(
      `Gemini ${model} HTTP ${response.status}. Retrying in ${delay / 1000}s (${attempt + 1}/${delays.length}).`,
    );
    await new Promise((resolve) => setTimeout(resolve, delay));
  }
}

async function generateWithGemini(prompt, { model = GEMINI_MODEL, temperature = 0.2 } = {}) {
  const apiKey = process.env.GEMINI_API_KEY;
  if (!apiKey) {
    throw new Error('Missing GEMINI_API_KEY environment variable.');
  }

  const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
  const body = JSON.stringify({
    contents: [{ role: 'user', parts: [{ text: prompt }] }],
    generationConfig: {
      temperature,
      responseMimeType: 'application/json',
    },
  });
  const data = await requestGemini(url, body, model);
  const parts = data?.candidates?.[0]?.content?.parts ?? [];
  const rawText = parts
    .filter((p) => !p.thought && typeof p.text === 'string')
    .map((p) => p.text)
    .join('')
    .trim();
  if (!rawText) {
    throw new Error('Gemini API returned empty content.');
  }
  const cleaned = rawText
    .replace(/^```(?:json)?\s*/i, '')
    .replace(/\s*```$/, '')
    .trim();
  return JSON.parse(cleaned);
}

function normalizePuzzleShape(puzzle, question, meta) {
  if (!puzzle || typeof puzzle !== 'object') return puzzle;
  const fnName = meta.name;
  const pyFnName = toSnakeCase(fnName);
  const normalized = {
    ...puzzle,
    id: question.titleSlug,
    slug: question.titleSlug,
    number: Number(question.questionFrontendId) || puzzle.number || 999,
    title: question.title,
    difficulty: question.difficulty,
    functionName: fnName,
    pythonFunctionName: pyFnName,
  };
  if (Array.isArray(normalized.examples)) {
    normalized.examples = normalized.examples
      .filter((ex) => ex && typeof ex.input === 'string' && typeof ex.output === 'string')
      .slice(0, 2)
      .map((ex) => ({
        input: ex.input.trim(),
        output: ex.output.trim(),
        ...(typeof ex.explanation === 'string' && ex.explanation.trim()
          ? { explanation: ex.explanation.trim() }
          : {}),
      }));
  }
  if (Array.isArray(normalized.tests) && normalized.tests.length === 5) {
    normalized.tests = normalized.tests.map((tc, i) => ({
      ...tc,
      id: `t${i + 1}`,
      hidden: i >= 2,
      inputDisplay:
        typeof tc.inputDisplay === 'string' && tc.inputDisplay.trim()
          ? tc.inputDisplay
          : JSON.stringify(tc.input),
      expectedDisplay:
        typeof tc.expectedDisplay === 'string' && tc.expectedDisplay.trim()
          ? tc.expectedDisplay
          : JSON.stringify(tc.expected),
      clue:
        typeof tc.clue === 'string' && tc.clue.trim()
          ? tc.clue
          : 'Check edge conditions and return format.',
    }));
  }
  return normalized;
}

function canonicalSortKey(item) {
  if (Array.isArray(item)) return `[${item.map(canonicalSortKey).join(',')}]`;
  if (item && typeof item === 'object') {
    const entries = Object.entries(item).toSorted(([a], [b]) => a.localeCompare(b));
    return `{${entries.map(([k, v]) => `${JSON.stringify(k)}:${canonicalSortKey(v)}`).join(',')}}`;
  }
  return JSON.stringify(item);
}

function normalize(value, mode) {
  if (mode === 'unordered' && Array.isArray(value)) {
    return value.toSorted((a, b) => canonicalSortKey(a).localeCompare(canonicalSortKey(b)));
  }
  if (mode === 'unordered2d' && Array.isArray(value)) {
    return value
      .map((inner) =>
        Array.isArray(inner)
          ? inner.toSorted((a, b) => canonicalSortKey(a).localeCompare(canonicalSortKey(b)))
          : inner,
      )
      .toSorted((a, b) => canonicalSortKey(a).localeCompare(canonicalSortKey(b)));
  }
  return value;
}

function deepEqual(a, b, floatTol = 0) {
  if (Object.is(a, b)) return true;
  if (typeof a === 'number' && typeof b === 'number') {
    if (floatTol > 0) return Math.abs(a - b) <= floatTol;
    return a === b;
  }
  if (a === null || b === null || typeof a !== 'object' || typeof b !== 'object') return false;
  if (Array.isArray(a) !== Array.isArray(b)) return false;
  if (Array.isArray(a)) {
    if (a.length !== b.length) return false;
    return a.every((item, idx) => deepEqual(item, b[idx], floatTol));
  }
  const aKeys = Object.keys(a);
  const bKeys = Object.keys(b);
  if (aKeys.length !== bKeys.length) return false;
  return aKeys.every((k) => Object.hasOwn(b, k) && deepEqual(a[k], b[k], floatTol));
}

function runJsInVm(code, functionName, tests) {
  const ctx = vm.createContext({
    Math,
    Number,
    String,
    Boolean,
    Array,
    Object,
    Map,
    Set,
    JSON,
    RegExp,
    BigInt,
    Infinity,
    NaN,
    parseInt,
    parseFloat,
    isNaN,
    isFinite,
  });
  const script = new vm.Script(
    `"use strict";\n${code}\n;if (typeof ${functionName} !== 'function') throw new Error('Missing function ${functionName}');\n${functionName};`,
  );
  const fn = script.runInContext(ctx, { timeout: 2500 });
  return tests.map((tc) => {
    ctx.__fn = fn;
    ctx.__argsJson = JSON.stringify(tc.input);
    const serialized = vm.runInContext(
      'JSON.stringify(__fn(...JSON.parse(__argsJson)))',
      ctx,
      { timeout: 2500 },
    );
    return { testId: tc.id, output: serialized === undefined ? undefined : JSON.parse(serialized) };
  });
}

function runPython(code, functionName, tests, { timeoutMs = 5000 } = {}) {
  const driver = `
import json, collections, heapq, bisect, itertools, functools, math, re
from typing import List, Dict, Set, Tuple, Optional, Any

def _norm(v):
    if isinstance(v, tuple): return [_norm(x) for x in v]
    if isinstance(v, list): return [_norm(x) for x in v]
    if isinstance(v, dict): return {str(k): _norm(val) for k, val in v.items()}
    return v

ns = {
    "__builtins__": __builtins__,
    "collections": collections,
    "Counter": collections.Counter,
    "defaultdict": collections.defaultdict,
    "deque": collections.deque,
    "heapq": heapq,
    "bisect": bisect,
    "itertools": itertools,
    "functools": functools,
    "math": math,
    "re": re,
    "List": List,
    "Dict": Dict,
    "Set": Set,
    "Tuple": Tuple,
    "Optional": Optional,
    "Any": Any,
}
exec(${JSON.stringify(code)}, ns, ns)
fn = ns[${JSON.stringify(functionName)}]
tests = json.loads(${JSON.stringify(JSON.stringify(tests.map((t) => ({ id: t.id, input: t.input }))))})
out = []
for tc in tests:
    res = fn(*tc["input"])
    out.append({"testId": tc["id"], "output": _norm(res)})
print(json.dumps(out))
`;
  const stdout = execFileSync('python3', ['-c', driver], {
    encoding: 'utf8',
    timeout: timeoutMs,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  return JSON.parse(stdout);
}

export function validateAndVerifyPuzzle(puzzle) {
  const errors = [];
  if (!puzzle || typeof puzzle !== 'object') return ['Puzzle is not an object'];
  if (!['Easy', 'Medium', 'Hard'].includes(puzzle.difficulty)) {
    errors.push(`Invalid difficulty "${puzzle.difficulty}"`);
  }
  if (!['exact', 'unordered', 'unordered2d', 'float'].includes(puzzle.compareMode)) {
    errors.push(`Invalid compareMode "${puzzle.compareMode}"`);
  }
  if (!Array.isArray(puzzle.tests) || puzzle.tests.length !== 5) {
    errors.push('tests must contain exactly 5 test cases');
    return errors;
  }
  if (!Array.isArray(puzzle.hints) || puzzle.hints.length !== 2) {
    errors.push('hints must contain exactly 2 strings');
  }
  for (const lang of ['javascript', 'typescript', 'python']) {
    if (!puzzle.starterCode?.[lang] || !puzzle.referenceSolution?.[lang]) {
      errors.push(`Missing starterCode or referenceSolution for ${lang}`);
    }
  }
  if (errors.length > 0) return errors;

  const floatTol = puzzle.compareMode === 'float' ? 1e-5 : 0;

  const checkOutputs = (lang, outputs) => {
    for (let i = 0; i < puzzle.tests.length; i++) {
      const tc = puzzle.tests[i];
      const actual = outputs[i]?.output;
      const ok = deepEqual(
        normalize(actual, puzzle.compareMode),
        normalize(tc.expected, puzzle.compareMode),
        floatTol,
      );
      if (!ok) {
        errors.push(
          `${lang} failed ${tc.id} (${tc.label}): got ${JSON.stringify(actual)}, expected ${JSON.stringify(tc.expected)}`,
        );
      }
    }
  };

  try {
    const jsOut = runJsInVm(puzzle.referenceSolution.javascript, puzzle.functionName, puzzle.tests);
    checkOutputs('JavaScript', jsOut);
  } catch (err) {
    errors.push(`JavaScript execution failed: ${err.message}`);
  }

  try {
    const transpiled = transform(puzzle.referenceSolution.typescript, {
      transforms: ['typescript'],
      disableESTransforms: true,
    }).code;
    const tsOut = runJsInVm(transpiled, puzzle.functionName, puzzle.tests);
    checkOutputs('TypeScript', tsOut);
  } catch (err) {
    errors.push(`TypeScript execution failed: ${err.message}`);
  }

  try {
    const pyOut = runPython(puzzle.referenceSolution.python, puzzle.pythonFunctionName, puzzle.tests);
    checkOutputs('Python', pyOut);
  } catch (err) {
    errors.push(`Python execution failed: ${err.message}`);
  }

  return errors;
}

function describeRunFailure(err) {
  if (err?.code === 'ETIMEDOUT' || err?.signal === 'SIGTERM') {
    return `timed out after ${INDEPENDENT_SOLVER_TIMEOUT_MS / 1000}s`;
  }
  const stderr = typeof err?.stderr === 'string' ? err.stderr.trim() : '';
  return (stderr || String(err?.message ?? err)).slice(-600);
}

/**
 * Second, independent layer of verification. A separate model call writes a brute-force solver
 * without seeing the expected values or the reference solutions; the puzzle is rejected unless
 * that solver reproduces every expected value. A solver that crashes, times out or returns
 * nothing is regenerated, up to maxSolverAttempts, before the puzzle is rejected as unverifiable.
 */
export async function crossCheckWithIndependentSolver(
  puzzle,
  question,
  meta,
  generateSolver,
  { maxSolverAttempts = 2 } = {},
) {
  const tests = puzzle.tests.map((tc) => ({ id: tc.id, input: tc.input }));
  const floatTol = puzzle.compareMode === 'float' ? 1e-5 : 0;
  let runFailure = null;

  for (let attempt = 1; attempt <= maxSolverAttempts; attempt++) {
    let outputs;
    try {
      const response = await generateSolver(buildIndependentSolverPrompt(question, meta, tests, runFailure));
      const code = response?.python;
      if (typeof code !== 'string' || !code.trim()) {
        throw new Error('Response did not contain a "python" solver.');
      }
      outputs = runPython(code, puzzle.pythonFunctionName, tests, {
        timeoutMs: INDEPENDENT_SOLVER_TIMEOUT_MS,
      });
      const missing = tests.filter((_, i) => outputs[i]?.output == null).map((tc) => tc.id);
      if (missing.length > 0) {
        throw new Error(`Solver returned no value for ${missing.join(', ')}.`);
      }
    } catch (err) {
      if (err instanceof GeminiHttpError) throw err;
      runFailure = describeRunFailure(err);
      console.warn(`Independent solver attempt ${attempt}/${maxSolverAttempts} could not be used: ${runFailure}`);
      continue;
    }

    const errors = [];
    puzzle.tests.forEach((tc, i) => {
      const actual = outputs[i].output;
      const ok = deepEqual(
        normalize(actual, puzzle.compareMode),
        normalize(tc.expected, puzzle.compareMode),
        floatTol,
      );
      if (!ok) {
        errors.push(
          `Independent check failed ${tc.id} (${tc.label}): a brute-force solver written without seeing your tests or solutions returned ${JSON.stringify(actual)} for ${tc.inputDisplay ?? JSON.stringify(tc.input)}, but the test expects ${JSON.stringify(tc.expected)}. Re-derive this answer from the problem statement and fix the test, and the reference solutions too if they share the mistake.`,
        );
      }
    });
    return { ok: errors.length === 0, errors };
  }

  return {
    ok: false,
    errors: [`Independent brute-force check could not run, so the tests are unverified: ${runFailure}`],
  };
}

export async function synthesizeAndVerify(question, meta, maxAttempts = 2, deps = {}) {
  const generatePuzzle = deps.generatePuzzle ?? ((prompt) => generateWithGemini(prompt));
  const generateSolver =
    deps.generateSolver ??
    ((prompt) => generateWithGemini(prompt, { model: GEMINI_VERIFIER_MODEL, temperature: 0 }));

  let lastErrors = null;
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    console.log(
      `Generating 5-test Leetle puzzle for #${question.questionFrontendId} ${question.title} with ${GEMINI_MODEL} (attempt ${attempt}/${maxAttempts})...`,
    );
    const prompt = buildGeminiPrompt(question, meta, lastErrors);
    const rawPuzzle = await generatePuzzle(prompt);
    const puzzle = normalizePuzzleShape(rawPuzzle, question, meta);
    const errors = validateAndVerifyPuzzle(puzzle);

    if (errors.length === 0) {
      console.log(
        `Reference solutions pass 5/5. Cross-checking expected values with an independent brute-force solver (${GEMINI_VERIFIER_MODEL})...`,
      );
      const crossCheck = await crossCheckWithIndependentSolver(puzzle, question, meta, generateSolver);
      if (crossCheck.ok) {
        return { ok: true, puzzle };
      }
      errors.push(...crossCheck.errors);
    }

    lastErrors = errors.join('\n');
    console.warn(`Verification failed on attempt ${attempt}:\n${lastErrors}`);
  }
  return { ok: false, error: lastErrors || 'Verification failed' };
}

function readFeed() {
  try {
    const parsed = JSON.parse(readFileSync(FEED_PATH, 'utf8'));
    return {
      updatedAt: parsed.updatedAt ?? null,
      byDate: parsed.byDate && typeof parsed.byDate === 'object' ? parsed.byDate : {},
    };
  } catch {
    return { updatedAt: null, byDate: {} };
  }
}

function writeFeed(feed) {
  const sortedKeys = Object.keys(feed.byDate).toSorted().slice(-MAX_STORED_DAYS);
  const pruned = {};
  for (const k of sortedKeys) {
    pruned[k] = feed.byDate[k];
  }
  const payload = {
    updatedAt: new Date().toISOString(),
    byDate: pruned,
  };
  writeFileSync(FEED_PATH, `${JSON.stringify(payload, null, 2)}\n`, 'utf8');
}

async function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  const feed = readFeed();
  const usedSlugs = new Set([
    ...loadStaticBuiltInSlugs(),
    ...Object.values(feed.byDate).map((p) => p?.slug).filter(Boolean),
  ]);

  let targetDate;
  let primaryQuestion;

  if (opts.slug) {
    console.log(`Fetching LeetCode problem "${opts.slug}"...`);
    primaryQuestion = await fetchQuestionBySlug(opts.slug);
    if (!primaryQuestion) {
      throw new Error(`LeetCode question not found for slug "${opts.slug}"`);
    }
    targetDate = opts.date || new Date().toISOString().slice(0, 10);
  } else {
    console.log('Fetching today’s LeetCode Daily Coding Challenge...');
    const daily = await fetchLeetCodeDaily();
    targetDate = opts.date || daily.date;
    primaryQuestion = daily.question;
  }

  console.log(
    `LeetCode Daily (${targetDate}): #${primaryQuestion.questionFrontendId} ${primaryQuestion.title} [${primaryQuestion.difficulty}]`,
  );

  if (!opts.force && feed.byDate[targetDate]) {
    const existing = feed.byDate[targetDate];
    console.log(`Already have a verified puzzle for ${targetDate} (${existing.title}). Skipping.`);
    writeStepSummary(
      `### Leetle Daily Sync (${targetDate})\n- Already synced: **#${existing.number} ${existing.title}** (${existing.difficulty})`,
    );
    return;
  }

  const notes = [];
  const primaryCompat = checkCompatibility(primaryQuestion);

  if (primaryCompat.ok) {
    const result = await synthesizeAndVerify(primaryQuestion, primaryCompat.meta, 2);
    if (result.ok) {
      feed.byDate[targetDate] = result.puzzle;
      writeFeed(feed);
      console.log(
        `Verified 5/5 tests in JS, TS, Python and an independent brute-force check! Saved ${result.puzzle.title} for ${targetDate}.`,
      );
      writeStepSummary(
        `### Leetle Daily Sync (${targetDate})\n- Source: Official LeetCode Daily **#${result.puzzle.number} ${result.puzzle.title}** (${result.puzzle.difficulty} · ${result.puzzle.topic})\n- Verification: JS 5/5 ✅ | TS 5/5 ✅ | Python 5/5 ✅ | Independent brute force 5/5 ✅`,
      );
      return;
    }
    notes.push(`Official daily #${primaryQuestion.questionFrontendId} ${primaryQuestion.title} failed verification: ${result.error}`);
  } else {
    notes.push(`Official daily #${primaryQuestion.questionFrontendId} ${primaryQuestion.title} skipped: ${primaryCompat.reason}`);
    console.log(`Primary daily incompatible (${primaryCompat.reason}). Searching for a fresh compatible LeetCode problem...`);
  }

  // If manual --slug was explicitly requested, fail loudly instead of substituting another problem
  if (opts.slug) {
    writeStepSummary(`### Leetle Daily Sync Failed (${targetDate})\n- ${notes.join('\n- ')}`);
    throw new Error(notes.join(' | '));
  }

  // Automatic live LeetCode fallback: pick a fresh compatible real LeetCode problem so every day gets a new puzzle
  usedSlugs.add(primaryQuestion.titleSlug);
  const candidateSlugs = await fetchFallbackCandidateSlugs(targetDate, usedSlugs);
  console.log(`Evaluating ${candidateSlugs.length} live LeetCode fallback candidates...`);

  for (const slug of candidateSlugs) {
    try {
      const candidate = await fetchQuestionBySlug(slug);
      if (!candidate) continue;
      const compat = checkCompatibility(candidate);
      if (!compat.ok) {
        console.log(`Skipping candidate ${slug}: ${compat.reason}`);
        continue;
      }
      const result = await synthesizeAndVerify(candidate, compat.meta, 2);
      if (result.ok) {
        feed.byDate[targetDate] = result.puzzle;
        writeFeed(feed);
        console.log(
          `Verified fallback #${result.puzzle.number} ${result.puzzle.title} (5/5 in JS, TS, Python and the independent brute-force check) for ${targetDate}!`,
        );
        writeStepSummary(
          `### Leetle Daily Sync (${targetDate})\n- ${notes.join('\n- ')}\n- Auto-selected live LeetCode fallback: **#${result.puzzle.number} ${result.puzzle.title}** (${result.puzzle.difficulty} · ${result.puzzle.topic})\n- Verification: JS 5/5 ✅ | TS 5/5 ✅ | Python 5/5 ✅ | Independent brute force 5/5 ✅`,
        );
        return;
      }
      notes.push(`Fallback ${slug} failed verification`);
    } catch (err) {
      if (err instanceof GeminiHttpError) throw err;
      notes.push(`Fallback ${slug} error: ${err.message}`);
    }
  }

  writeStepSummary(`### Leetle Daily Sync Failed (${targetDate})\n- ${notes.join('\n- ')}`);
  throw new Error(`Could not produce a verified LeetCode puzzle for ${targetDate}: ${notes.join(' | ')}`);
}

// Only sync when run as a script, so tests can import the verification helpers.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error('Daily LeetCode sync failed:', err);
    process.exitCode = 1;
  });
}
