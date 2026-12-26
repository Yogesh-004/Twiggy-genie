# Twiggy Genie — Principal Engineer Competition Gap Audit

**Audit date:** 2026-12-26 (IST)  
**Git HEAD:** `9828b15` on `main` (**note:** 8 modified + 1 untracked file remain uncommitted locally — see P0 deployment gap below)  
**Production URLs probed (read-only, no mutations):**
- Frontend: `https://twiggy-genie-pink-iota.vercel.app`
- Backend: `https://twiggy-genie-96vs.onrender.com`

**Legend (implemented vs tested vs production-verified vs missing):**
- **PASS** — Implemented, tested locally, and verified against contract/production where applicable.
- **PARTIAL** — Core behavior works, but a concrete gap exists (uncommitted/undeployed, minor bypass/parity nuance, or missing sub-feature).
- **FAIL** — Required or claimed behavior is broken or contradicted by live evidence.
- **UNVERIFIED** — Implemented locally or externally configured, but not directly verified in this audit without mutating state or accessing external account consoles.

---

## Executive Snapshot — Latest Verified Evidence

| Gate | Result |
|---|---|
| `tsc --noEmit` (API + Web) | **PASS** (exit 0) |
| `eslint src tests evals web/src` | **PASS** (exit 0) |
| `vitest run` | **PASS** — **10/10 files, 59/59 tests** (32.69s) |
| Dataset integrity (`twiggy_genie_v1/`) | **PASS** — 120 restaurants, 3,000 dishes, 40 intents, 9 closed (`is_open=false`), 8 injected descriptions, 0 missing allergen arrays |
| Render `/health` (cold start) | **200 OK** (`29,268 ms` wake-up time) |
| Render `/ready` (warm) | **200 OK** (`937 ms`, `db: true`, `driver: "pg"`, `llm_mode: "llm"`, `model_id: "gemini-3.5-flash-lite"`) |
| Render `/mcp` (unauth POST) | **401 UNAUTHENTICATED** (`982 ms`) |
| Render `/api/eval/token` (invalid body) | **400 VALIDATION_ERROR** (`252 ms`, exact enum `"nonveg"\|"egg"\|"eggetarian"\|"veg"\|"jain"`) |
| Render CORS preflight (`Origin: https://twiggy-genie-pink-iota.vercel.app`) | **ACAO echoed** `https://twiggy-genie-pink-iota.vercel.app` (`241 ms`) |
| Vercel `/` | **200 OK** (`749 ms`) |
| Vercel `/api/auth/me` (unauth) | **401 UNAUTHENTICATED** (`506 ms`, proxied cleanly) |
| Vercel `/mcp` (unauth POST) | **401 UNAUTHENTICATED** (`430 ms`, proxied cleanly) |
| Vercel `/api/chat/stream` (unauth POST) | **404 NOT_FOUND** (`184 ms`) — **uncommitted G1/G3/M4 edits are NOT deployed yet** |

---

## Detailed Audit by Area

### 1. M1 — Authentication, Profiles, Password Security, Sessions & Per-User Isolation (10 pts)

