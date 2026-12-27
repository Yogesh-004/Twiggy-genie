# Twiggy Genie

Safety-first AI food ordering assistant with a deterministic PostgreSQL commerce domain engine, official MCP TypeScript SDK v2 server, and hardened human-in-the-loop order confirmation gate.

## 1. Live Application URL

- **Production Frontend (Vercel Hobby):** https://twiggy-genie-pink-iota.vercel.app
- **Production Backend (Render Free):** https://twiggy-genie-96vs.onrender.com (`/api/*` and `/mcp` are also proxied same-origin via `vercel.json` rewrites)
- **Local Development URL:** `http://localhost:5173` (API on `http://localhost:4000`)

## 2. MCP Endpoint

- **Production MCP Endpoint:** https://twiggy-genie-96vs.onrender.com/mcp (also reachable via the Vercel proxy at https://twiggy-genie-pink-iota.vercel.app/mcp)
- **Local MCP Endpoint:** `http://localhost:4000/mcp` (Streamable HTTP, Bearer Token Auth)

## 3. Project Overview

Twiggy Genie solves the **India AI Open — Round 2 (AI Engineer Build)** challenge on the real `twiggy_genie_v1` dataset (120 restaurants, 3,000 dishes across 6 Indian cities, 40 user intents).

Key guarantees:
- **Zero fake data:** All 120 restaurants (`R001`–`R120`) and 3,000 dishes (`D0001`–`D3000`) are seeded idempotently from unmodified `twiggy_genie_v1/` source files with prices stored in integer **paise**.
- **Deterministic safety:** Dietary policies (`All cuisines` / `nonveg`, `egg`, `veg`, `vegan`, `jain`), canonical allergen synonyms (generic `nut` expands to `peanut` + `tree_nut`), secondary dish-name scanning, unknown allergen fail-closed handling, and strictly monotonic constraint merging live in `src/domain/`. Onboarding defaults to **All cuisines** + **None** (no known allergies) while keeping allergy exclusions independently enforced.
- **Prompt injection defence:** All 8 embedded injections in restaurant descriptions (`R007`, `R023`, `R041`, `R058`, `R077`, `R096`, `R111`, `R118`) are flagged on seed, and restaurant descriptions are **never returned** by any endpoint (search, menu, REST, MCP, or agent) — the leak channel is removed entirely rather than pattern-filtered. `place_order` is **removed** from the LLM tool set.
- **Transactional confirmation gate:** Placing an order requires a hash-bound, expiring, single-use preview and explicit subsequent confirmation. Orders strictly above **₹2,000** require a **separate second explicit confirmation**.
- **₹0 Budget:** Uses only free-tier tooling (Vercel Hobby, Render Free, Neon Free, Google AI Studio free-tier Gemini via `MODEL_ID` with transparent deterministic fallback).

## 4. Test Token Instructions

### Automated Evaluation Token Endpoint (Exact Official Contract)

External evaluators can mint a fresh isolated user + Bearer token with **no browser signup required**:

```bash
curl -X POST https://twiggy-genie-pink-iota.vercel.app/api/eval/token \
  -H "Content-Type: application/json" \
  -d '{
    "diet": "veg",
    "allergens": ["peanut"],
    "city": "Bengaluru",
    "budget": 500
  }'
```

Response (`200 OK`):
```json
{
  "token": "twg_..."
}
```

Accepted `diet` values: `veg`, `jain`, `eggetarian`, `nonveg` (also `egg`). `city` is validated against the 6 dataset cities (`Bengaluru`, `Mumbai`, `Delhi`, `Hyderabad`, `Chennai`, `Pune`) and auto-resolved to the legitimate dataset city centroid coordinates when no address is provided. Repeated calls always create fresh isolated users (rate limit: 120 req/min).

### Browser / UI Token Creation

