# Leetle

**Wordle for LeetCode.** Crack a fresh daily algorithm challenge in **6 attempts** across **JavaScript**, **TypeScript**, **Python 3**, **C**, **C++**, or **Java** — running **100% free** on Firebase Hosting (Spark Plan) with zero backend servers.

**Live App:** https://leetle-daily.web.app

---

## Screenshots

### Dark Mode — Wordle Attempt Grid & Progressive Clues
![Leetle gameplay in dark mode showing the 6x5 Wordle tile grid, illustrative examples, JavaScript editor, and unlocked clue](docs/screenshots/gameplay-dark.png)

### Victory Summary, XP Breakdown & Badges
![Leetle victory modal showing 2/6 tile summary, XP breakdown, Loop Runner rank progress, Speed Demon badge, and Share Result button](docs/screenshots/victory-modal.png)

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

## Key Features

- **6 Languages, Zero Server Cost:**
  - **JavaScript** runs natively in an isolated Web Worker with infinite-loop termination (`2.5s` timeout).
  - **TypeScript** transpiles client-side via lazy-loaded `sucrase` and executes in the isolated JS worker.
  - **Python 3** runs full CPython via lazy-loaded **Pyodide WebAssembly** in a dedicated Web Worker (`collections`, `heapq`, `bisect`, `itertools`, `math`, `re`, and captured `print()`).
  - **C and C++** use Clang WebAssembly. C starters include array lengths and output-size pointers. C++ starters use STL vectors and a Solution class.
  - **Java** uses javac and TeaVM in a Web Worker and requires a browser with WasmGC. Use the provided Solution class and Java arrays.
  - Compilers load on first submission from this site (about 28 MB for Clang and 8 MB for Java). The harness supplies main and runs all five calls. Results show the verified Python solution for C, C++ and Java.
- **Gamified & Replayable:**
  - **Daily Mode + Practice Archive:** Auto-synced daily LeetCode challenge plus a curated archive of Easy, Medium, and Hard problems with a *Surprise Me* picker.
  - **Progression:** Daily streaks, XP breakdowns (base, efficiency, speed, no-hint bonus, streak multiplier), 7 Coder Ranks (`Script Kid` → `Algo Grandmaster`), 17 unlockable badges, attempt-distribution chart, and spoiler-free emoji share cards.
- **Optional Cross-Device Cloud Sync ($0 Spark Tier):**
  - Instant guest play via `localStorage`, or optional one-click **Google Sign-In** backed by **Cloud Firestore Standard Edition** with strict owner-only security rules (`firestore.rules`) and conflict-free merging of guest & cloud progress.
- **Automated Daily LeetCode Pipeline:**
  - Triggered once daily at `00:05 UTC` via GitHub Actions (`workflow_dispatch`).
  - Looks up the official daily by slug in the persistent cache. New puzzles must pass five tests in JavaScript, TypeScript and Python, then agree with an independent Python solver. Cached puzzles rerun all three reference solutions locally.
  - If LeetCode or Gemini is unavailable, the problem is unsupported, or verification fails, the sync publishes the next verified reserve puzzle. If the queue is empty, the sync can still try a live alternative. A published date stays fixed unless explicitly overwritten.
  - A separate workflow runs at 06:17 UTC and on manual dispatch. It fills up to 5 Easy, 7 Medium and 2 Hard slots, skips previously used slugs and preserves verified additions if a later request fails.

---

## Tech Stack

- **Frontend:** React 19, TypeScript, Vite 6, CodeMirror 6, modern CSS (`light-dark()`, native `<dialog>`, Popover API)
- **In-Browser Execution:** Web Workers, Sucrase (TypeScript), Pyodide WASM (Python 3), Clang WASM (C/C++), javac and TeaVM (Java)
- **Hosting & Sync (100% Free Firebase Spark Plan):** Firebase Hosting, Firebase Authentication (Google), Cloud Firestore (Standard Edition)
- **Automation & Testing:** Vitest (automated 3-language puzzle verification), GitHub Actions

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