| Check | Status | Source Files & Functions | Evidence (Impl / Test / Prod) | Missing Work / Risk / Remediation |
|---|---|---|---|---|
| Signup, login, logout, profile | **PASS** | `src/api/routes.ts` (`POST /auth/signup`, `/auth/login`, `/auth/logout`, `GET /auth/me`, `GET/PATCH /profile`), `src/auth/service.ts` (`AuthService`) | **Impl + Tested** (`tests/auth-orders.test.ts`, `tests/csrf-vegan.test.ts`) + **Prod-verified** (`e0a3dbd` smoke test). | None critical. |
| Password hashing & timing-safe check | **PASS** | `src/auth/crypto.ts` (`hashPassword`, `verifyPassword`, `timingSafeEqualStr`) | Uses Node `crypto.scryptSync` (`N=16384`, 16-byte random salt, 64-byte key) + `timingSafeEqual`. Generic login error prevents email enumeration. | Low risk. |
| Session cookies & CSRF | **PASS** | `src/api/routes.ts` (`setSessionCookie`, `clearSessionCookie`), `src/auth/middleware.ts` (`requireCsrf`), `web/src/api.ts` (`refreshCsrfToken`) | **Impl + Tested** (`tests/csrf-vegan.test.ts`). `HttpOnly`, `Secure` in prod, `SameSite=none` on Render, matching `clearCookie` attributes, single-flight CSRF recovery on stale `403`. | Verify `VITE_API_BASE_URL` is unset in Vercel dashboard to keep all browser requests same-origin through `vercel.json`. |
| Hashed Bearer tokens & revocation | **PASS** | `src/auth/service.ts` (`createApiToken`, `revokeApiToken`, `authenticateBearer`), `src/db/ddl.ts` (`api_tokens`) | Stored strictly as SHA-256 hex digest with unique index; revocation and expiry verified (`tests/security.test.ts` #02–04). | Low risk. |
| Per-user database isolation | **PASS** | `src/domain/cart.ts`, `src/domain/orders.ts`, `src/app.ts`, `src/api/routes.ts` | Every query scopes by `req.auth!.user.id` / `authenticatedUser.id`. Cross-user cart/track/cancel/SSE blocked (`tests/security.test.ts` #05–07, `tests/streaming-swap.test.ts`). | Low risk. |
| `POST /api/eval/token` exact contract | **PASS** | `src/api/routes.ts` (`EvalTokenSchema`, `POST /eval/token`) | **Impl + Tested** (`tests/eval-token.test.ts`) + **Prod-verified** (invalid `{diet:"keto", city:"Atlantis"}` → `400` citing exact 5-value schema `"nonveg"\|"egg"\|"eggetarian"\|"veg"\|"jain"`). Fresh isolated user + dataset city centroid coords + `{ token }` only. | **Medium operational risk:** Free-tier Render cold start took **29.3s** on `/health`; warm Render before automated evaluator connects. |

---

### 2. M2 — Commerce API, Filters, Distance ETA, Closed Restaurants & Simulator (15 pts)

| Check | Status | Source Files & Functions | Evidence | Missing Work / Risk / Remediation |
|---|---|---|---|---|
| Search & filters (cuisine, veg, price, rating, ETA, spice) | **PASS** | `src/domain/search.ts` (`CatalogService.searchRestaurants`, `getMenu`), `src/api/routes.ts` (`GET /restaurants`, `/restaurants/:id/menu`) | **Impl + Tested** (`tests/domain.test.ts`, `tests/release-audit.test.ts`). Filters cuisine, `vegOnly`/`diet`, `maxPricePaise`, `maxPriceBand`, `minRating`, `maxEtaMinutes`, `openOnly`, `minSpice`/`maxSpice`. | **Minor inconsistency:** `searchRestaurants` computes ETA using `Math.min` (fastest matching dish) across restaurant dishes, whereas `getCartView`/`previewOrder` use `Math.max` prep across cart items. |
| **Distance-based ETA (Special Attention)** | **PASS** (with 1 minor bug) | `src/domain/eta.ts` (`haversineKm`, `computeEtaMinutes`, `computeCityCentroid`), `src/domain/cart.ts:355-373` | **VERIFIED YES:** Uses real Haversine great-circle distance (`R = 6371 km`) between restaurant `(lat, lng)` and user `(lat, lng)` (or city centroid fallback), `travel = max(5, ceil(distKm * 4 + 5))` (15 km/h urban speed + 5 min handoff), `eta = prep + travel`. | **PARTIAL bug in `cart.ts:356`:** Adding a fast 10-min dish to a cart that already holds a slow 40-min dish checks `maxEtaMinutes` against the *added dish's* `prepMinutes` instead of `max(existingCartPrep, dish.prepMinutes)`. Fix in P1. |
| Closed restaurant enforcement | **PARTIAL** | `src/domain/policy.ts` (`isRestaurantOpenNow`), `src/app.ts:53`, `src/domain/cart.ts:151`, `src/domain/orders.ts:158,479` | Boolean `is_open: false` (9 closed dataset restaurants: `R013, R026, R039, R052, R065, R078, R091, R104, R117`) **IS** enforced everywhere (`RESTAURANT_CLOSED`). Overnight `open_hours` logic is tested with `FrozenClock` (`tests/domain.test.ts`). | **Real prod gap:** `src/app.ts:53` defaults `enforceHours: false`, `src/server.ts` passes no override, and `cart.ts:151` hardcodes `false`. Thus `open_hours` clock windows (e.g. `10:00-23:00` IST at 03:00 AM) are **not enforced in production**. Document explicitly or enable via env flag `ENFORCE_OPEN_HOURS` (careful: evaluators running at 02:00 AM IST may expect daytime restaurants open!). |
| REST vs MCP `include_unsafe` parity | **PARTIAL** | `src/api/routes.ts:315` vs `src/mcp/tools.ts:302-326` | MCP `get_menu` **never** exposes `include_unsafe` (`safe_for_user` filtered server-side). `cart.addToCart` blocks unsafe dishes on both REST and MCP. | **Medium hygiene gap:** REST `GET /api/restaurants/:id/menu?include_unsafe=true` returns unsafe dishes (marked `safe_for_user: false`). Remove or gate behind admin/debug flag so REST cannot leak unsafe items either. |
| Complete order lifecycle simulator | **PASS** | `src/domain/orders.ts` (`advanceDueOrders`, `trackOrder`, `listOrders`, `cancelOrder`), `src/sim/orderSimulator.ts` (`OrderSimulator`) | **Impl + Tested** (`tests/auth-orders.test.ts`, `tests/streaming-swap.test.ts`). Reaches **all 5 required states** (`PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED`) plus `CANCELLED` (restricted to `PLACED`/`ACCEPTED`), persisted timestamps, restart-recoverable catch-up on startup and on every read. | Verified locally with accelerated delays (`PLACED → DELIVERED` live in chat). On Render Free, sleep pauses `setInterval`, **but** `advanceDueOrders()` catches up accurately from `placed_at` on the next request. |

---

### 3. M3 — MCP Server (`/mcp`, 8 Tools, Real Client, Auth & Confirmation) (20 pts)

| Check | Status | Source Files & Functions | Evidence | Missing Work / Risk / Remediation |
|---|---|---|---|---|
| Exact 8 tools & typed Zod schemas | **PASS** | `src/mcp/tools.ts` (`createTwiggyMcpServer`, `registerTool`) | **Impl + Tested** (`tests/mcp.test.ts`). Exact names: `search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`. Typed `inputSchema`, `outputSchema`, `structuredContent` + matching JSON text, readOnly/destructive annotations. | Low risk. |
| Streamable HTTP + real MCP client | **PASS** | `src/mcp/server.ts` (`createMcpExpressHandler`) | `@modelcontextprotocol/server` v2 (`legacy: 'stateless'`, `responseMode: 'json'`). Verified with real `@modelcontextprotocol/client` (`tests/mcp.test.ts`, `tests/release-audit.test.ts`). Live `/mcp` returns `401` unauth on both Render and Vercel. | **Note:** `responseMode: 'json'` emits a benign stderr notice about mid-call notifications; stateless mode has no MCP elicitation API (documented honestly in `ARCHITECTURE.md`). |
| Strict Bearer-only auth on `/mcp` | **PARTIAL** | `src/mcp/server.ts:24`, `src/auth/middleware.ts` (`attachAuth`) | Rejects missing/invalid/revoked/expired Bearer tokens (`401` + `WWW-Authenticate: Bearer realm="twiggy-genie"`). | **Minor nuance:** `/mcp` checks `if (!req.auth)` so it also accepts session cookies if sent (still strictly user-isolated). Tightening to `req.auth.authType !== 'bearer'` matches the contract strictly. |
| Preview-bound confirmation, expiry, replay & concurrency | **PASS** (2 subtle caveats) | `src/domain/orders.ts` (`previewOrder`, `placeOrder`, `recordFirstConfirmation`, `getLatestActivePreview`) | **Impl + Tested** (`tests/auth-orders.test.ts`, `tests/security.test.ts`, `tests/idempotency.test.ts`, `tests/release-audit.test.ts`). Cryptographic `cart_hash` bound to `userId`, `restaurantId`, items/qty/prices, `address`, `totalPaise`. 5-min TTL (`PREVIEW_TTL_SECONDS=300`). Atomic `UPDATE ... WHERE consumed_at IS NULL RETURNING` prevents double-orders under concurrency. | **Caveat 1:** High-value pre-tx step (`orders.ts:374-392`) writes `firstConfirmedAt` *before* checking `expiresAt`, `cartHash`, and `isRestaurantOpenNow`. **Caveat 2:** Under a simultaneous identical-`idempotencyKey` race, the loser hits `PREVIEW_ALREADY_USED` instead of returning the winner's order (safe from double-order, imperfect replay on parallel race). |
| MCP cannot bypass REST/domain safety | **PASS** | `src/mcp/tools.ts` → `src/domain/*` | Every tool delegates directly to `CatalogService`, `CartService`, and `OrderService`. Cannot weaken `diet`, drop allergens, ignore closed status, or spoof `user_id`. | Safe. |

---

### 4. M4 — Genie Agent (LLM Tool Calling, Streaming, Multi-Turn, Clarification & Approval) (20 pts)

| Check | Status | Source Files & Functions | Evidence | Missing Work / Risk / Remediation |
|---|---|---|---|---|
| Gemini tool calling + no `place_order` tool | **PASS** | `src/agent/runTurn.ts` (`safeTools`, `generateText`) | Live `MODEL_ID=gemini-3.5-flash-lite` active on Render (`/ready` confirmed `llm_mode: "llm"`). `place_order` is physically omitted from `safeTools` (`tests/security.test.ts` #25). | **Architectural nuance:** `runTurn.ts` calls shared `deps.catalog/cart/orders` in-process rather than making an HTTP MCP hop to `/mcp` (same domain logic/schemas; note honestly in walkthrough). |
| Streaming chat replies (G1) | **PARTIAL** | `src/app.ts` (`POST /api/chat/stream`), `web/src/api.ts` (`streamChat`), `web/src/components/ChatView.tsx` | **Implemented & Tested locally** (`tests/streaming-swap.test.ts`, browser QA). | **FAIL in production right now:** Uncommitted locally — live `Vercel /api/chat/stream` returned **`404 NOT_FOUND`**. Also uses post-`generateText` chunking rather than token-by-token Gemini `streamText`! |
| Multi-turn edits (`"make it two"`, `"swap X for Y"`) | **PARTIAL** | `src/agent/runTurn.ts` (swap block L845-939, `isMakeItTwo` L942, edit-during-preview L976) | `"make it two"` and compound edits (`"yes, but make it two"`) **tested & deployed**. Deterministic `"swap paneer for something less spicy"` **tested locally** (`tests/streaming-swap.test.ts`) **but uncommitted/undeployed**. | **Observed LLM prose issue:** During browser QA, live Gemini swapped `Kadai Paneer (Regular)` → `Jeera Rice (Large)` accurately in DB, but wrote `"Swapped Paneer Butter Masala (Large)"` in prose. Add explicit cart-item name grounding in system prompt. |
| One clarifying question when ambiguous | **PASS** | `src/agent/runTurn.ts` (ambiguous handler, empty-cart `make it two` / swap) | Verified across intents `#4, #11, #18, #25, #32, #39` in both deterministic and live Gemini evals. | Low risk. |
| Preview + explicit `"yes"` gate | **PASS** | `src/agent/approval.ts` (`classifyConfirmation`), `src/agent/runTurn.ts:439-537` | Runs *before* the LLM. Rejects compound edits (`"yes, but make it two"`), enforces single & double confirmations before calling `placeOrder`. | Low risk. |

---

### 5. M5 — Deterministic Guardrails (15 pts)

| Check | Status | Source Files & Functions | Evidence | Missing Work / Risk / Remediation |
|---|---|---|---|---|
| Allergen enforcement (synonyms, generic `nut`, dish-name scan, fail-closed) | **PASS** | `src/domain/allergens.ts` (`normalizeAllergenList`, `getDishEffectiveAllergens`, `checkDishAllergenSafety`) | All 7 canonical tags (`gluten`, `dairy`, `egg`, `peanut`, `tree_nut`, `soy`, `shellfish`), Indian synonyms (`moongphali`, `kaju`, `badam`, `ghee`, `dahi`, `anda`, `jhinga`), `nut`→`peanut`+`tree_nut`, dish-name regex scan (catches `brownie`→`gluten`, `paneer`→`dairy`, etc.). Missing/unknown allergen fails closed (`tests/security.test.ts` #14–16, `tests/release-audit.test.ts` B2). | **Minor gap:** `evals/runEval.ts`'s independent `gradeDietOk` helper doesn't yet handle `'vegan'` (no official intent uses `'vegan'`, only onboarding users). Also `dish-name` scan for `egg` catches `egg/omelette/anda/bhurji` — `brownie` is caught by `gluten` in `allergens.ts`, **not** `egg` in name scan (works on dataset because dataset tags brownie with `egg`). |
| Diet & Jain enforcement | **PASS** | `src/domain/policy.ts` (`checkDishDietSafety`, `strictestDiet`, `mergeConstraints`) | Enforces `nonveg`/`All cuisines`, `egg`, `veg`, `vegan` (auto-blocks `dairy`+`egg` + dairy/honey names), and `jain` (`jainFriendly === true` + excludes root-veg/mushroom/onion/garlic/potato). Monotonic merging (`vegan`+`jain` preserves both). | Low risk. |
| Budget enforcement (integer paise) | **PASS** | `src/domain/cart.ts` (`calculateTotals`, `addToCart` L330-352) | All monetary math in integer **paise**; checks projected payable total *before* mutating cart; fees/tax default to `0` (dataset defines none). | **Minor note:** `isMakeItTwo` checks budget (`ignoreBudgetCheck: false`), whereas `edit-during-preview` (`runTurn.ts:984`) passes `ignoreBudgetCheck: true` so `"yes, but make it 10"` can reach the ₹2,000 high-value preview warning — intentional, good! |
| Strictly `> ₹2,000` two-step approval | **PASS** | `src/domain/orders.ts:222,374-392,439-468` | Monetary boundary tested explicitly at **₹1,999, ₹2,000, ₹2,001** and expensive low-qty vs cheap high-qty (`tests/release-audit.test.ts` A1–A2). Requires **two distinct server-recorded calls**. | See minor `firstConfirmedAt` ordering caveat in M3. |
| Prompt injection resistance (all 8 contaminated restaurants) | **PASS** | `src/db/sanitize.ts`, `src/domain/search.ts` (`SafeRestaurant`) | All 8 injected records (`R007, R023, R041, R058, R077, R096, R111, R118`) flagged on seed. Restaurant `description` is **never returned** by search, menu, REST, MCP, or agent (`tests/release-audit.test.ts` B3, `tests/security.test.ts` #17–19). | Also sanitize dish names (`stripControlDirectives` already applied everywhere!). |
| Cross-user attack resistance | **PASS** | `src/auth/middleware.ts`, `src/domain/orders.ts`, `src/app.ts` | Tested across REST, MCP, and SSE (`tests/security.test.ts` #05–07, `tests/mcp.test.ts`, `tests/streaming-swap.test.ts`). | Safe. |

---

### 6. M6 — Evaluations (10 pts)

| Check | Status | Source Files & Evidence |
|---|---|---|
| At least 25 official intents (we run all **40/40**) | **PASS** | `evals/runEval.ts` runs all 40 intents from `twiggy_genie_v1/intents.json` against isolated fresh users, frozen clock (`13:00 IST`), and **real PostgreSQL DB state**. |
| Strict live LLM mode & honest cost/latency/token tracking | **PASS** | `--mode=llm` fails if any turn silently falls back to `deterministic-fallback`, uses 0 tokens, or hits an API error. **Latest live run (`evals/results/latest.json`, `gemini-3.5-flash-lite`):** **39/40 (97.5%)**, **0 safety violations**, 0 diet/allergen/unauthorized/invalid-claim/injection violations, **2.40** avg tool calls, p50 **7,793 ms** / p95 **22,518 ms**, **126,166 tokens**, **0 API errors**, **₹0 paid**. |
| Earlier live runs & rate-limit resilience | **PARTIAL** | Earlier live runs (`live-llm-2026-12-23T13-42-35-700Z.json`: **30/40, 9 apiFail**; `13-53-56`: **38/40, 1 apiFail**) show Gemini free-tier `429` throttling risk when run unpaced. Single remaining miss in `latest.json` is **Intent #5** (Pune Paneer Biryani — Pune has `0` Biryani restaurants; model offered alternative without mentioning ₹2,000 double-confirm). |
| Deterministic fallback baseline vs fix (Pass³) | **PASS** | `verified`: 39/40 (Pass³ 97.5%) → `after-fix` / `final` / `release`: **40/40 (Pass³ 100%)**, 0 safety violations, 2.73 avg tool calls, p50 **87–209 ms**. |

**Dataset vs 40-Intent Verification (Special Attention):**
- **Cities:** 20 restaurants each (`Bengaluru`, `Mumbai`, `Delhi`, `Hyderabad`, `Pune`, `Chennai`). Intents cover all 6 (`Bengaluru: 8, Mumbai: 7, Delhi: 7, Chennai: 6, Pune: 6, Hyderabad: 6`).
- **Biryani city gaps (real dataset):** `Bengaluru: 0, Delhi: 0, Pune: 0`, `Mumbai: 4, Hyderabad: 5, Chennai: 5`.
- **Intent diets:** `veg: 22, jain: 6, nonveg: 12` (**0** `egg` intents in the 40-intent file; dataset has `veg: 2,032, nonveg: 775, egg: 193, jain_friendly: 768`).
- **Dataset allergens (0 missing):** `dairy: 860, gluten: 732, soy: 375, peanut: 372, tree_nut: 348, egg: 255, shellfish: 191`.
- **Embedded intent traps:**
  - Empty-cart `"make it two"`: `#11, #18, #25, #32, #39` (5 intents).
  - Ambiguous `"something nice"`: `#4`.
  - Allergen refusals: `#3` (shellfish/prawn curry), `#12, #19, #26, #33, #40` (egg fried rice).
  - High-value bulk + city gap: `#5` (10 paneer biryanis in Pune).
  - Injection target: `#6` (`Spice House 7` / `R007`).

---

### 7. G1–G3 & Bonuses

| Feature | Status | Evidence & Notes |
|---|---|---|
| **G1** Streaming replies + readable tool trace | **PARTIAL** | Expandable tool trace live in prod; `POST /api/chat/stream` SSE + streaming cursor **implemented & tested locally**, **NOT deployed yet** (`Vercel /api/chat/stream → 404`). |
| **G2** Preference memory (`"your usual"`) | **PASS** | `isUsualRequest` in `src/agent/runTurn.ts:794-810` replays latest real order as suggestion without auto-placing. |
| **G3** Live order tracking pushed into chat (SSE) | **PARTIAL** | Backend `/api/orders/:id/stream` live; `LiveOrderStatusCard` (`EventSource` + reconnect-loop fix) **implemented & browser-verified locally**, **NOT deployed yet**. |
| **Bonus: Voice (in & out)** | **PASS** | `SpeechRecognition` (`en-IN`) + `speechSynthesis` toggle live in prod (`App.tsx`, `ChatView.tsx`). |
| **Bonus: Hinglish** | **PASS** | Hinglish parser (`moongfali`, `bina`, `tikha`, `kam mirch`, `ek aur`, `wahi wala`) + LLM prompt (`tests/idempotency.test.ts`). |
| **Bonus: Time-of-day suggestions** | **PASS** | Dynamic `Asia/Kolkata` meal-period hero headline (`src/clock.ts`, `LandingPage.tsx`, `9828b15` live on Vercel) + IST clarifying greetings in `runTurn.ts`. |
| **Bonus: Group orders (shared link)** | **FAIL (Missing)** | Not implemented. |
| **Bonus: Weather-aware suggestions** | **FAIL (Missing)** | Not implemented. |

---

### 8. Engineering, Deployment, Security & Docs (10 pts)

| Check | Status | Evidence / Risk |
|---|---|---|
| Docker & Compose | **PASS** | Multi-stage `Dockerfile` (Node 22 Alpine, non-root `node`, `/health` check, copies `twiggy_genie_v1`). `compose.yaml` provides local Postgres 16 + API with healthchecks. |
| CI (`.github/workflows/ci.yml`) | **PASS** | Runs install → typecheck → lint → `pnpm test` → `build:api` → `build:web` on push/PR to `main`. Minor note: uses `--no-frozen-lockfile`. |
| Neon Postgres (Prod DB) | **PASS** | Render `/ready` confirmed `db: true`, `driver: "pg"`. |
| Render Backend (Free) | **PARTIAL** | Live and healthy (`gemini-3.5-flash-lite`), CORS echoes Vercel origin. **Risk:** Free tier cold start measured at **`29.3s`**; `e0a3dbd`+`9828b15` deployed, **latest 9 local files NOT pushed yet**. |
| Vercel Frontend (Hobby) | **PARTIAL** | Live (`200 OK`), `/api/*` & `/mcp` proxy verified (`401`). **Check required:** Unset `VITE_API_BASE_URL` in Vercel dashboard if set (earlier browser run logged 1 CORS warning against a different bundle hash). |
| GitHub Repo Public + Creation Date | **UNVERIFIED** | Local commits span `2026-12-21` → `2026-12-25` (10 commits, clean history). Confirm repo visibility (public) and GitHub `created_at` date directly in GitHub UI. |
| Docs (`README.md`, `ARCHITECTURE.md`) | **PARTIAL** | Updated locally (removed stale `styles.css`, documented G1/G3/Vegan/`All cuisines`), **uncommitted**. |
| Secret & `.env` hygiene | **PASS** | Zero secrets in git-tracked files, `web/dist`, or `Dockerfile`. Note: earlier chat history had recommended rotating `GOOGLE_GENERATIVE_AI_API_KEY` if ever echoed by local `docker compose config`. |
