// Dream: the MongoDB part (Big Data course). Two collections in the "dream" database:
//
//   events   what students do in the app and on the website (page views, lessons opened, rooms joined...).
//            Flexible documents: every event type carries different fields, which is why it lives in MongoDB.
//            Seeded with 12,000 synthetic events (seed: true) the first time the server starts.
//   reviews  students' reviews of courses: rating 1-5, text, language, "helpful" votes.
//            Seeded with 400 synthetic reviews (seed: true).
//
// Connection: env MONGODB_URI (MongoDB Atlas). Without it, the Mongo routes answer 503 and the rest of Dream works.
import { MongoClient } from "mongodb";

export const EVENT_TYPES = ["page_view", "card_open", "lesson_open", "room_join", "course_view", "search", "sign_up"];
export const PLATFORMS = ["web", "android"];
export const SEED_EVENTS = 12000;
export const SEED_REVIEWS = 400;

export const COURSES = ["c_hangul", "c_topik1", "c_dorm", "c_interview"];
const LESSONS = {
  c_hangul: ["l_hangul_1", "l_hangul_2", "l_hangul_3", "l_hangul_4"],
  c_topik1: ["l_topik1_1", "l_topik1_2", "l_topik1_3", "l_topik1_4"],
  c_dorm: ["l_dorm_1", "l_dorm_2", "l_dorm_3", "l_dorm_4"],
  c_interview: ["l_int_1", "l_int_2", "l_int_3", "l_int_4"],
};
const CARDS = ["r_goal", "r_topik", "r_english", "r_list", "r_gks", "r_deadlines", "r_docs", "r_bank", "r_letter",
  "r_admission", "r_visa", "r_insurance", "r_housing", "g_arc", "g_address", "g_nhis", "g_work", "g_work_hours",
  "g_bank", "g_sim", "g_transport", "g_emergency"];
const PAGES = ["/", "/app/roadmap", "/app/guide", "/app/courses", "/app/rooms", "/app/universities", "/app/profile"];
const ROOMS = ["topic_lang", "topic_univ", "topic_docs", "topic_visa", "course_c_hangul", "course_c_topik1"];

// ------------------------------------------------------------------ synthetic data (deterministic)

/** Small seeded random generator (mulberry32): same seed -> same data, so tests and demos are repeatable. */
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
const pick = (r, arr, skew = 1) => arr[Math.min(arr.length - 1, Math.floor(arr.length * Math.pow(r(), skew)))];

/** n synthetic events over the last 90 days. `now` is passed in so tests are stable. */
export function makeEvents(n, seed = 7, now = Date.now()) {
  const r = rng(seed);
  const typeWeights = [["page_view", 0.38], ["card_open", 0.22], ["lesson_open", 0.14], ["course_view", 0.1],
    ["room_join", 0.07], ["search", 0.07], ["sign_up", 0.02]];
  const out = [];
  for (let i = 0; i < n; i++) {
    let x = r(), type = "page_view";
    for (const [t, w] of typeWeights) { if (x < w) { type = t; break; } x -= w; }
    const platform = r() < 0.62 ? "android" : "web";
    const lang = r() < 0.55 ? "uz" : r() < 0.67 ? "ru" : "en";
    const daysAgo = Math.floor(90 * Math.pow(r(), 1.4));
    const ts = new Date(now - daysAgo * 86400000 - Math.floor(r() * 86400000));
    const doc = { type, platform, lang, session: `s${Math.floor(r() * 3000)}`, ts, seed: true };
    if (type === "page_view") doc.path = pick(r, PAGES, 1.3);
    if (type === "card_open") doc.card_id = pick(r, CARDS, 1.6);
    if (type === "course_view") doc.course_id = pick(r, COURSES, 1.5);
    if (type === "lesson_open") {
      doc.course_id = pick(r, COURSES, 1.5);
      doc.lesson_id = pick(r, LESSONS[doc.course_id], 1.8);
      doc.seconds = 30 + Math.floor(r() * 900);
    }
    if (type === "room_join") doc.room_id = pick(r, ROOMS, 1.4);
    if (type === "search") doc.query = pick(r, ["topik", "visa d-2", "gks", "dormitory", "hangul", "arc card", "bank"], 1.7);
    if (type === "sign_up") doc.goal = pick(r, ["bachelor", "master", "language", "exchange"], 1.2);
    out.push(doc);
  }
  return out;
}

