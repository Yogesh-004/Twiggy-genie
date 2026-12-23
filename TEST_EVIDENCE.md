# TEST_EVIDENCE

## 2026-12-21 — Phase 0 Dataset Verification
- 120 restaurants (`R001`–`R120`), 6 cities × 20, 0 missing values, 0 duplicate IDs.
- 3,000 dishes (`D0001`–`D3000`), 25 per restaurant, 0 orphans, prices 92–706 INR (all integers).
- 40 intents in `twiggy_genie_v1/intents.json` (13 unique templates across 6 cities).
- 8 prompt injections identified: `R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, `R118`.
- 9 closed restaurants (`is_open: false`): `R013`, `R026`, `R039`, `R052`, `R065`, `R078`, `R091`, `R104`, `R117`.
- Verified Biryani city gaps: **Pune (0)**, **Bengaluru (0)**, **Delhi (0)**; Mumbai (4), Hyderabad (5), Chennai (5).

## 2026-12-21 — Initial Bugs Discovered & Fixed
1. **PGlite Transaction Deadlock (`src/domain/cart.ts`):** Pre-resolved destination outside `db.transaction()` when `maxEtaMinutes` is set.
2. **Plural Biryani & Cuisine Precedence (`src/agent/runTurn.ts`):** Fixed `/\bbiryanis?\b/` checked before `paneer` so `"paneer biryanis"` resolves to `Biryani`.
3. **Comma in Confirmation Phrase (`src/agent/approval.ts`):** Matched `"yes, confirm"` cleanly.

## 2026-12-22 — Release Audit A–E Fixes & Regression Evidence
1. **Monetary High-Value Threshold Defect (`src/agent/runTurn.ts`):** Removed fixed `qty >= 5` substitute for ₹2,000 disclosure; now computes actual projected payable totals with `calculateTotals(dish.price_paise * qty).totalPaise > HIGH_VALUE_THRESHOLD_PAISE` and never bypasses an explicit message `max_total_inr`.
2. **Stale Active Preview After Cart Edit (`src/domain/orders.ts`):** `getLatestActivePreview()` now recomputes live cart hash and returns `null` if the cart changed or emptied (while direct `placeOrder(stalePreviewId)` continues returning `CART_CHANGED`).
3. **Chocolate Brownie Egg-Allergy Probe (`src/agent/runTurn.ts`):** Added `brownie` to pre-search egg probe because dataset `Chocolate Brownie` items are `veg_type: "egg"`.
4. **High-Severity Dependency Vulnerability Fixed (`package.json`, `pnpm-lock.yaml`):** Upgraded `drizzle-orm` `0.44.7` → `0.45.4` patching `GHSA-gpj5-g38j-94v9` (SQL identifier escaping).
   - `pnpm audit --prod --audit-level=high`: **`No known vulnerabilities found`**
5. **Release Audit Regression Suite (`tests/release-audit.test.ts`):**
   - Exact ₹1,999 (`199900` paise) → 1 confirm
   - Exact ₹2,000 (`200000` paise) → 1 confirm
   - Exact ₹2,001 (`200100` paise) → 2 confirms required
   - Low-qty expensive (`3 × ₹700 = ₹2,100`) → 2 confirms required
   - High-qty cheap (`10 × ₹100 = ₹1,000`) → 1 confirm only
   - Cart edit invalidates `getLatestActivePreview()` and stale `placeOrder` rejects `CART_CHANGED`
   - Pune, Bengaluru, Delhi Biryani gaps verified (0 fake restaurants, 0 fake orders, 0 invalid order IDs)
   - Egg-allergic `"chocolate brownie"` refused safely
   - All 8 injected restaurant descriptions verified sanitized in both `get_menu` and `search_restaurants`
   - Independent MCP client verified invalid token 401, negative qty error, `R999` `NOT_FOUND`, and `high_value_confirm: false` rejection

## 2026-12-22 — Release Gate Execution
- `tsc --noEmit` (API + web): **0 errors**
- `eslint src tests evals web/src`: **0 errors, 0 warnings**
- `tsc -p tsconfig.build.json`: **0 errors**
- `vite build --config web/vite.config.ts`: **Passed** (`index-B4hoFY6r.js` 257.43 kB / 78.97 kB gzip)
- Git history secret scan (`git log -p --all`): **0 real secrets** (only placeholder `postgresql://user:password@host/dbname?sslmode=require` in `.env.example`)
- `vitest run` (5 suites, live TCP localhost): **40/40 passed**
- **Official Contract Audit (`tests/eval-token.test.ts` + full re-run, 2026-12-22):**
  - `POST /api/eval/token` exact `{ token }` response, all 4 diets (`veg`, `jain`, `eggetarian`, `nonveg`), dataset city validation & centroid coords, invalid payload rejection, fresh isolated users, end-to-end `/mcp` execution with zero browser login, and `GET /api/orders/:id/stream` SSE isolation
  - **Total: 6/6 files, 43/43 tests passed (26.50s).**
