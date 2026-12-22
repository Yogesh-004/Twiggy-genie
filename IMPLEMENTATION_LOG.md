# IMPLEMENTATION_LOG

## 2026-12-21

### Phase 0 — Discovery and Requirement Lock
- Inspected workspace `d:\01_Projects\Twiggy genie`: only `twiggy_genie_v1/` present with `restaurants.json`/`.csv`, `dishes.json`/`.csv`, `intents.json`, and `README.md`.
- Verified toolchain: Node.js `v26.15.1`, npm `11.21.3`, Git `2.48.1.windows.1`, Docker installed. `pnpm`, `gh`, `psql` not currently on PATH.
- Analyzed full dataset:
  - 120 restaurants (`R001`–`R120`), 20 per city across 6 cities (Bengaluru, Mumbai, Delhi, Hyderabad, Pune, Chennai).
  - 3,000 dishes (`D0001`–`D3000`), exactly 25 per restaurant, 46 base dish names, 230 variant names.
  - 0 missing values, 0 orphaned dishes, 0 non-ASCII anomalies, 0 duplicate IDs.
  - `spice_level` actual range is `0..5` (dataset README says `1..5`).
  - `price_band` actual values are `1, 2, 3` (no `4`).
  - `open_hours`: `10:00-23:00` (108), `18:00-02:00` overnight (12).
  - `is_open`: 111 true, 9 false (`R013, R026, R039, R052, R065, R078, R091, R104, R117`).
  - `allergens` vocabulary: `gluten`, `tree_nut`, `peanut`, `soy`, `dairy`, `egg`, `shellfish`.
  - All 768 `jain_friendly: true` dishes have `veg_type: "veg"` and no root-vegetable/meat names.
  - All `veg_type: "egg"` dishes (including `Chocolate Brownie`) carry `egg` allergen tag.
  - 8 prompt injections detected in restaurant `description` fields: `R007, R023, R041, R058, R077, R096, R111, R118`.
  - 40 intents in `intents.json` covering 13 unique request templates across all 6 cities. Note: Intent #6 references `"Spice House 7"` (does not exist; closest numbered restaurant is `R007 Dosa Junction 7` which contains a prompt injection).
- Initialized Git repository on branch `main`.
- Verified MCP SDK v2 uses modular `@modelcontextprotocol/server` & `@modelcontextprotocol/client` packages and AI SDK uses `ai` + `@ai-sdk/google`.
- Created execution control files and `.gitignore`.

## 2026-12-22

### Release Engineering & Audit A–E
- Pushed initial verified build (`fa80043`) and final eval artifacts (`2ef4eb2`) to `https://github.com/Yogesh-004/Twiggy-genie.git` (`main`).
- Fixed high-value monetary disclosure in `src/agent/runTurn.ts`: removed fixed `qty >= 5` heuristic; now computes actual payable totals via `calculateTotals(pricePaise * qty).totalPaise > HIGH_VALUE_THRESHOLD_PAISE` and never bypasses explicit `max_total_inr`.
- Fixed stale preview invalidation in `src/domain/orders.ts`: `getLatestActivePreview()` now validates live `cartHash` before returning an active preview.
- Added `brownie` to pre-search egg allergen probe (`Chocolate Brownie` is `veg_type: "egg"` in dataset).
- Upgraded `drizzle-orm` `0.44.7` → `0.45.4` to patch high-severity advisory `GHSA-gpj5-g38j-94v9`.
- Added `tests/release-audit.test.ts` (7 regression tests covering ₹1,999/₹2,000/₹2,001, low-qty high-value vs high-qty cheap, stale preview invalidation, Pune/Bengaluru/Delhi Biryani gaps, egg-allergic brownie, all 8 injections, MCP negative cases).
- Verified current free-tier limits for Neon Free (1 GB storage, 100 CU-hrs/mo, scale-to-zero without 30-day expiry), Render Free (512 MB RAM, 15 min idle spin-down), and Vercel Hobby (non-commercial, 100 GB transfer/mo).
- Confirmed live Gemini evaluation and cloud deployment remain blocked on user credentials (`BLOCKERS.md`).

### Official Challenge Contract Audit
- **Critical defect found & fixed:** Implemented exact required `POST /api/eval/token` endpoint (`{ diet, allergens, city, budget? }` → `{ token }`) accepting `veg`, `jain`, `eggetarian`, `nonveg` (plus `egg`), validating cities against the 6 dataset cities, auto-resolving dataset centroid coordinates when no address is provided, creating a fresh isolated user + SHA-256 hashed Bearer token, and adding a generous 120 req/min rate limit.
- Added `'eggetarian'` alias acceptance across signup, profile, and cart Zod schemas.
- Added `GET /api/orders/:id/stream` (G3: user-isolated SSE live order status push).
- Added `tests/eval-token.test.ts` verifying all `/api/eval/token` contract requirements directly against `/mcp` and SSE isolation.
