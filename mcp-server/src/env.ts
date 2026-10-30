import type { OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import type { TwoHatsMCP } from "./index";
import type { MockChurchStore } from "./store/mock";

export interface Env {
  MCP_OBJECT: DurableObjectNamespace<TwoHatsMCP>;
  MOCK_STORE: DurableObjectNamespace<MockChurchStore>;
  OAUTH_KV: KVNamespace;
  OAUTH_PROVIDER: OAuthHelpers;
  /** This Worker's public origin, e.g. https://mcp.twohats.app. */
  PUBLIC_URL: string;
  /** Comma-separated origins allowed to receive tokens. */
  ALLOWED_REDIRECT_ORIGINS: string;
  /** The one address allowed to sign in. A secret, so it stays out of the repo. */
  LEADER_EMAIL?: string;
  /** Sign-in to the fake demo church with a long random passcode. Delete it once email codes work. */
  LEADER_PASSCODE?: string;
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
}

/** What the access token carries. Every tool reads church_id from here, never from tool input. */
export interface Props extends Record<string, unknown> {
  user_id: string;
  person_id: string;
  church_id: string;
  role: "leader";
  email: string;
}