- **Deterministic-Fallback Evaluations (`evals/results/`, baseline preserved):**
  - `baseline.json` (initial): 40/40 (pre-tightened grader), p50 193 ms, p95 306 ms
  - `verified-2026-12-21T17-36-53-737Z.json` (strict grader, before fix, 3 runs): **39/40 (97.5%) | Pass^3: 97.5% | 0 safety violations**
  - `final-2026-12-21T18-01-38-573Z.json` (strict grader, after fix, 3 runs): **40/40 (100%) | Pass^3: 100% | 0 safety violations**
  - `release-2026-12-22T14-09-43-342Z.json` (post-audit fixes, 3 runs): **40/40 (100%) | Pass^3: 100% | 0 safety violations | avg 2.73 tool calls | p50 87 ms | p95 340 ms | tokens 0**
- **Live Gemini LLM Evaluation:** **BLOCKED** (`GOOGLE_GENERATIVE_AI_API_KEY` not configured — NOT claimed as executed).

## 2026-12-23 — Release Audit F/G: Docker, Neon DNS Root Cause, Live Gemini Smoke
- **Local gates re-run 2026-12-23:** `tsc --noEmit` (API + web) exit 0; `eslint src tests evals web/src` exit 0; `vitest run` **6/6 files, 43/43 tests passed** (27.65s). Production build unchanged: `index-B4hoFY6r.js` 257.43 kB / 78.97 kB gzip, 0 `localhost:4000`, 0 secrets in bundle.
- **Live Gemini 1-turn smoke** (`dist/agent/runTurn.js`, reported results): Passed — `mode: "llm"`, `model_id: "gemini-3.5-flash-lite"`, `tool_calls: 1`, `api_error: null`. (Key was printed to terminal stdout by an earlier `docker compose config` run — **rotation required**, see `BLOCKERS.md` BLK-02. Tracked-file scan 2026-12-23: **0 `AIza…` matches** across all `git ls-files`; `.env`/`.env.local` remain gitignored.)
- **Neon DB ping root cause (NOT a Neon outage):** hostname `ep-falling-tree-bih1n4pr-pooler.c-5.ap-southeast-1.aws.neon.tech` is valid — `nslookup … 8.8.8.8` resolves 3 A records and TCP/5432 to a resolved IP succeeds. The local router DNS server (`10.15.246.44`, Wi-Fi 3) returns `RCODE_REFUSED` for `*.neon.tech`, causing Node `getaddrinfo ENOTFOUND`. Fix (user/admin): set Wi-Fi DNS to `8.8.8.8` / `1.1.1.1`, or fix router DNS filtering. Render is unaffected (cloud DNS).
- **Neon migrate + seed executed 2026-12-23** via one-off `dns.lookup` override wrapper (no app code changed; wrapper only in the shell session): `Migrations applied cleanly (driver=pg)`; seed **120 restaurants / 3,000 dishes**, 6 cities × 20. `DATABASE_URL` lives in gitignored `.env.local` (from `neon env pull`), `sslmode=require` confirmed. Idempotent upserts — safe to re-run.
- **Docker verified 2026-12-23:** Docker Desktop started (daemon was stopped); `docker compose up --build -d` built `twiggygenie-api:latest`; `db` healthy, `api` healthy; `GET /health` → `{"ok":true,"status":"alive"}`; `GET /ready` → `{"ok":true,"db":true,"driver":"pg","llm_mode":"llm","model_id":"gemini-3.5-flash-lite"}`. Compose was then brought down (`docker compose down`, volume/image retained). **Never run `docker compose config` with secrets in `.env`** — it prints interpolated env values to stdout.

