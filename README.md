# Leetle

**Wordle for LeetCode.** Crack a fresh daily algorithm challenge in **6 attempts** across **JavaScript**, **TypeScript**, **Python 3**, **C**, **C++**, or **Java** — running **100% free** on Firebase Hosting (Spark Plan) with zero backend servers.

**Live App:** https://leetle-daily.web.app

---

## Screenshots

### Dark Mode — Wordle Attempt Grid & Progressive Clues
![Leetle gameplay in dark mode showing the 6x5 Wordle tile grid, illustrative examples, JavaScript editor, and unlocked clue](docs/screenshots/gameplay-dark.png)

### Victory Summary, XP Breakdown & Badges
![Leetle victory modal showing 2/6 tile summary, XP breakdown, Loop Runner rank progress, two new badges, and Share Result button](docs/screenshots/victory-modal.png)

### Algorithm Explanation & Complexity Analysis
![Leetle results explaining the hash map solution to Two Sum in four steps, with its time and space complexity](docs/screenshots/explanation.png)

### Light Mode — Live Daily LeetCode Challenge & Python 3 WASM
![Leetle live daily puzzle in light mode with all 5 hidden test cases locked and Python 3 WebAssembly ready](docs/screenshots/daily-light-python.png)

---

## How It Works

- **6 Attempts × 5 Hidden Test Cases:** Every submission runs your code against 5 blind test cases (`Case 1`, `Case 2`, `Edge`, `Tricky`, `Stress`) and flips a row of 5 Wordle tiles.
- **Illustrative Prompt Examples:** Every puzzle includes 2 distinct illustrative examples in the description so the I/O format is clear without exposing the 5 real test cases.
- **Smart Tile Feedback:**
  - **Green (`✓`):** Exact match.
  - **Yellow (`~`):** Near miss — off-by-one, wrong order, wrong sign, case/whitespace match, or partial overlap.
  - **Gray (`✕`):** Wrong answer or runtime error. *(Syntax errors shake the active row without spending an attempt.)*
- **Fog-of-War Deduction:** Your 1st miss on a test unlocks a diagnostic clue + your output; a 2nd miss unlocks the exact input and expected output.
- **Post-Game Explanation:** The results explain the algorithm step by step, give its time and space complexity, and include a verified solution in the language you played. After a lost practice puzzle the explanation stays closed, so a retry is not spoiled.

## Key Features

- **6 Languages, Zero Server Cost:**
  - **JavaScript** runs natively in an isolated Web Worker with infinite-loop termination (`2.5s` timeout).
  - **TypeScript** transpiles client-side via lazy-loaded `sucrase` and executes in the isolated JS worker.
  - **Python 3** runs full CPython via lazy-loaded **Pyodide WebAssembly** in a dedicated Web Worker (`collections`, `heapq`, `bisect`, `itertools`, `math`, `re`, and captured `print()`).
  - **C and C++** use Clang WebAssembly. C starters include array lengths and output-size pointers. C++ starters use STL vectors and a Solution class.
  - **Java** uses javac and TeaVM in a Web Worker and requires a browser with WasmGC. Use the provided Solution class and Java arrays.
  - Compilers load on first submission from this site (about 28 MB for Clang and 8 MB for Java). The harness supplies main and runs all five calls.
- **Gamified & Replayable:**
  - **Daily Mode + Practice Archive:** Auto-synced daily LeetCode challenge plus a curated archive of Easy, Medium, and Hard problems with a *Surprise Me* picker.
  - **Progression:** Daily streaks, XP breakdowns (base, efficiency, speed, no-hint bonus, streak multiplier), 7 Coder Ranks (`Script Kid` → `Algo Grandmaster`), 17 unlockable badges, attempt-distribution chart, and spoiler-free emoji share cards.
- **Optional Cross-Device Cloud Sync ($0 Spark Tier):**
  - Instant guest play via `localStorage`, or optional one-click **Google Sign-In** backed by **Cloud Firestore Standard Edition** with strict owner-only security rules (`firestore.rules`) and conflict-free merging of guest & cloud progress.
