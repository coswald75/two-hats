import type { OAuthHelpers } from "@cloudflare/workers-oauth-provider";
import type { CallAnnouncementEnv } from "@two-hats/shared/call-announcement";
import type { IdentityEnv, Props } from "@two-hats/shared/identity";
import type { MockChurchStore } from "@two-hats/shared/mock-store";
import type { TwoHatsMCP } from "./index";

export type { Props };

export interface Env extends IdentityEnv, CallAnnouncementEnv {
  MCP_OBJECT: DurableObjectNamespace<TwoHatsMCP>;
  MOCK_STORE: DurableObjectNamespace<MockChurchStore>;
  OAUTH_PROVIDER: OAuthHelpers;
  /** This Worker's public origin, e.g. https://mcp.twohats.app. */
  PUBLIC_URL: string;
  /** Comma-separated origins allowed to receive tokens. */
  ALLOWED_REDIRECT_ORIGINS: string;
  /** "open" signs straight in as the demo leader, no passcode. Only honored on mock data. */
  AUTH_MODE?: string;
}
