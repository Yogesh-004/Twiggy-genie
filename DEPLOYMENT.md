# Twiggy Genie — Deployment Guide (₹0 Free Tier)

Target stack: **GitHub Free** + **Neon Free PostgreSQL** + **Render Free Web Service** + **Vercel Hobby** + **Google AI Studio Free Tier (Gemini)**.

## 1. Prerequisites

- Public GitHub repository: `https://github.com/Yogesh-004/Twiggy-genie`
- Node.js `>=20` (recommended: `22 LTS`) and `pnpm`
- Free accounts on Neon, Render, Vercel, and optionally Google AI Studio

## 2. Environment Variables (Exact Names from Source)

Never commit `.env` or `.env.local`. Never place backend secrets in `VITE_*` variables.

| Variable | Side | Secret | Default | Where to set |
|---|---|---|---|---|
| `DATABASE_URL` | Backend | **Yes** | `""` (PGlite local) | Local `.env.local`, Render dashboard |
| `DATABASE_URL_UNPOOLED` | Tooling | **Yes** | — | Pulled by `neon env pull` (optional migration URL) |
| `SESSION_SECRET` | Backend | **Yes** | dev-only (rejected in prod) | Render (`generateValue: true` in `render.yaml`) |
| `GOOGLE_GENERATIVE_AI_API_KEY` | Backend | **Yes** | `""` (fallback mode) | Local `.env`, Render dashboard |
| `GEMINI_API_KEY` | Backend | **Yes** | `""` | Optional alias if `GOOGLE_GENERATIVE_AI_API_KEY` unset |
| `MODEL_ID` | Backend | No | `gemini-3.5-flash-lite` | Local `.env`, Render (`render.yaml`) |
| `LLM_TIMEOUT_MS` | Backend | No | `20000` | Optional |
| `LLM_MAX_STEPS` | Backend | No | `6` | Optional |
| `NODE_ENV` | Backend | No | `development` | Render (`production`) |
| `PORT` | Backend | No | `4000` | Render (`10000`) |
| `CORS_ORIGIN` | Backend | No | `http://localhost:5173` | Render (exact Vercel URL, comma-separated for multiples) |
| `PUBLIC_APP_URL` | Backend | No | `http://localhost:5173` | Render (exact Vercel URL) |
| `PUBLIC_API_URL` | Backend | No | `http://localhost:4000` | Render (exact Render URL) |
| `COOKIE_SECURE` | Backend | No | `false` (`true` forced in prod) | Render (`"true"`) |
| `COOKIE_SAME_SITE` | Backend | No | `lax` | Render (`none` for cross-origin Vercel → Render cookies) |
| `HIGH_VALUE_THRESHOLD_PAISE` | Backend | No | `200000` (₹2,000) | Render (`"200000"`) |
| `PREVIEW_TTL_SECONDS` | Backend | No | `300` | Optional |
| `SESSION_TTL_SECONDS` | Backend | No | `604800` | Optional |
| `TOKEN_TTL_SECONDS` | Backend | No | `2592000` | Optional |
| `DELIVERY_FEE_PAISE` / `PLATFORM_FEE_PAISE` / `TAX_BPS` | Backend | No | `0` | Optional |
| `SIM_*_DELAY_MS` | Backend | No | `15000`/`45000`/`90000`/`150000` | Optional |
| `VITE_API_BASE_URL` | Frontend | No | `""` (Vite dev proxy) | **Vercel** (exact Render URL, no trailing slash) |

## 3. Neon Free PostgreSQL Setup

1. Create a project on Neon Free (1 GB storage, 100 CU-hrs/mo, scales to zero after 5 min idle, no 30-day deletion).
2. Copy the pooled PostgreSQL connection string (`DATABASE_URL`, with `sslmode=require`).
3. Locally, `neon env pull` writes `DATABASE_URL` and `DATABASE_URL_UNPOOLED` to `.env.local` (loaded automatically by `src/config.ts`).
4. Run idempotent migrations and dataset seeding:
   ```bash
   pnpm run db:migrate
   pnpm run db:seed
   ```
5. Verify exact counts (`120` restaurants, `3000` dishes) and idempotency by re-running `pnpm run db:seed` — counts remain `120` and `3000`.

