#!/usr/bin/env node
/**
 * Fetches today's LeetCode Daily Coding Challenge (or a specific --slug),
 * reuses cached solutions, draws from the reserve on failure and tries live alternatives
 * when the reserve is empty. The --replenish mode only updates the reserve. Daily mode
 * updates public/daily-puzzles.json.
 *
 * Nothing is stored or published until it passes three independent layers of verification:
 *   1. The generated reference solutions (JS / TS / Python) must reproduce every expected value, and
 *      those values must not all be the same.
 *   2. A separate model call writes a brute-force Python solver from the original LeetCode statement
 *      and the test inputs only (it never sees the expected values or the reference solutions).
 *      Its outputs must match every expected value too. This catches tests that only agree with a
 *      bug shared by all three generated reference solutions. The same call supplies about 20 extra
 *      small inputs, and the reference solutions must match the solver on those and on random
 *      variations of them. This catches bugs that the five tests miss. When they disagree there, a
 *      third call judges the inputs, because some may break a rule of the problem. The extra inputs
 *      are not stored.
 *   3. The real game, opened in Chrome, must accept a solution in all six languages. The C, C++ and
 *      Java solutions are written at this point, along with the explanation shown after the game.
 *
 * Usage:
 *   GEMINI_API_KEY=... npm run reserve:fill
 *   GEMINI_API_KEY=... node scripts/fetch-daily-leetcode.mjs [--slug two-sum] [--date YYYY-MM-DD] [--force]
 *
 * Optional: GEMINI_MODEL picks the puzzle model, GEMINI_VERIFIER_MODEL picks the model that writes
 * the independent brute-force solver (defaults to GEMINI_MODEL). CHROME_PATH picks the browser.
 */

import { execFileSync } from 'node:child_process';
import { appendFileSync, readFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { GameUnavailableError, openGame } from './play-puzzle.mjs';
import { openBank, targets } from './puzzle-bank.mjs';
import { PUZZLES_PART_2 } from '../src/data/puzzlesPart2.ts';
import { buildProgram, starterFor } from '../src/engine/compiled.ts';
import vm from 'node:vm';
import { transform } from 'sucrase';

const __dirname = dirname(fileURLToPath(import.meta.url));
const ROOT_DIR = resolve(__dirname, '..');

const LEETCODE_GRAPHQL = 'https://leetcode.com/graphql';
const GEMINI_MODEL = process.env.GEMINI_MODEL || 'gemini-3.5-flash-lite';
const GEMINI_VERIFIER_MODEL = process.env.GEMINI_VERIFIER_MODEL || GEMINI_MODEL;
const INDEPENDENT_SOLVER_TIMEOUT_MS = 20_000;
// Much shorter, so that the reference solutions can surely get through everything the solver answers.
const VARIATIONS_TIMEOUT_MS = 3_000;
const EXTRA_INPUTS = 20;
// Some problems have very few valid inputs. Generate Parentheses, for example, has eight.
const MIN_EXTRA_INPUTS = 8;
const VARIATIONS = 2_000;
// How many disputed inputs the referee judges, and how many characters each of them may take up.
const MAX_DISPUTES = 8;
const MAX_DISPUTE_LENGTH = 1_500;
const LETTERS = 'ABCD';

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
  // Some built-ins use shortened local IDs instead of LeetCode slugs.
  const slugs = new Set([
    'best-time-to-buy-and-sell-stock', 'longest-substring-without-repeating-characters',
    'product-of-array-except-self', 'container-with-most-water', 'top-k-frequent-elements',
    'search-in-rotated-sorted-array', 'longest-consecutive-sequence', 'median-of-two-sorted-arrays',
  ]);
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
async function fetchFallbackCandidateSlugs(targetDate, excludedSlugs, page = 0, remaining = null) {
  const skip = ((hashDateSeed(targetDate) + page) % 28) * 30;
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
          difficulty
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
    if (remaining && !(remaining[q.difficulty] > 0)) continue;
    const tags = (q.topicTags || []).map((t) => t.slug);
    if (tags.some((t) => skipTags.has(t))) {
      secondary.push(q.titleSlug);
    } else {
      preferred.push(q.titleSlug);
    }
  }

  return [...preferred, ...secondary].slice(0, remaining ? 30 : 8);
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
    ? `\n\nPREVIOUS GENERATION FAILED VERIFICATION:\n${previousError}\nFix every problem above so ALL 5 tests pass identically in JavaScript, TypeScript, and Python 3.`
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
${stripHtml(question.content)}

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
8. Derive every \`expected\` value from the problem statement itself, not from your reference solution: each one is also checked against a separately written brute-force solver, and any disagreement rejects the puzzle. Your reference solutions are compared with that solver on many other small inputs too, so they must be right for every valid input and not only for your tests.
9. The 5 \`expected\` values MUST NOT all be the same. A player could then win by always returning that value, so the puzzle is rejected. When only a few answers are possible, such as \`true\` and \`false\`, use each of them at least once if the constraints allow it.${retrySection}`;
}