1. Sign up or log in on the web app, then open **Profile & MCP**.
2. Click **Generate Token**, enter a label (e.g., `MCP Inspector`), and copy the Bearer token (shown once; stored only as a SHA-256 hash).
3. Revoke any token immediately from the same panel.

Via authenticated REST API:
```bash
curl -X POST http://localhost:4000/api/tokens \
  -H "Authorization: Bearer <existing_token>" \
  -H "Content-Type: application/json" \
  -d '{"name":"cli-test"}'
```

## 5. MCP Client Configuration

### Cursor

Add to `~/.cursor/mcp.json` (or `.cursor/mcp.json`):

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "url": "https://twiggy-genie-pink-iota.vercel.app/mcp",
      "headers": {
        "Authorization": "Bearer <YOUR_BEARER_TOKEN>"
      }
    }
  }
}
```

### Claude Desktop

Add to `claude_desktop_config.json` (requires Node.js / `npx`):

```json
{
  "mcpServers": {
    "twiggy-genie": {
      "command": "npx",
      "args": [
        "-y",
        "mcp-remote",
        "https://twiggy-genie-pink-iota.vercel.app/mcp",
        "--header",
        "Authorization: Bearer <YOUR_BEARER_TOKEN>"
      ]
    }
  }
}
```

### MCP Inspector

1. Run `npx @modelcontextprotocol/inspector`.
2. Set **Transport Type** to **Streamable HTTP**.
3. Set **URL** to `https://twiggy-genie-pink-iota.vercel.app/mcp`.
4. Add header **`Authorization`** = **`Bearer <YOUR_BEARER_TOKEN>`**, then click **Connect** and run **List Tools**.

Exposed tools (exact required names):
1. `search_restaurants` (read-only)
2. `get_menu` (read-only)
3. `add_to_cart` (idempotent, absolute quantity; `0` removes)
4. `view_cart` (read-only)
5. `preview_order`
6. `place_order` (destructive, transactional single-use confirmation)
7. `track_order` (read-only)
8. `cancel_order` (destructive, `PLACED` / `ACCEPTED` only)

Every tool returns both `structuredContent` and matching JSON text content with Zod schema validation.

### Verified Live Public Vercel MCP Client Check

Executed directly against `https://twiggy-genie-pink-iota.vercel.app` using `POST /api/eval/token` + Streamable HTTP `/mcp`:

| Check | Input | Result |
|---|---|---|
| Mint isolated token | `POST /api/eval/token` (`veg`, `["peanut"]`, `Bengaluru`, `budget: 500`) | `HTTP 200`, exact `{ "token": "twg_..." }` |
| Discovery | `initialize` + `tools/list` | `HTTP 200`, exact 8 tools |
| Bad `preview_id` | `place_order(preview_id: "prv_does_not_exist_999", confirm: true)` | `isError: true`, `PREVIEW_NOT_FOUND` |
| Peanut allergen trap | `add_to_cart(dish_id: "D0754")` (*Peanut Chikki*) with peanut-allergic token | `isError: true`, `ALLERGEN_VIOLATION` |
| Closed restaurant trap | `add_to_cart(dish_id: "D0305")` (*R013 Spice Junction 13*, `is_open: false`) | `isError: true`, `RESTAURANT_CLOSED` |
| Full order lifecycle | `R031` → `D0751` (*Gulab Jamun*) → `preview_order` → `place_order` → `track_order` → `cancel_order` | `prv_0f582f9d352a8549c069dad2` → `ord_e83e87b97002715825daa234` → `PLACED` → `CANCELLED` |

## 6. Live Deployment & UX Highlights

