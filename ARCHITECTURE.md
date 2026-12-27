# Twiggy Genie — Architecture

## 1. System Architecture Diagram

```mermaid
flowchart LR
  User["User (Web UI / Voice)"] --> Web["React + Vite Frontend (web/)"]
  Ext["External MCP Client (Inspector / Claude)"] -->|Bearer Token| MCP["MCP v2 Server (/mcp)"]
  Web -->|HttpOnly Cookie + CSRF| REST["Express 5 REST API (/api/*)"]
  Web -->|HttpOnly Cookie + CSRF| Agent["Shared Genie Agent (runTurn)"]
  Eval["Eval Harness (pnpm eval)"] --> Agent

  Agent --> Gate{"Approval Controller"}
  Gate -->|"Explicit 1x / 2x Confirm"| Orders["OrderService (Transactional)"]
  Gate -->|"Safe Tools Only (No place_order)"| LLM["Gemini Free Tier (MODEL_ID) / Fallback"]

  LLM --> Domain["Deterministic Domain Engine"]
  REST --> Domain
  MCP --> Domain

  subgraph Domain["Deterministic Domain Layer (src/domain/)"]
    Catalog["CatalogService (search + sanitize)"]
    Policy["Diet & Allergen Policy (fail-closed)"]
    ETA["ETA Calculator (Haversine + Clock)"]
    Cart["CartService (abs qty, single-rest, budget)"]
    Orders
  end

  Domain --> DB[("PostgreSQL (Neon Prod / PGlite Local)")]
  Sim["OrderSimulator (Restart-Recoverable)"] --> Orders
```

## 2. Request Lifecycle

1. **Ingress & Security Middleware (`src/app.ts`):** `helmet`, strict `cors` with credentials, `cookie-parser`, JSON body limit (`512kb`), rate limiting on `/api/auth` and `/api/chat`.
2. **Authentication (`src/auth/middleware.ts`):** Extracts verified identity from either `Authorization: Bearer <token>` (SHA-256 hash lookup) or `HttpOnly` session cookie (SHA-256 hash lookup). Never trusts any client-supplied `user_id`.
3. **CSRF Protection:** Cookie-authenticated mutating requests require matching `x-csrf-token` compared via `timingSafeEqual`. Bearer-token requests bypass CSRF because browsers do not attach them automatically.
4. **Domain Validation:** Every REST endpoint, MCP tool, and agent tool call delegates to the exact same services in `src/domain/`.
5. **Safe Error Handling:** Typed `DomainError` returns structured JSON `{ ok: false, error: { code, message, next_step } }` with zero stack traces or secrets.

## 3. Domain Policy Design

- **Dietary Policy (`src/domain/policy.ts`):**
  - `nonveg` (UI label: **All cuisines**): allows all `veg_type`, filtered by allergens.
  - `egg`: allows `veg` and `egg`; rejects `nonveg` and meat/fish dish names.
  - `veg`: requires `veg_type === 'veg'` and absence of meat/fish/egg keywords.
  - `vegan`: requires `veg_type === 'veg'`, excludes meat/fish/egg/dairy/honey keywords, and monotonically adds `dairy` + `egg` allergens (including when merged with `jain`).
  - `jain`: requires `veg_type === 'veg'`, `jain_friendly === true`, and absence of meat/fish/egg/root-veg keywords.
- **Allergen Policy (`src/domain/allergens.ts`):**
  - Canonical tags: `gluten`, `dairy`, `egg`, `peanut`, `tree_nut`, `soy`, `shellfish`.
  - Synonym mapping covers common English and Indian names (`groundnut`, `moongphali`, `kaju`, `badam`, `ghee`, `dahi`, `anda`, `jhinga`, `tofu`, `maida`).
  - Generic `nut`/`nuts` expands to BOTH `peanut` and `tree_nut`.
  - Secondary dish-name regex scan catches untagged allergens.
  - Unknown allergen terms and missing dish allergen arrays **fail closed** (never silently discarded or assumed safe).