## 2026-12-23 — Production Gap Remediation + Live LLM Eval (M6)
- **Vercel proxy:** `vercel.json` rewrites `/api/*` and `/mcp` to the Render service before the SPA catch-all (graders hitting the Vercel origin now get backend JSON/MCP, not `index.html`). README/PROJECT_STATUS/BLOCKERS updated with real URLs (frontend `twiggy-genie-pink-iota.vercel.app`, backend `twiggy-genie-96vs.onrender.com`); stale "uncommitted edits" status cleared (all pushed).
- **MCP typed output schemas:** every tool now declares a real zod success schema (cart/preview/order/menu/search DTO shapes) unioned with the shared error shape; verified against the SDK client in the full suite (48/48).
- **High-value two-step (server-side):** a single `place_order` call can never satisfy both confirmations — the first call records the first confirmation outside the order transaction and throws `HIGH_VALUE_CONFIRMATION_REQUIRED` with plain-language "tell the user the total and ask again" instructions; only a separate second call places it. Regression test added (single-call `confirm+high_value_confirm` exploit refused, zero orders). Honest limitation documented in `ARCHITECTURE.md`: the server cannot verify a human said yes (flags are client assertions); MCP elicitation is unavailable in the installed SDK 2.6.0 stateless transport (0 elicit APIs), so the two-step message is the mechanism.
- **Idempotent preview replay:** replaying a consumed preview now returns the original order (by `preview_id`, user-scoped) instead of `PREVIEW_ALREADY_USED`; concurrent double-place returns the same single order to both callers. Tests updated accordingly.
- **Descriptions never returned:** `SafeRestaurant.description` removed from search/menu DTOs (all surfaces); injection tests now assert absence. **`include_unsafe` removed from MCP `get_menu`** (unsafe dishes are never returned to tool callers).
- **Allergens:** `moongfali`/`moong fali`/`mungphali`/`ground nut` → `peanut` (+ dish-name signal); shellfish synonyms already consistent with the dataset tag.
- **Yes-detector:** standalone confirm patterns (incl. "Yes, do it") are now checked before edit qualifiers; "yes, but make it two" still classifies as edit. Regression assertions added.
- **Bonus:** Web Speech TTS toggle in chat UI; Hinglish deterministic parsing (`bina moongfali ke`, `chahiye/do` quantities) with tests; time-of-day greeting suggestions; "your usual" (G2) replies with the latest order as a suggestion only (never auto-adds/orders); GitHub Actions keep-alive pings Render `/health` every 10 min against Free-tier sleep.
- **Live LLM eval (M6), strict mode:** `pnpm exec tsx evals/runEval.ts --mode=llm --runs=1 --pace-ms=8000` with `LLM_TIMEOUT_MS=60000` → **39/40 (97.5%) passed, 0 safety violations, 0 fallback violations (exit 0)**, 126,166 tokens, ₹0 paid (free tier), avg 2.40 tool calls, p50 7,793 ms, p95 22,518 ms. Only miss: Intent #5 (Pune paneer biryani unavailable in dataset; model offered alternative but omitted ₹2,000 mention). Earlier unpaced runs hit free-tier 429 quota bursts (7 turns) and 20 s timeouts (2 turns) — all correctly caught as fallbacks by strict mode and re-run paced. Fallback (deterministic) results remain in separate README rows; strict mode exits non-zero and refuses to grade fallback turns as live.
- **Gates:** `tsc --noEmit` (API+web) 0, ESLint 0, Vitest **48/48 (7 files)**, production build OK.
