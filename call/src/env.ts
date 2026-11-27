/** Secrets are set with `wrangler secret put`. None of them belong in wrangler.jsonc. */
export interface Env {
  TWILIO_AUTH_TOKEN?: string;
  ANTHROPIC_API_KEY?: string;
  OPENAI_API_KEY?: string;
  /** "anthropic" or "openai". When unset, Anthropic wins if its key is present. */
  LLM_PROVIDER?: string;
  ANTHROPIC_MODEL?: string;
  OPENAI_MODEL?: string;
  AGENTMAIL_API_KEY?: string;
  AGENTMAIL_INBOX_ID?: string;
  /** The only address a plan may be emailed to while the data is the sample church. */
  TEST_EMAIL_TO?: string;
  /** Crossway ESV API token. `wrangler secret put ESV_API_KEY`. Passage text is fetched here, not written by the model. */
  ESV_API_KEY?: string;
  /** Live assistant model. Default claude-sonnet-5-5. The DRIVER plan still uses ANTHROPIC_MODEL. */
  AGENT_MODEL?: string;
  /** Fast model for simple live lookups. Default claude-haiku-5-5. Falls back to AGENT_MODEL after about one second. */
  AGENT_FAST_MODEL?: string;
  /** PostgREST origin, like https://<ref>.supabase.co. No trailing path. */
  SUPABASE_URL?: string;
  /** Server key for PostgREST. service role or another key that can read twohats and call the sermon RPCs. */
  SUPABASE_AGENT_KEY?: string;
  /** RPC for sermon search. Default bot_search_sermons, which needs a Voyage embedding. */
  SERMON_SEARCH_RPC?: string;
  /** RPC for the Watson, Gouge, and Baxter texts. Default book_semantic_search_text. */
  BOOK_SEARCH_RPC?: string;
  /** Voyage key used the same way as ProvBot chat: voyage-3.5, 1024 dimensions, input_type query. */
  VOYAGE_API_KEY?: string;
  /** Deepgram key for press-2 transcripts, including recordings longer than 120 seconds. `wrangler secret put DEEPGRAM_API_KEY`. */
  DEEPGRAM_API_KEY?: string;
  /** Church id written on call_logs when the caller is not on the allowlist. */
  AGENT_CHURCH_ID?: string;
  /** Twilio account SID. Used with TWILIO_AUTH_TOKEN to fetch MMS media and, once allowed, to send texts. */
  TWILIO_ACCOUNT_SID?: string;
  /** Messaging Service that holds the verified A2P 10DLC campaign. Outbound texts must use this, not a bare From. */
  TWILIO_MESSAGING_SERVICE_SID?: string;
  /** "true" only after the A2P 10DLC campaign is approved. Until then replies go by email or are only stored. */
  SMS_REPLIES_ENABLED?: string;
  /** Church whose public data ProvBot holds (faq_content, sermons, topics, slots). Default Providence. */
  PROVBOT_CHURCH_ID?: string;
  /** Shared secret for the leader dashboard to read and set the call announcement. */
  ANNOUNCE_TOKEN?: string;
  /** Live line text-to-speech provider: "ElevenLabs" (default), "Amazon", or "Google". */
  AGENT_TTS_PROVIDER?: string;
  /** Voice string for that provider. ElevenLabs: <voiceId>-<model>, e.g. nPczCjzI2devNBz1zQrb-v4_turbo. */
  AGENT_VOICE?: string;
  /** "relay" (default): greeting and press 1 run inside ConversationRelay in the same voice. "gather": the old <Say> menu. */
  AGENT_GREETING_MODE?: string;
  /** One Durable Object per call. Bound in wrangler.jsonc. */
  CALL_SESSION?: DurableObjectNamespace;
  /** Service binding to two-hats-web, so the line can read the church's main calendar. */
  WEB_WORKER?: { fetch: (input: string, init?: RequestInit) => Promise<Response> };
  /** Origin of the web worker, used when the service binding is not present (tests). */
  WEB_WORKER_URL?: string;
  /** "on": a number not on twohats.agent_callers gets the judge demo (Demo Community Church, all made up). */
  DEMO_LINE?: string;
  /** The made-up demo church. Default be49e573-958e-4d53-a096-f3759b4d611a. Never a real church. */
  DEMO_LINE_CHURCH_ID?: string;
  /** Daily demo caps. Defaults: 3 calls, 20 texts, 5 emails per number; 60 call minutes, 300 texts, 100 emails in all. */
  DEMO_CALLS_PER_NUMBER?: string;
  DEMO_TEXTS_PER_NUMBER?: string;
  DEMO_EMAILS_PER_NUMBER?: string;
  DEMO_CALL_MINUTES_PER_DAY?: string;
  DEMO_TEXTS_PER_DAY?: string;
  DEMO_EMAILS_PER_DAY?: string;
  /** Turns on POST /demo-test, the demo line self-test. Leave unset in normal running. 32+ characters. */
  DEMO_TEST_TOKEN?: string;
  /** One Durable Object that counts demo usage. Bound in wrangler.jsonc. */
  DEMO_GATE?: DurableObjectNamespace;
  /** Church documents for the Web Bot (the Providence leader handbook). Bound in wrangler.jsonc. Never holds phones or private emails. */
  CHURCH_DOCS?: KVNamespace;
}
