// Synthetic demo data for the two MongoDB collections (Big Data part).
// Deterministic: the same seed number always gives the same documents, so tests and the demo are repeatable.
// Every generated document has seed: true, so it can be removed with deleteMany({ seed: true }).
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

const here = dirname(fileURLToPath(import.meta.url));
const content = JSON.parse(readFileSync(join(here, "../src/data/seed.json"), "utf8"));

export const EVENT_TYPES = ["page_view", "card_open", "lesson_open", "room_join", "search", "course_buy"];
export const PLATFORMS = ["web", "android"];
export const LANGS = ["uz", "ru", "en"];

export const COURSE_IDS = content.courses.map((c) => c.id);
export const LESSONS = content.lessons.map((l) => ({ id: l.id, course_id: l.course_id }));
export const CARD_IDS = content.cards.map((c) => c.id);

/** Small fast PRNG (mulberry32). */
export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function weighted(r, items, weights) {
  const total = weights.reduce((a, b) => a + b, 0);
  let x = r() * total;
  for (let i = 0; i < items.length; i++) { x -= weights[i]; if (x < 0) return items[i]; }
  return items[items.length - 1];
}

const DAY = 86_400_000;

/** `n` app/website events spread over the last `days` days. */
export function makeEvents(n = 12_000, { seed = 7, days = 90, now = Date.now() } = {}) {
  const r = rng(seed);
  const sessions = Math.max(1, Math.round(n / 9)); // about 9 events per visit
  const out = [];
  for (let i = 0; i < n; i++) {
    const session = `s${Math.floor(r() * sessions).toString(36)}`;
    const type = weighted(r, EVENT_TYPES, [40, 22, 16, 9, 11, 2]);
    const platform = weighted(r, PLATFORMS, [45, 55]);
    const lang = weighted(r, LANGS, [55, 30, 15]);
    const ago = Math.floor(days * Math.pow(r(), 1.4) * DAY); // more recent = busier
    const doc = { type, platform, lang, session, ts: new Date(now - ago), seed: true };
    if (type === "card_open") doc.card_id = CARD_IDS[Math.floor(Math.pow(r(), 1.6) * CARD_IDS.length)];
    if (type === "lesson_open") {
      const l = LESSONS[Math.floor(Math.pow(r(), 1.5) * LESSONS.length)];
      doc.lesson_id = l.id; doc.course_id = l.course_id;
      doc.seconds = 30 + Math.floor(r() * 900);
    }
    if (type === "course_buy") doc.course_id = COURSE_IDS[Math.floor(r() * COURSE_IDS.length)];
    if (type === "room_join") doc.room_id = r() < 0.5 ? `course_${COURSE_IDS[Math.floor(r() * COURSE_IDS.length)]}` : "topic_lang";
    if (type === "page_view") doc.path = weighted(r, ["/", "/app/roadmap", "/app/guide", "/app/courses", "/app/universities", "/app/rooms"], [30, 25, 15, 15, 10, 5]);
    out.push(doc);
  }
  return out;
}

const REVIEW_TEXT = {
  5: ["Very clear, I finally understand it.", "Best course on Dream, worth the price.", "The teacher answers quickly.", "Zo'r kurs, rahmat!", "Отличный курс, всё понятно."],
  4: ["Good course, a bit fast in places.", "Useful, I want more exercises.", "Yaxshi, lekin mashqlar kam.", "Хорошо, но хотелось бы больше практики."],
  3: ["OK for the start.", "Some lessons are too short.", "O'rtacha.", "Нормально."],
  2: ["Audio quality could be better.", "Too expensive for 4 lessons."],
  1: ["Not what I expected."],
};

/** `perCourse` reviews for every course. Ratings lean positive, like real course reviews. */
export function makeReviews(perCourse = 90, { seed = 11, days = 120, now = Date.now() } = {}) {
  const r = rng(seed);
  const out = [];
  COURSE_IDS.forEach((course_id, ci) => {
    const bias = [0.3, 0.15, 0, -0.2][ci % 4]; // courses differ a little
    for (let i = 0; i < perCourse; i++) {
      const rating = weighted(r, [5, 4, 3, 2, 1], [45 + bias * 40, 30, 14 - bias * 10, 7 - bias * 10, 4 - bias * 5].map((w) => Math.max(w, 1)));
      const texts = REVIEW_TEXT[rating];
      out.push({
        course_id, rating,
        text: texts[Math.floor(r() * texts.length)],
        lang: weighted(r, LANGS, [55, 30, 15]),
        author: `Student ${1 + Math.floor(r() * 900)}`,
        helpful: Math.floor(Math.pow(r(), 3) * 40),
        ts: new Date(now - Math.floor(r() * days * DAY)),
        seed: true,
      });
    }
  });
  return out;
}
