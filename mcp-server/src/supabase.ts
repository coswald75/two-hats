// The Worker's one way to Supabase. The schema is fixed here: the project is shared, and Two Hats
// must never reach tables outside twohats.
import { createClient } from "@supabase/supabase-js";
import type { Env } from "./env";

export const supabaseConfigured = (env: Env) => !!(env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY);

// Keeps no session. verifyOtp leaves the signed-in user on its client, so anything that reads data
// must never share a client with it.
export function serviceClient(env: Env) {
  return createClient<any, "twohats">(env.SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
    db: { schema: "twohats" },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

export type ServiceClient = ReturnType<typeof serviceClient>;
