import { registerAppResource, registerAppTool, RESOURCE_MIME_TYPE } from "@modelcontextprotocol/ext-apps/server";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { McpAgent } from "agents/mcp";
import boardHtml from "../ui/dist/board.html";

const BOARD_URI = "ui://two-hats/board";

interface Env {
  MCP_OBJECT: DurableObjectNamespace<TwoHatsMCP>;
}

// Milestone 1: no OAuth yet and no data. Add workers-oauth-provider before /mcp serves anything real.
export class TwoHatsMCP extends McpAgent<Env> {
  server = new McpServer({ name: "Two Hats", version: "0.1.0" });

  async init() {
    registerAppTool(
      this.server,
      "show_board",
      {
        title: "Show board",
        description: "Show the Two Hats leader board for this week.",
        annotations: { readOnlyHint: true },
        _meta: { ui: { resourceUri: BOARD_URI } },
      },
      async () => {
        const board = { greeting: "Hello, Two Hats.", tagline: "Behind the Scenes, Before the Lord." };
        return {
          content: [{ type: "text", text: `${board.greeting} ${board.tagline}` }],
          structuredContent: board,
        };
      },
    );

    registerAppResource(
      this.server,
      "Two Hats board",
      BOARD_URI,
      { description: "The Two Hats leader board card" },
      async () => ({
        contents: [
          {
            uri: BOARD_URI,
            mimeType: RESOURCE_MIME_TYPE,
            text: boardHtml,
            _meta: { ui: { prefersBorder: true } },
          },
        ],
      }),
    );
  }
}

const mcp = TwoHatsMCP.serve("/mcp");

export default {
  fetch(request: Request, env: Env, ctx: ExecutionContext) {
    const { pathname } = new URL(request.url);
    if (pathname === "/mcp") return mcp.fetch(request, env, ctx);
    // A browser preview of the card, for checking the styling without a host.
    if (pathname === "/") return new Response(boardHtml, { headers: { "content-type": "text/html; charset=utf-8" } });
    return new Response("Not found", { status: 404 });
  },
} satisfies ExportedHandler<Env>;
