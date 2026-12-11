import { AuthClient } from "@supabase/auth-js";
import { PostgrestClient } from "@supabase/postgrest-js";

// The same Supabase project as the Android app, so the website and the app share accounts and data.
// The publishable (anon) key is made to be public: Row Level Security in supabase/schema.sql
// decides what each user may read and write. Never put the secret / service_role key here.
const SUPABASE_URL: string = import.meta.env.VITE_SUPABASE_URL || "https://fryulyyrppyimbshsnvf.supabase.co";
const SUPABASE_KEY: string = import.meta.env.VITE_SUPABASE_ANON_KEY || "sb_publishable_W5GebSnGN1vd2umX-qKGkw_qSNNFSIi";

// Only the two parts of Supabase the site uses (accounts and the database), not the whole SDK
// (storage, realtime and edge functions would add ~200 kB the site never runs).
const auth = new AuthClient({
  url: `${SUPABASE_URL}/auth/v1`,
  headers: { apikey: SUPABASE_KEY, Authorization: `Bearer ${SUPABASE_KEY}` },
  storageKey: "dream.auth",
  persistSession: true,
  autoRefreshToken: true,
  detectSessionInUrl: true,
});

// Every database request carries the signed-in student's token, so Row Level Security knows who asks.
const rest = new PostgrestClient(`${SUPABASE_URL}/rest/v1`, {
  headers: { apikey: SUPABASE_KEY },
  fetch: async (input, init) => {
    const { data } = await auth.getSession();
    const headers = new Headers(init?.headers);
    headers.set("apikey", SUPABASE_KEY);
    headers.set("Authorization", `Bearer ${data.session?.access_token ?? SUPABASE_KEY}`);
    return fetch(input, { ...init, headers });
  },
});

export const supabase = { auth, from: (table: string) => rest.from(table) };
