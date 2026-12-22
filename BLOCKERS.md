# BLOCKERS

Consolidated external blockers requiring user action (never paste secrets into chat, source files, or GitHub):

| Group | ID | Status | Exact Action Required | Work Completed Independently |
|---|---|---|---|---|
| **A. Original Challenge PDF / Contract** | BLK-01 | `[!]` Optional / Verify | Share the original Round 2 brief PDF/rubric only if any hidden endpoint path, field name, or rubric requirement differs from `twiggy_genie_v1/README.md`, `intents.json`, and the prompt specs. | All verifiable dataset & prompt requirements mapped and passing in `REQUIREMENT_TRACEABILITY.md`. |
| **B. Gemini API Key (Free Tier)** | BLK-02 | `[!]` Blocked | Obtain a free API key from Google AI Studio (`https://aistudio.google.com/`), set `GOOGLE_GENERATIVE_AI_API_KEY` locally in `.env` (gitignored) and/or in Render secrets (`MODEL_ID=gemini-3.5-flash-lite`). Do NOT enable paid billing. | Full `@ai-sdk/google` integration ready; deterministic-fallback 40/40 Pass³ verified honestly and kept separate from LLM results. |
| **C. GitHub Access** | BLK-03 | `[x]` Done | Confirm repository visibility is **Public** on `https://github.com/Yogesh-004/Twiggy-genie` for Round 2 submission. | `main` branch pushed cleanly with zero secrets in history. |
| **D. Neon Credentials** | BLK-04 | `[!]` Blocked | Create a free Neon PostgreSQL project (1 GB storage, 100 CU-hrs/mo, never auto-deletes after 30 days unlike Render Postgres). Put `DATABASE_URL` directly into Render secrets and local `.env` to run `pnpm run db:migrate && pnpm run db:seed`. | Dual driver (`pg` + PGlite) and idempotent DDL/seed verified locally. |
| **E. Render Access** | BLK-05 | `[!]` Blocked | Create a Free Web Service from `Yogesh-004/Twiggy-genie` using `render.yaml` (512 MB RAM, spins down after 15 min idle, ~30–60 s cold start). Set `DATABASE_URL`, `CORS_ORIGIN`, `PUBLIC_APP_URL`, `PUBLIC_API_URL`, optional `GOOGLE_GENERATIVE_AI_API_KEY` in Render dashboard (`SESSION_SECRET` auto-generated). | `render.yaml`, `/health`, `/ready`, `/mcp`, startup idempotent migrate+seed ready. |
| **F. Vercel Access** | BLK-06 | `[!]` Blocked | Import `Yogesh-004/Twiggy-genie` on Vercel Hobby (non-commercial, uses `vercel.json`). Set `VITE_API_BASE_URL` to your live Render URL and deploy. | `vercel.json` and production `web/dist` build verified cleanly (257.43 kB / 78.97 kB gzip). |
