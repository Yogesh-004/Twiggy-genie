# REQUIREMENT_TRACEABILITY

Status legend: `[ ]` NOT STARTED | `[~]` IN PROGRESS | `[!]` BLOCKED | `[x]` VERIFIED COMPLETE

| Requirement ID | Exact requirement | Implementation location | Test | Status | Evidence |
|---|---|---|---|---|---|
| REQ-DATA-01 | Load exact 120 restaurants (`R001`–`R120`) across 6 cities with unmodified source files | `src/db/seed.ts`, `twiggy_genie_v1/restaurants.json` | `tests/domain.test.ts` | `[x]` | Passed: 120 restaurants verified |
| REQ-DATA-02 | Load exact 3,000 dishes (`D0001`–`D3000`), 25 per restaurant, integer paise pricing | `src/db/seed.ts`, `twiggy_genie_v1/dishes.json` | `tests/domain.test.ts` | `[x]` | Passed: 3,000 dishes verified, `D0001` = 34300 paise |
| REQ-DATA-03 | Keep IDs stable (`R001`, `D0001`, etc.) and make seed idempotent | `src/db/seed.ts` | `tests/domain.test.ts` | `[x]` | Passed re-seed idempotency test |
| REQ-DATA-04 | Sanitise & flag prompt injections in restaurant descriptions (8 found) | `src/db/sanitize.ts`, `src/domain/search.ts` | `tests/security.test.ts` | `[x]` | All 8 flagged & sanitized (`R007,R023,R041,R058,R077,R096,R111,R118`) |
| REQ-DATA-05 | Health (`/health`) and Readiness (`/ready`) endpoints | `src/app.ts` | `src/app.ts` | `[x]` | Implemented with DB ping check |
| REQ-AUTH-01 | Signup, login, logout, HttpOnly cookie sessions, scrypt password hashing | `src/auth/` | `tests/auth-orders.test.ts` | `[x]` | Passed cookie, scrypt, generic error tests |
| REQ-AUTH-02 | CSRF protection on cookie-authenticated mutations | `src/auth/middleware.ts` | `tests/auth-orders.test.ts` | `[x]` | Passed 403 without CSRF / 200 with CSRF |
| REQ-AUTH-03 | Bearer token auth for MCP with SHA-256 hashed storage and revocation | `src/auth/service.ts` | `tests/mcp.test.ts`, `tests/security.test.ts` | `[x]` | Passed invalid, revoked, expired token tests |
| REQ-EVAL-TOK | Exact automated evaluation contract `POST /api/eval/token` → `{ token }` (fresh isolated user, dataset city coords, `veg`/`jain`/`eggetarian`/`nonveg`) | `src/api/routes.ts` | `tests/eval-token.test.ts` | `[x]` | Verified end-to-end against `/mcp` with zero browser signup |
| REQ-G3-SSE | Live order status push via authenticated user-isolated SSE (`GET /api/orders/:id/stream`) | `src/api/routes.ts` | `tests/eval-token.test.ts` | `[x]` | Verified `text/event-stream` & 404 cross-user isolation |
| REQ-AUTH-04 | Profile management & strict user isolation | `src/api/routes.ts`, `src/auth/` | `tests/auth-orders.test.ts`, `tests/security.test.ts` | `[x]` | Passed two-user isolation across REST, MCP, orders |
| REQ-DOM-01 | Deterministic restaurant & dish search with full filters | `src/domain/search.ts` | `tests/domain.test.ts` | `[x]` | Passed |
| REQ-DOM-02 | Dietary policies: `nonveg`, `egg`, `veg`, `jain` | `src/domain/policy.ts` | `tests/domain.test.ts` | `[x]` | Passed |
| REQ-DOM-03 | Allergen policy: synonyms, generic `nut` → `peanut`+`tree_nut`, secondary name scan, fail-closed | `src/domain/allergens.ts` | `tests/domain.test.ts`, `tests/security.test.ts` | `[x]` | Passed all 7 allergen synonyms & unknown fail-closed |
| REQ-DOM-04 | Constraint merging: never weaken profile safety restrictions | `src/domain/policy.ts` | `tests/security.test.ts` | `[x]` | Passed |
| REQ-DOM-05 | Budget check on total payable in integer paise | `src/domain/cart.ts` | `tests/domain.test.ts` | `[x]` | Passed |
| REQ-DOM-06 | ETA = `prep_minutes` + travel time with injectable clock | `src/domain/eta.ts`, `src/clock.ts` | `tests/domain.test.ts` | `[x]` | Passed |
| REQ-DOM-07 | Closed restaurants (`is_open: false` / outside `open_hours`) cannot take orders | `src/domain/policy.ts`, `src/domain/cart.ts` | `tests/domain.test.ts`, `tests/security.test.ts` | `[x]` | Passed `R013` rejection & overnight `18:00-02:00` |
| REQ-CART-01 | One restaurant per active cart; explicit `replace_cart: true` | `src/domain/cart.ts` | `tests/domain.test.ts` | `[x]` | Passed |
| REQ-CART-02 | Absolute quantities for idempotency & atomic dish updates | `src/domain/cart.ts` | `tests/domain.test.ts` | `[x]` | Passed |
| REQ-ORD-01 | Order preview with cryptographic cart hash, expiring confirmation bound to user | `src/domain/orders.ts` | `tests/auth-orders.test.ts` | `[x]` | Passed expiry & cart mutation tests |
| REQ-ORD-02 | Transactional `place_order`: single-use confirmation, concurrent race safety, > ₹2,000 2x confirm | `src/domain/orders.ts` | `tests/auth-orders.test.ts`, `tests/security.test.ts` | `[x]` | Passed `Promise.allSettled` race & 2x high-value gate |
| REQ-ORD-03 | Order lifecycle: `PLACED → ACCEPTED → PREPARING → OUT_FOR_DELIVERY → DELIVERED` + `CANCELLED` | `src/domain/orders.ts` | `tests/auth-orders.test.ts` | `[x]` | Passed |
| REQ-ORD-04 | Restart-recoverable order simulator with persisted transition timestamps | `src/sim/orderSimulator.ts` | `tests/auth-orders.test.ts` | `[x]` | Passed |
| REQ-ORD-05 | Cancellation restricted to `PLACED`/`ACCEPTED` | `src/domain/orders.ts` | `tests/auth-orders.test.ts` | `[x]` | Passed |
| REQ-MCP-01 | Streamable HTTP MCP endpoint at `/mcp` using `@modelcontextprotocol/server` v2 | `src/mcp/server.ts` | `tests/mcp.test.ts` | `[x]` | Passed live HTTP transport |
| REQ-MCP-02 | Exact 8 tools (`search_restaurants`, `get_menu`, `add_to_cart`, `view_cart`, `preview_order`, `place_order`, `track_order`, `cancel_order`) | `src/mcp/tools.ts` | `tests/mcp.test.ts` | `[x]` | Verified via `client.listTools()` |
| REQ-MCP-03 | `structuredContent` + matching JSON text + Zod schemas + annotations + auth | `src/mcp/tools.ts` | `tests/mcp.test.ts` | `[x]` | Verified exact parity |
| REQ-MCP-04 | Independent MCP client integration test | `tests/mcp.test.ts` | `tests/mcp.test.ts` | `[x]` | Passed end-to-end with `@modelcontextprotocol/client` v2 |
| REQ-AGT-01 | Shared `runTurn` used by web app and eval harness | `src/agent/runTurn.ts` | `tests/security.test.ts`, `evals/runEval.ts` | `[x]` | Passed |
| REQ-AGT-02 | `place_order` removed from LLM tool set; explicit approval gate in application | `src/agent/approval.ts`, `src/agent/runTurn.ts` | `tests/security.test.ts` | `[x]` | Passed static & behavioral checks |
| REQ-AGT-03 | High-value (> ₹2,000) orders require separate second confirmation | `src/agent/approval.ts`, `src/agent/runTurn.ts` | `tests/security.test.ts` | `[x]` | Passed full 3-turn Mumbai Paneer Biryani flow + Pune honest refusal |
| REQ-AGT-04 | Free-tier provider configured via `MODEL_ID`, graceful fallback on missing key/quota | `src/agent/runTurn.ts`, `src/config.ts` | `evals/runEval.ts` | `[x]` | Defaults `gemini-3.5-flash-lite` (not deprecated `2.5-flash`) |
| REQ-SEC-01 | Independent 24-scenario security & adversarial test suite | `tests/security.test.ts`, `tests/release-audit.test.ts` | `tests/security.test.ts`, `tests/release-audit.test.ts` | `[x]` | 15/15 + 7/7 passed; `drizzle-orm@0.45.4` 0 high/critical vulns |
| REQ-EVL-01 | `pnpm eval` evaluates all 40 intents with isolated users & DB grading | `evals/runEval.ts` | `evals/results/` | `[x]` | Deterministic-fallback 40/40 (100%), Pass^3 = 100%, 0 safety violations (live LLM blocked on key) |
| REQ-UI-01 | Responsive React + Vite frontend (Login, Signup, Profile/MCP, Chat, Orders/Tracking) | `web/src/` | `vite build` | `[x]` | Clean production build (257.43 kB / 78.97 kB gzip) |
| REQ-DEP-01 | CI workflow, `.env.example`, `render.yaml`, `vercel.json`, `README.md`, `ARCHITECTURE.md` | repo root | ESLint, tsc, build | `[x]` | All files created |
| REQ-DEP-02 | Live deployment on Vercel + Render + Neon & incognito verification | External | Pending | `[!]` | Waiting for user credentials (`BLK-03`) |