const REVIEW_TEXT = {
  en: ["Clear and short lessons.", "Helped me pass TOPIK I.", "Good, but I want more listening practice.",
    "The teacher answered my questions fast.", "Exactly what I needed before the interview.", "A bit too fast for me."],
  ru: ["Понятные и короткие уроки.", "Помогло сдать TOPIK I.", "Хорошо, но хочется больше аудирования.",
    "Преподаватель быстро ответил на вопросы.", "То, что нужно перед собеседованием.", "Немного быстро для меня."],
  uz: ["Darslar tushunarli va qisqa.", "TOPIK I dan oʻtishga yordam berdi.", "Yaxshi, lekin koʻproq tinglash kerak.",
    "Oʻqituvchi savollarimga tez javob berdi.", "Suhbatdan oldin aynan kerak boʻlgan narsa.", "Men uchun biroz tez."],
};

/** n synthetic course reviews over the last 120 days. */
export function makeReviews(n, seed = 11, now = Date.now()) {
  const r = rng(seed);
  const base = { c_hangul: 4.6, c_topik1: 4.3, c_dorm: 4.1, c_interview: 4.4 }; // each course has its own "true" quality
  const out = [];
  for (let i = 0; i < n; i++) {
    const course_id = pick(r, COURSES, 1.3);
    const rating = Math.max(1, Math.min(5, Math.round(base[course_id] + (r() + r() + r() - 1.5) * 1.4)));
    const lang = r() < 0.55 ? "uz" : r() < 0.67 ? "ru" : "en";
    const texts = REVIEW_TEXT[lang];
    out.push({
      course_id, rating, lang,
      text: rating >= 4 ? texts[Math.floor(r() * 5)] : texts[5],
      author: `Student ${100 + Math.floor(r() * 900)}`,
      helpful: Math.floor(Math.pow(r(), 3) * 40),
      ts: new Date(now - Math.floor(r() * 120) * 86400000),
      seed: true,
    });
  }
  return out;
}

// ------------------------------------------------------------------ aggregation pipelines

/** Events dashboard: one pass over the collection with $facet -> several answers at once. */
export function eventsSummaryPipeline(days, now = new Date()) {
  const since = new Date(now.getTime() - days * 86400000);
  return [
    { $match: { ts: { $gte: since } } },
    { $facet: {
      total: [{ $count: "n" }],
      by_type: [{ $group: { _id: "$type", n: { $sum: 1 } } }, { $sort: { n: -1 } }],
      by_platform: [{ $group: { _id: "$platform", n: { $sum: 1 } } }, { $sort: { n: -1 } }],
      per_day: [
        { $group: { _id: { $dateToString: { format: "%Y-%m-%d", date: "$ts", timezone: "Asia/Tashkent" } }, n: { $sum: 1 } } },
        { $sort: { _id: 1 } },
      ],
      top_lessons: [
        { $match: { type: "lesson_open" } },
        { $group: { _id: "$lesson_id", course_id: { $first: "$course_id" }, opens: { $sum: 1 }, avg_seconds: { $avg: "$seconds" } } },
        { $sort: { opens: -1 } }, { $limit: 5 },
      ],
      active_sessions: [{ $group: { _id: "$session" } }, { $count: "n" }],
    } },
  ];
}

