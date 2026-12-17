# Leetle

**Wordle for LeetCode.** Crack a fresh daily algorithm challenge in **6 attempts** across **JavaScript**, **TypeScript**, or **Python 3** — running **100% free** on Firebase Hosting (Spark Plan) with zero backend servers.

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

- **3 Languages, Zero Server Cost:**
  - **JavaScript** runs natively in an isolated Web Worker with infinite-loop termination (`2.5s` timeout).
  - **TypeScript** transpiles client-side via lazy-loaded `sucrase` and executes in the isolated JS worker.
  - **Python 3** runs full CPython via lazy-loaded **Pyodide WebAssembly** in a dedicated Web Worker (`collections`, `heapq`, `bisect`, `itertools`, `math`, `re`, and captured `print()`).
- **Gamified & Replayable:**
  - **Daily Mode + Practice Archive:** Auto-synced daily LeetCode challenge plus a curated archive of Easy, Medium, and Hard problems with a *Surprise Me* picker.
  - **Progression:** Daily streaks, XP breakdowns (base, efficiency, speed, no-hint bonus, streak multiplier), 7 Coder Ranks (`Script Kid` → `Algo Grandmaster`), 7 unlockable Badges, attempt-distribution chart, and spoiler-free emoji share cards.
- **Optional Cross-Device Cloud Sync ($0 Spark Tier):**
  - Instant guest play via `localStorage`, or optional one-click **Google Sign-In** backed by **Cloud Firestore Standard Edition** with strict owner-only security rules (`firestore.rules`) and conflict-free merging of guest & cloud progress.
- **Automated Daily LeetCode Pipeline:**
  - Triggered once daily at `00:05 UTC` via GitHub Actions (`workflow_dispatch`).
  - Fetches LeetCode's live daily challenge (automatically falling back to a fresh compatible live LeetCode problem if the daily uses custom classes like `TreeNode`/`ListNode`), synthesizes 5 hidden tests + 2 distinct examples + JS/TS/Python solutions, **verifies 5/5 passes in all 3 languages before accepting**, then **cross-checks every expected value against an independent brute-force solver** that is written from the original statement without seeing the tests' answers or the generated solutions. Any disagreement rejects the puzzle and goes through the usual retry and fallback. Finally it commits `public/daily-puzzles.json` and deploys to Firebase Hosting.

---

## Tech Stack

- **Frontend:** React 19, TypeScript, Vite 6, CodeMirror 6, modern CSS (`light-dark()`, native `<dialog>`, Popover API)
- **In-Browser Execution:** Web Workers, Sucrase (TypeScript), Pyodide WASM (Python 3)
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

### Manually Sync a Daily Puzzle Locally

```bash
GEMINI_API_KEY=your_key npm run sync:daily
# Or target a specific LeetCode slug:
GEMINI_API_KEY=your_key node scripts/fetch-daily-leetcode.mjs --slug two-sum --force
# Optional: use a different model for the independent brute-force cross-check
GEMINI_API_KEY=your_key GEMINI_VERIFIER_MODEL=gemini-model-id npm run sync:daily
```
