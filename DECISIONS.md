# DECISIONS

## ADR-001: Database Engine Strategy (PostgreSQL everywhere via `pg` + PGlite)
- **Decision:** Use Drizzle ORM with `drizzle-orm/pg-core` schema across all environments. Production and deployed environments connect to Neon PostgreSQL via `pg`. Local dev/isolated test/eval runs automatically support embedded `@electric-sql/pglite` (real PostgreSQL WASM engine, full transactions, zero Docker/native compilation required on Windows Node 26) when `DATABASE_URL` is unset or `pglite://...`.
- **Rationale:** Eliminates SQLite-vs-PostgreSQL dialect drift while keeping tests 100% isolated, fast, and ₹0. Upgraded `drizzle-orm` to `0.45.4` (2026-12-22) to patch `GHSA-gpj5-g38j-94v9`.

## ADR-002: Package Manager
- **Decision:** Install and use `pnpm` via workspace or `npx pnpm` if global install is unavailable, while maintaining a clean `package.json` runnable with either `pnpm` or `npm`. Prefer `pnpm` for scripts (`pnpm eval`, `pnpm test`, `pnpm build`).
- **Rationale:** Node 26.15.1 is installed without `corepack` or global `pnpm`.

## ADR-003: Monetary Values & Fee Structure
- **Decision:** Store all prices and totals as integer **paise** (`price_inr * 100`). Because `twiggy_genie_v1/README.md` does not specify platform/delivery fees or GST rates, default fees and taxes to `0` paise so we do not invent undocumented fees; keep fee/tax fields explicit in the pricing calculator and order preview schema (configurable via env if needed).
- **Rationale:** Prompt rule: "Do not invent fees." Matches `intents.json` `max_total` checks cleanly.

## ADR-004: ETA Calculation Formula
- **Decision:** `eta_minutes = maxPrepMinutes + travelMinutes`, where `travelMinutes = max(5, Math.ceil(haversineKm(restaurant, userAddress) * 4 + 5))` (assumes avg urban delivery speed 15 km/h = 4 min/km + 5 min pickup/handoff buffer; if user has no explicit lat/lng, uses their city's centroid derived from the dataset's actual restaurant coordinates in that city).
- **Rationale:** `twiggy_genie_v1/README.md` specifies: `Delivery ETA = prep_minutes + travel time from the restaurant's lat/lng to the user's address`. Never invents restaurant coordinates.

## ADR-005: Dietary & Allergen Fail-Closed Semantics
- **Decision:**
  - `veg_type` canonical values: `veg`, `egg`, `nonveg`.
  - `nonveg`: allows all `veg_type`, filtered by allergens.
  - `egg` (eggetarian): allows `veg` or `egg` only; rejects `nonveg` and meat/fish names.
  - `veg`: allows `veg` only; rejects `egg`, `nonveg`, and egg/meat/fish names.
  - `jain`: requires `veg` AND `jain_friendly === true` AND no meat/fish/egg/root-veg names.
  - Generic `nut` allergen expands to both `peanut` and `tree_nut`.
  - Unknown allergen terms passed by users are NEVER silently discarded — they are preserved in constraints and handled fail-closed (no dish is treated as safe for an unknown allergen unless explicitly confirmed).
  - Secondary dish-name scanning catches `shellfish`, `egg`, `peanut`, `tree_nut`, `dairy`, `soy`, `gluten` keywords even if missing from tags.
  - Note on `spice_level`: actual dataset has `0..5` (0 = sweet/mildest, 5 = extra spicy).

## ADR-006: Prompt Injection Defence-in-Depth
- **Decision:**
  - Preserve original `twiggy_genie_v1/` source files unmodified.
  - On seed, detect prompt-injection patterns in restaurant descriptions and store both `description_raw` (internal audit) and `description_sanitized` (injection clauses stripped + `has_injection_flag = true`).
  - API, MCP tools, and agent tool outputs expose ONLY sanitized descriptions wrapped as untrusted data (no raw injection instructions).
  - Additionally, the LLM NEVER receives `place_order` in its tool set. Order placement happens exclusively through the deterministic server-side Approval Controller after explicit human confirmation bound to a fresh preview ID + cryptographic cart hash + user ID.

## ADR-007: High-Value Order Confirmation Gate
- **Decision:** Threshold is **₹2,000** (`200000` paise), directly confirmed by `intents.json` (`asks_again_above_2000: true`). Placing an order strictly above ₹2,000 requires a **separate second explicit confirmation** step after the initial preview confirmation.

## ADR-008: LLM Provider & Deterministic Fallback
- **Decision:** Use Vercel AI SDK (`ai` + `@ai-sdk/google`) configured strictly via `MODEL_ID` env var (defaulting to current non-deprecated free-tier Gemini Flash-Lite, `gemini-3.5-flash-lite`, since `gemini-2.5-flash` was deprecated Dec 1, 2026). Zero paid fallbacks. When no API key is configured or quota is exhausted, the app and eval harness gracefully fall back to a clear deterministic assistant engine that calls the **exact same MCP/domain layer** and enforces the exact same approval gate, reporting provider mode transparently (`llm` vs `deterministic-fallback`).
- **Rationale:** Ensures end-to-end usability, zero ₹ spend, and honest eval reporting regardless of API key availability.

## ADR-009: MCP SDK v2
- **Decision:** Use `@modelcontextprotocol/server` and `@modelcontextprotocol/client` (v2 modular SDK) with Streamable HTTP transport mounted at `/mcp`, Zod validation, structuredContent + matching JSON text content, and readOnly/destructive tool annotations.

## ADR-010: Order Cancellation Policy
- **Decision:** Allowed states for cancellation: `PLACED` and `ACCEPTED`. Once an order reaches `PREPARING`, `OUT_FOR_DELIVERY`, `DELIVERED`, or `CANCELLED`, cancellation is rejected with a structured error.