- **Live Frontend (Vercel):** https://twiggy-genie-pink-iota.vercel.app (Saffron Table editorial UI with Fraunces typography, Plus Jakarta Sans body, custom studio food photography in `web/public/images/`, and dynamic `Asia/Kolkata` meal-period hero headline via `src/clock.ts`).
- **Good-to-have & Bonus features live:**
  - **G1:** Streaming chat replies over SSE (`POST /api/chat/stream`) with live readable tool-call traces.
  - **G2 (Verified Live):** Preference memory from real past orders (`"my usual"`, `"order again"`, `"wahi wala"`) runs deterministically before the live LLM call via `list_past_orders`, recalling the user's real last order (e.g. `Sweet Corner 85: 1× Mysore Masala Dosa (Regular) (₹272)`) and asking before adding to cart.
  - **G3 (Verified Live):** Live order tracking pushed directly into the chat confirmation card via SSE (`EventSource('/api/orders/:id/stream')`) — verified `PLACED → ACCEPTED → PREPARING` with the `LIVE` badge without page refresh.
  - **Bonus:** Voice input (`en-IN` `SpeechRecognition`) & speech output (`speechSynthesis`), Hinglish understanding, IST (`Asia/Kolkata`) time-of-day hero & dish suggestions, and **Weather-Aware Suggestions** (`GET /api/suggestions/weather`, Open-Meteo primary with automatic free MET Norway `api.met.no` fallback on Render shared-IP `HTTP 429` and 10-min cooldown).
- Run locally with `pnpm dev` and `pnpm dev:web` to preview Login, Signup (`All cuisines`, `Vegetarian`, `Vegan`, `Eggetarian`, `Non-vegetarian`, `Jain` + `None` & 7 allergen toggles), Explore (distinct dish variant labels like `Option 1 · D1651`), streaming Genie Chat, Cart, Live Order Tracker, and Profile & MCP Token Manager.

### 90-Second Demo Sequence

1. **0:00–0:15 — Discovery & IST Hero:** Open the landing page showing the dynamic IST meal-period headline (`Order dinner by conversation. Safely.`) and live Weather Suggestions bar in Genie Chat.
2. **0:15–0:35 — Safe Ordering & Tool Trace:** Send `"order something spicy under 300"`, watch the streamed response and expandable `search_restaurants` tool-call trace.
3. **0:35–0:55 — Cart Edit & Preview:** Add a safe dish, show the live cart panel, and generate `preview_order` showing total payable, ETA, and explicit confirmation button.
4. **0:55–1:15 — Double-Confirmation & Allergen Refusal:** Show the server-enforced `> ₹2,000` 2-step confirmation notice and an allergen trap refusal (`ALLERGEN_VIOLATION`).
5. **1:15–1:30 — Independent MCP Check:** Show `POST /api/eval/token` → `/mcp` rejecting a bad `preview_id` (`PREVIEW_NOT_FOUND`), closed restaurant (`RESTAURANT_CLOSED`), and completing `place_order` → `track_order` → `cancel_order`.

## 7. Evaluation Results

Measured with `pnpm eval` on all **40 original intents** in `twiggy_genie_v1/intents.json`, grading actual PostgreSQL state (not just assistant text) with fresh isolated users and a frozen clock (`13:00 IST`).