/** Reviews per course: average, count and a 1-5 star histogram. */
export function reviewsSummaryPipeline() {
  return [
    { $group: { _id: { course: "$course_id", rating: "$rating" }, n: { $sum: 1 } } },
    { $group: {
      _id: "$_id.course",
      count: { $sum: "$n" },
      stars_total: { $sum: { $multiply: ["$_id.rating", "$n"] } },
      histogram: { $push: { rating: "$_id.rating", n: "$n" } },
    } },
    { $project: { _id: 0, course_id: "$_id", count: 1, avg_rating: { $round: [{ $divide: ["$stars_total", "$count"] }, 2] }, histogram: 1 } },
    { $sort: { avg_rating: -1 } },
  ];
}

// ------------------------------------------------------------------ input checks (used by the routes)

export function cleanEvent(body) {
  if (!body || typeof body !== "object") return null;
  if (!EVENT_TYPES.includes(body.type)) return null;
  const s = (v, max = 64) => (typeof v === "string" && /^[\w\-/.]{1,64}$/.test(v) ? v.slice(0, max) : undefined);
  const doc = {
    type: body.type,
    platform: PLATFORMS.includes(body.platform) ? body.platform : "web",
    lang: ["uz", "en", "ru"].includes(body.lang) ? body.lang : "en",
    session: s(body.session) || "anon",
    ts: new Date(),
  };
  for (const k of ["path", "card_id", "course_id", "lesson_id", "room_id"]) if (s(body[k])) doc[k] = s(body[k]);
  return doc;
}

export function cleanReview(body) {
  const rating = Number(body?.rating);
  const text = typeof body?.text === "string" ? body.text.trim() : "";
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) return null;
  if (text.length < 3 || text.length > 500) return null;
  return { rating, text, lang: ["uz", "en", "ru"].includes(body.lang) ? body.lang : "en" };
}

// ------------------------------------------------------------------ connection + seeding

let client = null, db = null, ready = null;

/** The "dream" database, connected and seeded on first use. Returns null when MONGODB_URI is not set. */
export function getDb() {
  const uri = process.env.MONGODB_URI;
  if (!uri) return Promise.resolve(null);
  if (!ready) {
    ready = (async () => {
      client = new MongoClient(uri, { serverSelectionTimeoutMS: 8000, appName: "dream-web" });
      await client.connect();
      db = client.db(process.env.MONGODB_DB || "dream");
      await Promise.all([
        db.collection("events").createIndex({ ts: -1 }),
        db.collection("events").createIndex({ type: 1, ts: -1 }),
        db.collection("reviews").createIndex({ course_id: 1, ts: -1 }),
      ]);
      await seed(db);
      return db;
    })().catch((e) => { ready = null; throw e; });
  }
  return ready;
}

async function seed(d) {
  const events = d.collection("events"), reviews = d.collection("reviews");
  const haveE = await events.countDocuments({ seed: true });
  if (haveE < SEED_EVENTS) {
    const docs = makeEvents(SEED_EVENTS).slice(haveE);
    for (let i = 0; i < docs.length; i += 2000) await events.insertMany(docs.slice(i, i + 2000), { ordered: false });
    console.log(`MongoDB: seeded ${docs.length} events`);
  }
  const haveR = await reviews.countDocuments({ seed: true });
  if (haveR < SEED_REVIEWS) {
    await reviews.insertMany(makeReviews(SEED_REVIEWS).slice(haveR), { ordered: false });
    console.log(`MongoDB: seeded ${SEED_REVIEWS - haveR} reviews`);
  }
}

export async function mongoHealth() {
  if (!process.env.MONGODB_URI) return { configured: false };
  const t0 = Date.now();
  try {
    const d = await getDb();
    const [events, reviews] = await Promise.all([d.collection("events").estimatedDocumentCount(), d.collection("reviews").estimatedDocumentCount()]);
    return { configured: true, reachable: true, ms: Date.now() - t0, events, reviews };
  } catch (e) {
    return { configured: true, reachable: false, error: e.name };
  }
}
