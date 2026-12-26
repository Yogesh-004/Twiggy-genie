# Twiggy Genie — Prioritized Remediation Plan

Ordered strictly by **competition score impact and hidden-test failure risk**. No source files were modified during this audit.

---

## P0 — Must Fix & Deploy Before Judging (Highest Score & Reliability Impact)

| # | Issue | Files | Score Impact | Exact Fix | Verification |
|---|---|---|---|---|---|
| **P0-1** | **Uncommitted G1/G3/M4/Docs work is NOT live in production** (`Vercel /api/chat/stream → 404`) | `src/app.ts`, `src/agent/runTurn.ts`, `web/src/api.ts`, `web/src/App.tsx`, `web/src/components/ChatView.tsx`, `web/src/styles/app.css`, `tests/streaming-swap.test.ts`, `README.md`, `ARCHITECTURE.md` | High (G1, G3, M4, Engineering) | Commit & push the 9 verified local files to `origin/main` (after user approval), wait for Render + Vercel deploy, then run a preview-only smoke test hitting `/api/chat/stream` and `LiveOrderStatusCard`. | `POST /api/chat/stream` returns `401` (not `404`) unauth, streams SSE when authed. |
| **P0-2** | **Verify Vercel `VITE_API_BASE_URL` & Render Cold-Start Mitigation** | Vercel Project Settings, Render Free instance | High (M1/M3/UX — **29.3s** cold start measured!) | Confirm `VITE_API_BASE_URL` is **unset** in Vercel so all requests stay same-origin via `vercel.json`. Right before evaluation/demo, hit `GET /health` + `GET /ready` (or configure an external free uptime ping every 10–14 min if permitted by Render Free TOS) so automated MCP tests don't time out at 10–15s. | Zero CORS errors in browser console; `/ready` responds `< 1s` when warm. |
| **P0-3** | **Confirm GitHub Repository Visibility & Creation Date** | GitHub repo settings (`Yogesh-004/Twiggy-genie`) | Mandatory Gate (Disqualification risk) | Manually verify repo is **Public** and `created_at` is strictly **after** the Round 2 brief unlock time. Verify no `.env` files exist in any commit. | Incognito browser opens repo URL; `git log` clean. |

---

## P1 — High-Value Code Fixes (Low Effort, Eliminates Subtle Hidden-Test Traps)

| # | Issue | Files | Score Impact | Exact Fix | Verification |
|---|---|---|---|---|---|
| **P1-1** | **REST `GET /api/restaurants/:id/menu?include_unsafe=true` exposes unsafe dishes** | `src/api/routes.ts:315` | Medium-High (M5 Guardrails) | Remove `?include_unsafe=true` (hardcode `includeUnsafe: false` on public REST endpoint, matching MCP `get_menu`). | Add test asserting `?include_unsafe=true` never returns unsafe dishes for allergic/veg/jain users. |
| **P1-2** | **`cart.ts:356` ETA check uses single added dish `prepMinutes`, not `max(cartPrep)`** | `src/domain/cart.ts:355-373` | Medium (M2 Commerce API) | Compute `const maxPrep = Math.max(dish.prepMinutes, ...projectedItems.map(i => dishPrepMap.get(i.dishId) ?? 0))` (already have `dish` rows via join) before comparing `eta > maxEtaMinutes`. | Add unit test: cart with 30-min dish + adding 10-min dish with `maxEtaMinutes: 25` must reject with `ETA_EXCEEDED`. |
| **P1-3** | **`placeOrder` writes `firstConfirmedAt` before checking `expiresAt`, `cartHash`, and `open` status** | `src/domain/orders.ts:374-392` | Medium (M3 Confirmation Integrity) | Validate `expiresAt > now`, `isRestaurantOpenNow`, and `liveHash === preview.cartHash` **before** calling `recordFirstConfirmation()`. Also return existing order on true concurrent `idempotencyKey` conflict inside `catch`/re-read after atomic `UPDATE`. | Test expired/mutated high-value preview leaves `firstConfirmedAt === null`; parallel identical `idempotencyKey` requests both return same `OrderDTO`. |
| **P1-4** | **Decide & document `enforceHours` policy for production** | `src/app.ts:53`, `src/config.ts`, `src/domain/cart.ts:151` | Medium (M2 Closed Restaurants) | Add explicit env flag `ENFORCE_OPEN_HOURS=false` (default false so late-night judges don't hit 100% closed catalogs, OR `true` if required by rubric). Wire `getCartView()` to use `deps.enforceHours` instead of hardcoded `false`. | Document clearly in `README.md` (`is_open: false` always blocked; `open_hours` controlled by `ENFORCE_OPEN_HOURS`). |

---

## P2 — Polish & Score Hardening

| # | Issue | Files | Score Impact | Exact Fix | Verification |
|---|---|---|---|---|---|
| **P2-1** | **Tighten `/mcp` auth to Bearer-only** | `src/mcp/server.ts:24` | Low-Medium (M3 Contract) | Change `if (!req.auth)` to `if (!req.auth || req.auth.authType !== 'bearer')`. | Cookie-only POST to `/mcp` returns `401`. |
| **P2-2** | **True token-by-token LLM streaming (`streamText`) in `POST /api/chat/stream`** | `src/agent/runTurn.ts:689` | Low-Medium (G1) | Replace post-`generateText` chunking with AI SDK `streamText()` for Gemini mode so tokens stream as they generate (keeping `onEvent('trace', ...)` live on tool execution). | First `delta` arrives well before full reply completes. |
| **P2-3** | **Ground LLM swap prose to actual cart item name** | `src/agent/runTurn.ts:250-263` | Low-Medium (M4 Agent Quality) | Add system rule #8: `"When swapping or removing a cart item, always copy the exact dish name returned by view_cart / add_to_cart rather than guessing."` | Re-run swap QA in LLM mode; verify prose matches exact dish removed. |
| **P2-4** | **Update `evals/runEval.ts` `gradeDietOk` for `vegan` + add `egg` check for `brownie`** | `evals/runEval.ts:38-58`, `src/domain/allergens.ts:156` | Low (M5/M6) | Add `if (diet === 'vegan')` branch to `gradeDietOk` and keep `brownie` tagged cleanly. | `pnpm eval` stays clean & future-proof. |
| **P2-5** | **Fix CI lockfile flag & add screenshots/90s demo clip** | `.github/workflows/ci.yml:22`, `README.md` | Low (Engineering) | Switch `--no-frozen-lockfile` to `--frozen-lockfile` (verify lockfile clean first) and link 3–4 screenshots or a 90s demo clip in `README.md`. | CI passes strictly; judges see live proof immediately. |
| **P2-6** | **Re-run strict live Gemini eval (`--mode=llm --runs=1`) after prompt tweak** | `evals/runEval.ts` | Low (M6) | Pace requests (`--pace-ms=4500`) to avoid free-tier `429` bursts and check if Intent #5 reaches `40/40`. | Archive new JSON alongside baseline (never overwrite `baseline.json`). |

---

## P3 — Optional Bonus Expansion (+30 pts bucket)

See [`BONUS_FEATURE_ROADMAP.md`](BONUS_FEATURE_ROADMAP.md) for scoped estimates on **Group Orders (shared link)** and **Weather-aware suggestions**. Note: **Voice (in/out), Hinglish, and Time-of-day (`Asia/Kolkata`)** are already complete!
