# Twiggy Genie — Docker Guide

This repository ships a multi-stage production [Dockerfile](Dockerfile) (Node 22 Alpine, non-root `node` user, prod-only dependencies, `/health` check) and a local [compose.yaml](compose.yaml) with PostgreSQL 16 + the API.

> **Note:** Local development without Docker continues to work seamlessly via embedded PGlite (`DATABASE_URL` empty) or Neon (`.env.local` from `neon env pull`). Docker Compose uses local PostgreSQL credentials only — never Neon credentials.

## Prerequisites

- Docker Desktop / Docker Engine running
- Docker Compose v2+ (`docker compose version`)

## 1. Validate Compose Configuration

```bash
docker compose config --quiet
```

## 2. Build and Run with Docker Compose (Local Postgres + API)

```bash
docker compose up --build
```

Services started:
- **PostgreSQL 16** on `localhost:5432` (persistent volume `twiggy_pgdata`)
- **Twiggy Genie API & MCP v2** on `http://localhost:4000` (MCP at `/mcp`)

On startup the API automatically runs idempotent DDL migrations (`CREATE TABLE IF NOT EXISTS`) and idempotent dataset seeding (120 restaurants, 3,000 dishes) from `twiggy_genie_v1/`.

To pass a local Gemini API key without baking it into any image:
```bash
# PowerShell
$env:GOOGLE_GENERATIVE_AI_API_KEY="your-key-from-aistudio"
docker compose up --build
```

## 3. Standalone Docker Build & Run

```bash
docker build -t twiggy-genie-api .
docker run --rm -p 4000:4000 \
  -e NODE_ENV=production \
  -e SESSION_SECRET="replace-with-32-plus-char-random-secret" \
  -e DATABASE_URL="postgresql://user:pass@host/db?sslmode=require" \
  -e CORS_ORIGIN="https://your-frontend.vercel.app" \
  twiggy-genie-api
```

## 4. Verify Health & Database

```bash
curl http://localhost:4000/health
curl http://localhost:4000/ready
```

Check dataset counts inside Compose PostgreSQL:
```bash
docker compose exec db psql -U twiggy -d twiggy -c "SELECT (SELECT count(*) FROM restaurants) AS restaurants, (SELECT count(*) FROM dishes) AS dishes;"
```

Expected: `120` restaurants and `3000` dishes.

## 5. Stop & Clean Up

```bash
docker compose down          # keeps twiggy_pgdata volume
docker compose down -v       # removes local Postgres volume too
```

## Security Notes

- `.dockerignore` excludes `.env`, `.env.*`, `.neon`, `.git`, `.pglite`, `node_modules`, and `dist`.
- Never pass real API keys or DB URLs via Docker `ARG` or commit them into `compose.yaml`.
- The container runs as the non-root `node` user and listens on `0.0.0.0:${PORT}`.
