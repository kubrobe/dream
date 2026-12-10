import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";
import type { Session } from "@supabase/supabase-js";
import { supabase } from "./supabase";

export type Profile = { full_name: string; goal: string };

/** An error the screen can show: `key` is a string key in the i18n tables. */
export class UserError extends Error {
  constructor(public key: string, public args: (string | number)[] = []) { super(key); }
}

/** Turns a Supabase / network error into a message key the user understands. */
export function toUserError(e: unknown): UserError {
  if (e instanceof UserError) return e;
  const err = e as { message?: string; status?: number; code?: string; name?: string };
  const msg = (err?.message || "").toLowerCase();
  const code = err?.code || "";
  const status = err?.status ?? 0;
  // Supabase Auth now sends a machine-readable code; older versions only a message.
  if (code === "user_already_exists" || code === "email_exists" || msg.includes("already registered") || msg.includes("already been registered")) return new UserError("err_email_taken");
  if (code === "invalid_credentials" || code === "user_not_found" || msg.includes("invalid login")) return new UserError("err_wrong_login");
  if (code === "email_not_confirmed" || msg.includes("email not confirmed")) return new UserError("err_email_not_confirmed");
  if (code === "weak_password" || (msg.includes("password") && (msg.includes("weak") || msg.includes("at least")))) return new UserError("err_password_weak");
  if (code === "email_address_invalid" || msg.includes("email address") && msg.includes("invalid")) return new UserError("err_email");
  if (status === 429 || code.startsWith("over_") || msg.includes("rate limit")) return new UserError("err_rate_limit");
  if (code === "42P01" || code === "PGRST205") return new UserError("err_no_table");
  if (msg.includes("question limit")) return new UserError("err_question_limit", [3]);
  if (msg.includes("buy the course first")) return new UserError("err_no_access");
  if (code === "PGRST301" || code === "PGRST303" || code === "bad_jwt" || code === "session_not_found" || msg.includes("jwt")) return new UserError("err_session_expired");
  // The free Supabase plan pauses the database after a week without visitors; while it wakes up it answers 5xx.
  if (status >= 500 || code === "PGRST002" || msg.includes("paused") || msg.includes("upstream")) return new UserError("err_server_waking");
  if (err?.name === "AuthRetryableFetchError" || msg.includes("failed to fetch") || msg.includes("network") || msg.includes("timeout") || msg.includes("load failed")) return new UserError("err_offline");
  return new UserError("err_generic");
}

/** Emails are compared without case by Supabase Auth; send them the same way everywhere. */
export const normEmail = (email: string) => email.trim().toLowerCase();

type Ctx = {
  session: Session | null;
  ready: boolean;
  profile: Profile;
  email: string;
  userId: string | null;
  signUp: (name: string, email: string, password: string) => Promise<"in" | "confirm">;
  signIn: (email: string, password: string) => Promise<void>;
  signOut: () => Promise<void>;
  saveProfile: (p: Partial<Profile>) => Promise<void>;
};

const AuthCtx = createContext<Ctx>(null as unknown as Ctx);

export function AuthProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState<Session | null>(null);
  const [ready, setReady] = useState(false);
  const [profile, setProfile] = useState<Profile>({ full_name: "", goal: "" });

  useEffect(() => {
    supabase.auth.getSession().then(async ({ data }) => {
      let s = data.session;
      // A saved session can point to an account that no longer exists (deleted user, reset database).
      // Then every request fails with "user not found" / "session not found": check it once and forget it.
      if (s) {
        const { error } = await supabase.auth.getUser();
        const code = (error as { code?: string } | null)?.code || "";
        if (error && (error.status === 401 || error.status === 403 || code === "user_not_found" || code === "session_not_found" || code === "bad_jwt")) {
          await supabase.auth.signOut({ scope: "local" });
          s = null;
        }
      }
      setSession(s); setReady(true);
    });
    const { data } = supabase.auth.onAuthStateChange((_event, s) => setSession(s));
    return () => data.subscription.unsubscribe();
  }, []);

  const userId = session?.user.id ?? null;
  const metaName = (session?.user.user_metadata?.full_name as string | undefined) ?? "";

  useEffect(() => {
    if (!userId) { setProfile({ full_name: "", goal: "" }); return; }
    setProfile((p) => ({ ...p, full_name: p.full_name || metaName }));
    supabase.from("profiles").select("full_name, goal").eq("id", userId).maybeSingle().then(({ data }) => {
      if (data) setProfile({ full_name: data.full_name || metaName, goal: data.goal || "" });
    });
  }, [userId, metaName]);

  const signUp = useCallback(async (name: string, email: string, password: string) => {
    const { data, error } = await supabase.auth.signUp({
      email: normEmail(email), password,
      // if "Confirm email" is turned on in Supabase, the link in the email brings the student back here
      options: { data: { full_name: name }, emailRedirectTo: `${window.location.origin}/login` },
    });
    if (error) throw toUserError(error);
    // Supabase answers a repeated sign-up with a user that has no identities.
    if (data.user && data.user.identities && data.user.identities.length === 0) throw new UserError("err_email_taken");
    return data.session ? "in" : "confirm";
  }, []);

  const signIn = useCallback(async (email: string, password: string) => {
    const { error } = await supabase.auth.signInWithPassword({ email: normEmail(email), password });
    if (error) throw toUserError(error);
  }, []);

  const signOut = useCallback(async () => {
    // even if the server cannot be reached, the browser forgets the session
    const { error } = await supabase.auth.signOut();
    if (error) await supabase.auth.signOut({ scope: "local" });
  }, []);

  const saveProfile = useCallback(async (p: Partial<Profile>) => {
    if (!userId) throw new UserError("err_sign_in_first");
    const next = { ...profile, ...p };
    const { error } = await supabase.from("profiles").upsert({ id: userId, full_name: next.full_name, goal: next.goal });
    if (error) throw toUserError(error);
    setProfile(next);
  }, [userId, profile]);

  const value = useMemo<Ctx>(() => ({
    session, ready, profile, userId, email: session?.user.email ?? "",
    signUp, signIn, signOut, saveProfile,
  }), [session, ready, profile, userId, signUp, signIn, signOut, saveProfile]);

  return <AuthCtx.Provider value={value}>{children}</AuthCtx.Provider>;
}

export const useAuth = () => useContext(AuthCtx);