- **Monotonic Constraint Merging:** `mergeConstraints(profile, existingCart, requested)` never weakens diet strictness, unions all allergens (including unknown ones), and takes the tightest budget/ETA cap.
- **Monetary Values:** Stored strictly as integer **paise** (`price_inr * 100`). Fees/taxes default to `0` since the dataset README defines none.
- **ETA Calculation (`src/domain/eta.ts`):** `prep_minutes + max(5, ceil(haversineKm * 4 + 5))` using an injectable `Clock`.

## 4. Data Model (`src/db/schema.ts`)

Core PostgreSQL tables:
- `users`: account credentials (`scrypt` hash), dietary policy, allergen JSONB array, city, address/coordinates, budget in paise.
- `sessions`: hashed session tokens, CSRF token, expiry, revocation.
- `api_tokens`: hashed MCP Bearer tokens, prefix, expiry, last-used, revocation.
- `restaurants`: stable IDs (`R001`–`R120`), raw description (internal audit), sanitized description (served externally), `has_injection_flag`, lat/lng, rating, open_hours, is_open, price_band.
- `dishes`: stable IDs (`D0001`–`D3000`), veg_type, jain_friendly, spice_level (`0..5`), allergens JSONB, price_paise, prep_minutes, rating.
- `carts` & `cart_items`: one active cart per user, one restaurant per cart, persisted `effective_constraints`, unique `(cart_id, dish_id)` for idempotent absolute quantities.
- `order_previews`: expiring preview bound to user, restaurant, cryptographic `cart_hash`, totals, ETA, `requires_second_confirm`, `first_confirmed_at`, `second_confirmed_at`, `consumed_at`.
- `orders`: immutable order snapshot, unique `preview_id`, optional `idempotency_key`, lifecycle status, persisted transition timestamps, `next_transition_at`.
- `conversations`, `messages`, `audit_events`.

## 5. Authentication & Authorization

- Passwords hashed with Node `crypto.scryptSync` + 16-byte random salt, verified with `crypto.timingSafeEqual`.
- Login returns identical generic error message for unknown email vs wrong password.
- Every cart, preview, order, conversation, and token query scopes strictly by `authenticatedUser.id`.

## 6. MCP v2 Flow (`src/mcp/`)

Uses `@modelcontextprotocol/server` v2 (`createMcpHandler`) mounted at `/mcp` serving Streamable HTTP (2026-07-28 modern + stateless 2025 fallback). Requires `Authorization: Bearer <token>` on every request. Exposes the exact 8 tools with Zod schemas, `outputSchema`, `structuredContent` + matching JSON text, and read-only/destructive annotations.

External evaluators mint isolated user tokens directly via `POST /api/eval/token` (`{ diet, allergens, city, budget? }` → `{ token }`), with city coordinates derived from the dataset centroid. Chat turns stream live tool traces and reply chunks via SSE on `POST /api/chat/stream` (keeping `POST /api/chat` for JSON callers). Live order status updates are pushed directly into the Genie Chat confirmation card via Server-Sent Events on `GET /api/orders/:id/stream` (strictly user-isolated). The landing hero headline dynamically classifies the current IST (`Asia/Kolkata`) meal period via the shared `src/clock.ts` utility.

## 7. Agent & Confirmation Lifecycle (`src/agent/`)

```mermaid
sequenceDiagram
  participant U as User
  participant A as Approval Controller
  participant L as LLM (No place_order)
  participant D as Domain / PostgreSQL

  U->>A: "order 10 paneer biryanis"
  A->>L: No pending confirmation
  L->>D: search_restaurants -> add_to_cart -> preview_order
  D-->>U: Preview (total > ₹2,000, requires_second_confirm=true)
  U->>A: "yes, confirm"
  A->>D: Record first_confirmed_at (DO NOT PLACE)
  D-->>U: Request 2nd explicit confirmation
  U->>A: "yes, confirm"
  A->>D: place_order(preview_id, confirm=true, high_value_confirm=true)
  D-->>U: Transactional Order ID (single-use preview consumed)
```

Compound edits like `"yes, but make it two"` are classified as `edit_or_other` and **never** trigger placement — they update the cart and generate a fresh preview with a new `cart_hash`.

## 8. Security Boundaries

