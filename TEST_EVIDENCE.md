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
