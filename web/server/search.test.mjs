import { test } from "node:test";
import assert from "node:assert/strict";
import { cleanQuery, cleanLang, pickSection, ilikeAny } from "./search.mjs";

test("cleanQuery keeps letters of any alphabet and drops symbols", () => {
  assert.equal(cleanQuery("  TOPIK   ii "), "TOPIK ii");
  assert.equal(cleanQuery("виза D-2"), "виза D-2");
  assert.equal(cleanQuery("한국어"), "한국어");
  assert.equal(cleanQuery("o'qish"), "o'qish");
  assert.equal(cleanQuery("a,b(c)*d;--"), "a b c d --");
  assert.equal(cleanQuery(42), "");
  assert.equal(cleanQuery("x".repeat(100)).length, 60);
});

test("cleanLang falls back to English", () => {
  assert.equal(cleanLang("uz"), "uz");
  assert.equal(cleanLang("de"), "en");
  assert.equal(cleanLang(undefined), "en");
});

test("pickSection: asked section wins, else most hits, else roadmap", () => {
  assert.equal(pickSection("guide", { courses: 5 }), "guide");
  assert.equal(pickSection(undefined, { courses: 5, guide: 2 }), "courses");
  assert.equal(pickSection("hack", {}), "roadmap");
});

test("ilikeAny builds a PostgREST or-filter and cannot break out of it", () => {
  assert.equal(ilikeAny(["title", "title_en"], "topik"), "or=(title.ilike.*topik*,title_en.ilike.*topik*)");
  const f = ilikeAny(["name"], "a,b)c");
  assert.ok(!decodeURIComponent(f.slice(4, -1)).slice(10).includes(","));
});
