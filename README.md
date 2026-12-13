# PRISM — Customer Review Intelligence Platform

AI-powered review analytics. PRISM ingests noisy, multilingual e-commerce reviews from simulated storefronts (Amazon, Flipkart, JioMart, brand store). It runs each review through a seven-stage pipeline:

1. Normalize
2. Trust filter
3. Feature and sentiment extraction
4. Review graph
5. Weekly trends
6. Confidence-ranked issues
7. Adaptive follow-up survey

A React dashboard shows the results: health scores, per-feature sentiment, trends, a semantic review graph, ranked issues with recommendations, live alerts, a PDF report and a step-by-step Demo Center.

The login page is the first thing rendered on app load.

---

## Quick start

Needs Node 20+.

```bash
# Backend (http://localhost:5000)
cd server && npm ci && npm run dev

# Frontend (http://localhost:5173, proxies /api, /socket.io, /reports and /simulation to :5000)
cd client && npm ci && npm run dev
```

Open http://localhost:5173 and sign in with the demo account:

| Field | Value |
|-------|-------|
| Employee ID | `npd570` |
| Password | `notre570` |

You can also register an account from the sign-in page.

**Storefronts:** http://localhost:5173/simulation/amazon.html (also `flipkart`, `jiomart`, `brand`). Reviews you submit there go through the pipeline and appear on the open dashboard live.

### Data

The working database (`server/data/prism.sqlite`, gitignored) is created on first start as a copy of `server/data/demo.sqlite`. That file holds the seed reviews from `simulation/reviews-data.js`, already processed by the pipeline. To regenerate either:

```bash
node simulation/generate-reviews.js   # new seed reviews (deterministic; SEED_ANCHOR=YYYY-MM-DD)
cd server && npm run build:demo-db     # run them through the pipeline into demo.sqlite
```

Delete `server/data/prism.sqlite` to reset to the demo data. Set `SEED_DEMO_DB=false` to start empty.

### Configuration (`server/.env`, all optional)

See [`server/.env.example`](server/.env.example).

| Variable | Purpose |
|----------|---------|
| `JWT_SECRET` | Session signing key. **Set it outside local development.** |
| `SARVAM_API_KEY` | Translation of non-English reviews (Stage 1). Without it, text is cleaned locally. |
| `GEMINI_API_KEY` | Follow-up survey questions and answer summaries (Stage 7). Without it, keyword templates are used. Can also be set at runtime from the Demo Center. |
| `SMTP_USER`, `SMTP_PASS`, `SURVEY_BASE_URL` | Email the follow-up survey (Gmail App Password). Without them, surveys are answered through a link. |
| `CORS_ORIGINS` | Comma-separated allowed browser origins (default: any, for development). |
| `SQLITE_PATH`, `SEED_DEMO_DB`, `DATABASE_URL` | Database location, demo seeding, or Postgres instead of SQLite. |
| `EMBEDDINGS_DISABLED=true` | Skip the MiniLM model and use keyword-only feature detection. |

The sentence-embedding model (all-MiniLM-L6-v2, ~25 MB) downloads on first start. If it can't load, the pipeline falls back to keyword detection.

## Tests

```bash
cd server && npm test     # pipeline + API tests: in-memory DB, no network
cd client && npm run build
```

CI (`.github/workflows/ci.yml`) runs both on every push and pull request.

## Deploying to Vercel

`vercel.json` builds the client as static files and runs `server/index.js` as a serverless function. Limits of that setup:
- The SQLite database lives in the function's temp dir. It is re-seeded from the demo data on each cold start, so new reviews don't persist. Set `DATABASE_URL` to a Postgres database to keep them.
- Socket.io (live alerts and live updates) needs a long-running server. It does not work on Vercel serverless functions.
- The embedding model downloads into the temp dir on cold start. Set `EMBEDDINGS_DISABLED=true` for faster, keyword-only cold starts.

For the full experience, run the server on a host with a persistent process (Render, Railway, Fly, a VM).

---

## Docs

| File | Read when building... |
|------|-----------------------|
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | System overview, layers, data flow |
| [docs/AUTH.md](docs/AUTH.md) | Authentication — login page, JWT flow, credentials |
| [docs/STACK.md](docs/STACK.md) | Tech stack, folder structure, environment |
| [docs/DATA.md](docs/DATA.md) | Review schema, seed data, simulation pages |
| [docs/API.md](docs/API.md) | All backend endpoints + request/response contracts |
| [docs/PIPELINE.md](docs/PIPELINE.md) | Backend processing stages 1–7 |
| [docs/INSIGHTS.md](docs/INSIGHTS.md) | Insight types, health score, alerts, recommendations, PDF |
| [docs/UI.md](docs/UI.md) | React frontend, dashboard panels, Demo Center, animations |
| [docs/PROGRESS.md](docs/PROGRESS.md) | Build checklist |
