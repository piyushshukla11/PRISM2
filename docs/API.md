# API Contracts

Base URL: `http://localhost:5000/api`

**Auth:** `POST /auth/login` (`{ employee_id, password }`) sets an httpOnly `token` cookie (8 h).
`/auth/register`, `/auth/logout` and `/auth/me` complete the set. Every route below needs that cookie
except `POST /reviews/ingest`, `/survey/*` and `GET /health`; without it they return `401`.
Errors are JSON: `{ "error": "message" }` (`400` invalid input, `404` unknown route).

---

## POST /reviews/ingest

Called by simulation pages when a user submits a review.

**Request body:** Review JSON schema (see DATA.md). Validated: `product_id` (`[A-Za-z0-9_-]`, ≤64),
`platform` ∈ `amazon | flipkart | jiomart | brand`, `rating` integer 1–5, `user_id`, and
`review_text` or `transcript` (≤5000 chars). Optional `email` receives the follow-up survey.

**Response (201):**
```json
{
  "review_id": "uuid",
  "status": "queued",
  "pipeline_triggered": true
}
```

Triggers the full 7-stage pipeline asynchronously. Returns immediately after queueing.

---

## GET /dashboard/:productId

Called by React frontend to populate all dashboard panels.

**Query params:**
- `platform` (optional) — filter to one platform
- `week_range` (optional, default 24) — weeks of history to return

**Response:**
```json
{
  "product_id": "string",
  "health_score": 0–100,
  "review_count": 320,
  "flagged_count": 14,
  "feature_sentiment": {
    "battery_life": { "positive": 0.58, "negative": 0.42, "count": 87 },
    "packaging":    { "positive": 0.31, "negative": 0.69, "count": 64 }
  },
  "product_summary": "Moderately Positive (64% positive, 320 reviews)...",
  "issues": [
    {
      "issue_id": "uuid",
      "feature": "packaging",
      "type": "batch | systemic | isolated",
      "severity": "high | medium | low",
      "confidence": 0.0–1.0,
      "confidence_level": "green | yellow | red",
      "affected_pct": 0.42,
      "recommendation": "Investigate packaging process for recent batches"
    }
  ],
  "weekly_trends": [
    { "week": "2024-W10", "battery_life": 0.6, "packaging": 0.3 }
  ],
  "what_changed_this_week": {
    "battery_life": "up",
    "packaging": "down"
  },
  "graph_data": {
    "nodes": [{ "id": "uuid", "feature": "string", "sentiment": "pos|neg", "week": "string" }],
    "edges": [{ "source": "uuid", "target": "uuid", "weight": 0.0–1.0 }]
  },
  "platform_comparison": {
    "amazon":   { "health_score": 72, "feature_sentiment": {} },
    "flipkart": { "health_score": 61, "feature_sentiment": {} }
  }
}
```

---

## GET /dashboard/all

Returns health score leaderboard for all 4 products.

**Response:**
```json
[
  { "product_id": "string", "name": "string", "health_score": 84 },
  { "product_id": "string", "name": "string", "health_score": 61 }
]
```

---

## GET /alerts

Returns active alerts where feature negative sentiment exceeded threshold.

**Response:**
```json
[
  {
    "alert_id": "uuid",
    "product_id": "string",
    "feature": "string",
    "triggered_at": "ISO 8601",
    "severity": "high | medium | low",
    "message": "string"
  }
]
```

Also pushed in real-time via Socket.io event `"alert:new"`.

---

## POST /demo/run

Called by Demo Center. Streams pipeline stages for a given review.

**Request body:**
```json
{ "review": { /* Review JSON schema */ } }
```

The review is validated like `/reviews/ingest` but **not stored**: each stage runs against the live
data and reports what it would do. Stage 7 stores a follow-up survey so it can be answered from
`survey_url`; the answer is pushed as Socket.io `survey:summary` (matched by `survey_id`).

**Response:** Server-Sent Events. Each stage sends `status: "running"`, then its result:

```
event: stage
data: { "stage": 1, "name": "Normalization", "status": "done", "result": { "normalized_text": "...", "detected_language": "en" } }

event: stage
data: { "stage": 2, "name": "Trust Filter", "status": "done", "result": { "pass": true, "reason": null } }

event: stage
data: { "stage": 3, "name": "Feature Extraction", "status": "done", "method": "...", "features": { "battery_life": { "sentiment": "negative", "similarity_score": 0.58, "evidence": "battery dies in 3 hours", ... } } }

event: stage
data: { "stage": 4, "name": "Graph Integration", "status": "done", "result": { "edges_created": 26, "nodes_compared": 77, "cluster_type": "systemic", "preview": true } }

event: stage
data: { "stage": 5, "name": "Time-Series Analysis", "status": "done", "result": { "weeks_analyzed": 21, "spikes_detected": 3, "spikes": [...] } }

event: stage
data: { "stage": 6, "name": "Confidence Scoring", "status": "done", "result": { "health_score": 56, "health_before": 58, "insights_updated": 7, "top_issues": [...] } }

event: stage
data: { "stage": 7, "name": "Adaptive Feedback", "status": "done", "delivery": "link | email", "survey_id": "uuid", "survey_url": "/api/survey/uuid", "questions": [...], "question_source": "gemini | fallback" }

event: done
data: { "insight_delta": { "health_score": 56, "health_before": 58 } }
```

A review rejected by the trust filter ends with `event: done` and `{ "filtered": true, "reason": "..." }`.

---

## POST /reports/generate

Triggers PDF generation for a product.

**Request body:**
```json
{ "product_id": "string", "platform": "all | amazon | ..." }
```

**Response:**
```json
{ "report_url": "/reports/uuid.html", "status": "completed" }
```

The report is written as HTML (prints cleanly to PDF from the browser). When `puppeteer` is installed
it is rendered to `/reports/uuid.pdf` instead. Files are written to `REPORTS_DIR` (temp dir on Vercel).

---

## GET /reviews/:productId

Returns paginated reviews with pipeline output for the dashboard drill-down (auth required;
customer ids and embeddings are not returned).

**Query params:** `page`, `limit` (≤100), `feature`, `sentiment` (with `feature`), `platform`.
Feature/sentiment filters are applied before paginating.

**Response:**
```json
{
  "reviews": [ { "id": "uuid", "platform": "amazon", "rating": 2, "review_text": "...", "status": "processed", "features": { ... } } ],
  "total": 26,
  "page": 1,
  "limit": 12
}
```
