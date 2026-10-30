// The Worker's one way to Supabase. The schema is fixed here: the project is shared, and Two Hats
// must never reach tables outside twohats.
import { createClient } from "@supabase/supabase-js";

export interface SupabaseEnv {
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
}

export const supabaseConfigured = (env: SupabaseEnv) => !!(env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY);

// Keeps no session. verifyOtp leaves the signed-in user on its client, so anything that reads data
// must never share a client with it.
export function serviceClient(env: SupabaseEnv) {
  return createClient<any, "twohats">(env.SUPABASE_URL!, env.SUPABASE_SERVICE_ROLE_KEY!, {
    db: { schema: "twohats" },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

export type ServiceClient = ReturnType<typeof serviceClient>;
