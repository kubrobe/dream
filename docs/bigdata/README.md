# Dream: Big Data part

Everything here runs on the live Supabase database (PostgreSQL 17, free "Nano" plan) and on MongoDB Atlas.
Measured on 11 December 2026.

## What was added

| Part | Where | What |
|---|---|---|
| Big table | `search_log` (PostgreSQL) | 500,000 synthetic searches + every real search from the website (`source` = `seed` / `web` / `android`) |
| Seed | `supabase/bigdata_seed.sql` | 60 terms with a Zipf-like curve, 55% Uzbek / 30% Russian / 15% English, 180 days, evening peak, 8% zero results |
| Index experiment | `supabase/index_experiment.sql` | `EXPLAIN (ANALYZE, BUFFERS)` before and after 3 indexes |
| Transaction | `enroll_course()` + trigger `write_payouts` | a purchase = enrollment + 2 ledger rows (teacher 85%, platform 15%), all or nothing |
| Analytics | `supabase/queries.sql` | 20 queries: GROUP BY, JOINs, CTEs, window functions (LAG, ROW_NUMBER, moving average), percentiles |
| Insights | `search_insights()` → `GET /api/insights/search` | one scan with GROUPING SETS: top terms, zero-result terms, by language / section / day |
| MongoDB | `events` (12,000 docs), `reviews` (400 docs) | flexible activity events and course reviews, `$facet` / `$group` pipelines |

## Index experiment (500,000 rows, 98 MB table)

| Query | Before (no index) | After | Faster | Plan after |
|---|---|---|---|---|
| A. `count(*)` where `lower(query) = 'topik'` in the last 30 days | **246.9 ms**, parallel seq scan, 4,943 pages read | **39.8 ms** | **6.2×** | Bitmap Index Scan on `(lower(query), created_at)` |
| B. searches per day in Roadmap, last 7 days | **95.6 ms**, parallel seq scan, 4,946 pages | **29.2 ms** | **3.3×** | Index **Only** Scan on `(section, created_at)`, 48 pages, 0 heap fetches |

- Query A answers 19,583 matching rows; before the index Postgres threw away 480,416 rows to find them.
- Query B reads **100× fewer pages** (48 instead of 4,946): every column it needs is inside the index.
- The "after" runs include reading the new indexes from disk for the first time, so repeated runs are faster still.

Cost of the indexes on disk (table: 98 MB):

| Index | Size |
|---|---|
| `search_log_pkey` | 11 MB |
| `search_log_query_time_idx` `(lower(query), created_at)` | 18 MB |
| `search_log_section_time_idx` `(section, created_at)` | 13 MB |
| `search_log_time_idx` `(created_at)` | 7.3 MB |

Why these columns, in this order: the equality filter comes first (`lower(query) =`, `section =`), the range
(`created_at >=`) second, so the index jumps straight to one term and reads one continuous slice of time.
`lower(query)` is an expression index because people type "TOPIK", "Topik" and "topik".

## Transaction test (run in SQL Editor inside BEGIN ... ROLLBACK, nothing kept)

| Step | Result |
|---|---|
| `enroll_course('c_interview')` | price 399,000 UZS → platform 59,850, teacher 339,150, `already_enrolled: false` |
| same call again | `already_enrolled: true`, no second payment |
| payout rows for that purchase | exactly 2: platform 59,850 + teacher 339,150 = 399,000 |

If any step fails (course missing, split not adding up), Postgres rolls back the whole purchase.

## Insights speed

`search_insights(30)` aggregates ~126,000 rows. First version: 5 separate GROUP BYs, **2.6 s**, too close to
Supabase's 3 s limit for public requests. Second version: one scan with `GROUPING SETS`, **1.3 s** (7 days: 0.7 s).

Top terms in the last 30 days: topik (19,583), visa d-2 (7,251), gks scholarship (5,535).

## MongoDB

Database `dream` on MongoDB Atlas. The server seeds it on first start (`web/server/mongo.mjs`):

- `events`: 12,000 documents. Types: page_view, card_open, lesson_open, course_view, room_join, search, sign_up.
  Each type has its own fields (a lesson_open has `lesson_id` and `seconds`, a room_join has `room_id`), which is
  why events live in a document database. Indexes: `{ts: -1}`, `{type: 1, ts: -1}`.
- `reviews`: 400 documents, rating 1–5, text in uz/ru/en, helpful votes. Index `{course_id: 1, ts: -1}`.

Pipelines: `GET /api/events/summary` (one `$match` + `$facet`: totals, by type, by platform, per day,
top 5 lessons, active sessions) and `GET /api/reviews/summary` (two `$group` stages: average and 1–5 histogram).

All synthetic data has `seed: true` / `source = 'seed'` and can be removed without touching real data.