/** The original problem, as the independent solver and the referee get to see it. */
function describeProblem(question, meta) {
  // Powers are written out, because models copy 10^5 into Python, where it means 15.
  const statement = stripHtml(question.content).replace(/(?<![\d.])(\d+)\^(\d\d?)(?!\d)/g, (_, base, power) =>
    String(BigInt(base) ** BigInt(power)),
  );
  return `PROBLEM:
- LeetCode #${question.questionFrontendId}: ${question.title}
- Parameters, in order: ${JSON.stringify(meta.params)}
- Return type: ${JSON.stringify(meta.return)}
- Statement:
${statement}`;
}

/**
 * Prompt for the independent cross-check. It deliberately carries only the original LeetCode
 * statement, the signature and the test inputs: never the expected values, the generated
 * reference solutions, or the generated description, so a mistake in those cannot leak in.
 * The answer also brings extra inputs and a function that checks them, and variations of them,
 * against the constraints.
 */
export function buildIndependentSolverPrompt(question, meta, tests, previousError = null) {
  const pyFnName = toSnakeCase(meta.name);
  const inputs = tests.map((tc) => `- ${tc.id}: ${JSON.stringify(tc.input)}`).join('\n');
  const retrySection = previousError
    ? `\n\nYOUR PREVIOUS ANSWER COULD NOT BE USED:\n${previousError}\nReturn a complete new answer without this problem.`
    : '';
  const inputShape = `{ ${meta.params.map(({ name, type }) => `"${name}": <${type}>`).join(', ')} }`;

  return `Write a brute-force reference solver for a LeetCode problem. Its outputs will be used to audit test cases and solutions that someone else wrote, so being correct matters far more than being fast.

${describeProblem(question, meta)}

THE FUNCTION WILL BE CALLED WITH THESE POSITIONAL ARGUMENTS:
${inputs}

REQUIREMENTS:
1. Return ONLY a JSON object of the form { "rules": ["<rule>", ...], "python": "<complete standalone def ${pyFnName}(...) and def meets_constraints(...)>", "inputs": [${inputShape}, ...] }, with its fields in that order.
2. Python 3, with a standalone solver named exactly ${pyFnName}. No class, no self, no imports. These names are already available: collections, Counter, defaultdict, deque, heapq, bisect, itertools, functools, math, re, List, Dict, Set, Tuple, Optional, Any.
3. Follow the statement literally: enumerate every candidate (every subarray, subset, choice, replacement or ordering the rules allow) and check each one directly against the rules. Avoid clever shortcuts such as greedy choices, two pointers or tricky dynamic programming, unless plain enumeration could not finish within 2 seconds on the arguments above. In that case use the simplest method that can.
4. Respect every rule in the statement exactly, including limits on values (integers versus real numbers, distinct versus repeated, inclusive versus exclusive bounds).
5. Return a plain JSON-serialisable value of the stated return type. Never hardcode answers for the arguments above: the function must work for any valid input.
6. "rules" lists every rule that valid arguments follow. Read the whole statement for them, because it often promises more than the limits at its end, such as that the numbers are sorted, that they are all different, or that an answer always exists. If some arguments have more than one correct answer, add the rule that there is only one. Answers that differ only in an order that the statement leaves open count as one.
7. meets_constraints takes the same parameters as the solver, and returns True only when the arguments follow all of those rules. Write one check for every rule, under a comment that repeats the rule, even when the check takes a loop or a search. The function will pick the valid ones out of thousands of random variations of your inputs, so a rule without a check would get correct code rejected.
8. "inputs" holds ${EXTRA_INPUTS} more sets of arguments that you make up, each one an object with every parameter by name. Your solver and the code being audited will both run on them, to find mistakes that the arguments above miss. Write the values out in plain JSON, without expressions. Make them all different, make sure that meets_constraints accepts them, and keep them small, such as arrays or strings of up to 6 items and small numbers, so that your solver finishes at once. Aim for the places where solutions often go wrong, such as the smallest sizes allowed, the first and last positions, ties, repeated values, zeros and negative numbers. If fewer than ${EXTRA_INPUTS} valid inputs exist, list all of them, including the ones above.${retrySection}`;
}

/**
 * Prompt for the referee, who decides about extra inputs on which the brute-force solver and the
 * reference solutions disagree. It does not tell which answer came from where.
 */