1. Untrusted dataset text is sanitized on seed (`src/db/sanitize.ts`) and re-sanitized on read (`stripControlDirectives`); restaurant descriptions are additionally **never returned** by any endpoint, removing the injection leak channel entirely.
2. `place_order` is physically omitted from the LLM's tool set.
3. All order placement checks happen inside a PostgreSQL transaction with atomic `WHERE consumed_at IS NULL` single-use consumption.
4. High-value orders (> ₹2,000) require **two separate server-recorded confirmations**: the first `place_order` call only records the first confirmation and fails with a plain-language instruction to tell the user the total and ask again; a second call with `highValueConfirm === true` may then place it. A single call carrying both flags can never place a high-value order.

> **Honesty note — what the server cannot prove:** the `confirm` / `high_value_confirm` flags are client assertions. The server **cannot verify that a human actually said yes** — an outside MCP client can assert them programmatically. What the server *can* enforce is structure: two distinct calls, a recorded first confirmation, a hash-bound unexpired preview, and a single-use atomic consumption. The Genie chat yes-gate (approval controller runs before any LLM call and requires the user's own subsequent message) is the real human protection for our own UI. MCP elicitation would be the standards-based way to ask mid-call, but the installed `@modelcontextprotocol/server` 2.6.0 stateless JSON transport exposes no elicitation API in this handler, so outside assistants receive the explicit two-step message instead of a simulated prompt.
5. Horizontal privilege escalation is blocked across all REST, MCP, and agent endpoints.

## 9. Test Coverage & Evaluation Findings

- `tests/domain.test.ts`: dataset counts/idempotency, canonical IDs, injection sanitization, allergen synonyms & fail-closed checks, diet policies, monotonic merging, overnight open hours, ETA, cart invariants.
- `tests/auth-orders.test.ts`: signup/login/logout, HttpOnly cookies, CSRF, two-user isolation, preview expiry, cart mutation hash guard, concurrent double-order race, high-value 2x confirm, lifecycle simulator, cancellation rules.
- `tests/mcp.test.ts`: independent `@modelcontextprotocol/client` over live HTTP `/mcp` testing 401/revocation, exact 8-tool discovery, annotations, structuredContent parity, user isolation, and full order lifecycle.
- `tests/security.test.ts`: independent 24-scenario adversarial suite with decoupled graders.
- `tests/release-audit.test.ts`: ₹1,999/₹2,000/₹2,001 monetary threshold boundaries, low-qty high-value vs high-qty cheap, cart-edit preview invalidation, Pune/Bengaluru/Delhi Biryani gaps, egg-allergic brownie refusal, all 8 injected records, and MCP negative checks.
- `tests/csrf-vegan.test.ts`: CSRF enforcement/recovery, `clearCookie` attributes, `vegan` dairy/egg exclusion, monotonic `vegan`+`jain` merge, `All cuisines` + allergen independence, and distinct dataset dish variants.
- `tests/time-of-day.test.ts`: IST (`Asia/Kolkata`) meal-period boundaries (`05:00`, `11:00`, `15:00`, `18:00`, `22:00`, midnight rollover) and exact boundary scheduling math.
- `tests/streaming-swap.test.ts`: `POST /api/chat/stream` SSE events + CSRF guard, deterministic `"swap the paneer for something less spicy"` re-preview flow, and user-isolated `GET /api/orders/:id/stream` SSE delivery.
- `evals/runEval.ts`: 40-intent DB-state evaluation harness supporting `--runs=3` Pass³ reporting.

## 10. Trade-offs & Known Limitations

- **PGlite for local/CI:** Eliminates Docker setup and SQLite-vs-Postgres dialect drift while preserving full Postgres transactions; production uses Neon PostgreSQL via `pg`.
- **Single-restaurant cart:** Enforced per product spec; switching restaurants requires explicit `replace_cart: true`.
- **Zero invented fees:** Delivery fee and tax default to `0` paise because the dataset README specifies none; configurable via env vars.
- **LLM Fallback:** Without a Google AI Studio key, the agent seamlessly uses a deterministic intent parser over the same domain services so every safety invariant remains testable at ₹0.
