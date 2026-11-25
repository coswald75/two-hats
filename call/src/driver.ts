// DRIVER plan prompt and the LLM call. The spoken line and the email are cleaned
// elsewhere; this module only builds the request and reads the text blocks back.
import type { Env } from "./env.ts";

export interface DriverPrompt {
  system: string;
  user: string;
}

export interface DriverInput {
  churchName: string;
  callerName: string;
  speech: string;
  /** Spoken line for the meeting already on the sample calendar, or null. */
  upcoming: string | null;
  emergency: boolean;
  minorAbuse: boolean;
}

/**
 * Anthropic is the default: the pastors already work in Claude, and Sonnet 5.5
 * (medium effort) writes a careful short plan without a sampling parameter,
 * which that model rejects. Override with ANTHROPIC_MODEL.
 * Docs: https://platform.claude.com/docs/en/models/sonnet-5-5/overview
 */
export const DEFAULT_ANTHROPIC_MODEL = "claude-sonnet-5-5";
/** Fast lookups on the live line. Override with AGENT_FAST_MODEL. */
export const DEFAULT_FAST_MODEL = "claude-haiku-5-5";
const ANTHROPIC_VERSION = "2026-10-21";

/**
 * OpenAI fallback when only OPENAI_API_KEY is set, or LLM_PROVIDER=openai.
 * gpt-5.6-terra is the current low-latency replacement for gpt-5-mini.
 * store is false so the pastoral text is not kept for distillation or evals.
 * Override with OPENAI_MODEL.
 */
export const DEFAULT_OPENAI_MODEL = "gpt-5.6-terra";

const DRIVER_SYSTEM = [
  "You write a short DRIVER plan for a bivocational pastor who is about to meet someone.",
  "The plan prepares him for that conversation. It is not counseling, and it does not replace his local church or its elders.",
  "",
  "Use these headings, with a short paragraph under each one. Under Verses, list references only.",
  "Data. This is a chance to really understand what's going on, so ask plenty of questions. (Prov 18:13) Write this section in a warm, positive tone, as an invitation to curiosity. Do not frame it around what he is not.",
  "Relationship. Love genuinely, and hold the person in honor. (Rom 12:9-10)",
  "Identify the need. Bear the burden with him instead of standing back. (Gal 6:2)",
  "Verses. Scripture teaches, reproves, corrects, and trains in righteousness. (2 Tim 3:16-17) Under this heading, list ESV references only, one per line, such as John 3:16 or Romans 8:1-4. Do not quote, paraphrase, or write any verse text. The passage text is added later.",
  "Encouragement. Be a hope dealer. Build the person up. (1 Thess 5:11)",
  "Resourcing. Give one small, concrete next step he can take this week. (1 John 3:17)",
  "",
  "Then add a brief counseling note. Say that this plan is preparation, that the pastor is not the man's therapist, and that the right next room is the local church and its elders. Where the matter is heavy, the next step is to involve those elders.",
  "",
  "Safety, and put this ahead of the plan when it applies:",
  "If the call describes imminent danger or self-harm, begin by urging emergency help now: call 911 if someone is in danger, and call or text 988 for a mental health crisis.",
  "If the call gives reason to suspect abuse of a minor, say that mandatory reporting may apply and that he should involve the elders immediately.",
  "",
  "Write in plain sentences. Do not use an em dash. Do not name any church network. Never write the words \"Sovereign Grace\". Use the church name you are given. Do not invent facts the caller did not share. Do not add an email address.",
  "You are an AI and do not pray. Never write that you pray, are praying, or will pray, and never close with a prayer or a blessing in your own voice. Suggesting that the pastor pray is fine.",
].join("\n");

export function buildDriverPrompt(input: DriverInput): DriverPrompt {
  const lines = [
    `Church: ${input.churchName}`,
    `Caller: ${input.callerName}`,
    input.upcoming
      ? `Already on his sample calendar: ${input.upcoming} Use that only as background. Write the plan for the meeting he describes below, which may be a different person.`
      : "He has no other meeting on the sample calendar. Write the plan for the meeting he describes below.",
  ];
  if (input.emergency) {
    lines.push("Safety flag: this call may describe imminent danger or self-harm. Begin the plan by urging 911 and 988.");
  }
  if (input.minorAbuse) {
    lines.push("Safety flag: this call may describe abuse of a minor. State that mandatory reporting may apply and that the elders must be involved.");
  }
  lines.push("What he said on the phone:", input.speech.trim());
  return { system: DRIVER_SYSTEM, user: lines.join("\n") };
}

export type LlmProvider = "anthropic" | "openai";