export function buildRefereePrompt(question, meta, disputes) {
  const list = disputes.map(
    ({ args, answers }, i) => `${i + 1}. ${args}\n${answers.map((answer, j) => `   ${LETTERS[j]}: ${answer}`).join('\n')}`,
  );
  return `Several programs were written for a LeetCode problem, and they give different answers for the arguments below. Judge every set of arguments and its answers by the statement alone.

${describeProblem(question, meta)}

ARGUMENTS, WITH THE ANSWERS THAT THE PROGRAMS GAVE:
${list.join('\n')}

REQUIREMENTS:
1. Return ONLY a JSON object of the form { "verdicts": [{ "number": 1, "review": "<reasoning>", "allowed": <true or false>, "correct": ["<letter>", ...] }, ...] }, with a verdict for each of the ${disputes.length} sets of arguments and its fields in that order.
2. "review" starts by comparing the arguments with every rule that the statement gives for them. Read the whole statement for these rules, because it often promises more than the limits at its end, such as that the numbers are sorted, that they are all different, or that an answer always exists. After that it works out the answer step by step.
3. "allowed" is false when the arguments break one of those rules, which means that LeetCode would never use them as a test. Arguments that only lead to an answer such as false, -1, an empty list or "invalid" are allowed.
4. "correct" lists the letters of all answers that the statement accepts for these arguments. That can be one letter, several, or none at all. Answers that differ only in an order that the statement leaves open are all correct.`;
}

/**
 * Prompt for everything the first draft leaves out. It comes last, so the model can follow a Python
 * solution that already passed. After a failure it also gets its own answer back to correct.
 */
export function buildFinishingPrompt(puzzle, errors = []) {
  const { explanation, referenceSolution } = puzzle;
  const example = PUZZLES_PART_2.find((p) => p.slug === 'group-anagrams').explanation;
  const { python, c, cpp, java } = referenceSolution;
  const retrySection =
    c || cpp || java || explanation
      ? `\n\nYOUR PREVIOUS ANSWER:\n${JSON.stringify({ c, cpp, java, explanation })}\n\nIT WAS REJECTED:\n${errors.join('\n')}\nFix every problem above and return the complete object again. When a result is wrong, compare that solution with the Python solution line by line, including every constant.`
      : '';

  return `Finish a coding puzzle that already has a verified Python solution. Write the same solution in C, C++ and Java, then explain it to players who have just finished the game.

PUZZLE:
- Title: ${puzzle.title}
- Description: ${puzzle.description}
- Constraints: ${puzzle.constraints.join('; ')}
- Test inputs:
${puzzle.tests.map((tc) => `  ${tc.id}: ${JSON.stringify(tc.input).slice(1, -1)}`).join('\n')}

VERIFIED PYTHON SOLUTION:
${python}

C STARTER CODE:
${starterFor(puzzle, 'c')}
C++ STARTER CODE:
${starterFor(puzzle, 'cpp')}
JAVA STARTER CODE:
${starterFor(puzzle, 'java')}
REQUIREMENTS:
1. Return ONLY a JSON object matching this schema:
{
  "c": "<complete C solution>",
  "cpp": "<complete C++ solution>",
  "java": "<complete Java solution>",
  "workings": "<how often each loop can run, how much work each pass does and how large each structure other than the returned answer can get>",
  "explanation": {
    "approach": "<name of the technique, 2 to 5 words>",
    "steps": ["<step 1>", "<step 2>", "<step 3>"],
    "time": { "order": "O(...)", "reason": "<one or two short sentences>" },
    "space": { "order": "O(...)", "reason": "<one or two short sentences>" }
  }
}
2. Follow the algorithm of the Python solution. Start each solution from its starter code, including the lines at its top, and keep the signature exactly as it is. Do not write a main function, print anything or hardcode answers for the test inputs.
3. C is compiled as C23 and C++ as C++23, both with Clang. C has no hash map, set or growing array, so write a small helper above the function if you need one. Allocate arrays that you return with malloc, and set *returnSize and *returnColumnSizes whenever the signature has them. A char*** parameter is a table of strings, so each cell is a whole string to compare with strcmp. Do not split text with strtok, because it skips empty parts.
4. Java is compiled as Java 21 for a small runtime. Use only common java.lang and java.util classes. Avoid streams, reflection and String.format.
5. The explanation appears beside the solution in every language, so describe the idea and not one language's code. Write 3 or 4 steps in plain English for a beginner who could not solve the puzzle, and say why the idea works. Use short sentences without semicolons, dashes or brackets, and put code names and values in backticks. Match the style of this explanation of another puzzle:
${JSON.stringify(example)}
6. time and space describe the solution above in its worst case and must follow from your workings. Use n for the size of the input. Give every other size that matters its own letter and say what it stands for, such as the length of an answer that can be much longer than the input. A size counts as constant only when no input can push it past a small fixed limit, such as one count for each of the 26 letters. Space does not count the input or the returned answer. Write products like O(n · k) and powers like O(n²).${retrySection}`;
}

class GeminiHttpError extends Error {}

