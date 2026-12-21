# BLOCKERS

| ID | Blocker | Impact | Action Required from User | Work Continuing Independently |
|---|---|---|---|---|
| BLK-01 | Original Round 2 problem statement PDF / scoring rubric & submitted build plan are not present in workspace | Cannot line-by-line verify any extra hidden endpoints or exact field renames beyond `twiggy_genie_v1/README.md`, `intents.json`, and the execution prompt | Provide the original Round 2 brief PDF/text if it differs from the prompt specs | Implementing all requirements from `twiggy_genie_v1/` + prompt verbatim |
| BLK-02 | No free-tier LLM API key (`GOOGLE_GENERATIVE_AI_API_KEY`) set in environment | Live Gemini LLM agent turns and live LLM eval pass³ runs cannot execute yet | Supply a free Google AI Studio key in `.env` (or `GOOGLE_GENERATIVE_AI_API_KEY`) when ready | Building full AI SDK + MCP integration plus deterministic fallback so app & 40-intent eval harness work end-to-end right now |
| BLK-03 | No GitHub (`gh`), Vercel, Render, or Neon credentials/tokens present | Cannot push to public GitHub repo or deploy live URLs automatically | Connect/create free GitHub repo, Neon DB, Render Web Service, and Vercel Hobby project and provide env/deploy access | Building complete CI workflow, `render.yaml`, `vercel.json`, `.env.example`, production migrations, and verifying locally |
