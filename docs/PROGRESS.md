# Build Progress

**How to use this file:**
- Before starting work: read this file to know what's done
- After finishing work: update the relevant checkboxes and add a one-line note under "Last session"
- Keep notes short — just enough for the next IDE to not duplicate or break work

---

## Last Session
_Update this after every session. Replace previous entry._

```
2026-12-13: review-fix PRs #1-#5. Repo hygiene (no node_modules / runtime DB in git, demo.sqlite
seed), pipeline accuracy (clause-level sentiment, stable de-duplicated insights, Unicode-safe
normalisation, keyword fallback), API hardening (auth on review list, validation, real Demo Center
stages, answerable surveys), dashboard on real data (mock data removed), CI + node:test suite.
Checked end to end in a browser: sign in, dashboard, filters, demo run, survey answer, storefront
review appearing live.
```

---

## SIMULATION PAGES (`simulation/`)

- [x] `reviews-data.js` — ~350 seed reviews from `generate-reviews.js`, 4 products × 4 platforms, timestamps 6mo → now
- [x] `simulation.js` — shared JS: load seed reviews, render them, handle review form submit, POST to API, update live counter
- [x] `amazon.html` — product listings + reviews rendered via simulation.js
- [x] `flipkart.html`
- [x] `jiomart.html`
- [x] `brand.html`

---

## BACKEND (`server/`)

### Setup
- [x] `package.json` with deps: express, sequelize, sqlite3, socket.io, jsonwebtoken, cookie-parser, axios, @xenova/transformers, natural, uuid
- [x] `index.js` — Express app, middleware, route mounting, Socket.io init, SQLite sync, embedding preload
- [x] DB schema created via Sequelize sync (Reviews, GraphNodes, GraphEdges, Insights, Alerts tables)
- [x] `.env.example` committed (no real keys)
- [x] `config/db.js` — SQLite via Sequelize
- [x] `config/auth.config.js` — demo credentials
- [x] Server startup verified — DB syncs, port binds, all 27 modules load ✅

### Auth
- [x] `middleware/authMiddleware.js` — JWT validation, cookie extraction, route protection
- [x] `routes/auth.js` — POST /api/auth/login, POST /api/auth/logout, GET /api/auth/me
- [x] Auth bug fixed: GET /me now uses authMiddleware directly (was bypassed because auth routes skip global middleware)
- [x] Auth flow tested: login ✓, wrong creds 401 ✓, /me with cookie ✓, /me without cookie 401 ✓, logout ✓

### Routes
- [x] `routes/reviews.js` — POST /api/reviews/ingest, GET /api/reviews/:productId (paginated)
- [x] `routes/dashboard.js` — GET /api/dashboard/:productId, GET /api/dashboard/all
- [x] `routes/alerts.js` — GET /api/alerts
- [x] `routes/demo.js` — POST /api/demo/run (SSE streaming)
- [x] `routes/reports.js` — POST /api/reports/generate (wired to pdf.js, generates real report)

### Pipeline
- [x] `pipeline/embeddings.js` — all-MiniLM-L6-v2 via @xenova/transformers, anchor caching, cosine similarity
- [x] `pipeline/normalize.js` — Stage 1: Sarvam AI translation with fallback
- [x] `pipeline/trust.js` — Stage 2: hash dedup, cosine near-dedup (>0.92), spam heuristics
- [x] `pipeline/extract.js` — Stage 3: embedding feature detection (7 features), per-feature sentiment, ambiguity detection
- [x] `pipeline/graph.js` — Stage 4: node creation, edge weight formula, BFS cluster classification
- [x] `pipeline/timeseries.js` — Stage 5: weekly aggregation, trend direction, spike detection
- [x] `pipeline/confidence.js` — Stage 6: confidence formula with ambiguity penalty, coherence bonus, recommendation map
- [x] `pipeline/feedback.js` — Stage 7: Gemini survey generation with fallback
- [x] `pipeline/index.js` — orchestrator: runs all 7 stages, alert creation, Socket.io emit

### Utils
- [x] `utils/socket.js` — Socket.io setup, alert:new emitter
- [x] `utils/pdf.js` — HTML report generator with Puppeteer PDF support + graceful HTML fallback. 5-section consulting-style report.

### Models
- [x] `models/Review.js`
- [x] `models/GraphNode.js`
- [x] `models/GraphEdge.js`
- [x] `models/Insight.js`
- [x] `models/Alert.js`
- [x] `models/index.js`

### Verification
- [x] 27/27 module require() checks pass
- [x] SQLite DB syncs and creates all tables
- [x] Server binds to port successfully
- [x] 17/17 API integration tests pass (auth, protected routes, review ingest)

---

## FRONTEND (`client/`)

### Setup
- [x] Vite + React project initialized
- [x] Tailwind CSS configured
- [x] Dependencies: recharts, d3, framer-motion, socket.io-client, zustand
- [x] `src/api/index.js` — all fetch functions wrapping backend endpoints

### Pages
- [x] `AuthPage.jsx` — login page (working)
- [x] `MainPage.jsx` — single page with component stubs for frontend team

### Dashboard Components
- [x] `HealthScoreCard`
- [x] `ProductLeaderboard`
- [x] `ProductSummaryBanner`
- [x] `FeatureSentimentBars` (with click-to-filter)
- [x] `TrendChart` (Recharts, timeline markers)
- [x] `WhatChangedStrip`
- [x] `GraphNetwork` (D3 force-directed)
- [x] `IssueList` + `ConfidenceMeter`
- [x] `AlertCenter` (Socket.io driven)
- [x] `PlatformToggle`
- [x] `ReviewDrilldown` (paginated, filterable)
- [x] `FlaggedCounter`
- [x] `LiveReviewCounter`
- [x] `PDFExportButton`

### Demo Center Components
- [x] `StageCard` (in DemoCenter.jsx) — individual animated stage card
- [x] `DemoPipeline` — SSE listener, sequential Framer Motion reveal
- [x] Mini health score leaderboard at bottom of Demo Center

### Design
- [x] Global design tokens applied (colors, typography — see UI.md)
- [x] Feature tag color map consistent across all charts
- [x] Framer Motion transitions on panel mount
- [x] D3 graph node hover tooltips

---

## INTEGRATION & QA

- [x] Simulation page → backend ingest → dashboard update end-to-end tested
- [x] Real-time alert fires and appears in React client
- [x] Demo Center SSE stream plays all 8 stages without error
- [x] PDF generates and downloads correctly
- [x] Platform comparison toggle re-renders correctly
- [x] Feature tag filter propagates to all panels
- [x] `what_changed_this_week` shows correct directions
