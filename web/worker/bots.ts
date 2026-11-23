// The Bots pages' data, always for the signed-in leader's church. With Supabase it lives in
// twohats.bot_settings (service role only) and the men's caller rows; without, in KV for the demo.
import { normalizeAa, type AaBotView, type AaSettings, type ElderRow, type WebBotView } from "@two-hats/shared/bot-settings";
import type { IdentityEnv, Props } from "@two-hats/shared/identity";
import { DEMO_CHURCH_ID } from "@two-hats/shared/seed";
import { serviceClient, supabaseConfigured } from "@two-hats/shared/supabase";

type Bot = "aa" | "web";
const LEVELS = ["public", "members", "leaders", "elders"];
const kvKey = (bot: Bot, churchId: string) => `th:bot:${bot}:${churchId}`;

export class BotInputError extends Error {}

async function readRow(env: IdentityEnv, churchId: string, bot: Bot): Promise<{ settings: unknown; updated_at: string | null } | null> {
  if (!supabaseConfigured(env)) {
    const raw = await env.OAUTH_KV.get(kvKey(bot, churchId));
    return raw ? (JSON.parse(raw) as { settings: unknown; updated_at: string | null }) : null;
  }
  const { data, error } = await serviceClient(env).from("bot_settings").select("settings, updated_at").eq("church_id", churchId).eq("bot", bot).maybeSingle();
  if (error) throw new Error(`Bot settings read failed (${error.code}).`);
  return data as { settings: unknown; updated_at: string | null } | null;
}

async function writeRow(env: IdentityEnv, churchId: string, bot: Bot, settings: object, by: string): Promise<string> {
  const updated_at = new Date().toISOString();
  if (!supabaseConfigured(env)) {
    await env.OAUTH_KV.put(kvKey(bot, churchId), JSON.stringify({ settings, updated_at }));
    return updated_at;
  }
  const { error } = await serviceClient(env).from("bot_settings").upsert({ church_id: churchId, bot, settings, updated_at, updated_by: by }, { onConflict: "church_id,bot" });
  if (error) throw new Error(`Bot settings save failed (${error.code}).`);
  return updated_at;
}

/** +1 and ten digits, like the call line stores caller IDs. */
export function normalizeUsPhone(raw: string): string | null {
  const digits = raw.replace(/\D/g, "");
  if (digits.length === 10) return `+1${digits}`;
  if (digits.length === 11 && digits.startsWith("1")) return `+${digits}`;
  return null;
}

async function callerRows(env: IdentityEnv, churchId: string): Promise<Omit<ElderRow, "calls" | "texts">[]> {
  if (!supabaseConfigured(env)) return [];
  const db = serviceClient(env);
  const { data: callers, error } = await db.from("agent_callers").select("person_id, phone, email").eq("church_id", churchId).not("person_id", "is", null).limit(100);
  if (error) throw new Error(`Caller list read failed (${error.code}).`);
  const rows = (callers ?? []) as { person_id: string; phone: string | null; email: string | null }[];
  if (!rows.length) return [];
  const { data: people, error: failed } = await db.from("people").select("id, first_name, last_name").eq("church_id", churchId).in("id", rows.map((r) => r.person_id));
  if (failed) throw new Error(`People read failed (${failed.code}).`);
  const names = new Map(((people ?? []) as { id: string; first_name: string | null; last_name: string | null }[]).map((p) => [p.id, `${p.first_name ?? ""} ${p.last_name ?? ""}`.trim()]));
  return rows
    .map((r) => ({ person_id: r.person_id, name: names.get(r.person_id) || "A man on the line", phone: r.phone ?? "", email: r.email ?? "" }))
    .sort((a, b) => a.name.localeCompare(b.name));
}

export async function aaView(env: IdentityEnv, props: Props): Promise<AaBotView> {
  const [row, callers] = await Promise.all([readRow(env, props.church_id, "aa"), callerRows(env, props.church_id)]);
  const settings = normalizeAa(row?.settings);
  return {
    church_id: props.church_id,
    sample: props.church_id === DEMO_CHURCH_ID,
    settings,
    elders: callers.map((c) => ({ ...c, calls: settings.elders[c.person_id]?.calls ?? true, texts: settings.elders[c.person_id]?.texts ?? true })),
    updated_at: row?.updated_at ?? null,
  };
}

export interface AaChange {
  settings?: unknown;
  elder?: { person_id: string; phone?: string; email?: string };
}

export async function saveAa(env: IdentityEnv, props: Props, change: AaChange): Promise<AaBotView> {
  if (change.settings !== undefined) {
    const settings: AaSettings = normalizeAa(change.settings);
    await writeRow(env, props.church_id, "aa", settings, props.email);
  }
  if (change.elder) {
    if (!supabaseConfigured(env)) throw new BotInputError("The sample church's men aren't on the real line.");
    const patch: Record<string, string | null> = {};
    if (change.elder.phone !== undefined) {
      const phone = normalizeUsPhone(change.elder.phone);
      if (!phone) throw new BotInputError("Enter a ten digit US phone number.");
      patch.phone = phone;
    }
    if (change.elder.email !== undefined) {
      const email = change.elder.email.trim().toLowerCase();
      if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new BotInputError("That email address doesn't look right.");
      patch.email = email || null;
    }
    if (Object.keys(patch).length) {
      const { data, error } = await serviceClient(env).from("agent_callers").update(patch).eq("church_id", props.church_id).eq("person_id", change.elder.person_id).select("id");
      if (error) throw new BotInputError(error.code === "23505" ? "Another man already has that number." : "That didn't save.");
      if (!data?.length) throw new BotInputError("That man isn't on this church's line.");
    }
  }
  return aaView(env, props);
}

export async function webView(env: IdentityEnv, props: Props): Promise<WebBotView> {
  const row = await readRow(env, props.church_id, "web");
  const settings = (row?.settings ?? null) as { resources?: WebBotView["resources"] } | null;
  return { church_id: props.church_id, resources: settings?.resources ?? null, updated_at: row?.updated_at ?? null };
}

export async function saveWeb(env: IdentityEnv, props: Props, resources: unknown): Promise<WebBotView> {
  if (!resources || typeof resources !== "object") throw new BotInputError("That request wasn't valid.");
  const clean: Record<string, { enabled: boolean; level: string }> = {};
  for (const [id, value] of Object.entries(resources as Record<string, unknown>).slice(0, 1000)) {
    if (id.length > 120 || !value || typeof value !== "object") continue;
    const v = value as { enabled?: unknown; level?: unknown };
    clean[id] = { enabled: v.enabled === true, level: typeof v.level === "string" && LEVELS.includes(v.level) ? v.level : "leaders" };
  }
  await writeRow(env, props.church_id, "web", { resources: clean }, props.email);
  return webView(env, props);
}