- **Automated Daily LeetCode Pipeline:**
  - Triggered once daily at `00:05 UTC` via GitHub Actions (`workflow_dispatch`).
  - Looks up the official daily by slug in the persistent cache. A new puzzle must pass five tests in JavaScript, TypeScript and Python. The tests cannot all expect the same answer, because a player could then win by always returning it.
  - An independent Python solver, written without seeing the answers, must then agree with all five tests. It comes with about 20 extra small inputs. The three solutions must match it on those too, and on up to 2,000 small variations of them. This catches mistakes that five tests can miss. When they disagree on these inputs, Gemini judges up to eight of them one by one, because some may break a rule of the problem. The puzzle is rejected if a solution is wrong for a fair input. None of these inputs are stored.
  - Every puzzle, new or cached, is then played in the real game before it is published. The sync builds the site, opens it in Chrome and submits a solution in all six languages. The C, C++ and Java solutions and the explanation are written at this step, and a rejected answer is corrected up to two times.
  - If LeetCode or Gemini is unavailable, the problem is unsupported, or verification fails, the sync publishes the next verified reserve puzzle. If the queue is empty, the sync can still try a live alternative. A published date stays fixed unless explicitly overwritten.
  - When a language fails twice, a known good puzzle is played in it as well. If the good puzzle also fails, the fault is in the game or the machine. Nothing is published while that lasts. The reserve stays as it is and the site shows a built-in puzzle.
  - A separate workflow runs at 06:17 UTC and on manual dispatch. It fills up to 5 Easy, 7 Medium and 2 Hard slots, skips previously used slugs and preserves verified additions if a later request fails.

---

## Tech Stack

- **Frontend:** React 19, TypeScript, Vite 6, CodeMirror 6, modern CSS (`light-dark()`, native `<dialog>`, Popover API)
- **In-Browser Execution:** Web Workers, Sucrase (TypeScript), Pyodide WASM (Python 3), Clang WASM (C/C++), javac and TeaVM (Java)
- **Hosting & Sync (100% Free Firebase Spark Plan):** Firebase Hosting, Firebase Authentication (Google), Cloud Firestore (Standard Edition)
- **Automation & Testing:** Vitest, Playwright and Chrome (six-language puzzle verification), GitHub Actions

---

## Local Development

```bash
npm install
npm run dev
```

### Run Automated Tests
Executes every built-in and daily-synced puzzle across **JavaScript**, **TypeScript**, and **Python 3**, plus closeness evaluation, daily scheduling, and cloud-sync merge logic:

```bash
npm test
```

### Play Every Puzzle in Six Languages
Builds the real site, opens it in Chrome and submits the reference solution for every built-in, published and reserve puzzle in JavaScript, TypeScript, Python, C, C++ and Java. Pull requests run this check too. It takes about 10 seconds per puzzle:

```bash
npm run verify:puzzles
# Or choose puzzles by slug:
npm run verify:puzzles -- two-sum jump-game
```

This check, the daily sync and the reserve refill need Node.js 22.18 or newer and Google Chrome. Set `CHROME_PATH` to use another Chromium browser.

### Build & Deploy to Firebase Hosting

```bash
npm run build
npm run deploy
```

The dev and build scripts copy compiler assets and license notices from npm into the ignored `public/compilers/` directory. Before releasing the six-language client, deploy the updated `firestore.rules` so synced drafts, attempts and language stats accept the new IDs. The daily Hosting deployment does not update rules.

### Manually Sync a Daily Puzzle Locally

```bash
GEMINI_API_KEY=your_key npm run sync:daily
# Or target a specific LeetCode slug:
GEMINI_API_KEY=your_key node scripts/fetch-daily-leetcode.mjs --slug two-sum --force
# Optional: use a different model for the independent brute-force cross-check
GEMINI_API_KEY=your_key GEMINI_VERIFIER_MODEL=gemini-model-id npm run sync:daily
```

### Puzzle reserve and cache

Run `GEMINI_API_KEY=your_key npm run reserve:fill` to top up locally. A full reserve needs no API calls. Refill checks up to four candidate pages and attempts at most 20 generations per run. It never changes the public feed.

Keep `data/puzzles/` (one verified puzzle per slug), `data/history.json` (UTC date to slug) and `data/reserve.json` (unused slugs in order) in Git. Daily publication commits these with the last 60 dates in `public/daily-puzzles.json`. Unpublished puzzles stay outside the Firebase build and are visible to anyone with repository access.

Use `--slug` for an exact problem and `--force` to regenerate even when cached. Both modes fail without substituting a reserve puzzle. A normal rerun skips an existing date before making network requests.