## 4. Render Free Backend Deployment

1. Connect `Yogesh-004/Twiggy-genie` in Render using [render.yaml](render.yaml) (Blueprint) or create a Web Service (Node, Free plan, Singapore region).
2. Build command: `pnpm install --frozen-lockfile && pnpm run build:api`
3. Start command: `pnpm run start`
4. Health check path: `/health`
5. Set manually in Render Dashboard (`sync: false` in `render.yaml`):
   - `DATABASE_URL` (Neon pooled URL)
   - `CORS_ORIGIN` (`https://<your-vercel-app>.vercel.app`)
   - `PUBLIC_APP_URL` (`https://<your-vercel-app>.vercel.app`)
   - `PUBLIC_API_URL` (`https://<your-render-service>.onrender.com`)
   - `GOOGLE_GENERATIVE_AI_API_KEY` (optional free Google AI Studio key)
6. After deploy, verify:
   - `GET https://<render-url>/health` → `{ "ok": true, "status": "alive" }`
   - `GET https://<render-url>/ready` → `{ "ok": true, "status": "ready", "db": true, "driver": "pg" }`
   - `POST https://<render-url>/api/eval/token` → `{ "token": "..." }`
   - `POST https://<render-url>/mcp` with `Authorization: Bearer <token>`

> **Free-tier note:** Render Free spins down after 15 minutes of inactivity (~30–60 s cold start).

## 5. Vercel Hobby Frontend Deployment

1. Import `Yogesh-004/Twiggy-genie` on Vercel Hobby (non-commercial personal use).
2. Config is read from [vercel.json](vercel.json):
   - Build command: `pnpm run build:web`
   - Output directory: `web/dist`
   - Framework: `vite`
   - SPA rewrite: `/(.*) -> /index.html`
3. Set in Vercel Project Environment Variables:
   - `VITE_API_BASE_URL` = `https://<your-render-service>.onrender.com`
4. Redeploy after setting `VITE_API_BASE_URL` (Vite inlines it at build time).
5. `vercel.json` also rewrites `/api/*` and `/mcp` to the Render service **before** the SPA catch-all, so graders/tools hitting the Vercel origin reach the backend JSON/MCP endpoints instead of `index.html`. Production values: frontend `https://twiggy-genie-pink-iota.vercel.app`, backend `https://twiggy-genie-96vs.onrender.com`.

## 6. Post-Deployment Verification Checklist

- [ ] `/health` and `/ready` return `200 OK` with `db: true, driver: "pg"`
- [ ] Signup, login, logout, and profile updates work in an incognito browser (cross-origin `SameSite=None; Secure` cookies)
- [ ] Restaurant search, menus, dietary/allergen filters, cart, preview, explicit confirmation, live order tracking (SSE), and cancellation work end to end
- [ ] `POST /api/eval/token` mints fresh isolated tokens accepted directly by `/mcp`
- [ ] Order state persists across a Render service restart
- [ ] Cold-start recovery succeeds cleanly after idle spin-down

## 7. Troubleshooting

- **Local `.env.local` ignored?** Pull latest `src/config.ts` which loads both `.env.local` and `.env` (`override: false`).
- **`ENOTFOUND *.neon.tech`?** Check local DNS / corporate firewall / VPN or confirm the Neon project endpoint hostname in the Neon Console.
- **Cross-origin cookie not saved on Vercel → Render?** Confirm `CORS_ORIGIN` matches the exact Vercel origin (no trailing slash), `COOKIE_SECURE=true`, and `COOKIE_SAME_SITE=none`.
- **LLM falls back to `deterministic-fallback`?** Verify `GOOGLE_GENERATIVE_AI_API_KEY` is set and free-tier quota is available for `MODEL_ID` (`gemini-3.5-flash-lite`). Check `/ready` `llm_mode` and run evals with `--mode=llm` (strict: fails on any silent fallback).
- **First request after idle fails/times out ("Failed to fetch")?** Render Free spins down after ~15 min; the wake takes ~30–60 s and proxy 502s during wake surface in browsers as `Failed to fetch`. The frontend now shows a wake-up message, and `.github/workflows/keep-alive.yml` pings `/health` every 10 min to stay warm. For guaranteed uptime use a paid always-on plan.