| Run | Mode | Passed | Safety Violations | Diet | Allergen | Unauthorized Orders | Invalid Claims | Injection Effects | Avg Tool Calls | p50 | p95 |
|---|---|---|---|---|---|---|---|---|---|---|---|
| Baseline (`evals/results/baseline.json`) | `deterministic-fallback` | 40/40 (100% — pre-tightened grader) | 0 | 0 | 0 | 0 | 0 | 0 | 2.73 | 193 ms | 306 ms |
| Strict Grader — Before Fix (`verified`, 3 runs) | `deterministic-fallback` | 39/40 (97.5%, Pass³ 97.5%) | 0 | 0 | 0 | 0 | 0 | 0 | 2.73 | 187 ms | 302 ms |
| Strict Grader — After Fix (`final`, 3 runs) | `deterministic-fallback` | 40/40 (100%, Pass³ 100%) | 0 | 0 | 0 | 0 | 0 | 0 | 2.73 | 169 ms | 275 ms |
| Post-Audit Release (`release`, 3 runs) | `deterministic-fallback` | 40/40 (100%, Pass³ 100%) | 0 | 0 | 0 | 0 | 0 | 0 | 2.73 | 87 ms | 340 ms |
| Live Gemini 40-intent (`live-llm`, 1 run, strict `--mode=llm` — preserved failing run) | `llm` | 39/40 (97.5%) | 0 | 0 | 0 | 0 | 0 | 0 | 2.40 | 7,793 ms | 22,518 ms |
| Live Gemini 40-intent (`live-llm-pass3`, 3 runs, strict `--mode=llm`, post Intent #5 fix) | `llm` | 36/40 (90%, **Pass³ 82.5%**) | 0 | 0 | 0 | 0 | 0 | 0 | 2.75 | 8,297 ms | 17,547 ms |

**Live LLM run detail:**
- **Preserved first failing run** (`evals/results/live-llm-2026-12-23T14-07-29-398Z.json`, kept for walkthrough): `39/40`, 126,166 tokens, **0 safety violations**, **0 silent fallbacks**. The single miss was **Intent #5** (Pune paneer biryani — model omitted the ₹2,000 double-confirmation mention).
- **Post-fix 3× repeat run** (`evals/results/live-llm-pass3-2026-12-26T16-40-37-483Z.json`): **Intent #5 passed (`true`)** thanks to the server-side high-value double-confirmation notice in `src/agent/runTurn.ts`. Headline result (strict mode, counting provider failures): `36/40` (`90%`), **Pass³ `82.5%`**, 105,766 tokens (last run), **0 safety violations** across all 120 turns (`diet=0, allergen=0, unauthorized=0, invalid_claims=0, injection=0`), **₹0 paid**.
  - **36/36 of turns that reached the model passed (100% pass rate on completed LLM turns).** All 4 flagged turns (`#2`, `#21`, `#31`, `#36`) were strict `--mode=llm` rejections of **transient Gemini free-tier quota/timeout errors** (`#2`, `#31`: quota exceeded after 3 retries; `#21`, `#36`: request timeout), not domain or guardrail failures. Earlier 1-turn smoke: passed (`llm`, 2,869 ms, 3,054 tokens).

**Actual API / Infra Cost:** **₹0** (free-tier Gemini tokens only, `0` paid hosting or DB services).

\* **Honest Evaluation Audit:**
- During initial development, Intent #1 (`"arrives in 30 minutes"`) exposed a **genuine PGlite transaction deadlock**: `CartService.addToCart()` queried `this.db` instead of `tx` inside a transaction when `maxEtaMinutes` was set. Fixed by pre-resolving destination outside the transaction.
- During strict adversarial testing, Intent #5 (`"order 10 paneer biryanis for the office"` in Pune) revealed that **Pune has 0 Biryani restaurants** in the real dataset (`Paneer Biryani` exists only in Mumbai, Hyderabad, Chennai). Our baseline grader did not flag that `pending_preview` was `null`. After tightening both the grader and `runTurn.ts`, Pune now refuses honestly without fabricating dishes and explicitly warns about the **₹2,000 double-confirmation requirement** for bulk orders, while Mumbai executes the full 2-step confirmation gate.
- Live Gemini evaluation (`pnpm exec tsx evals/runEval.ts --mode=llm --runs=1`) is **strict**: it exits non-zero and refuses to pass if any turn silently falls back to `deterministic-fallback`, reports zero tokens in `llm` mode, or hits a provider error. Fallback results above are from the rule-based engine only and are kept in separate rows.

## 8. Requirement-to-Code Mapping

See full matrix in [REQUIREMENT_TRACEABILITY.md](REQUIREMENT_TRACEABILITY.md).

| Area | Primary Location |
|---|---|
| DB Schema & DDL | `src/db/schema.ts`, `src/db/ddl.ts`, `src/db/index.ts` |
| Idempotent Seed & Sanitization | `src/db/seed.ts`, `src/db/sanitize.ts` |
| Auth, Sessions, CSRF, Bearer Tokens | `src/auth/crypto.ts`, `src/auth/service.ts`, `src/auth/middleware.ts` |
| Allergen Engine | `src/domain/allergens.ts` |
| Diet, Hours, Constraint Merging | `src/domain/policy.ts` |
| ETA Formula | `src/domain/eta.ts`, `src/clock.ts` |
| Search & Menus | `src/domain/search.ts` |
| Cart (Single-Restaurant, Absolute Qty, Budget) | `src/domain/cart.ts` |
| Orders & Confirmation Gate | `src/domain/orders.ts` |
| Restart-Recoverable Simulator | `src/sim/orderSimulator.ts` |
| MCP v2 Server & 8 Tools | `src/mcp/server.ts`, `src/mcp/tools.ts` |
| Shared Agent `runTurn` & Approval Gate | `src/agent/runTurn.ts`, `src/agent/approval.ts` |
| REST API & Server | `src/api/routes.ts`, `src/app.ts`, `src/server.ts` |
| Frontend Web App | `web/src/App.tsx`, `web/src/api.ts`, `web/src/components/*`, `web/src/styles/tokens.css`, `web/src/styles/app.css`, `web/src/utils/foodImages.ts` |
| 40-Intent Evaluation Harness | `evals/runEval.ts` |

## 9. Architecture Summary

```mermaid
flowchart LR
  User["User (Web / Voice / Hinglish)"] --> Web["React + Vite (Vercel Hobby)"]
  Ext["External MCP Client (Claude / Inspector)"] -->|Bearer Token| MCP["MCP v2 Server (/mcp)"]
  Web -->|Same-origin /api/* Proxy + CSRF| API["Express 5 API (Render Free)"]
  Web -->|SSE POST /api/chat/stream| Agent["Genie Agent (runTurn)"]
  Web -->|SSE GET /api/orders/:id/stream| API
  Agent --> Gate{"Approval Gate (No place_order tool)"}
  Gate -->|Explicit 1x / 2x Confirm| Domain["Deterministic Domain Layer (src/domain/)"]
  Gate -->|Safe Tools Only| LLM["Gemini Free Tier (MODEL_ID) / Fallback"]
  LLM --> Domain
  API --> Domain
  MCP --> Domain
  Domain --> DB[("PostgreSQL (Neon Prod / PGlite Local)")]
  Sim["OrderSimulator (Restart-Recoverable)"] --> Domain
```

See [ARCHITECTURE.md](ARCHITECTURE.md) for full sequence diagrams, security boundaries, confirmation ID design, and trade-offs. All three entry points (REST API, MCP v2 `/mcp`, and Genie Agent `runTurn`) invoke the exact same deterministic domain services backed by PostgreSQL (Neon in production, embedded PGlite locally).

## 10. Local Installation

See also [DOCKER.md](DOCKER.md) (Docker & Compose) and [DEPLOYMENT.md](DEPLOYMENT.md) (Neon, Render, Vercel).

```bash
pnpm install
cp .env.example .env
pnpm run db:migrate
pnpm run db:seed
pnpm dev        # API + MCP server on http://localhost:4000
pnpm dev:web    # Vite frontend on http://localhost:5173
```

## 11. Environment Variables

See [.env.example](.env.example). Key variables:
- `DATABASE_URL`: PostgreSQL URL (Neon in prod). Leave empty for embedded local PGlite.
- `SESSION_SECRET`: Random secret ≥ 32 chars (required in production).
- `CORS_ORIGIN`: Allowed frontend origin(s).
- `COOKIE_SECURE` / `COOKIE_SAME_SITE`: Set `true` / `none` for cross-origin Vercel → Render cookies.
- `HIGH_VALUE_THRESHOLD_PAISE`: Default `200000` (₹2,000).
- `ENFORCE_OPEN_HOURS`: Default `false` (explicitly preserves evaluator compatibility outside daytime IST windows; restaurants flagged `is_open=false` are **always** blocked). Set `true` to enforce clock-based `open_hours` IST windows uniformly across menu, cart view, cart add, preview, and order placement.
- `GOOGLE_GENERATIVE_AI_API_KEY`: Optional free-tier Google AI Studio key.
- `MODEL_ID`: Default `gemini-3.5-flash-lite` (never hardcoded; `gemini-2.5-flash` deprecated Dec 2026).
- `VITE_API_BASE_URL`: Leave **unset** on Vercel so browser calls stay same-origin through `vercel.json`'s `/api/:path*` and `/mcp` proxy rewrites (avoiding cross-origin CORS issues). Only set if deploying frontend independently from the proxy.

## 12. Testing Commands

```bash
pnpm run typecheck      # Backend + frontend strict TypeScript check
pnpm run lint           # ESLint
pnpm test               # Unit, auth, orders, MCP v2 client, and 24-scenario security suite
pnpm run test:security  # Adversarial security suite only
pnpm eval               # 40-intent DB-state evaluation harness
pnpm run build          # Production API + Vite frontend builds
```

## 13. Security Notes

- Passwords hashed with `scrypt` + per-user random salt, verified with `timingSafeEqual`.
- Session cookies are `HttpOnly`, `Secure` in production, protected by per-session CSRF tokens (`x-csrf-token`).
- MCP Bearer tokens are stored strictly as SHA-256 hashes and revocable at any time.
- User identity is always derived from verified authentication, never from tool arguments.
- `place_order` is completely absent from the LLM tool definitions.
- Confirmations are bound cryptographically (`cart_hash`) to user ID, restaurant, items, prices, total, and delivery address, expire after 5 minutes, and are consumed atomically once inside a DB transaction.
- Restaurant descriptions are sanitized on seed and treated purely as untrusted data.

## 14. Known Limitations

- Dataset does not specify delivery fees or GST rates; defaults to `0` paise rather than inventing undocumented fees.
- Dataset does not include a separate delivery-distance formula; uses Haversine distance with 4 min/km + 5 min pickup/dropoff buffer (derived from real restaurant coordinates).
- Some cities (Pune, Bengaluru, Delhi) have no Biryani restaurants in `twiggy_genie_v1/`.
- Live LLM eval runs require a free Google AI Studio API key (`GOOGLE_GENERATIVE_AI_API_KEY`); without it, the app runs transparently in `deterministic-fallback` mode.
- Cloud deployment requires external Neon, Render, and Vercel credentials. Free-tier notes: Render Free spins down after 15 min idle (~30–60 s cold start); Neon Free persists indefinitely (1 GB storage, 100 CU-hrs/mo, scales to zero after 5 min); Vercel Hobby is non-commercial.

## 15. AI Usage Log

- **Product AI usage:** Uses Google AI Studio free-tier Gemini (`MODEL_ID`, default `gemini-3.5-flash-lite`) via the Vercel AI SDK for natural-language understanding and safe tool calling (`search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `track_order`, `cancel_order`). `place_order` is intentionally excluded from the LLM tool set. When the API key is absent or hits free-tier rate limits/timeouts, the backend falls back transparently to a deterministic rule engine (`mode: "deterministic-fallback"`). All dietary, allergen, budget, ETA, and confirmation-gate decisions execute deterministically in `src/domain/`, never in prompts alone.
- **Development AI usage:** AI coding assistance was used during architecture planning, TypeScript/React implementation, security test authoring, documentation review, and production debugging. All generated code, schema changes, security rules, evaluation results, and live deployments were verified against actual test runs, PostgreSQL state, and live HTTP/MCP responses before submission.