// Keep service outages separate from attempts to correct a generated puzzle or solver.
// The waits add up to more than a minute, which also outlasts the limit on requests per minute (429).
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
    if (!delay || ![429, 500, 502, 503, 504].includes(response.status)) {
      throw new GeminiHttpError(`Gemini API HTTP ${response.status}: ${detail.slice(0, 600)}`);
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

/** Compares two answers the way the game marks them. */
function sameAnswer(a, b, compareMode) {
  const floatTol = compareMode === 'float' ? 1e-5 : 0;
  return deepEqual(normalize(a, compareMode), normalize(b, compareMode), floatTol);
}

/**
 * Each result holds the output for one test, or the error that the code raised on it. All the tests
 * share one time limit. When it runs out, the test that was running gets an error and the ones
 * after it get no result.
 */
function runJsInVm(code, functionName, tests, { timeoutMs = 2500 } = {}) {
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
  ctx.__fn = script.runInContext(ctx, { timeout: 2500 });
  ctx.__inputs = JSON.stringify(tests.map((tc) => tc.input));
  ctx.__results = [];
  try {
    vm.runInContext(
      `for (const input of JSON.parse(__inputs)) {
        try {
          __results.push(JSON.stringify({ output: __fn(...input) }));
        } catch (err) {
          __results.push(JSON.stringify({ error: String(err?.message || err) }));
        }
      }`,
      ctx,
      { timeout: timeoutMs },
    );
  } catch (err) {
    ctx.__results.push(JSON.stringify({ error: String(err?.message || err) }));
  }
  return Array.from(ctx.__results, (json) => JSON.parse(json));
}

/** Returns results in the same form as runJsInVm. */
function runPython(code, functionName, tests, { timeoutMs = 5000 } = {}) {
  const driver = `
import sys, json, collections, heapq, bisect, itertools, functools, math, re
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
tests = json.load(sys.stdin)
exec(${JSON.stringify(code)}, ns, ns)
fn = ns[${JSON.stringify(functionName)}]
for args in tests:
    try:
        result = json.dumps({"output": _norm(fn(*args))}, allow_nan=False)
    except BaseException as e:
        result = json.dumps({"error": f"{type(e).__name__}: {e}"})
    print(result, flush=True)
`;
  // Each finished line is one result.
  const parse = (stdout) => stdout.split('\n').slice(0, -1).map((line) => JSON.parse(line));
  try {
    return parse(
      execFileSync('python3', ['-c', driver], {
        encoding: 'utf8',
        input: JSON.stringify(tests.map((tc) => tc.input)),
        timeout: timeoutMs,
        maxBuffer: 2 ** 26,
        stdio: 'pipe',
      }),
    );
  } catch (err) {
    if (err.code === 'ETIMEDOUT' || err.signal === 'SIGTERM') {
      return [...parse(err.stdout ?? ''), { error: `timed out after ${timeoutMs / 1000}s` }];
    }
    // The message of a failed command repeats the whole program, so prefer what Python printed.
    throw new Error((err.stderr?.trim() || err.message).slice(-600));
  }
}

/** Runs the JavaScript, TypeScript and Python solutions. A failure means that nothing ran at all. */
function runSolutions(puzzle, cases, options) {
  const { functionName, pythonFunctionName, referenceSolution } = puzzle;
  const runs = {
    JavaScript: () => runJsInVm(referenceSolution.javascript, functionName, cases, options),
    TypeScript: () => {
      const { code } = transform(referenceSolution.typescript, {
        transforms: ['typescript'],
        disableESTransforms: true,
      });
      return runJsInVm(code, functionName, cases, options);
    },
    Python: () => runPython(referenceSolution.python, pythonFunctionName, cases, options),
  };
  return Object.entries(runs).map(([lang, run]) => {
    try {
      return { lang, results: run() };
    } catch (err) {
      return { lang, failure: String(err?.message || err) };
    }
  });
}

function isCorrect(result, expected, compareMode) {
  return Boolean(result) && !result.error && sameAnswer(result.output, expected, compareMode);
}

function describeResult(result) {
  return result ? (result.error ?? JSON.stringify(result.output)) : 'nothing';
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
  if (!puzzle.description || !puzzle.topic || !Array.isArray(puzzle.constraints)) {
    errors.push('Missing description, topic or constraints');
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

  const { tests, compareMode } = puzzle;
  const [first, ...others] = tests.map((tc) => tc?.expected);
  if (others.every((expected) => sameAnswer(expected, first, compareMode))) {
    errors.push(
      `Every test expects ${JSON.stringify(first)}, so a player could win by always returning it. Give at least one test a different answer.`,
    );
  }

  for (const { lang, results, failure } of runSolutions(puzzle, tests)) {
    if (!results) {
      errors.push(`${lang} execution failed: ${failure}`);
      continue;
    }
    tests.forEach((tc, i) => {
      if (!isCorrect(results[i], tc.expected, compareMode)) {
        errors.push(
          `${lang} failed ${tc.id} (${tc.label}): got ${describeResult(results[i])}, expected ${JSON.stringify(tc.expected)}`,
        );
      }
    });
  }

  return errors;
}

/**
 * Keeps the extra inputs that are all different and respect the constraints. The model that made
 * them up also writes the check, because an impossible input could reject a good puzzle.
 */
function selectExtraInputs(inputs, code, meta) {
  if (!Array.isArray(inputs)) throw new Error('Response did not contain an "inputs" array.');
  const complete = inputs
    .map((named) => meta.params.map(({ name }) => named?.[name]))
    .filter((input) => !input.includes(undefined));
  const different = [...new Set(complete.map((input) => JSON.stringify(input)))].map((json) => ({ input: JSON.parse(json) }));
  // bool() also covers a check that ends in re.fullmatch, which returns a match or None.
  const check = `${code}\n\ndef _leetle_check(*args):\n    return bool(meets_constraints(*args))\n`;
  const results = runPython(check, '_leetle_check', different);
  const extras = different.filter((_, i) => results[i]?.output);
  if (extras.length < MIN_EXTRA_INPUTS) {
    const refused = different.findIndex((_, i) => !results[i]?.output);
    const example =
      refused === -1
        ? ''
        : ` For example, it gave ${describeResult(results[refused])} for ${JSON.stringify(different[refused].input)}.`;
    throw new Error(
      `Only ${extras.length} of the ${inputs.length} "inputs" are different objects that name every parameter and that meets_constraints accepts, and at least ${MIN_EXTRA_INPUTS} are needed.${example}`,
    );
  }
  return extras;
}

/**
 * Makes small random changes to the inputs. Inputs that a model makes up tend to be tidy, such as
 * numbers that only rise or fall, and those miss mistakes that show up in untidy ones. The changes
 * are the same on every run, so the same response always leads to the same verdict.
 */
function varyInputs(inputs) {
  let seed = 1;
  const random = (limit) => (seed = (seed * 48_271) % 2_147_483_647) % limit;
  const pick = (list) => list[random(list.length)];
  const leaves = inputs.flat(Infinity);
  const integers = leaves.filter(Number.isInteger);
  const characters = leaves.filter((leaf) => typeof leaf === 'string').join('');

  const change = (value) => {
    if (typeof value === 'number') return pick([value - 1, value + 1, pick(integers) ?? value]);
    if (typeof value === 'boolean') return !value;
    const isText = typeof value === 'string';
    if (value.length === 0) return isText ? (pick(characters) ?? '') : value;
    const items = [...value];
    const i = random(items.length);
    const j = random(items.length);
    const newItem = () => (isText ? pick(characters) : change(items[i]));
    pick([
      () => items.splice(i, 0, newItem()),
      () => items.splice(i, 1),
      () => ([items[i], items[j]] = [items[j], items[i]]),
      () => (items[i] = newItem()),
    ])();
    return isText ? items.join('') : items;
  };

  const variations = new Set();
  for (let n = 0; n < VARIATIONS; n++) {
    let input = pick(inputs);
    for (let edits = 1 + random(4); edits > 0; edits--) {
      const i = random(input.length);
      input = input.with(i, change(input[i]));
    }
    variations.add(JSON.stringify(input));
  }
  for (const input of inputs) variations.delete(JSON.stringify(input));
  // The smallest come first, because they are quick to solve and easy to read in an error.
  return [...variations].toSorted((a, b) => a.length - b.length).map((json) => ({ input: JSON.parse(json) }));
}

/** Has the solver answer every variation that respects the constraints, as far as the time allows. */
function answerVariations(extras, code, functionName, timeoutMs) {
  const variations = varyInputs(extras.map(({ input }) => input));
  const solver = `${code}

import copy
def _leetle_answer(*args):
    return ${functionName}(*args) if meets_constraints(*copy.deepcopy(args)) else None
`;
  const results = runPython(solver, '_leetle_answer', variations, { timeoutMs });
  return results.flatMap(({ output }, i) => (output == null ? [] : [{ ...variations[i], answer: output }]));
}

/** Finds the extra inputs for which a reference solution and the brute-force solver disagree. */
function findMismatches(puzzle, meta, extras, timeoutMs) {
  const runs = runSolutions(puzzle, extras, { timeoutMs });
  return extras.flatMap(({ input, answer }, i) => {
    const results = runs.map((run) => (run.results ? run.results[i] : { error: run.failure }));
    // A solution that hangs on one input has no result for those after it, and only the first counts.
    if (results.every((result) => !result || isCorrect(result, answer, puzzle.compareMode))) return [];
    return {
      args: meta.params.map(({ name }, j) => `${name} = ${JSON.stringify(input[j])}`).join(', '),
      answer: JSON.stringify(answer),
      outcomes: runs.flatMap(({ lang }, j) => (results[j] ? [{ lang, answer: describeResult(results[j]) }] : [])),
    };
  });
}

/**
 * Has a referee judge the extra inputs on which the solver and the reference solutions disagree,
 * and returns those that show a mistake in the solutions. The others may break a rule that the
 * solver overlooked, or the solver itself may be wrong. An input counts as a mistake unless the
 * referee clears it, so an unclear answer never lets a puzzle through.
 */
async function askReferee(question, meta, mismatches, generate) {
  if (mismatches.length === 0) return [];
  const readable = mismatches.filter((mismatch) => JSON.stringify(mismatch).length <= MAX_DISPUTE_LENGTH);
  if (readable.length === 0) return mismatches.slice(0, MAX_DISPUTES);
  // Half of them are the first ones, because the inputs that the model made up itself come first and
  // those rarely break a rule. The other half is spread over the rest of the list.
  const half = MAX_DISPUTES / 2;
  const rest = readable.slice(half);
  const step = Math.ceil(rest.length / half);
  const disputes = [...readable.slice(0, half), ...rest.filter((_, i) => i % step === 0)].map((dispute, i) => {
    const answers = [...new Set([dispute.answer, ...dispute.outcomes.map(({ answer }) => answer)])];
    // The order alternates, so that a habit of picking the first answer does not favour either side.
    return { ...dispute, answers: i % 2 ? answers.reverse() : answers };
  });

  let reply;
  try {
    reply = await generate(buildRefereePrompt(question, meta, disputes));
  } catch (err) {
    if (err instanceof GeminiHttpError) throw err;
    console.warn(`The referee's response could not be used: ${err.message}`);
  }
  // Gemini sometimes returns the list of verdicts without the object around it.
  const verdicts = [reply?.verdicts ?? reply].flat();
  return disputes.filter(({ answers, outcomes }, i) => {
    const verdict = verdicts.find((entry) => entry?.number === i + 1);
    const isCorrectAnswer = ({ answer }) => verdict?.correct?.includes?.(LETTERS[answers.indexOf(answer)]);
    return verdict?.allowed !== false && !outcomes.every(isCorrectAnswer);
  });
}

/**
 * Second, independent layer of verification. A separate model call writes a brute-force solver
 * without seeing the expected values or the reference solutions; the puzzle is rejected unless
 * that solver reproduces every expected value and agrees with the reference solutions on the extra
 * inputs that come with it and on variations of them. When they disagree on those, a referee
 * decides. A solver that crashes, times out, returns nothing or brings too few inputs is
 * regenerated, up to maxSolverAttempts, before the puzzle is rejected as unverifiable.
 */
export async function crossCheckWithIndependentSolver(
  puzzle,
  question,
  meta,
  generateSolver,
  {
    maxSolverAttempts = 2,
    variationsTimeoutMs = VARIATIONS_TIMEOUT_MS,
    solutionsTimeoutMs = INDEPENDENT_SOLVER_TIMEOUT_MS,
  } = {},
) {
  const tests = puzzle.tests.map((tc) => ({ id: tc.id, input: tc.input }));
  let runFailure = null;

  for (let attempt = 1; attempt <= maxSolverAttempts; attempt++) {
    let answers;
    let extras;
    try {
      const response = await generateSolver(buildIndependentSolverPrompt(question, meta, tests, runFailure));
      const code = response?.python;
      if (typeof code !== 'string' || !code.trim()) {
        throw new Error('Response did not contain a "python" solver.');
      }
      const chosen = selectExtraInputs(response.inputs, code, meta);
      const cases = [...tests, ...chosen];
      const results = runPython(code, puzzle.pythonFunctionName, cases, {
        timeoutMs: INDEPENDENT_SOLVER_TIMEOUT_MS,
      });
      const unsolved = cases.findIndex((_, i) => results[i]?.output == null);
      if (unsolved !== -1) {
        throw new Error(
          `Solver gave ${describeResult(results[unsolved])} for ${JSON.stringify(cases[unsolved].input)}.`,
        );
      }
      answers = results.map(({ output }) => output);
      extras = [
        ...chosen.map((extra, i) => ({ ...extra, answer: answers[tests.length + i] })),
        ...answerVariations(chosen, code, puzzle.pythonFunctionName, variationsTimeoutMs),
      ];
    } catch (err) {
      if (err instanceof GeminiHttpError) throw err;
      runFailure = err.message;
      console.warn(`Independent solver attempt ${attempt}/${maxSolverAttempts} could not be used: ${runFailure}`);
      continue;
    }

    const errors = [];
    puzzle.tests.forEach((tc, i) => {
      if (!sameAnswer(answers[i], tc.expected, puzzle.compareMode)) {
        errors.push(
          `Independent check failed ${tc.id} (${tc.label}): a brute-force solver written without seeing your tests or solutions returned ${JSON.stringify(answers[i])} for ${tc.inputDisplay ?? JSON.stringify(tc.input)}, but the test expects ${JSON.stringify(tc.expected)}. Re-derive this answer from the problem statement and fix the test, and the reference solutions too if they share the mistake.`,
        );
      }
    });
    if (errors.length > 0) return { ok: false, errors };

    const mismatches = findMismatches(puzzle, meta, extras, solutionsTimeoutMs);
    const mistakes = await askReferee(question, meta, mismatches, generateSolver);
    if (mistakes.length > 0) {
      errors.push(
        [
          `Independent check failed: a brute-force solver written without seeing your solutions disagrees with them on ${mismatches.length} of ${extras.length} extra inputs that your tests do not cover, such as:`,
          ...mistakes.map(({ args, answer, outcomes }) => {
            const others = outcomes.map((outcome) => `${outcome.lang} gave ${outcome.answer}`).join(', ');
            return `- ${args}: the solver gave ${answer}, ${others}`.slice(0, MAX_DISPUTE_LENGTH);
          }),
          'Re-derive these answers from the problem statement and fix the reference solutions, which must be right for every valid input.',
        ].join('\n'),
      );
      return { ok: false, errors };
    }
    console.log(
      `The independent solver agrees on all 5 tests and ${extras.length - mismatches.length} of ${extras.length} extra inputs.${mismatches.length > 0 ? ' The referee found no mistake in the other ones.' : ''}`,
    );
    return { ok: true, errors };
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
    let rawPuzzle;
    try {
      rawPuzzle = await generatePuzzle(prompt);
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      lastErrors = 'The response was malformed JSON. Return one valid JSON object.';
      console.warn(lastErrors);
      continue;
    }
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

/** Checks that an explanation is complete. Whether the words are right still needs a reader. */
export function explanationErrors(explanation) {
  const isText = (value, limit) => typeof value === 'string' && value.trim() !== '' && value.length <= limit;
  const { approach, steps } = explanation ?? {};
  const errors = [];
  if (!isText(approach, 60)) errors.push('explanation.approach must be a name of up to 60 characters');
  if (!Array.isArray(steps) || steps.length < 2 || steps.length > 6 || !steps.every((step) => isText(step, 400))) {
    errors.push('explanation.steps must hold 2 to 6 strings of up to 400 characters');
  }
  for (const key of ['time', 'space']) {
    const { order, reason } = explanation?.[key] ?? {};
    if (!isText(order, 30) || !/^O\(.+\)$/.test(order)) errors.push(`explanation.${key}.order must look like O(n)`);
    if (!isText(reason, 300)) errors.push(`explanation.${key}.reason must be a sentence of up to 300 characters`);
  }
  return errors;
}

/**
 * Third layer of verification. The real game must accept the puzzle in all six languages, where
 * play(puzzle) resolves to a list of errors. Missing or failing C, C++ and Java solutions and the
 * explanation are written again, up to maxAttempts, before the puzzle is rejected.
 */
export async function finishPuzzle(
  puzzle,
  play,
  { generateRest = (prompt) => generateWithGemini(prompt), maxAttempts = 3 } = {},
) {
  const basicErrors = validateAndVerifyPuzzle(puzzle);
  if (basicErrors.length > 0) throw new Error(basicErrors.join('\n'));
  // Throws when a language cannot represent the inputs, such as a three-dimensional array in C.
  for (const lang of ['c', 'cpp', 'java']) buildProgram(puzzle, lang, '');

  const check = async (candidate) => [
    ...explanationErrors(candidate.explanation),
    ...(await play(candidate)),
  ];
  let finished = puzzle;
  let errors = await check(finished);
  for (let attempt = 1; errors.length > 0; attempt++) {
    if (attempt > maxAttempts) throw new Error(`Six-language check failed:\n${errors.join('\n')}`);
    console.log(
      `Writing the C, C++ and Java solutions and the explanation for ${puzzle.title} (attempt ${attempt}/${maxAttempts})...`,
    );
    let rest;
    try {
      rest = await generateRest(buildFinishingPrompt(finished, errors));
    } catch (error) {
      if (!(error instanceof SyntaxError)) throw error;
      console.warn('The response was malformed JSON.');
      continue;
    }
    const { c, cpp, java, explanation } = rest ?? {};
    finished = {
      ...puzzle,
      referenceSolution: { ...puzzle.referenceSolution, c, cpp, java },
      explanation,
    };
    errors = await check(finished);
    if (errors.length > 0) console.warn(`Verification failed on attempt ${attempt}:\n${errors.join('\n')}`);
  }
  console.log(`${puzzle.title} passes in all six languages.`);
  return finished;
}

async function generate(question, bank) {
  const compat = checkCompatibility(question);
  if (!compat.ok) throw new Error(compat.reason);
  const result = await synthesizeAndVerify(question, compat.meta);
  if (!result.ok) throw new Error(result.error);
  return bank.verify(result.puzzle);
}

/** Trying another puzzle would not help with these. */
function isOutage(error) {
  return error instanceof GeminiHttpError || error instanceof GameUnavailableError;
}

function exclusions(bank) {
  return new Set([...bank.excluded, ...loadStaticBuiltInSlugs()]);
}

export async function replenish(bank, date) {
  const puzzles = await bank.inventory();
  const remaining = { ...targets };
  for (const p of puzzles) remaining[p.difficulty]--;
  const excluded = exclusions(bank);
  const full = () => Object.values(remaining).every(n => n <= 0);
  const capacity = Object.values(targets).reduce((sum, count) => sum + count, 0);
  const start = puzzles.length;
  let attempts = 0;
  try {
    for (let page = 0; page < 4 && !full() && attempts < 20; page++) {
      const slugs = await fetchFallbackCandidateSlugs(date, excluded, page, remaining);
      for (const slug of slugs) {
        if (full() || attempts >= 20) break;
        if (excluded.has(slug)) continue;
        excluded.add(slug);
        const question = await fetchQuestionBySlug(slug);
        if (question?.titleSlug !== slug || !(remaining[question.difficulty] > 0)) continue;
        if (!checkCompatibility(question).ok) continue;
        attempts++;
        try {
          puzzles.push(await generate(question, bank));
          remaining[question.difficulty]--;
        } catch (error) {
          if (isOutage(error) || !process.env.GEMINI_API_KEY) throw error;
          console.warn(`Skipping ${slug}: ${error.message}`);
        }
      }
    }
  } finally {
    bank.stock(puzzles);
    const message = `Reserve: ${puzzles.length}/${capacity} verified puzzles (+${puzzles.length - start}).`;
    console.log(message);
    writeStepSummary(message);
  }
  if (!full() && puzzles.length === start) throw new Error('No eligible reserve puzzles added.');
}

export async function syncDaily(bank, { slug, force, date }, today = new Date().toISOString().slice(0, 10)) {
  const target = date || today;
  if (!force && bank.hasDate(target)) {
    console.log(`Already published for ${target}. Skipping.`);
    return;
  }

  let puzzle;
  let source = 'Verified cache';
  let primarySlug = slug;
  try {
    if (!force && slug) puzzle = await bank.cached(slug);
    if (!puzzle) {
      let question;
      if (slug) {
        question = await fetchQuestionBySlug(slug);
        if (question?.titleSlug !== slug) throw new Error(`Question not found: ${slug}`);
      } else {
        const daily = await fetchLeetCodeDaily();
        if (!date && daily.date !== today) throw new Error(`Unexpected daily date: ${daily.date}`);
        question = daily.question;
      }
      primarySlug = question.titleSlug;
      if (!force) puzzle = await bank.cached(primarySlug);
      if (!puzzle) {
        source = slug ? 'Requested problem' : 'Official daily';
        puzzle = await generate(question, bank);
      }
    }
  } catch (error) {
    if (slug || force) throw error;
    console.warn(`Official daily unavailable: ${error.message}`);
    source = 'Verified reserve';
    puzzle = await bank.take();
    if (!puzzle) {
      if (isOutage(error)) throw error;
      source = 'Live fallback';
      const excluded = exclusions(bank);
      excluded.add(primarySlug);
      for (const candidate of await fetchFallbackCandidateSlugs(target, excluded)) {
        try {
          const question = await fetchQuestionBySlug(candidate);
          if (question?.titleSlug !== candidate) continue;
          puzzle = await generate(question, bank);
          break;
        } catch (failure) {
          if (isOutage(failure)) throw failure;
          console.warn(`Skipping ${candidate}: ${failure.message}`);
        }
      }
      if (!puzzle) throw new Error(`No verified puzzle for ${target}: ${error.message}`);
    }
  }
  bank.publish(target, puzzle);
  const message = `${target} · ${source} · #${puzzle.number} ${puzzle.title} (${puzzle.difficulty}) · Passed in all six languages`;
  console.log(message);
  writeStepSummary(message);
}

async function main() {
  const args = process.argv.slice(2);
  const game = openGame();
  const bank = openBank(ROOT_DIR, (puzzle) => finishPuzzle(puzzle, game.play));
  try {
    if (args.includes('--replenish')) await replenish(bank, new Date().toISOString().slice(0, 10));
    else await syncDaily(bank, parseCliArgs(args));
  } finally {
    await game.close();
  }
}

// Only sync when run as a script, so tests can import the verification helpers.
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error('Daily LeetCode sync failed:', err);
    process.exitCode = 1;
  });
}
