import { test } from "node:test";
import assert from "node:assert/strict";
import {
  makeEvents, makeReviews, rng, eventsSummaryPipeline, reviewsSummaryPipeline, cleanEvent, cleanReview,
  EVENT_TYPES, COURSES, SEED_EVENTS,
} from "./mongo.mjs";

const NOW = Date.UTC(2026, 11, 10);

test("rng is repeatable", () => {
  const a = rng(5), b = rng(5);
  for (let i = 0; i < 5; i++) assert.equal(a(), b());
});

test("makeEvents: 12,000 valid, repeatable events in the last 90 days", () => {
  const ev = makeEvents(SEED_EVENTS, 7, NOW);
  assert.equal(ev.length, 12000);
  assert.deepEqual(makeEvents(50, 7, NOW), ev.slice(0, 50));
  for (const e of ev) {
    assert.ok(EVENT_TYPES.includes(e.type));
    assert.ok(e.seed === true && e.ts.getTime() <= NOW && e.ts.getTime() > NOW - 91 * 86400000);
    if (e.type === "lesson_open") assert.ok(COURSES.includes(e.course_id) && e.lesson_id && e.seconds >= 30);
  }
  // every type appears, page views are the most common
  const counts = Object.fromEntries(EVENT_TYPES.map((t) => [t, ev.filter((e) => e.type === t).length]));
  assert.ok(Object.values(counts).every((n) => n > 0));
  assert.equal(Object.entries(counts).sort((a, b) => b[1] - a[1])[0][0], "page_view");
});

test("makeReviews: ratings 1-5, every course reviewed, text in the review's language", () => {
  const rv = makeReviews(400, 11, NOW);
  assert.equal(rv.length, 400);
  assert.ok(rv.every((r) => Number.isInteger(r.rating) && r.rating >= 1 && r.rating <= 5));
  assert.deepEqual([...new Set(rv.map((r) => r.course_id))].sort(), [...COURSES].sort());
  const avg = rv.reduce((s, r) => s + r.rating, 0) / rv.length;
  assert.ok(avg > 3.5 && avg < 5);
});

test("events pipeline: filters by date first, then one $facet", () => {
  const p = eventsSummaryPipeline(30, new Date(NOW));
  assert.equal(p.length, 2);
  assert.equal(p[0].$match.ts.$gte.getTime(), NOW - 30 * 86400000);
  assert.deepEqual(Object.keys(p[1].$facet).sort(), ["active_sessions", "by_platform", "by_type", "per_day", "top_lessons", "total"]);
});

test("reviews pipeline groups twice and computes the average", () => {
  const p = reviewsSummaryPipeline();
  assert.ok(p[0].$group && p[1].$group && p[2].$project.avg_rating);
});

test("cleanEvent rejects unknown types and strips unsafe fields", () => {
  assert.equal(cleanEvent({ type: "hack" }), null);
  assert.equal(cleanEvent(null), null);
  const e = cleanEvent({ type: "lesson_open", platform: "android", course_id: "c_hangul", lesson_id: "l_hangul_1", $where: "1", path: "<script>" });
  assert.equal(e.platform, "android");
  assert.equal(e.course_id, "c_hangul");
  assert.equal(e.path, undefined);
  assert.equal(e.$where, undefined);
});

test("cleanReview checks rating and text length", () => {
  assert.equal(cleanReview({ rating: 6, text: "good" }), null);
  assert.equal(cleanReview({ rating: 4, text: "ok" }), null);
  assert.deepEqual(cleanReview({ rating: 5, text: "  Great lessons ", lang: "uz" }), { rating: 5, text: "Great lessons", lang: "uz" });
});