export function chooseProvider(env: Pick<Env, "ANTHROPIC_API_KEY" | "OPENAI_API_KEY" | "LLM_PROVIDER">): LlmProvider {
  const choice = env.LLM_PROVIDER?.trim().toLowerCase();
  const hasAnthropic = Boolean(env.ANTHROPIC_API_KEY?.trim());
  const hasOpenai = Boolean(env.OPENAI_API_KEY?.trim());
  if (choice === "openai") {
    if (hasOpenai) return "openai";
    if (hasAnthropic) return "anthropic";
    throw new Error("openai_key_missing");
  }
  if (choice === "anthropic") {
    if (hasAnthropic) return "anthropic";
    if (hasOpenai) return "openai";
    throw new Error("anthropic_key_missing");
  }
  if (choice) throw new Error("llm_provider_unknown");
  if (hasAnthropic) return "anthropic";
  if (hasOpenai) return "openai";
  throw new Error("llm_key_missing");
}

export function anthropicRequest(apiKey: string, model: string, prompt: DriverPrompt): { url: string; init: RequestInit } {
  return {
    url: "https://api.anthropic.com/v1/messages",
    init: {
      method: "POST",
      headers: {
        "x-api-key": apiKey,
        "anthropic-version": ANTHROPIC_VERSION,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model,
        max_tokens: 4000,
        output_config: { effort: "medium" },
        system: prompt.system,
        messages: [{ role: "user", content: prompt.user }],
      }),
    },
  };
}

export function openaiRequest(apiKey: string, model: string, prompt: DriverPrompt): { url: string; init: RequestInit } {
  return {
    url: "https://api.openai.com/v1/chat/completions",
    init: {
      method: "POST",
      headers: {
        authorization: `Bearer ${apiKey}`,
        "content-type": "application/json",
      },
      body: JSON.stringify({
        model,
        max_completion_tokens: 4000,
        store: false,
        messages: [
          { role: "system", content: prompt.system },
          { role: "user", content: prompt.user },
        ],
      }),
    },
  };
}

function anthropicText(data: unknown): string {
  const blocks = (data as { content?: { type?: string; text?: string }[] }).content ?? [];
  return blocks
    .filter((block) => block.type === "text" && block.text)
    .map((block) => block.text!)
    .join("\n")
    .trim();
}

function openaiText(data: unknown): string {
  const content = (data as { choices?: { message?: { content?: unknown } }[] }).choices?.[0]?.message?.content;
  if (typeof content === "string") return content.trim();
  if (!Array.isArray(content)) return "";
  return content
    .map((part) => (typeof part === "string" ? part : ((part as { text?: string }).text ?? "")))
    .join("")
    .trim();
}

export async function completeWithLlm(env: Env, prompt: DriverPrompt, fetchImpl: typeof fetch = fetch): Promise<string> {
  const provider = chooseProvider(env);
  const request =
    provider === "anthropic"
      ? anthropicRequest(env.ANTHROPIC_API_KEY!, env.ANTHROPIC_MODEL?.trim() || DEFAULT_ANTHROPIC_MODEL, prompt)
      : openaiRequest(env.OPENAI_API_KEY!, env.OPENAI_MODEL?.trim() || DEFAULT_OPENAI_MODEL, prompt);
  const response = await fetchImpl(request.url, { ...request.init, signal: AbortSignal.timeout(60_000) });
  if (!response.ok) throw new Error(`${provider}_http_${response.status}`);
  let data: unknown;
  try {
    data = await response.json();
  } catch {
    throw new Error("llm_bad_json");
  }
  const text = provider === "anthropic" ? anthropicText(data) : openaiText(data);
  if (!text) throw new Error("empty_plan");
  return text;
}

export interface SafetyFlags {
  emergency: boolean;
  minorAbuse: boolean;
}

const EMERGENCY = [
  /\bkill myself\b/i,
  /\bsuicid/i,
  /\bend my life\b/i,
  /\bwant to die\b/i,
  /\bself[-\s]?harm\b/i,
  /\bhurt myself\b/i,
  /\bgoing to (kill|shoot|hurt) (him|her|them|myself|someone)\b/i,
];

const MINOR_BEFORE = /\b(child|minor|underage|kid)\b.{0,48}\b(abuse|abused|abusing|molest|molested|porn|pornography|sexual)\b/i;
const MINOR_AFTER = /\b(abuse|abused|abusing|molest|molested|porn|pornography|sexual)\b.{0,48}\b(child|minor|underage|kid)\b/i;

/** Keyword check so the caller hears 911 or a reporting note before the model replies. */
export function safetyFlags(speech: string): SafetyFlags {
  return {
    emergency: EMERGENCY.some((pattern) => pattern.test(speech)),
    minorAbuse: MINOR_BEFORE.test(speech) || MINOR_AFTER.test(speech),
  };
}
