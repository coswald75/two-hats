import { OAuthProvider } from "@cloudflare/workers-oauth-provider";
import { registerAppResource, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { McpAgent } from "agents/mcp";
import { authHandler } from "./auth/handler";
import type { Env, Props } from "./env";
import { SupabaseStore } from "@two-hats/shared/supabase-store";
import type { Store } from "@two-hats/shared/types";
import { supabaseConfigured } from "@two-hats/shared/supabase";
import { BOARD_URI, DRAFT_URI, DRAFTS_URI, registerTools } from "./tools";
import { boardResource } from "./ui";

export { MockChurchStore } from "@two-hats/shared/mock-store";

export class TwoHatsMCP extends McpAgent<Env, unknown, Props> {
  server = new McpServer({ name: "Two Hats", version: "0.2.0" });

  async init() {
    const supabase = supabaseConfigured(this.env) ? new SupabaseStore(this.env) : null;
    registerTools(this.server, {
      env: this.env,
      props: () => this.props!,
      // Without Supabase secrets, one mock Durable Object per church, chosen from the token on every call.
      storeFor: (churchId) => supabase ?? (this.env.MOCK_STORE.get(this.env.MOCK_STORE.idFromName(churchId)) as unknown as Store),
    });

    // One bundle, three URIs per spec §6. The card picks its screen from the tool result's `view`.
    for (const [name, uri] of [["Two Hats board", BOARD_URI], ["Two Hats draft", DRAFT_URI], ["Two Hats drafts", DRAFTS_URI]] as const) {
      registerAppResource(this.server, name, uri, { description: name }, async () => ({
        contents: [
          {
            uri,
            mimeType: RESOURCE_MIME_TYPE,
            text: boardResource(this.env),
            _meta: { ui: { prefersBorder: true, csp: { resourceDomains: [this.env.PUBLIC_URL] } } },
          },
        ],
      }));
    }
  }
}

const mcp = TwoHatsMCP.serve("/mcp");

// The token's audience is this Worker's public URL, which differs between deploys and local dev,
// so the provider is built from env and reused while PUBLIC_URL stays the same.
let provider: { url: string; instance: OAuthProvider<Env> } | undefined;

function oauthFor(env: Env) {
  if (provider?.url !== env.PUBLIC_URL) {
    provider = {
      url: env.PUBLIC_URL,
      instance: new OAuthProvider<Env>({
        apiRoute: "/mcp",
        apiHandler: mcp,
        defaultHandler: authHandler,
        authorizeEndpoint: "/authorize",
        tokenEndpoint: "/token",
        clientRegistrationEndpoint: "/register",
        resourceMetadata: { resource: `${env.PUBLIC_URL}/mcp`, authorization_servers: [env.PUBLIC_URL] },
      }),
    };
  }
  return provider.instance;
}

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext) {
    return oauthFor(env).fetch(request, env, ctx);
  },
} satisfies ExportedHandler<Env>;
