// Search helpers for GET /api/search. Pure functions, so they are easy to test (search.test.mjs).

export const SECTIONS = ["roadmap", "guide", "courses", "universities", "rooms"];
export const LANGS = ["uz", "en", "ru"];

/** Keep letters (any alphabet), digits, spaces and - ' . ; trim; max 60 chars. Returns "" if nothing is left. */
export function cleanQuery(raw) {
  if (typeof raw !== "string") return "";
  return raw.normalize("NFC").replace(/[^\p{L}\p{N}\s\-'.]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 60);
}

export function cleanLang(raw) {
  return LANGS.includes(raw) ? raw : "en";
}

/** The section to log: the one the user asked for, else the one with most hits, else "roadmap". */
export function pickSection(asked, counts) {
  if (SECTIONS.includes(asked)) return asked;
  let best = "roadmap", max = 0;
  for (const s of SECTIONS) if ((counts[s] || 0) > max) { max = counts[s]; best = s; }
  return best;
}

/** PostgREST "or" filter: the query in any of the given columns, case-insensitive. Query must be cleaned first. */
export function ilikeAny(columns, q) {
  const v = `*${q.replace(/[*,()]/g, " ")}*`;
  return `or=(${columns.map((c) => `${c}.ilike.${encodeURIComponent(v)}`).join(",")})`;
}
