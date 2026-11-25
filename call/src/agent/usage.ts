// Counts only: which tool was used, and when. No topic, plan, transcript, or score.
import type { Env } from "../env.ts";
import { logEvent } from "./log.ts";

export async function recordCallerUsage(
  env: Pick<Env, "SUPABASE_URL" | "SUPABASE_AGENT_KEY">,
  churchId: string | null | undefined,
  personId: string | null | undefined,
  tool: string,
  detail?: string | null,
  fetchImpl: typeof fetch = fetch,
): Promise<void> {
  if (!churchId || !personId) return;
  const base = (env.SUPABASE_URL ?? "").trim().replace(/\/+$/, "");
  const key = env.SUPABASE_AGENT_KEY ?? "";
  if (!base || !key) return;
  try {
    const response = await fetchImpl(`${base}/rest/v1/usage_events`, {
      method: "POST",
      headers: {
        apikey: key,
        authorization: `Bearer ${key}`,
        "content-type": "application/json",
        "accept-profile": "twohats",
        "content-profile": "twohats",
        prefer: "return=minimal",
      },
      body: JSON.stringify({ church_id: churchId, person_id: personId, tool, detail: detail?.trim().slice(0, 80) || null }),
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) logEvent("usage_failed", { tool });
  } catch {
    logEvent("usage_failed", { tool });
  }
}
