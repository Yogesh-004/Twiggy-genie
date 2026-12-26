# Twiggy Genie — Bonus Feature Roadmap (+30 pts Budget)

Honest status and effort-vs-score roadmap for the official Round 2 Bonus category (**Voice**, **Hinglish**, **Time-of-day / Weather**, **Group Orders**).

---

## Already Implemented & Verified

| Bonus Feature | Status | Evidence | Production Status |
|---|---|---|---|
| **Voice ordering (speech in & out)** | **COMPLETE** | `SpeechRecognition` (`en-IN` mic input) + `speechSynthesis` read-aloud toggle in `web/src/App.tsx` and `web/src/components/ChatView.tsx` | **LIVE** on Vercel (`e0a3dbd`) |
| **Hinglish understanding** | **COMPLETE** | Deterministic Hinglish parser (`moongfali`, `bina`, `tikha`, `kam mirch`, `ek aur`, `do kar do`, `wahi wala`, `phir se wahi`) in `src/agent/runTurn.ts` + LLM bilingual instruction; tested in `tests/idempotency.test.ts` | **LIVE** on Render (`e0a3dbd`) |
| **Time-of-day suggestions (`Asia/Kolkata`)** | **COMPLETE** | Shared `src/clock.ts` (`getIstMealPeriod`, `getMsUntilNextMealBoundary`), dynamic landing hero headline (`breakfast` / `lunch` / `snacks` / `dinner` / `late-night food`, commit `9828b15`) + IST clarifying greetings in `src/agent/runTurn.ts`; tested in `tests/time-of-day.test.ts` | **LIVE** on Vercel (`9828b15`) |

---

## Remaining Bonus Opportunities (Not Built — Optional)

### 1. Weather-Aware Suggestions (Small, ~2–3 hrs, ₹0)
- **Why:** Fast, safe, zero-DB-migration demo delight that complements time-of-day suggestions.
- **How (free tier, ₹0):**
  - Use **Open-Meteo** (no API key required, free non-commercial) server-side cached per city (`Bengaluru`, `Mumbai`, `Delhi`, `Hyderabad`, `Chennai`, `Pune`) for 30 minutes using real dataset city centroid lat/lng.
  - Fallback gracefully to time-of-day suggestions if Open-Meteo is unreachable (never block ordering or fail tests).
  - Map condition deterministically:
    - Rainy / cool (< 22°C) → suggest hot soups, chai/snacks, or spicy curries (`minSpice: 3`).
    - Hot (> 32°C) → suggest light meals, cold desserts, salads (`maxSpice: 2`).
- **Safety guarantee:** Suggestions still pass through `CatalogService.searchRestaurants` with the user's full diet & allergen rules — zero unsafe items ever surfaced.

### 2. Group Orders via Shared Link (Medium, ~1–2 days, ₹0)
- **Why:** Highest "wow" factor for a walkthrough/demo if extra time remains *after* all P0/P1 items pass.
- **Minimal safe schema:**
  - `group_orders` table (`id`, `host_user_id`, `restaurant_id`, `share_token_hash`, `status`, `expires_at`, `created_at`).
  - `group_order_items` table (`id`, `group_order_id`, `participant_name`, `dish_id`, `quantity`, `unit_price_paise`).
- **Key safety rules (never relax!):**
  - Share link uses opaque random token stored as SHA-256 hash (`expiring` in 2 hrs).
  - All participants add items strictly from the **host's chosen single restaurant**.
  - Participants cannot place, cancel, or read host's profile/history/tokens.
  - Only the **authenticated host** can call `preview_order` and explicitly confirm (`> ₹2,000` 2-step confirmation applies automatically!).
  - Host's allergens are checked clearly with a warning banner before host merges into their cart (never auto-merged silently).

---

## Recommendation

Do **not** start Group Orders or Weather until **P0-1, P0-2, P0-3** and **P1-1..P1-4** are complete and verified live. You already have **3 of the 5 bonus areas working** (Voice in/out, Hinglish, and IST Time-of-day) — protecting the mandatory 100-point rubric and deploying the uncommitted **G1/G3/M4** upgrades yields far higher score certainty than adding new unverified surface area.
