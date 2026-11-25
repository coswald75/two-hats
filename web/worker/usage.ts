// Writes usage and anonymous feed hits. Kept small so team.ts can import it without a cycle.
import { isWrittenTool } from "@two-hats/shared/activity";
import { serviceClient, supabaseConfigured, type SupabaseEnv } from "@two-hats/shared/supabase";

export async function recordUsage(
  env: SupabaseEnv,
  churchId: string,
  personId: string | null | undefined,
  tool: string,
  detail?: string | null,
): Promise<void> {
  if (!personId || !churchId || !isWrittenTool(tool) || !supabaseConfigured(env)) return;
  const db = serviceClient(env);
  const { error } = await db.from("usage_events").insert({
    church_id: churchId,
    person_id: personId,
    tool,
    detail: detail?.trim().slice(0, 80) || null,
  });
  if (error) console.error("usage failed", error.code);
}

export async function recordFeedHit(env: SupabaseEnv, churchId: string, itemKey?: string | null): Promise<void> {
  if (!churchId || !supabaseConfigured(env)) return;
  const db = serviceClient(env);
  const { error } = await db.from("feed_hits").insert({
    church_id: churchId,
    item_key: itemKey?.trim().slice(0, 80) || null,
  });
  if (error) console.error("feed hit failed", error.code);
}
