// Smoke test for the Milestone 1 hello card. Needs `pnpm dev:mcp` running on :8787.
// Speaks real MCP to the Worker, then renders the card in a sandboxed iframe behind a minimal
// MCP Apps host (ui/initialize + tool result), in light and dark. Screenshots go to tests/out/.
import { mkdirSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { chromium } from "playwright";

const MCP_URL = process.env.MCP_URL ?? "http://localhost:8787/mcp";
const OUT = new URL("./out/", import.meta.url).pathname;
const BOARD_URI = "ui://two-hats/board";

// The default sandbox policy from the MCP Apps spec: nothing external, no fonts directive.
const CSP =
  "default-src 'none'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; media-src 'self' data:; connect-src 'none'";

// Host tokens as documented in Claude's design guidelines.
const THEMES = {
  light: { "--color-background-primary": "#FFFFFF", "--color-background-secondary": "#F5F4ED", "--color-text-primary": "#141413", "--color-text-secondary": "#3D3D3A", "--font-sans": "system-ui, sans-serif" },
  dark: { "--color-background-primary": "#30302E", "--color-background-secondary": "#262624", "--color-text-primary": "#FAF9F5", "--color-text-secondary": "#C2C0B6", "--font-sans": "system-ui, sans-serif" },
};

function check(label, ok, detail = "") {
  console.log(`${ok ? "ok  " : "FAIL"} ${label}${ok ? "" : ` ${detail}`}`);
  if (!ok) process.exitCode = 1;
}

const client = new Client({ name: "two-hats-smoke", version: "0" });
await client.connect(new StreamableHTTPClientTransport(new URL(MCP_URL)));
check("server is Two Hats", client.getServerVersion()?.name === "Two Hats");

const { tools } = await client.listTools();
const tool = tools.find((t) => t.name === "show_board");
check("show_board points at the card", tool?._meta?.ui?.resourceUri === BOARD_URI);

const { contents } = await client.readResource({ uri: BOARD_URI });
check("card has the MCP App MIME type", contents[0]?.mimeType === "text/html;profile=mcp-app");

const result = await client.callTool({ name: "show_board", arguments: {} });
check("show_board returns the greeting", result.structuredContent?.greeting === "Hello, Two Hats.");
await client.close();

const html = contents[0].text.replace("<head>", `<head><meta http-equiv="Content-Security-Policy" content="${CSP}">`);
mkdirSync(OUT, { recursive: true });
const browser = await chromium.launch();

for (const [theme, variables] of Object.entries(THEMES)) {
  const page = await browser.newPage({ viewport: { width: 640, height: 240 }, deviceScaleFactor: 2 });
  const problems = [];
  page.on("console", (m) => m.type() === "error" && problems.push(m.text()));
  page.on("pageerror", (e) => problems.push(e.message));

  await page.setContent(`<body style="margin:0;background:${variables["--color-background-primary"]}"><iframe sandbox="allow-scripts" style="border:0;width:100%;height:240px"></iframe></body>`);
  await page.evaluate(
    ({ html, theme, variables, result }) => {
      const frame = document.querySelector("iframe");
      window.addEventListener("message", ({ data: msg }) => {
        const send = (m) => frame.contentWindow.postMessage({ jsonrpc: "2.0", ...m }, "*");
        if (msg.method === "ui/initialize") {
          send({
            id: msg.id,
            result: {
              protocolVersion: msg.params.protocolVersion,
              hostInfo: { name: "smoke-host", version: "0" },
              hostCapabilities: {},
              hostContext: { theme, styles: { variables } },
            },
          });
        } else if (msg.method === "ui/notifications/initialized") {
          send({ method: "ui/notifications/tool-result", params: result });
        }
      });
      frame.srcdoc = html;
    },
    { html, theme, variables, result },
  );

  const inner = page.frameLocator("iframe");
  await inner.locator("#greeting:not(.skeleton)").waitFor({ timeout: 10_000 });
  check(`${theme}: card renders the tool result`, (await inner.locator("#greeting").textContent()) === "Hello, Two Hats.");
  check(`${theme}: host theme applied`, (await inner.locator("html").getAttribute("data-theme")) === theme);
  check(`${theme}: no console errors`, problems.length === 0, problems.join(" | ").slice(0, 400));
  await page.screenshot({ path: `${OUT}card-${theme}.png` });
  await page.close();
}

await browser.close();
