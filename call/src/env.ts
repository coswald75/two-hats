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
}
